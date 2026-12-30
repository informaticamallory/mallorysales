// Relatórios (Etapa 5): Pedidos, Clientes (por polo), Produtos e Metas.
//
// A tela (paginada no servidor) e a exportação (Excel/PDF) usam a MESMA função de consulta (consultar), com os mesmos
// filtros, permissões e critérios; a exportação traz o resultado completo autorizado (não só a página), até
// LIMITE_EXPORTACAO linhas. Totais são sempre do resultado completo. Linha de total idêntica na tela e nos arquivos
// (montada aqui e devolvida pronta em `linha_total`).
import { pode } from '../auth/permissoes.js';
import { getPool } from '../db/pool.js';
import { badRequest, HttpError } from '../utils/http.js';
import { agoraOperacao } from '../utils/datas.js';
import { DocumentoPdf } from '../utils/pdf.js';
import { gerarXlsx, TIPO_XLSX } from '../utils/xlsx.js';
import { arquivoResposta } from './anexoService.js';
import { SQL_COMPRA, SQL_DATA, STATUS_COMPRA } from './grupoService.js';
import {
  AVISO_DEVOLUCOES, condicoesPedidos, descreverFiltros, filtrosIgnorados, fromRealizado, JOIN_EXIBICAO_POLO, JOIN_EXIBICAO_PRODUTO,
  lerFiltros, linhaPolo, linhaProduto, MARGEM, numeros, ordemProdutos, ROTULO_SITUACAO, SQL_POLOS, SQL_PRODUTOS, SQL_VALOR_ITENS,
  VALOR_FATURADO,
} from './indicadoresService.js';
import { listarMetas } from './metaService.js';

