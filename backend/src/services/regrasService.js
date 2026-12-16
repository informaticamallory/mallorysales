// Regras comerciais do pedido (Fase 2).
//
// Etapa 3: por decisão do dono do produto todas as regras passam a AVISO (migração 009); nenhum pedido para em
// aprovação. Exceção (migração 018): DESCONTO_FORA_VIGENCIA nasce em APROVACAO. A coluna "responsavel" indica quem confere o aviso (estoque, crédito e títulos: o Comercial).
// Cada regra tem um efeito configurado pelo administrador em regras_comerciais:
//   AVISO      → mostra ao representante e não impede o envio;
//   APROVACAO  → o pedido só vai ao SAP com aprovação do gerente da equipe (ou do admin);
//   BLOQUEIO   → o representante precisa corrigir o pedido.
// Dado ausente ou mais velho que validade_horas NUNCA é tratado como liberado: vira a regra
// *_INDISPONIVEL, com o efeito configurado para ela.
import { createHash } from 'node:crypto';
import { getPool } from '../db/pool.js';
import { badRequest, forbidden } from '../utils/http.js';
import { agoraOperacao, hojeOperacao } from '../utils/datas.js';

const EFEITOS = ['AVISO', 'APROVACAO', 'BLOQUEIO'];
const fmt = (n) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

export async function carregarRegras(conn = getPool()) {
  const [rows] = await conn.query('SELECT codigo, descricao, efeito, responsavel, validade_horas, ordem FROM regras_comerciais ORDER BY ordem');
  return new Map(rows.map((r) => [r.codigo, r]));
}

export async function listarRegras(usuario) {
  const [rows] = await getPool().query(
    `SELECT r.codigo, r.descricao, r.efeito, r.responsavel, r.validade_horas, r.atualizado_em, u.nome AS atualizado_por_nome
       FROM regras_comerciais r LEFT JOIN usuarios u ON u.id = r.atualizado_por ORDER BY r.ordem`);
  return { regras: rows, podeEditar: Boolean(usuario?.isAdmin) };
}

export async function salvarRegra(usuario, codigo, body) {
  if (!usuario.isAdmin) throw forbidden('Ação restrita ao administrador.');
  const regras = await carregarRegras();
  const atual = regras.get(String(codigo));
  if (!atual) throw badRequest('Regra desconhecida.');
  const efeito = body.efeito !== undefined ? String(body.efeito).toUpperCase() : atual.efeito;
  if (!EFEITOS.includes(efeito)) throw badRequest('Efeito inválido (use AVISO, APROVACAO ou BLOQUEIO).');
  let validade = atual.validade_horas;
  if (body.validade_horas !== undefined && atual.validade_horas != null) {
    validade = Number(body.validade_horas);
    if (!Number.isInteger(validade) || validade < 1 || validade > 24 * 90) throw badRequest('Validade deve ser de 1 a 2160 horas.');
  }
  await getPool().query('UPDATE regras_comerciais SET efeito = ?, validade_horas = ?, atualizado_por = ? WHERE codigo = ?',
    [efeito, validade, usuario.id, atual.codigo]);
  return (await listarRegras(usuario)).regras.find((r) => r.codigo === atual.codigo);
}

// Impressão digital dos campos que a aprovação cobre: cliente, tabela, condição, tipo, frete e itens.
// Mudou algum deles depois de aprovado → nova avaliação e, se preciso, nova aprovação.
export function hashComercial(cabecalho, itens) {
  const base = {
    cliente: Number(cabecalho.cliente_id),
    tabela: Number(cabecalho.tabela_preco_id),
    condicao: cabecalho.condicao_pagamento ?? null,
    tipo: cabecalho.tipo_pedido ?? null,
    frete: cabecalho.tipo_frete ?? null,
    itens: [...itens]
      .map((i) => [Number(i.produto_id), Number(i.quantidade), round2(i.preco_unitario)])
      .sort((a, b) => a[0] - b[0]),
  };
  return createHash('sha256').update(JSON.stringify(base)).digest('hex');
}

function ocorrencia(regras, codigo, mensagem, extra = {}) {
  const r = regras.get(codigo);
  if (!r) return null;
  return { regra: codigo, titulo: r.descricao, efeito: r.efeito, responsavel: r.responsavel ?? 'REPRESENTANTE', mensagem, ...extra };
}

// Idade em horas, comparando com a hora da operação (mesmo relógio usado ao gravar as cargas do SAP).
const idadeHoras = (col, agora) => `TIMESTAMPDIFF(MINUTE, ${col}, '${agora}') / 60`;
const fresco = (idade, validade) => idade != null && (validade == null || Number(idade) <= Number(validade));

// Avalia as regras para um pedido montado (cabeçalho + itens já precificados).
export async function avaliarRegras(conn, { cliente, tabela, itens, total }) {
  const regras = await carregarRegras(conn);
  const hoje = hojeOperacao();
  const agora = String(agoraOperacao()).replace(/[^0-9 :-]/g, '');
  const lista = [];
  const add = (o) => { if (o) lista.push(o); };

  // Tabela de preço aplicável: vigência
  if (tabela) {
    const inicio = String(tabela.vigencia_inicio ?? '').slice(0, 10);
    const fim = tabela.vigencia_fim ? String(tabela.vigencia_fim).slice(0, 10) : null;
    if ((inicio && inicio > hoje) || (fim && fim < hoje)) {
      add(ocorrencia(regras, 'TABELA_FORA_VIGENCIA',
        `A tabela "${tabela.nome}" vale de ${inicio.split('-').reverse().join('/')}${fim ? ` a ${fim.split('-').reverse().join('/')}` : ''}.`));
    }
  }
  if (cliente.bloqueado) add(ocorrencia(regras, 'CLIENTE_BLOQUEADO', 'O cadastro do cliente está bloqueado.'));

  // Desconto acima do máximo (preço abaixo do mínimo da tabela)
  // (sem desconto vigente o item cai em DESCONTO_FORA_VIGENCIA, abaixo, e não repete aqui)
  const comDesconto = itens.filter((i) => i.preco_unitario < i.preco_minimo && i.desconto_vigente !== false);
  if (comDesconto.length) {
    add(ocorrencia(regras, 'DESCONTO_ACIMA_MAXIMO',
      comDesconto.map((i) => `${i.descricao}: ${fmt(i.preco_unitario)} abaixo do mínimo ${fmt(i.preco_minimo)} (desconto máx. ${i.desconto_max_pct}%)`).join('; '),
      { produtos: comDesconto.map((i) => i.produto_id) }));
  }

  // Estoque informado pelo SAP
  const ids = itens.map((i) => i.produto_id);
  if (ids.length) {
    const validade = regras.get('ESTOQUE_INDISPONIVEL')?.validade_horas;
    const [prods] = await conn.query(
      `SELECT id, estoque_atual, estoque_atualizado_em, ${idadeHoras('estoque_atualizado_em', agora)} AS idade FROM produtos WHERE id IN (?)`, [ids]);
    const porId = new Map(prods.map((p) => [Number(p.id), p]));
    const semDado = [];
    const insuficiente = [];
    for (const item of itens) {
      const p = porId.get(Number(item.produto_id));
      if (!p || !fresco(p.idade, validade)) semDado.push(item);
      else if (Number(item.quantidade) > Number(p.estoque_atual)) {
        insuficiente.push(`${item.descricao}: pedido ${item.quantidade}, estoque ${Number(p.estoque_atual)} (em ${String(p.estoque_atualizado_em).slice(0, 16)})`);
      }
    }
    if (semDado.length) {
      add(ocorrencia(regras, 'ESTOQUE_INDISPONIVEL',
        `Sem estoque atualizado do SAP para: ${semDado.map((i) => i.descricao).join(', ')}.`, { produtos: semDado.map((i) => i.produto_id) }));
    }
    if (insuficiente.length) add(ocorrencia(regras, 'ESTOQUE_INSUFICIENTE', insuficiente.join('; ')));
  }

  // Títulos e crédito
  const [[fin]] = await conn.query(
    `SELECT limite_credito, credito_atualizado_em, titulos_atualizado_em,
            ${idadeHoras('credito_atualizado_em', agora)} AS idade_credito, ${idadeHoras('titulos_atualizado_em', agora)} AS idade_titulos,
            (SELECT COALESCE(SUM(saldo), 0) FROM titulos_abertos WHERE cliente_id = c.id) AS saldo_aberto,
            (SELECT COUNT(*) FROM titulos_abertos WHERE cliente_id = c.id AND saldo > 0 AND vencimento < ?) AS vencidos,
            (SELECT COALESCE(SUM(saldo), 0) FROM titulos_abertos WHERE cliente_id = c.id AND saldo > 0 AND vencimento < ?) AS saldo_vencido,
            (SELECT MIN(vencimento) FROM titulos_abertos WHERE cliente_id = c.id AND saldo > 0 AND vencimento < ?) AS vencido_desde
       FROM clientes c WHERE c.id = ?`, [hoje, hoje, hoje, cliente.id]);
  const titulosOk = fresco(fin.idade_titulos, regras.get('TITULOS_INDISPONIVEL')?.validade_horas);
  if (!titulosOk) {
    add(ocorrencia(regras, 'TITULOS_INDISPONIVEL', fin.titulos_atualizado_em
      ? `Títulos atualizados pela última vez em ${String(fin.titulos_atualizado_em).slice(0, 16)}.`
      : 'O SAP ainda não informou os títulos deste cliente.'));
  } else if (Number(fin.vencidos) > 0) {
    add(ocorrencia(regras, 'TITULOS_VENCIDOS',
      `${fin.vencidos} título(s) vencido(s), saldo ${fmt(fin.saldo_vencido)}, o mais antigo desde ${String(fin.vencido_desde).split('-').reverse().join('/')}.`));
  }
  const creditoOk = fin.limite_credito != null && fresco(fin.idade_credito, regras.get('CREDITO_INDISPONIVEL')?.validade_horas);
  if (!creditoOk || !titulosOk) {
    add(ocorrencia(regras, 'CREDITO_INDISPONIVEL', fin.limite_credito == null
      ? 'O SAP ainda não informou o limite de crédito deste cliente.'
      : !fin.credito_atualizado_em
        ? 'Limite de crédito sem confirmação do SAP (alterado no cadastro do CRM ou nunca carregado). Vale de novo após a próxima carga do SAP.'
        : !creditoOk
          ? `Limite de crédito desatualizado (última carga do SAP em ${String(fin.credito_atualizado_em).slice(0, 16)}).`
          : 'Títulos em aberto do cliente não informados ou desatualizados pelo SAP.'));
  } else {
    const disponivel = round2(Number(fin.limite_credito) - Number(fin.saldo_aberto));
    if (Number(total) > disponivel) {
      add(ocorrencia(regras, 'CREDITO_EXCEDIDO',
        `Pedido de ${fmt(total)} e crédito disponível de ${fmt(disponivel)} (limite ${fmt(fin.limite_credito)} − títulos em aberto ${fmt(fin.saldo_aberto)}).`));
    }
  }

  // Desconto sem desconto vigente para o produto hoje (migração 018): fora da vigência cadastrada em Preços, ou produto
  // sem desconto máximo. Vale para qualquer pedido; por decisão do dono do produto, vai para aprovação do gerente.
  const foraVigencia = itens.filter((i) => i.desconto_vigente === false && round2(i.preco_unitario) < round2(i.preco_tabela));
  if (foraVigencia.length) {
    const dataBr = (d) => String(d).slice(0, 10).split('-').reverse().join('/');
    add(ocorrencia(regras, 'DESCONTO_FORA_VIGENCIA',
      foraVigencia.map((i) => {
        const pct = round2((1 - i.preco_unitario / i.preco_tabela) * 100);
        const quando = i.desconto_fim && String(i.desconto_fim).slice(0, 10) < hoje ? ` (o último venceu em ${dataBr(i.desconto_fim)})`
          : i.desconto_inicio && String(i.desconto_inicio).slice(0, 10) > hoje ? ` (o próximo começa em ${dataBr(i.desconto_inicio)})` : '';
        return `${i.descricao}: desconto de ${String(pct).replace('.', ',')}% e não há desconto vigente para este produto hoje${quando}`;
      }).join('; '),
      { produtos: foraVigencia.map((i) => i.produto_id) }));
  }

  const bloqueios = lista.filter((o) => o.efeito === 'BLOQUEIO');
  const aprovacoes = lista.filter((o) => o.efeito === 'APROVACAO');
  return {
    ocorrencias: lista,
    situacao: bloqueios.length ? 'BLOQUEADO' : aprovacoes.length ? 'REQUER_APROVACAO' : 'APTO',
    regras_aprovacao: aprovacoes.map((o) => o.regra),
    avaliado_em: new Date().toISOString(),
  };
}