const { round2, round3 } = numeros;
export const LIMITE_EXPORTACAO = 50000;
const POR_PAGINA_PADRAO = 50;
const POR_PAGINA_MAX = 200;
const texto = (v) => (v == null ? '' : String(v).trim());
const dataBr = (iso) => (iso ? `${String(iso).slice(8, 10)}/${String(iso).slice(5, 7)}/${String(iso).slice(0, 4)}` : '');
const moedaBr = (n) => Number(n ?? 0).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const numBr = (n) => Number(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const pctBr = (n) => (n == null ? '' : `${Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);

const STATUS_CONHECIDOS = ['RASCUNHO', 'AGUARDANDO_APROVACAO', 'REPROVADO', 'PENDENTE_TXT', 'TXT_GERADO', 'ENVIADO_SAP', 'IMPORTADO',
  'ERRO_SAP', 'CANCELADO', 'ORCAMENTO', 'ORCAMENTO_CONVERTIDO', 'ORCAMENTO_PERDIDO'];

const REGRA_REALIZADO = `Realizado = soma dos itens (quantidade; valor líquido de desconto, sem impostos) dos pedidos em ${STATUS_COMPRA.join(', ')} (orçamentos não contam), pela data do pedido. ${AVISO_DEVOLUCOES}`;

// ─── Definição de cada relatório ────────────────────────────────────────────
// colunas: chave, titulo, tipo (texto|inteiro|numero|moeda|percentual|data), largura (Excel), peso (PDF)

const RELATORIOS = {
  pedidos: {
    titulo: 'Relatório de pedidos',
    aba: 'Pedidos',
    ignorar: ['produto_id'],
    colunas: [
      { chave: 'numero', titulo: 'Nº', tipo: 'texto', largura: 14, peso: 1.1 },
      { chave: 'data', titulo: 'Data', tipo: 'data', largura: 11, peso: 0.9 },
      { chave: 'cliente', titulo: 'Cliente', tipo: 'texto', largura: 40, peso: 3.2 },
      { chave: 'grupo', titulo: 'Grupo', tipo: 'texto', largura: 22, peso: 1.6 },
      { chave: 'representante', titulo: 'Representante', tipo: 'texto', largura: 22, peso: 1.6 },
      { chave: 'situacao', titulo: 'Situação', tipo: 'texto', largura: 22, peso: 1.6 },
      { chave: 'conta', titulo: 'Conta no realizado', tipo: 'texto', largura: 10, peso: 0.9 },
      { chave: 'valor', titulo: 'Valor (R$)', tipo: 'moeda', largura: 16, peso: 1.2 },
    ],
    avisos: () => [REGRA_REALIZADO, 'O valor de cada documento é a soma dos itens. A coluna "Conta no realizado" diz se o documento entra nos totais de vendas e metas.', VALOR_FATURADO.motivo],
    async consultar(usuario, f, sp, { offset, limit }) {
      const pool = getPool();
      const c = condicoesPedidos(usuario, f, { incluirProduto: false });
      const where = [c.where];
      const params = [...c.params];
      const status = texto(sp?.get?.('status')).toUpperCase().split(',').map((s) => s.trim()).filter(Boolean);
      if (status.length) {
        const invalidos = status.filter((s) => !STATUS_CONHECIDOS.includes(s));
        if (invalidos.length) throw badRequest(`Situação desconhecida: ${invalidos.join(', ')}.`);
        where.push('p.status IN (?)'); params.push(status);
      }
      const tipo = texto(sp?.get?.('tipo')).toLowerCase();
      if (tipo === 'pedido') where.push('COALESCE(p.pedido_orcamento, 0) = 0');
      else if (tipo === 'orcamento') where.push('p.pedido_orcamento = 1');
      else if (tipo) throw badRequest('Tipo inválido (use pedido ou orcamento).');
      const from = `FROM pedidos p JOIN clientes c ON c.id = p.cliente_id LEFT JOIN grupos_clientes g ON g.id = c.grupo_id
        LEFT JOIN usuarios u ON u.id = p.vendedor_id WHERE ${where.join(' AND ')}`;
      const [[t]] = await pool.query(
        `SELECT COUNT(*) AS n, COALESCE(SUM(x.valor), 0) AS valor, COALESCE(SUM(x.conta), 0) AS n_conta,
                COALESCE(SUM(IF(x.conta = 1, x.valor, 0)), 0) AS valor_conta
           FROM (SELECT ${SQL_VALOR_ITENS} AS valor, IF(${SQL_COMPRA}, 1, 0) AS conta ${from}) x`, params);
      const total = Number(t.n);
      let linhas = [];
      if (total && limit > 0) {
        const [rows] = await pool.query(
          `SELECT p.id, p.numero_interno, p.numero_sap, ${SQL_DATA} AS data, c.razao_social, c.nome_fantasia, g.nome AS grupo, u.nome AS representante,
                  UPPER(p.status) AS status, p.pedido_orcamento, IF(${SQL_COMPRA}, 1, 0) AS conta, ${SQL_VALOR_ITENS} AS valor
             ${from} ORDER BY data DESC, p.id DESC LIMIT ? OFFSET ?`, [...params, limit, offset]);
        linhas = rows.map((r) => ({
          id: r.id,
          numero: r.numero_interno ? String(r.numero_interno) : `(id ${r.id})`,
          data: String(r.data).slice(0, 10),
          cliente: r.nome_fantasia && r.nome_fantasia !== r.razao_social ? `${r.razao_social} — ${r.nome_fantasia}` : (r.razao_social ?? r.nome_fantasia),
          grupo: r.grupo ?? 'Sem grupo',
          representante: r.representante ?? '',
          situacao: `${ROTULO_SITUACAO[r.status] ?? r.status}${Number(r.pedido_orcamento) && !String(r.status).startsWith('ORCAMENTO') ? ' (orçamento)' : ''}`,
          status: r.status,
          conta: Number(r.conta) ? 'S' : 'N',
          valor: round2(r.valor),
        }));
      }
      const totais = { registros: total, valor: round2(t.valor), documentos_que_contam: Number(t.n_conta), valor_que_conta: round2(t.valor_conta) };
      return {
        total, linhas, totais,
        linha_total: { numero: 'TOTAL', cliente: `${total} documento(s)`, conta: `${totais.documentos_que_contam} S`, valor: totais.valor },
        notas_totais: [`Entram no realizado: ${totais.documentos_que_contam} pedido(s), R$ ${moedaBr(totais.valor_que_conta)}.`],
      };
    },
  },

  clientes: {
    titulo: 'Relatório de clientes',
    aba: 'Clientes',
    ignorar: [],
    colunas: [
      { chave: 'grupo', titulo: 'Grupo', tipo: 'texto', largura: 24, peso: 1.8 },
      { chave: 'polo', titulo: 'Cliente', tipo: 'texto', largura: 34, peso: 2.6 },
      { chave: 'cnpj', titulo: 'CNPJ', tipo: 'texto', largura: 20, peso: 1.4 },
      { chave: 'cidade', titulo: 'Cidade/UF', tipo: 'texto', largura: 20, peso: 1.4 },
      { chave: 'representante', titulo: 'Representante', tipo: 'texto', largura: 22, peso: 1.6 },
      { chave: 'pedidos', titulo: 'Nº pedidos', tipo: 'inteiro', largura: 11, peso: 0.8 },
      { chave: 'quantidade', titulo: 'Quantidade', tipo: 'numero', largura: 13, peso: 1 },
      { chave: 'valor', titulo: 'Valor (R$)', tipo: 'moeda', largura: 16, peso: 1.2 },
    ],
    avisos: () => [REGRA_REALIZADO, 'Lista só os clientes com pedidos que contam no período.', VALOR_FATURADO.motivo, `Margem: indisponível — ${MARGEM.motivo}`],
    async consultar(usuario, f, _sp, { offset, limit }) {
      const pool = getPool();
      const base = fromRealizado(usuario, f, { joins: JOIN_EXIBICAO_POLO });
      const [[t]] = await pool.query(
        `SELECT COUNT(DISTINCT c.id) AS n, COUNT(DISTINCT p.id) AS pedidos, COALESCE(SUM(i.quantidade), 0) AS quantidade,
                COALESCE(SUM(i.valor_total), 0) AS valor ${base.sql}`, base.params);
      const total = Number(t.n);
      let linhas = [];
      if (total && limit > 0) {
        const [rows] = await pool.query(`${SQL_POLOS(base)} ORDER BY valor DESC, c.id LIMIT ? OFFSET ?`, [...base.params, limit, offset]);
        linhas = rows.map(linhaPolo).map((p) => ({ ...p, cidade: [p.cidade, p.uf].filter(Boolean).join('/'), cnpj: p.cnpj ?? '' }));
      }
      const totais = { registros: total, pedidos: Number(t.pedidos), quantidade: round3(t.quantidade), valor: round2(t.valor) };
      return { total, linhas, totais, linha_total: { grupo: 'TOTAL', polo: `${total} cliente(s)`, pedidos: totais.pedidos, quantidade: totais.quantidade, valor: totais.valor }, notas_totais: [] };
    },
  },

  produtos: {
    titulo: 'Relatório de produtos',
    aba: 'Produtos',
    ignorar: [],
    colunas: [
      { chave: 'codigo', titulo: 'Código', tipo: 'texto', largura: 14, peso: 1 },
      { chave: 'descricao', titulo: 'Descrição', tipo: 'texto', largura: 46, peso: 4 },
      { chave: 'quantidade', titulo: 'Quantidade', tipo: 'numero', largura: 14, peso: 1.1 },
      { chave: 'valor', titulo: 'Valor (R$)', tipo: 'moeda', largura: 16, peso: 1.3 },
      { chave: 'pedidos', titulo: 'Nº pedidos', tipo: 'inteiro', largura: 11, peso: 0.9 },
    ],
    avisos: () => [REGRA_REALIZADO, VALOR_FATURADO.motivo, `Margem: indisponível — ${MARGEM.motivo}`],
    async consultar(usuario, f, sp, { offset, limit }) {
      const pool = getPool();
      const ordem = ordemProdutos(sp);
      const base = fromRealizado(usuario, f, { joins: JOIN_EXIBICAO_PRODUTO });
      const [[t]] = await pool.query(
        `SELECT COUNT(DISTINCT i.produto_id) AS n, COUNT(DISTINCT p.id) AS pedidos, COALESCE(SUM(i.quantidade), 0) AS quantidade,
                COALESCE(SUM(i.valor_total), 0) AS valor ${base.sql}`, base.params);
      const total = Number(t.n);
      let linhas = [];
      if (total && limit > 0) {
        const [rows] = await pool.query(
          `${SQL_PRODUTOS(base)} ORDER BY ${ordem === 'valor' ? 'valor DESC, quantidade DESC' : 'quantidade DESC, valor DESC'}, i.produto_id LIMIT ? OFFSET ?`,
          [...base.params, limit, offset]);
        linhas = rows.map(linhaProduto).map((p) => ({ ...p, codigo: p.codigo ?? '' }));
      }
      const totais = { registros: total, pedidos: Number(t.pedidos), quantidade: round3(t.quantidade), valor: round2(t.valor) };
      return {
        total, linhas, totais,
        linha_total: { codigo: 'TOTAL', descricao: `${total} produto(s)`, quantidade: totais.quantidade, valor: totais.valor, pedidos: totais.pedidos },
        notas_totais: ['"Nº pedidos" do total = pedidos distintos (um pedido com vários produtos conta uma vez).'],
      };
    },
  },

  metas: {
    titulo: 'Relatório de metas',
    aba: 'Metas',
    ignorar: [],
    colunas: [
      { chave: 'nome', titulo: 'Nome da meta', tipo: 'texto', largura: 18, peso: 1.0 },
      { chave: 'tipo', titulo: 'Tipo', tipo: 'texto', largura: 14, peso: 0.9 },
      { chave: 'alvo', titulo: 'Alvo', tipo: 'texto', largura: 34, peso: 2.3 },
      { chave: 'representante', titulo: 'Representante', tipo: 'texto', largura: 20, peso: 1.4 },
      { chave: 'periodo', titulo: 'Período', tipo: 'texto', largura: 22, peso: 1.6 },
      { chave: 'meta_quantidade', titulo: 'Meta qtd.', tipo: 'numero', largura: 11, peso: 0.9 },
      { chave: 'realizado_quantidade', titulo: 'Realizado qtd.', tipo: 'numero', largura: 12, peso: 0.9 },
      { chave: 'saldo_quantidade', titulo: 'Saldo qtd.', tipo: 'numero', largura: 11, peso: 0.9 },
      { chave: 'atingido_quantidade', titulo: '% qtd.', tipo: 'percentual', largura: 8, peso: 0.6 },
      { chave: 'meta_valor', titulo: 'Meta valor (R$)', tipo: 'moeda', largura: 15, peso: 1.1 },
      { chave: 'realizado_valor', titulo: 'Realizado (R$)', tipo: 'moeda', largura: 15, peso: 1.1 },
      { chave: 'saldo_valor', titulo: 'Saldo (R$)', tipo: 'moeda', largura: 15, peso: 1.1 },
      { chave: 'atingido_valor', titulo: '% valor', tipo: 'percentual', largura: 8, peso: 0.6 },
      { chave: 'meta_margem', titulo: 'Meta margem %', tipo: 'percentual', largura: 10, peso: 0.7 },
      { chave: 'margem', titulo: 'Margem realizada', tipo: 'texto', largura: 14, peso: 1.0 },
    ],
    avisos: () => [
      'Realizado = itens dos pedidos que contam (não orçamento; aguardando envio, enviado ao SAP ou confirmado) com data do pedido dentro da vigência de cada meta. Meta de cliente: pedidos do cliente. Meta de cliente/produto: pedidos do cliente com o produto. Meta de produto: pedidos do representante com o produto. Uma venda conta em todas as metas cujo período a inclui.',
      'Saldo = meta − realizado. % = realizado / meta.',
      `Margem: indisponível — ${MARGEM.motivo}`,
      'Período do filtro: lista as metas cuja vigência intercepta o período.',
    ],
    async consultar(usuario, f, sp, { offset, limit }) {
      const r = await listarMetas(usuario, sp, { filtros: f });
      const total = r.metas.length;
      const linhas = r.metas.slice(offset, offset + Math.max(limit, 0)).map((m) => ({
        id: m.id,
        nome: m.nome ?? '',
        tipo: m.tipo === 'CLIENTE' ? 'Cliente' : m.tipo === 'CLIENTE_PRODUTO' ? 'Cliente/produto' : 'Produto',
        alvo: m.tipo === 'PRODUTO' ? m.produto : `${m.cliente}${m.grupo ? ` (${m.grupo})` : ''}${m.tipo === 'CLIENTE_PRODUTO' ? ` · ${m.produto}` : ''}`,
        representante: m.representante ?? '',
        periodo: `${dataBr(m.data_inicio)} a ${dataBr(m.data_fim)}`,
        meta_quantidade: m.meta.quantidade, realizado_quantidade: m.realizado.quantidade, saldo_quantidade: m.saldo.quantidade, atingido_quantidade: m.atingido_pct.quantidade,
        meta_valor: m.meta.valor, realizado_valor: m.realizado.valor, saldo_valor: m.saldo.valor, atingido_valor: m.atingido_pct.valor,
        meta_margem: m.meta.margem_pct,
        margem: 'Indisponível',
        ativo: m.ativo,
      }));
      const t = r.totais;
      return {
        total, linhas, totais: { registros: total, quantidade: t.quantidade, valor: t.valor, margem: t.margem },
        linha_total: {
          tipo: 'TOTAL', alvo: `${total} meta(s)`,
          meta_quantidade: t.quantidade.metas ? t.quantidade.meta : null, realizado_quantidade: t.quantidade.metas ? t.quantidade.realizado : null,
          saldo_quantidade: t.quantidade.metas ? t.quantidade.saldo : null, atingido_quantidade: t.quantidade.atingido_pct,
          meta_valor: t.valor.metas ? t.valor.meta : null, realizado_valor: t.valor.metas ? t.valor.realizado : null,
          saldo_valor: t.valor.metas ? t.valor.saldo : null, atingido_valor: t.valor.atingido_pct,
          margem: 'Indisponível',
        },
        notas_totais: ['Totais de quantidade somam só as metas com objetivo de quantidade; totais de valor, só as com objetivo de valor.'],
      };
    },
  },
};

export const TIPOS_RELATORIO = Object.keys(RELATORIOS);

function definicao(tipo) {
  const def = RELATORIOS[tipo];
  if (!def) throw badRequest('Relatório desconhecido.');
  return def;
}

function paginacao(sp) {
  const pagina = Number(texto(sp?.get?.('pagina')) || 1);
  const porPagina = Number(texto(sp?.get?.('por_pagina')) || POR_PAGINA_PADRAO);
  if (!Number.isInteger(pagina) || pagina < 1) throw badRequest('Página inválida.');
  if (!Number.isInteger(porPagina) || porPagina < 1 || porPagina > POR_PAGINA_MAX) throw badRequest(`Itens por página: de 1 a ${POR_PAGINA_MAX}.`);
  return { pagina, porPagina };
}

// Consulta única da tela e da exportação.
async function consultar(usuario, tipo, sp, { pagina, porPagina, exportacao = false }) {
  const def = definicao(tipo);
  const f = await lerFiltros(usuario, sp);
  const ignorados = filtrosIgnorados(f, def.ignorar);
  const offset = exportacao ? 0 : (pagina - 1) * porPagina;
  const limit = exportacao ? LIMITE_EXPORTACAO + 1 : porPagina;
  const r = await def.consultar(usuario, f, sp, { offset, limit });
  return { def, f, ignorados, ...r };
}

function cabecalho(usuario, def, f, ignorados) {
  const filtros = descreverFiltros(f, { ignorar: ignorados });
  const agora = agoraOperacao();
  return {
    titulo: `${def.titulo} — período ${dataBr(f.de)} a ${dataBr(f.ate)}`,
    filtros: `Filtros: ${filtros.length ? filtros.join('; ') : 'nenhum (todos os registros que você pode ver)'}`
      + (ignorados.length ? ` | Não se aplica a este relatório: ${ignorados.map((k) => ({ produto_id: 'produto', grupo_id: 'grupo', cliente_id: 'cliente', vendedor_id: 'representante' }[k])).join(', ')}` : ''),
    gerado: `Gerado por ${usuario.nome ?? usuario.login} (${usuario.perfilRotulo ?? usuario.perfil}) em ${dataBr(agora.slice(0, 10))} ${agora.slice(11, 16)}`,
  };
}

export async function relatorio(usuario, tipo, sp) {
  const { pagina, porPagina } = paginacao(sp);
  const r = await consultar(usuario, tipo, sp, { pagina, porPagina });
  return {
    relatorio: tipo,
    titulo: r.def.titulo,
    cabecalho: cabecalho(usuario, r.def, r.f, r.ignorados),
    colunas: r.def.colunas.map(({ chave, titulo, tipo: t }) => ({ chave, titulo, tipo: t })),
    linhas: r.linhas,
    total_registros: r.total,
    pagina,
    por_pagina: porPagina,
    paginas: Math.max(1, Math.ceil(r.total / porPagina)),
    totais: r.totais,
    linha_total: r.linha_total,
    notas_totais: r.notas_totais,
    avisos: r.def.avisos(),
    filtros: {
      de: r.f.de, ate: r.f.ate, cliente_id: r.f.clienteId, grupo_id: r.f.semGrupo ? 'sem' : r.f.grupoId, produto_id: r.f.produtoId,
      vendedor_id: r.f.vendedorId, nomes: r.f.nomes, ignorados: r.ignorados,
    },
    limite_exportacao: LIMITE_EXPORTACAO,
    valor_faturado: VALOR_FATURADO,
    margem: MARGEM,
  };
}

// ─── Exportação ─────────────────────────────────────────────────────────────

const valorCelula = (col, v) => {
  if (v == null || v === '') return null;
  if (['inteiro', 'numero', 'moeda', 'percentual'].includes(col.tipo)) return typeof v === 'number' ? v : v;
  return v;
};

function textoPdf(col, v) {
  if (v == null || v === '') return '';
  if (typeof v !== 'number') return col.tipo === 'data' ? dataBr(v) : String(v);
  if (col.tipo === 'moeda') return moedaBr(v);
  if (col.tipo === 'percentual') return pctBr(v);
  if (col.tipo === 'inteiro') return Number(v).toLocaleString('pt-BR');
  return numBr(v);
}

const larguraAprox = (s, tamanho, negrito) => String(s).length * tamanho * (negrito ? 0.56 : 0.52);

function gerarPdf(def, cab, linhas, linhaTotal, notas, avisos) {
  const paisagem = def.colunas.length > 6;
  const doc = new DocumentoPdf({ paisagem });
  const margem = 30;
  const util = doc.largura - margem * 2;
  const somaPesos = def.colunas.reduce((s, c) => s + c.peso, 0);
  const tamanho = def.colunas.length > 9 ? 6.5 : def.colunas.length > 6 ? 7.5 : 8.5;
  const alturaLinha = tamanho + 5;
  let x = margem;
  const cols = def.colunas.map((c) => {
    const w = (c.peso / somaPesos) * util;
    const out = { ...c, x, w, direita: ['inteiro', 'numero', 'moeda', 'percentual'].includes(c.tipo) };
    x += w;
    return out;
  });

  const escreverLinha = (valores, { negrito = false } = {}) => {
    for (const c of cols) {
      const bruto = textoPdf(c, valores[c.chave]);
      const t = DocumentoPdf.caber(bruto, c.w - 4, { tamanho, negrito });
      const px = c.direita ? c.x + c.w - 2 - larguraAprox(t, tamanho, negrito) : c.x + 2;
      if (t) doc.texto(Math.max(c.x + 1, px), doc.y, t, { tamanho, negrito });
    }
    doc.y -= alturaLinha;
  };
  const cabecalhoTabela = () => {
    doc.linha(margem, doc.y + tamanho + 3, margem + util, doc.y + tamanho + 3);
    escreverLinha(Object.fromEntries(cols.map((c) => [c.chave, c.titulo])), { negrito: true });
    doc.linha(margem, doc.y + alturaLinha - 2, margem + util, doc.y + alturaLinha - 2);
  };

  // Primeira página: cabeçalho completo.
  doc.texto(margem, doc.y, cab.titulo, { tamanho: 13, negrito: true });
  doc.y -= 16;
  doc.paragrafo(margem, cab.filtros, util, { tamanho: 8 });
  doc.paragrafo(margem, cab.gerado, util, { tamanho: 8 });
  doc.y -= 4;
  cabecalhoTabela();
  // Páginas seguintes: título curto + cabeçalho da tabela repetido.
  doc.aoNovaPagina = () => {
    doc.texto(margem, doc.y, `${cab.titulo} (continuação)`, { tamanho: 8, negrito: true });
    doc.y -= 14;
    cabecalhoTabela();
  };
  for (const l of linhas) {
    doc.garantir(alturaLinha);
    escreverLinha(l);
  }
  doc.garantir(alturaLinha * 2);
  doc.linha(margem, doc.y + alturaLinha - 2, margem + util, doc.y + alturaLinha - 2);
  escreverLinha(linhaTotal, { negrito: true });
  doc.aoNovaPagina = null;
  doc.y -= 6;
  for (const n of [...notas, ...avisos]) doc.paragrafo(margem, n, util, { tamanho: 7.5 });
  return doc.toBuffer();
}

function nomeArquivo(tipo, f, ext) {
  return `relatorio-${tipo}_${f.de}_a_${f.ate}.${ext}`;
}

export async function exportarRelatorio(usuario, tipo, formato, sp) {
  if (!['xlsx', 'pdf'].includes(formato)) throw badRequest('Formato inválido (use xlsx ou pdf).');
  if (!pode(usuario, 'exportar_relatorios')) throw new HttpError(403, 'Seu perfil de acesso não permite exportar relatórios.');
  const r = await consultar(usuario, tipo, sp, { exportacao: true });
  if (r.total === 0) {
    throw new HttpError(422, 'Nenhum registro para os filtros selecionados: não há o que exportar.', { codigo: 'RELATORIO_VAZIO' });
  }
  if (r.total > LIMITE_EXPORTACAO || r.linhas.length > LIMITE_EXPORTACAO) {
    throw new HttpError(422, `O relatório tem ${r.total.toLocaleString('pt-BR')} linhas; o limite de exportação é ${LIMITE_EXPORTACAO.toLocaleString('pt-BR')}. Refine os filtros (período, grupo, polo ou representante).`,
      { codigo: 'LIMITE_EXPORTACAO', total_registros: r.total, limite: LIMITE_EXPORTACAO });
  }
  const cab = cabecalho(usuario, r.def, r.f, r.ignorados);
  const avisos = r.def.avisos();
  if (formato === 'xlsx') {
    const conteudo = gerarXlsx({
      aba: r.def.aba,
      titulo: r.def.titulo,
      cabecalho: [cab.titulo, cab.filtros, cab.gerado],
      colunas: r.def.colunas.map((c) => ({ titulo: c.titulo, tipo: c.tipo, largura: c.largura })),
      linhas: r.linhas.map((l) => r.def.colunas.map((c) => valorCelula(c, l[c.chave]))),
      total: r.def.colunas.map((c) => valorCelula(c, r.linha_total[c.chave])),
      rodape: [...r.notas_totais, ...avisos],
    });
    return arquivoResposta(conteudo, TIPO_XLSX, nomeArquivo(tipo, r.f, 'xlsx'));
  }
  const conteudo = gerarPdf(r.def, cab, r.linhas, r.linha_total, r.notas_totais, avisos);
  return arquivoResposta(conteudo, 'application/pdf', nomeArquivo(tipo, r.f, 'pdf'));
}
