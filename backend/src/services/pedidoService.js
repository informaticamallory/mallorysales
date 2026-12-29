// Pedidos e orçamentos (Fases 0 e 2).
//
// Status do pedido:  RASCUNHO → (AGUARDANDO_APROVACAO ↔ REPROVADO) → PENDENTE_TXT ("aguardando envio")
//                    → TXT_GERADO ("enviado ao SAP") → IMPORTADO ("confirmado") ou ERRO_SAP ("rejeitado")
//                    CANCELADO a qualquer momento antes do envio.
// Status do orçamento: ORCAMENTO ("aguardando retorno do cliente") → ORCAMENTO_CONVERTIDO | ORCAMENTO_PERDIDO.
//
// Totais e preços são sempre calculados aqui; cabeçalho e itens são gravados na mesma transação.
// Itens guardam código, descrição e preços do momento da gravação (pedidos antigos não mudam).
import { pode } from '../auth/permissoes.js';
import { getPool } from '../db/pool.js';
import { hojeOperacao } from '../utils/datas.js';
import { ROTULO_STATUS } from './anexoService.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../utils/http.js';
import { clienteDaCarteira, exigirAprovador, filtroCarteiraClientes, filtroCarteiraPedidos, idsCarteira, noEscopo, pedidoDaCarteira } from './acesso.js';
import {
  listasComerciais, produtosDaTabela, rotuloVendedor, tabelaDoCliente, TIPOS_FRETE, vendedorDoPedido, tabelasDeBusca, dataDoPreco,
} from './comercialService.js';
import { avaliarRegras, hashComercial } from './regrasService.js';
import { configRepetir } from './condicaoService.js';
import { carregarAcompanhamento } from './sapAcompanhamento.js';
import { totaisComImpostos } from './impostosEstimados.js';

export const STATUS_EDITAVEIS = ['RASCUNHO', 'AGUARDANDO_APROVACAO', 'REPROVADO', 'PENDENTE_TXT', 'ERRO_SAP', 'ORCAMENTO'];
// Mantido por compatibilidade (Fase 0): status em que o pedido já saiu para o SAP ou foi encerrado.
export const STATUS_BLOQUEADOS = ['TXT_GERADO', 'ENVIADO_SAP', 'IMPORTADO', 'CANCELADO', 'ORCAMENTO_CONVERTIDO', 'ORCAMENTO_PERDIDO'];
export const STATUS_CANCELAVEIS = ['RASCUNHO', 'AGUARDANDO_APROVACAO', 'REPROVADO', 'PENDENTE_TXT', 'ERRO_SAP'];
const STATUS_REPETIVEIS = ['PENDENTE_TXT', 'TXT_GERADO', 'ENVIADO_SAP', 'IMPORTADO', 'ERRO_SAP', 'AGUARDANDO_APROVACAO'];

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const texto = (v) => (v == null ? '' : String(v).trim());
const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
const fmt = (n) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function dataOpcional(valor, campo) {
  const v = texto(valor);
  if (!v) return null;
  const data = v.slice(0, 10);
  if (!DATA_RE.test(data) || Number.isNaN(Date.parse(`${data}T00:00:00`))) throw badRequest(`${campo} inválida.`);
  return data;
}

function dataPedidoAgora() {
  return new Date().toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
}

function numeroItem(valor, campo, descricao) {
  const n = Number(valor);
  if (!Number.isFinite(n)) throw badRequest(`Valor inválido em ${campo.toLowerCase()} no item "${descricao}".`);
  return n;
}

const json = (v) => {
  if (v == null) return null;
  if (typeof v === 'string') { try { return JSON.parse(v); } catch { return null; } }
  return v;
};

export async function registrarEvento(conn, pedidoId, usuarioId, evento, { versao = null, de = null, para = null, detalhe = null } = {}) {
  await conn.query(
    'INSERT INTO pedido_eventos (pedido_id, usuario_id, evento, versao, status_anterior, status_novo, detalhe) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [pedidoId, usuarioId, evento, versao, de, para, detalhe ? String(detalhe).slice(0, 2000) : null],
  );
}

// ─── Leitura ───────────────────────────────────────────────────────────────

function normalizarPedido(row) {
  return {
    ...row,
    total: Number(row.valor_total ?? row.total ?? 0),
    valor_total: Number(row.valor_total ?? row.total ?? 0),
    pedido_orcamento: Boolean(row.pedido_orcamento),
    observacao: row.observacao ?? row.observacoes ?? null,
    observacoes: row.observacao ?? row.observacoes ?? null,
    created_at: row.created_at ?? row.criado_em,
    regras_resultado: json(row.regras_resultado),
    revalidacao: json(row.revalidacao),
  };
}

function normalizarItem(row) {
  return {
    ...row,
    quantidade: Number(row.quantidade),
    preco_tabela: Number(row.preco_tabela),
    preco_unitario: Number(row.preco_unitario),
    preco: Number(row.preco_unitario),
    desconto_pct: Number(row.desconto_pct),
    desconto_valor: Number(row.desconto_valor),
    valor_total: Number(row.valor_total),
    subtotal: Number(row.valor_total),
  };
}

const SQL_ULTIMO_ENVIO = `(SELECT e.status FROM pedido_envios e WHERE e.pedido_id = p.id ORDER BY e.tentativa DESC LIMIT 1)`;

// Carteira de Pedidos (Etapa 3): filtros por período, situação, tipo, cliente/polo, grupo, representante e busca.
// O escopo de carteira vale sempre: o Representante só vê os próprios; o Comercial, a equipe; o Admin, tudo.
// Filtrar por um representante fora do escopo responde 403 (não devolve lista vazia enganosa).
const STATUS_CONHECIDOS = ['RASCUNHO', 'AGUARDANDO_APROVACAO', 'REPROVADO', 'PENDENTE_TXT', 'TXT_GERADO', 'ENVIADO_SAP', 'IMPORTADO',
  'ERRO_SAP', 'CANCELADO', 'ORCAMENTO', 'ORCAMENTO_CONVERTIDO', 'ORCAMENTO_PERDIDO'];
const LIMITE_LISTA = 1000;

export async function listarPedidos(usuario, sp = null) {
  const get = (k) => texto(sp?.get?.(k));
  const cond = [];
  const params = [];
  const filtro = filtroCarteiraPedidos(usuario, 'p');
  if (filtro.sql) { cond.push(filtro.sql); params.push(...filtro.params); }
  const de = get('de') ? dataOpcional(get('de'), 'Data inicial') : null;
  const ate = get('ate') ? dataOpcional(get('ate'), 'Data final') : null;
  if (de && ate && de > ate) throw badRequest('A data inicial é maior que a final.');
  if (de) { cond.push('DATE(COALESCE(p.created_at, p.criado_em)) >= ?'); params.push(de); }
  if (ate) { cond.push('DATE(COALESCE(p.created_at, p.criado_em)) <= ?'); params.push(ate); }
  const status = get('status').toUpperCase().split(',').map((s) => s.trim()).filter(Boolean);
  if (status.length) {
    const invalidos = status.filter((s) => !STATUS_CONHECIDOS.includes(s));
    if (invalidos.length) throw badRequest(`Situação desconhecida: ${invalidos.join(', ')}.`);
    cond.push('p.status IN (?)'); params.push(status);
  }
  const tipo = get('tipo').toLowerCase();
  if (tipo === 'pedido') cond.push('p.pedido_orcamento = 0');
  else if (tipo === 'orcamento') cond.push('p.pedido_orcamento = 1');
  else if (tipo) throw badRequest('Tipo inválido (use pedido ou orcamento).');
  const numeroId = (k, rotulo) => {
    const v = get(k);
    if (!v) return null;
    const n = Number(v);
    if (!Number.isInteger(n) || n <= 0) throw badRequest(`${rotulo} inválido.`);
    return n;
  };
  const clienteId = numeroId('cliente_id', 'Cliente');
  if (clienteId) { cond.push('p.cliente_id = ?'); params.push(clienteId); }
  if (get('grupo_id') === 'sem') cond.push('c.grupo_id IS NULL');
  else {
    const grupoId = numeroId('grupo_id', 'Grupo');
    if (grupoId) { cond.push('c.grupo_id = ?'); params.push(grupoId); }
  }
  const vendedorId = numeroId('vendedor_id', 'Representante');
  if (vendedorId) {
    if (!noEscopo(usuario, vendedorId)) throw forbidden('Você não pode consultar pedidos deste representante.');
    cond.push('p.vendedor_id = ?'); params.push(vendedorId);
  }
  const busca = get('busca');
  if (busca) {
    cond.push('(p.numero_interno LIKE ? OR p.numero_sap LIKE ? OR p.referencia_sap LIKE ? OR c.razao_social LIKE ? OR c.nome_fantasia LIKE ? OR c.cnpj LIKE ? OR c.codigo_sap LIKE ?)');
    const like = `%${busca.replace(/[%_\\]/g, (m) => `\\${m}`)}%`;
    params.push(like, like, like, like, like, like, like);
  }
  const [rows] = await getPool().query(
    `SELECT p.*, c.razao_social AS cliente_nome, c.nome_fantasia AS cliente_fantasia, c.codigo_sap AS cliente_codigo_sap,
            c.cidade AS cliente_cidade, c.uf AS cliente_uf, c.grupo_id, g.nome AS grupo_nome, u.nome AS vendedor_nome,
            ${SQL_ULTIMO_ENVIO} AS envio_status
       FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
       LEFT JOIN grupos_clientes g ON g.id = c.grupo_id
       LEFT JOIN usuarios u ON u.id = p.vendedor_id
      ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''}
      ORDER BY COALESCE(p.created_at, p.criado_em) DESC, p.id DESC LIMIT ?`,
    [...params, LIMITE_LISTA + 1],
  );
  const pedidos = rows.slice(0, LIMITE_LISTA);
  // Valor com impostos estimado (mesma conta do painel do pedido), para a coluna da Carteira.
  const comImpostos = await totaisComImpostos(getPool(), pedidos);
  return { pedidos: pedidos.map((p) => ({ ...normalizarPedido(p), total_com_impostos: comImpostos.get(p.id) ?? null })), truncado: rows.length > LIMITE_LISTA };
}

// Opções dos filtros da Carteira de Pedidos, só com o que o usuário pode ver.
export async function filtrosPedidos(usuario) {
  const pool = getPool();
  const ids = usuario.visaoTotal ? null : idsCarteira(usuario);
  const [representantes] = await pool.query(
    `SELECT id, nome, codigo_representante_sap AS codigo FROM usuarios
      WHERE (perfil = 'VENDEDOR' OR id IN (SELECT DISTINCT vendedor_id FROM pedidos WHERE vendedor_id IS NOT NULL))
        ${ids ? 'AND id IN (?)' : ''} ORDER BY nome`, ids ? [ids] : []);
  const escopo = filtroCarteiraClientes(usuario, 'c');
  const [grupos] = await pool.query(
    `SELECT DISTINCT g.id, g.nome FROM grupos_clientes g JOIN clientes c ON c.grupo_id = g.id
      ${escopo.sql ? `WHERE ${escopo.sql}` : ''} ORDER BY g.nome`, escopo.params);
  // Filtro "Cliente": só os clientes que têm pedido (a carteira pode ter milhares de clientes).
  const [clientes] = await pool.query(
    `SELECT c.id, c.razao_social, c.nome, c.nome_fantasia, c.grupo_id FROM clientes c
      WHERE EXISTS (SELECT 1 FROM pedidos p WHERE p.cliente_id = c.id) ${escopo.sql ? `AND ${escopo.sql}` : ''}
      ORDER BY c.razao_social`, escopo.params);
  return {
    representantes,
    grupos,
    clientes,
    pode_filtrar_representante: pode(usuario, 'filtrar_representante'),
  };
}

export async function listarItensDaCarteira(usuario) {
  const filtro = filtroCarteiraPedidos(usuario, 'p');
  const [rows] = await getPool().query(
    `SELECT pi.* FROM pedido_itens pi JOIN pedidos p ON p.id = pi.pedido_id
      ${filtro.sql ? `WHERE ${filtro.sql}` : ''} ORDER BY pi.pedido_id, pi.id`,
    filtro.params,
  );
  return rows.map(normalizarItem);
}

function permissoes(usuario, pedido, ultimoEnvio) {
  const status = String(pedido.status).toUpperCase();
  const envioPendente = ['PREPARANDO', 'INCERTO'].includes(ultimoEnvio?.status);
  return {
    pode_editar: STATUS_EDITAVEIS.includes(status) && !envioPendente,
    pode_enviar: ['PENDENTE_TXT', 'ERRO_SAP'].includes(status) && !envioPendente,
    pode_cancelar: STATUS_CANCELAVEIS.includes(status) && !envioPendente,
    pode_converter: status === 'ORCAMENTO',
    // Só quando a última avaliação gravada exigia aprovação (com as regras em AVISO, Etapa 3, isso não acontece).
    pode_solicitar_aprovacao: ['PENDENTE_TXT', 'REPROVADO', 'ERRO_SAP'].includes(status) && !envioPendente
      && json(pedido.regras_resultado)?.situacao === 'REQUER_APROVACAO',
    pode_conferir_envio: Boolean(usuario.isAdmin) && envioPendente,
  };
}

export async function obterPedido(usuario, id, conn = getPool()) {
  const pedido = await pedidoDaCarteira(conn, usuario, id);
  const [itens] = await conn.query('SELECT * FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [pedido.id]);
  const [[cliente]] = await conn.query(
    `SELECT c.razao_social, c.nome_fantasia, c.codigo_sap, c.cnpj, c.cidade, c.uf, c.grupo_id, g.nome AS grupo_nome,
            c.email, c.email_xml, c.email_financeiro, c.email_agendamento, c.contato_nome
       FROM clientes c LEFT JOIN grupos_clientes g ON g.id = c.grupo_id WHERE c.id = ?`, [pedido.cliente_id]);
  const [[rep]] = await conn.query('SELECT nome, codigo_representante_sap FROM usuarios WHERE id = ?', [pedido.vendedor_id]);
  const [emails] = await conn.query(
    `SELECT e.id, e.tipo_documento, e.status_documento, e.versao, e.destinatarios, e.assunto, e.arquivo_nome, e.arquivo_bytes,
            e.situacao, e.erro, e.criado_em, e.concluido_em, u.nome AS usuario_nome
       FROM pedido_emails e LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.pedido_id = ? ORDER BY e.id DESC LIMIT 50`, [pedido.id]);
  const [eventos] = await conn.query(
    `SELECT e.id, e.evento, e.versao, e.status_anterior, e.status_novo, e.detalhe, e.criado_em, u.nome AS usuario_nome
       FROM pedido_eventos e LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.pedido_id = ? ORDER BY e.id DESC LIMIT 100`, [pedido.id]);
  const [aprovacoes] = await conn.query(
    `SELECT a.id, a.versao, a.status, a.regras, a.justificativa, a.solicitado_em, a.decidido_em, a.motivo,
            us.nome AS solicitado_por_nome, ud.nome AS decidido_por_nome
       FROM pedido_aprovacoes a JOIN usuarios us ON us.id = a.solicitado_por LEFT JOIN usuarios ud ON ud.id = a.decidido_por
      WHERE a.pedido_id = ? ORDER BY a.id DESC`, [pedido.id]);
  const [envios] = await conn.query(
    `SELECT e.id, e.referencia, e.tentativa, e.versao, e.arquivo, e.status, e.mensagem, e.criado_em, e.atualizado_em, u.nome AS usuario_nome
       FROM pedido_envios e LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.pedido_id = ? ORDER BY e.tentativa DESC`, [pedido.id]);
  const [[origem]] = pedido.orcamento_origem_id
    ? await conn.query('SELECT id, numero_interno FROM pedidos WHERE id = ?', [pedido.orcamento_origem_id]) : [[null]];
  return {
    ...normalizarPedido(pedido),
    cliente_nome: cliente?.razao_social,
    cliente,
    itens: itens.map(normalizarItem),
    eventos,
    aprovacoes: aprovacoes.map((a) => ({ ...a, regras: json(a.regras) })),
    envios,
    orcamento_origem: origem ?? null,
    acompanhamento_sap: await carregarAcompanhamento(conn, pedido.id),
    representante: rep ? { id: pedido.vendedor_id, nome: rep.nome, codigo: rep.codigo_representante_sap } : null,
    emails: emails.map((e) => ({ ...e, destinatarios: String(e.destinatarios ?? '').split(',').filter(Boolean) })),
    emails_cliente: emailsSugeridos(cliente),
    pode_enviar_email: !['RASCUNHO', 'CANCELADO'].includes(String(pedido.status).toUpperCase()),
    ...permissoes(usuario, pedido, envios[0]),
  };
}

// E-mails do cadastro do cliente sugeridos como destinatários do envio do documento (Etapa 3).
function emailsSugeridos(cliente) {
  const lista = [];
  for (const [campo, origem] of [['email', 'E-mail'], ['email_xml', 'E-mail XML/NF-e'], ['email_financeiro', 'Financeiro'], ['email_agendamento', 'Agendamento']]) {
    const e = texto(cliente?.[campo]).toLowerCase();
    if (e && /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(e) && !lista.some((x) => x.email === e)) lista.push({ email: e, origem });
  }
  return lista;
}

// ─── Montagem e validação ─────────────────────────────────────────────────

// Itens validados contra a tabela vigente do cliente. Preço abaixo do mínimo NÃO é erro aqui:
// vira a regra DESCONTO_ACIMA_MAXIMO (aprovação do gerente), avaliada em regrasService.
// tabelas: id ou lista em ordem de busca; dataPreco escolhe o preço com vigência (data de faturamento).
async function montarItens(conn, tabelas, itensEntrada, dataPreco, entregaPadrao = null) {
  if (!Array.isArray(itensEntrada)) throw badRequest('Informe os itens do pedido.');
  const catalogo = new Map((await produtosDaTabela(conn, tabelas, undefined, dataPreco)).map((p) => [Number(p.id), p]));
  const vistos = new Set();
  const itens = [];

  for (const entrada of itensEntrada) {
    const produtoId = Number(entrada?.produto_id);
    const produto = catalogo.get(produtoId);
    const nome = produto?.descricao ?? `produto ${entrada?.produto_id}`;
    const quantidade = numeroItem(entrada?.quantidade, 'Quantidade', nome);
    if (quantidade === 0) continue; // linha sem quantidade não entra no pedido (comportamento da tela)
    if (!produto) {
      const [[fora]] = Number.isInteger(produtoId) && produtoId > 0
        ? await conn.query('SELECT COALESCE(descricao, nome) AS descricao, codigo_sap FROM produtos WHERE id = ?', [produtoId])
        : [[null]];
      const rotuloFora = fora ? `produto "${[fora.codigo_sap, fora.descricao].filter(Boolean).join(' - ')}"` : nome;
      throw badRequest(`O ${rotuloFora} não tem preço na tabela do cliente ou está inativo.`);
    }
    if (vistos.has(produtoId)) throw badRequest(`O produto "${nome}" foi informado mais de uma vez.`);
    vistos.add(produtoId);
    if (quantidade < 0 || quantidade > 1e8) throw badRequest(`Quantidade inválida no item "${nome}".`);
    if (!Number.isInteger(quantidade)) throw badRequest(`Quantidade do item "${nome}" deve ser um número inteiro.`);

    const precoTabela = produto.preco_base;
    const precoUnitario = entrada?.preco_unitario == null || entrada.preco_unitario === ''
      ? precoTabela
      : round2(numeroItem(entrada.preco_unitario, 'Preço unitário', nome));
    if (precoUnitario <= 0) throw badRequest(`Preço unitário inválido no item "${nome}".`);
    if (precoUnitario > 1e9) throw badRequest(`Preço unitário inválido no item "${nome}".`);
    const descontoUnit = Math.max(0, precoTabela - precoUnitario);
    itens.push({
      produto_id: produtoId,
      descricao: produto.descricao,
      grupo: produto.grupo,
      codigo: produto.codigo_sap,
      quantidade,
      preco_tabela: precoTabela,
      preco_minimo: produto.preco_minimo,
      desconto_max_pct: produto.desconto_max_pct,
      desconto_vigente: produto.desconto_vigente, desconto_inicio: produto.desconto_inicio, desconto_fim: produto.desconto_fim,
      preco_unitario: precoUnitario,
      desconto_pct: precoTabela > 0 ? round2((descontoUnit / precoTabela) * 100) : 0,
      desconto_valor: round2(descontoUnit * quantidade),
      valor_total: round2(precoUnitario * quantidade),
      // Data de entrega do item: sem data própria, vale a do cabeçalho.
      data_entrega: dataOpcional(entrada?.data_entrega, `Data de entrega do item "${nome}"`) ?? entregaPadrao,
    });
  }

  if (itens.length === 0) throw badRequest('Selecione ao menos um produto com quantidade maior que zero.');
  return itens;
}

async function inserirItens(conn, pedidoId, itens) {
  for (const item of itens) {
    await conn.query(
      `INSERT INTO pedido_itens
        (pedido_id, produto_id, descricao, grupo, codigo, quantidade, preco_tabela, preco_unitario,
         desconto_pct, desconto_valor, valor_total, data_entrega)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [pedidoId, item.produto_id, item.descricao, item.grupo, item.codigo, item.quantidade, item.preco_tabela,
        item.preco_unitario, item.desconto_pct, item.desconto_valor, item.valor_total, item.data_entrega ?? null],
    );
  }
}

async function validarCabecalho(conn, usuario, body, cliente, { exigirNumero }) {
  const problemas = [];
  if (!cliente.ativo) problemas.push('Cliente inativo.');
  const { vendedor, problema: pv } = await vendedorDoPedido(conn, usuario, cliente);
  if (pv) problemas.push(pv);
  const { tabela, problema: pt } = await tabelaDoCliente(conn, cliente);
  if (pt) problemas.push(pt);
  if (problemas.length) throw badRequest(problemas.join(' '), { problemas });

  const numeroInterno = texto(body.numero_interno);
  if (exigirNumero && !numeroInterno) throw badRequest('Informe o número do pedido.');
  if (exigirNumero && !texto(body.data_entrega)) throw badRequest('Informe a data de entrega para confirmar o pedido.');
  // Vai ao SAP como número do pedido do cliente (VBKD-BSTKD, 35 caracteres).
  if (numeroInterno.length > 35) throw badRequest('Número do pedido aceita no máximo 35 caracteres (limite do SAP).');

  const listas = await listasComerciais(conn);
  const condicao = texto(body.condicao_pagamento);
  if (!listas.condicoesPagamento.some((c) => c.descricao === condicao)) {
    throw badRequest(condicao ? `Condição de pagamento "${condicao}" não está cadastrada ou está inativa.` : 'Informe a condição de pagamento.');
  }
  const tipoPedido = texto(body.tipo_pedido);
  if (!listas.tiposPedido.some((t) => t.descricao === tipoPedido)) {
    throw badRequest(tipoPedido ? `Tipo de pedido "${tipoPedido}" não está cadastrado ou está inativo.` : 'Informe o tipo do pedido.');
  }
  const tipoFrete = texto(body.tipo_frete).toUpperCase();
  if (!TIPOS_FRETE.includes(tipoFrete)) throw badRequest('Tipo de frete inválido (use CIF ou FOB).');

  return {
    cabecalho: {
      numero_interno: numeroInterno || null,
      cliente_id: cliente.id,
      vendedor_id: vendedor.id,
      codigo_representante_sap: vendedor.codigo_representante_sap,
      vendedor: rotuloVendedor(vendedor),
      tabela_preco_id: tabela.id,
      tabela_preco: tabela.nome,
      condicao_pagamento: condicao,
      tipo_pedido: tipoPedido,
      tipo_frete: tipoFrete,
      // Local do frete (Local do Incoterms no SAP, até 28 caracteres); a tela sugere Cidade/UF do cliente.
      local_frete: texto(body.local_frete).slice(0, 28) || null,
      data_faturamento: dataOpcional(body.data_faturamento, 'Data de faturamento'),
      data_entrega: dataOpcional(body.data_entrega, 'Data de entrega'),
      data_pedido_cliente: dataOpcional(body.data_pedido_cliente, 'Data do pedido do cliente'),
      validade_orcamento: dataOpcional(body.validade_orcamento, 'Validade do orçamento'),
      observacao: texto(body.observacao ?? body.observacoes) || null,
      observacao_interna: texto(body.observacao_interna).slice(0, 2000) || null,
      // Situação da negociação (só orçamento; opcional). Ausente no corpo = mantém a atual.
      etapa_orcamento: body.etapa_orcamento === undefined ? undefined : etapaOrcamento(body.etapa_orcamento),
    },
    tabela,
  };
}

// Monta e avalia sem gravar (usado na tela enquanto o representante edita e antes de gravar).
async function montarDocumento(conn, usuario, body, cliente, opcoes) {
  const { cabecalho, tabela } = await validarCabecalho(conn, usuario, body, cliente, opcoes);
  const busca = await tabelasDeBusca(conn, cliente);
  const itens = await montarItens(conn, busca.length ? busca : cabecalho.tabela_preco_id, body.itens, dataDoPreco(cabecalho.data_faturamento), cabecalho.data_entrega);
  const total = round2(itens.reduce((s, i) => s + i.valor_total, 0));
  const avaliacao = await avaliarRegras(conn, { cliente, tabela, itens, total });
  return { cabecalho, itens, total, avaliacao, hash: hashComercial(cabecalho, itens) };
}

// Dias desde a data do pedido de origem (validade do repetir pedido, Admin → Condições de pagamento).
function diasDesde(data, hoje) {
  const d = String(data ?? '').slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return 0;
  return Math.max(0, Math.round((Date.parse(`${hoje}T00:00:00Z`) - Date.parse(`${d}T00:00:00Z`)) / 86_400_000));
}

export async function avaliarPedido(usuario, body) {
  const conn = getPool();
  const cliente = await clienteDaCarteira(conn, usuario, body.cliente_id);
  try {
    const doc = await montarDocumento(conn, usuario, body, cliente, { exigirNumero: false });
    return { total: doc.total, avaliacao: doc.avaliacao, problemas: [] };
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 400) return { total: null, avaliacao: null, problemas: error.extra?.problemas ?? [error.message] };
    throw error;
  }
}

// ─── Gravação ──────────────────────────────────────────────────────────────

async function buscarPorChave(conn, chave) {
  const [[row]] = await conn.query('SELECT id, vendedor_id, user_id FROM pedidos WHERE chave_idempotencia = ? LIMIT 1', [chave]);
  return row ?? null;
}

async function respostaRepetida(usuario, existente) {
  if (Number(existente.user_id) !== Number(usuario.id)) throw conflict('Esta chave de envio já foi usada por outro usuário.');
  return { pedido: await obterPedido(usuario, existente.id), repetido: true };
}

function erroNumeroDuplicado(error) {
  return error?.code === 'ER_DUP_ENTRY' && String(error.sqlMessage ?? '').includes('uk_pedidos_cliente_numero');
}

function acaoDoBody(body, atual) {
  const acao = texto(body.acao).toLowerCase();
  if (acao) {
    if (!['rascunho', 'confirmar', 'orcamento'].includes(acao)) throw badRequest('Ação inválida (use rascunho, confirmar ou orcamento).');
    return acao;
  }
  if (atual) return atual.pedido_orcamento ? 'orcamento' : 'confirmar';
  return body.pedido_orcamento ? 'orcamento' : 'confirmar';
}

// Decide o status de destino de um pedido confirmado a partir da avaliação das regras.
function destinoConfirmacao(doc, atual, body) {
  if (doc.avaliacao.situacao === 'BLOQUEADO') {
    const bloqueios = doc.avaliacao.ocorrencias.filter((o) => o.efeito === 'BLOQUEIO');
    throw badRequest(`Corrija o pedido: ${bloqueios.map((o) => `${o.titulo} — ${o.mensagem}`).join(' | ')}`,
      { problemas: bloqueios.map((o) => o.mensagem), regras: doc.avaliacao.ocorrencias, codigo: 'BLOQUEADO' });
  }
  if (doc.avaliacao.situacao === 'APTO') return { status: 'PENDENTE_TXT', manterAprovacao: false, solicitar: false };
  // Requer aprovação: vale a aprovação anterior se a versão comercial não mudou e cobre as regras atuais.
  if (atual?.aprovacao_id && atual.aprovacao_hash === doc.hash && atual._regras_aprovadas
      && doc.avaliacao.regras_aprovacao.every((r) => atual._regras_aprovadas.includes(r))) {
    return { status: 'PENDENTE_TXT', manterAprovacao: true, solicitar: false };
  }
  if (body.solicitar_aprovacao) return { status: 'AGUARDANDO_APROVACAO', manterAprovacao: false, solicitar: true };
  const aprov = doc.avaliacao.ocorrencias.filter((o) => o.efeito === 'APROVACAO');
  throw conflict(`Este pedido precisa de aprovação do Comercial: ${aprov.map((o) => o.titulo).join('; ')}. Corrija ou solicite aprovação.`,
    { regras: doc.avaliacao.ocorrencias, codigo: 'REQUER_APROVACAO' });
}

async function abrirSolicitacao(conn, usuario, pedidoId, versao, doc, justificativa) {
  await conn.query("UPDATE pedido_aprovacoes SET status = 'SUBSTITUIDO' WHERE pedido_id = ? AND status = 'PENDENTE'", [pedidoId]);
  const [r] = await conn.query(
    'INSERT INTO pedido_aprovacoes (pedido_id, versao, hash_pedido, regras, solicitado_por, justificativa) VALUES (?, ?, ?, ?, ?, ?)',
    [pedidoId, versao, doc.hash, JSON.stringify(doc.avaliacao.ocorrencias.filter((o) => o.efeito === 'APROVACAO')),
      usuario.id, texto(justificativa).slice(0, 1000) || null]);
  await registrarEvento(conn, pedidoId, usuario.id, 'SOLICITOU_APROVACAO', {
    versao, detalhe: doc.avaliacao.ocorrencias.filter((o) => o.efeito === 'APROVACAO').map((o) => o.titulo).join('; '),
  });
  return r.insertId;
}

async function regrasAprovadas(conn, aprovacaoId) {
  if (!aprovacaoId) return null;
  const [[a]] = await conn.query("SELECT regras FROM pedido_aprovacoes WHERE id = ? AND status = 'APROVADO'", [aprovacaoId]);
  return a ? (json(a.regras) ?? []).map((o) => o.regra) : null;
}

// Usados pela sincronização de pedidos lançados offline (Etapa 4, offlineService).
export const CHAVE_RE = /^[A-Za-z0-9-]{8,64}$/;
export { buscarPorChave, respostaRepetida, montarDocumento };

const ORIGENS_CRIACAO = ['WEB', 'OFFLINE'];

// Cria o pedido (ou orçamento/rascunho) com cabeçalho e itens na mesma transação.
// chave_idempotencia (gerada pela tela ao abrir o formulário) faz o reenvio devolver o mesmo pedido.
// opcoes (uso interno, nunca vindas do navegador): origem ('WEB' | 'OFFLINE') e detalheCriacao (texto do evento CRIADO).
export async function criarPedido(usuario, body, { origem = 'WEB', detalheCriacao = null } = {}) {
  if (!ORIGENS_CRIACAO.includes(origem)) throw new Error(`Origem de pedido inválida: ${origem}`);
  const chave = texto(body.chave_idempotencia) || null;
  if (chave && !CHAVE_RE.test(chave)) throw badRequest('Chave de envio inválida.');
  if (chave) {
    const existente = await buscarPorChave(getPool(), chave);
    if (existente) return respostaRepetida(usuario, existente);
  }
  const acao = acaoDoBody(body, null);

  const conn = await getPool().getConnection();
  let pedidoId;
  let avaliacao;
  try {
    await conn.beginTransaction();
    const cliente = await clienteDaCarteira(conn, usuario, body.cliente_id);
    const doc = await montarDocumento(conn, usuario, body, cliente, { exigirNumero: acao === 'confirmar' });
    avaliacao = doc.avaliacao;
    const destino = acao === 'confirmar' ? destinoConfirmacao(doc, null, body)
      : { status: acao === 'orcamento' ? 'ORCAMENTO' : 'RASCUNHO', solicitar: false };
    const c = doc.cabecalho;
    const [result] = await conn.query(
      `INSERT INTO pedidos
        (numero_interno, cliente_id, vendedor_id, codigo_representante_sap, tabela_preco_id, status, origem,
         condicao_pagamento, data_entrega, observacao, observacoes, valor_total, total, user_id, data_pedido,
         data_faturamento, vendedor, tipo_pedido, tipo_frete, tabela_preco, pedido_orcamento, chave_idempotencia,
         validade_orcamento, regras_resultado, observacao_interna, etapa_orcamento, data_pedido_cliente, local_frete, versao)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
      [c.numero_interno, c.cliente_id, c.vendedor_id, c.codigo_representante_sap, c.tabela_preco_id, destino.status, origem,
        c.condicao_pagamento, c.data_entrega, c.observacao, c.observacao, doc.total, doc.total, usuario.id, dataPedidoAgora(),
        c.data_faturamento, c.vendedor, c.tipo_pedido, c.tipo_frete, c.tabela_preco, acao === 'orcamento' ? 1 : 0, chave,
        acao === 'orcamento' ? c.validade_orcamento : null, JSON.stringify(doc.avaliacao), c.observacao_interna,
        acao === 'orcamento' && destino.status === 'ORCAMENTO' ? c.etapa_orcamento ?? null : null, c.data_pedido_cliente, c.local_frete],
    );
    pedidoId = result.insertId;
    await inserirItens(conn, pedidoId, doc.itens);
    await registrarEvento(conn, pedidoId, usuario.id, acao === 'orcamento' ? 'ORCAMENTO_CRIADO' : 'CRIADO', { versao: 1, para: destino.status, detalhe: detalheCriacao });
    if (destino.solicitar) await abrirSolicitacao(conn, usuario, pedidoId, 1, doc, body.justificativa);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    if (chave && error?.code === 'ER_DUP_ENTRY') {
      // Outro envio com a mesma chave terminou primeiro: devolve aquele pedido.
      const existente = await buscarPorChave(getPool(), chave);
      if (existente) return respostaRepetida(usuario, existente);
    }
    if (erroNumeroDuplicado(error)) throw conflict('Este número de pedido já foi usado para este cliente.');
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, pedidoId), repetido: false, avaliacao };
}

async function envioPendente(conn, pedidoId) {
  const [[e]] = await conn.query('SELECT status FROM pedido_envios WHERE pedido_id = ? ORDER BY tentativa DESC LIMIT 1', [pedidoId]);
  return e && ['PREPARANDO', 'INCERTO'].includes(e.status);
}

// Atualiza cabeçalho e substitui os itens na mesma transação; reavalia as regras.
export async function atualizarPedido(usuario, id, body) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const atual = await pedidoDaCarteira(conn, usuario, id, { paraAtualizar: true });
    const status = String(atual.status).toUpperCase();
    if (!STATUS_EDITAVEIS.includes(status)) {
      throw forbidden(['TXT_GERADO', 'ENVIADO_SAP', 'IMPORTADO'].includes(status)
        ? 'Este pedido já foi enviado ao SAP e não pode mais ser editado.'
        : 'Este pedido não pode mais ser editado.');
    }
    if (await envioPendente(conn, atual.id)) throw conflict('Há um envio ao SAP com resultado incerto. O administrador precisa conferir antes de alterar o pedido.');
    const acao = acaoDoBody(body, atual);
    if (atual.pedido_orcamento && acao !== 'orcamento') throw badRequest('Para virar pedido, use "Converter em pedido".');
    if (!atual.pedido_orcamento && acao === 'orcamento') throw badRequest('Um pedido não pode voltar a ser orçamento.');
    if (Number(body.cliente_id ?? atual.cliente_id) !== Number(atual.cliente_id)) throw badRequest('O cliente do pedido não pode ser trocado. Crie um novo pedido.');

    const cliente = await clienteDaCarteira(conn, usuario, atual.cliente_id);
    const doc = await montarDocumento(conn, usuario, body, cliente, { exigirNumero: acao === 'confirmar' });
    atual._regras_aprovadas = await regrasAprovadas(conn, atual.aprovacao_id);
    const destino = acao === 'confirmar' ? destinoConfirmacao(doc, atual, body)
      : { status: acao === 'orcamento' ? 'ORCAMENTO' : 'RASCUNHO', manterAprovacao: false, solicitar: false };
    const versao = Number(atual.versao ?? 1) + 1;
    const c = doc.cabecalho;
    const manter = destino.manterAprovacao;

    await conn.query(
      `UPDATE pedidos SET numero_interno = ?, vendedor_id = ?, codigo_representante_sap = ?,
              tabela_preco_id = ?, condicao_pagamento = ?, data_entrega = ?, observacao = ?, observacoes = ?,
              valor_total = ?, total = ?, data_faturamento = ?, vendedor = ?, tipo_pedido = ?, tipo_frete = ?,
              tabela_preco = ?, validade_orcamento = ?, status = ?, versao = ?, regras_resultado = ?,
              observacao_interna = ?, data_pedido_cliente = ?, local_frete = ?,
              revalidacao = IF(? = 'RASCUNHO', revalidacao, NULL),
              aprovacao_id = IF(?, aprovacao_id, NULL), aprovacao_hash = IF(?, aprovacao_hash, NULL),
              erro_mensagem = IF(? = 'ERRO_SAP', erro_mensagem, NULL)
        WHERE id = ?`,
      [c.numero_interno, c.vendedor_id, c.codigo_representante_sap, c.tabela_preco_id, c.condicao_pagamento, c.data_entrega,
        c.observacao, c.observacao, doc.total, doc.total, c.data_faturamento, c.vendedor, c.tipo_pedido, c.tipo_frete,
        c.tabela_preco, atual.pedido_orcamento ? c.validade_orcamento : null, destino.status, versao, JSON.stringify(doc.avaliacao),
        c.observacao_interna, c.data_pedido_cliente, c.local_frete,
        destino.status, manter, manter, destino.status, atual.id],
    );
    await conn.query('DELETE FROM pedido_itens WHERE pedido_id = ?', [atual.id]);
    await inserirItens(conn, atual.id, doc.itens);
    if (atual.pedido_orcamento && destino.status === 'ORCAMENTO' && c.etapa_orcamento !== undefined && (atual.etapa_orcamento ?? null) !== c.etapa_orcamento) {
      await conn.query('UPDATE pedidos SET etapa_orcamento = ? WHERE id = ?', [c.etapa_orcamento, atual.id]);
      await registrarEvento(conn, atual.id, usuario.id, 'ETAPA_ORCAMENTO', {
        detalhe: `${ROTULO_ETAPA[atual.etapa_orcamento] ?? 'Em aberto'} → ${ROTULO_ETAPA[c.etapa_orcamento] ?? 'Em aberto'}`,
      });
    }
    if (!destino.solicitar && status === 'AGUARDANDO_APROVACAO') {
      await conn.query("UPDATE pedido_aprovacoes SET status = 'SUBSTITUIDO' WHERE pedido_id = ? AND status = 'PENDENTE'", [atual.id]);
    }
    const mudouComercial = atual.aprovacao_hash && atual.aprovacao_hash !== doc.hash;
    await registrarEvento(conn, atual.id, usuario.id, 'ALTERADO', {
      versao, de: status, para: destino.status,
      detalhe: mudouComercial ? 'Alteração em itens, preços ou condições depois da aprovação: regras reavaliadas.' : null,
    });
    if (destino.solicitar) await abrirSolicitacao(conn, usuario, atual.id, versao, doc, body.justificativa);
    await conn.commit();
    return { pedido: await obterPedido(usuario, atual.id), avaliacao: doc.avaliacao };
  } catch (error) {
    await conn.rollback();
    if (erroNumeroDuplicado(error)) throw conflict('Este número de pedido já foi usado para este cliente.');
    throw error;
  } finally {
    conn.release();
  }
}

// Reavalia um pedido já gravado com os dados atuais (estoque, crédito, tabela...).
export async function avaliarPedidoGravado(conn, pedido) {
  const [[cliente]] = await conn.query('SELECT * FROM clientes WHERE id = ?', [pedido.cliente_id]);
  const [[tabela]] = await conn.query('SELECT * FROM tabelas_preco WHERE id = ?', [pedido.tabela_preco_id]);
  const [itensRows] = await conn.query('SELECT * FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [pedido.id]);
  const busca = cliente ? await tabelasDeBusca(conn, cliente) : [];
  const catalogo = new Map((tabela ? await produtosDaTabela(conn, busca.length ? busca : tabela.id, undefined, dataDoPreco(pedido.data_faturamento)) : []).map((p) => [Number(p.id), p]));
  const itens = itensRows.map((i) => {
    const atual = catalogo.get(Number(i.produto_id));
    return {
      ...normalizarItem(i),
      // sem preço vigente para o item: o mínimo do momento da gravação continua valendo para a regra de desconto
      preco_minimo: atual ? atual.preco_minimo : Number(i.preco_tabela) * (1 - Number(i.desconto_pct) / 100),
      desconto_max_pct: atual ? atual.desconto_max_pct : Number(i.desconto_pct),
      // sem preço vigente para o item: não há como conferir a vigência agora; vale o que foi gravado
      desconto_vigente: atual ? atual.desconto_vigente : true, desconto_inicio: atual?.desconto_inicio ?? null, desconto_fim: atual?.desconto_fim ?? null,
    };
  });
  const total = round2(itens.reduce((s, i) => s + i.valor_total, 0));
  const avaliacao = await avaliarRegras(conn, { cliente, tabela, itens, total });
  return { avaliacao, hash: hashComercial(pedido, itens), itens, cliente, tabela, foraDaTabela: itensRows.filter((i) => !catalogo.has(Number(i.produto_id))) };
}

// Pede aprovação para um pedido gravado sem editá-lo (ex.: dados de estoque/crédito mudaram depois de confirmado).
export async function solicitarAprovacao(usuario, id, body) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const pedido = await pedidoDaCarteira(conn, usuario, id, { paraAtualizar: true });
    if (!['PENDENTE_TXT', 'REPROVADO', 'ERRO_SAP'].includes(pedido.status)) throw conflict(`Não é possível solicitar aprovação com o pedido na situação "${ROTULO_STATUS[pedido.status] ?? pedido.status}".`);
    if (await envioPendente(conn, pedido.id)) throw conflict('Há um envio ao SAP com resultado incerto. Aguarde a conferência.');
    const doc = await avaliarPedidoGravado(conn, pedido);
    if (doc.avaliacao.situacao === 'BLOQUEADO') {
      throw badRequest('O pedido tem regras de bloqueio: corrija antes de pedir aprovação.', { regras: doc.avaliacao.ocorrencias });
    }
    if (doc.avaliacao.situacao === 'APTO') throw conflict('Este pedido não precisa de aprovação.');
    const versao = Number(pedido.versao ?? 1) + 1;
    await conn.query("UPDATE pedidos SET status = 'AGUARDANDO_APROVACAO', versao = ?, regras_resultado = ?, aprovacao_id = NULL, aprovacao_hash = NULL WHERE id = ?",
      [versao, JSON.stringify(doc.avaliacao), pedido.id]);
    await abrirSolicitacao(conn, usuario, pedido.id, versao, doc, body?.justificativa);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, id) };
}

// ─── Aprovação do gerente ──────────────────────────────────────────────────

export async function filaAprovacoes(usuario, searchParams) {
  exigirAprovador(usuario);
  const situacao = String(searchParams.get('situacao') ?? 'pendentes');
  const pendentes = situacao !== 'decididas';
  const condicoes = [pendentes ? "a.status = 'PENDENTE'" : "a.status IN ('APROVADO','REPROVADO')"];
  const params = [];
  if (!usuario.visaoTotal) {
    // gerente: só pedidos da equipe (representantes vinculados a ele)
    condicoes.push('p.vendedor_id IN (?)');
    params.push(idsCarteira(usuario).filter((x) => x !== usuario.id).concat(-1));
  }
  const [rows] = await getPool().query(
    `SELECT a.id AS aprovacao_id, a.versao, a.status AS aprovacao_status, a.regras, a.justificativa, a.solicitado_em,
            a.decidido_em, a.motivo, a.solicitado_por, us.nome AS solicitado_por_nome, ud.nome AS decidido_por_nome,
            p.id, p.numero_interno, p.status, p.valor_total, p.condicao_pagamento, p.versao AS versao_atual, p.vendedor_id,
            p.vendedor, c.razao_social AS cliente_nome, c.codigo_sap AS cliente_codigo,
            (SELECT COUNT(*) FROM pedido_itens i WHERE i.pedido_id = p.id) AS qtd_itens
       FROM pedido_aprovacoes a
       JOIN pedidos p ON p.id = a.pedido_id
       JOIN clientes c ON c.id = p.cliente_id
       JOIN usuarios us ON us.id = a.solicitado_por
       LEFT JOIN usuarios ud ON ud.id = a.decidido_por
      WHERE ${condicoes.join(' AND ')}
      ORDER BY ${pendentes ? 'a.solicitado_em' : 'a.decidido_em DESC'} LIMIT 300`, params);
  // Etapa 3: com todas as regras em AVISO a aprovação fica fora de uso; o menu só mostra "Aprovações" se houver
  // regra exigindo aprovação ou pedido ainda aguardando decisão. DESCONTO_FORA_VIGENCIA (migração 018) nasce
  // em APROVACAO, mas só pede o menu quando houver pedido aguardando.
  const [[uso]] = await getPool().query("SELECT COUNT(*) AS n FROM regras_comerciais WHERE efeito = 'APROVACAO' AND codigo <> 'DESCONTO_FORA_VIGENCIA'");
  return {
    situacao: pendentes ? 'pendentes' : 'decididas',
    em_uso: Number(uso?.n ?? 0) > 0 || (pendentes && rows.length > 0),
    aprovacoes: rows.map((r) => ({
      ...r,
      valor_total: Number(r.valor_total),
      regras: json(r.regras) ?? [],
      pode_decidir: pendentes && r.status === 'AGUARDANDO_APROVACAO' && Number(r.versao) === Number(r.versao_atual)
        && Number(r.solicitado_por) !== Number(usuario.id) && Number(r.vendedor_id) !== Number(usuario.id),
    })),
  };
}

export async function decidirAprovacao(usuario, pedidoId, body) {
  exigirAprovador(usuario);
  const decisao = texto(body.decisao).toUpperCase();
  if (!['APROVAR', 'REPROVAR'].includes(decisao)) throw badRequest('Decisão inválida (use APROVAR ou REPROVAR).');
  const motivo = texto(body.motivo).slice(0, 1000);
  if (decisao === 'REPROVAR' && motivo.length < 3) throw badRequest('Informe o motivo da reprovação.');
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const pedido = await pedidoDaCarteira(conn, usuario, pedidoId, { paraAtualizar: true });
    if (!usuario.visaoTotal && Number(pedido.vendedor_id) === Number(usuario.id)) {
      throw forbidden('Pedidos da sua própria carteira precisam ser aprovados por outro usuário Comercial ou pelo Admin.');
    }
    if (pedido.status !== 'AGUARDANDO_APROVACAO') throw conflict('Este pedido não está aguardando aprovação.');
    const [[pedidoAprov]] = await conn.query("SELECT * FROM pedido_aprovacoes WHERE pedido_id = ? AND status = 'PENDENTE' ORDER BY id DESC LIMIT 1 FOR UPDATE", [pedido.id]);
    if (!pedidoAprov) throw conflict('Não há solicitação de aprovação pendente para este pedido.');
    if (Number(body.versao) !== Number(pedido.versao) || Number(pedidoAprov.versao) !== Number(pedido.versao)) {
      throw conflict('O pedido foi alterado depois que você abriu a análise. Atualize a tela e analise a versão atual.');
    }
    if (Number(pedidoAprov.solicitado_por) === Number(usuario.id)) throw forbidden('Quem solicitou a aprovação não pode aprová-la.');

    const doc = await avaliarPedidoGravado(conn, pedido);
    if (decisao === 'APROVAR') {
      if (doc.avaliacao.situacao === 'BLOQUEADO') throw conflict('O pedido tem regra de bloqueio e não pode ser aprovado.', { regras: doc.avaliacao.ocorrencias });
      // A aprovação cobre as regras da solicitação e as que valem agora (o gerente vê a avaliação atual).
      const cobertas = new Map([...(json(pedidoAprov.regras) ?? []), ...doc.avaliacao.ocorrencias.filter((o) => o.efeito === 'APROVACAO')].map((o) => [o.regra, o]));
      await conn.query("UPDATE pedido_aprovacoes SET status = 'APROVADO', decidido_por = ?, decidido_em = NOW(), motivo = ?, regras = ? WHERE id = ?",
        [usuario.id, motivo || null, JSON.stringify([...cobertas.values()]), pedidoAprov.id]);
      await conn.query("UPDATE pedidos SET status = 'PENDENTE_TXT', aprovacao_id = ?, aprovacao_hash = ?, regras_resultado = ? WHERE id = ?",
        [pedidoAprov.id, doc.hash, JSON.stringify(doc.avaliacao), pedido.id]);
      await registrarEvento(conn, pedido.id, usuario.id, 'APROVADO', { versao: pedido.versao, de: pedido.status, para: 'PENDENTE_TXT', detalhe: motivo || null });
    } else {
      await conn.query("UPDATE pedido_aprovacoes SET status = 'REPROVADO', decidido_por = ?, decidido_em = NOW(), motivo = ? WHERE id = ?",
        [usuario.id, motivo, pedidoAprov.id]);
      await conn.query("UPDATE pedidos SET status = 'REPROVADO', aprovacao_id = NULL, aprovacao_hash = NULL WHERE id = ?", [pedido.id]);
      await registrarEvento(conn, pedido.id, usuario.id, 'REPROVADO', { versao: pedido.versao, de: pedido.status, para: 'REPROVADO', detalhe: motivo });
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, pedidoId) };
}

// ─── Conversão de orçamento e repetição de pedido ──────────────────────────

// Copia um pedido/orçamento para um RASCUNHO novo, revalidando contra os dados vigentes.
// Preço praticado é mantido (limitado ao preço de tabela atual); mudanças ficam em "revalidacao"
// para o representante revisar antes de confirmar. A origem não é alterada.
async function copiarParaRascunho(conn, usuario, origem, { tipo, chave }) {
  const cliente = await clienteDaCarteira(conn, usuario, origem.cliente_id);
  const problemas = [];
  if (!cliente.ativo) problemas.push('Cliente inativo.');
  const { vendedor, problema: pv } = await vendedorDoPedido(conn, usuario, cliente);
  if (pv) problemas.push(pv);
  const { tabela, problema: pt } = await tabelaDoCliente(conn, cliente);
  if (pt) problemas.push(pt);
  if (problemas.length) throw badRequest(problemas.join(' '), { problemas });

  // Repetição: só até a validade do Admin (preço, desconto e condição de pagamento). Depois dela, pedido novo.
  const repetindo = tipo === 'REPETICAO';
  if (repetindo) {
    const { repetir_validade_dias: validade } = await configRepetir(conn);
    const dias = diasDesde(origem.created_at ?? origem.criado_em, hojeOperacao());
    if (dias > validade) throw conflict(`Este pedido é de ${dias} dias atrás e só é possível repetir pedidos de até ${validade} dias. Lance um pedido novo.`);
  }

  const busca = await tabelasDeBusca(conn, cliente);
  const catalogo = new Map((await produtosDaTabela(conn, busca.length ? busca : tabela.id)).map((p) => [Number(p.id), p]));
  const [itensOrigem] = await conn.query('SELECT * FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [origem.id]);
  const alteracoes = [];
  const removidos = [];
  if (Number(origem.tabela_preco_id) !== Number(tabela.id)) {
    alteracoes.push({ tipo: 'TABELA', mensagem: `Tabela de preço do cliente mudou: "${origem.tabela_preco ?? origem.tabela_preco_id}" → "${tabela.nome}".` });
  }
  const itens = [];
  for (const io of itensOrigem) {
    const p = catalogo.get(Number(io.produto_id));
    if (!p) {
      removidos.push({ produto_id: io.produto_id, descricao: io.descricao, codigo: io.codigo, mensagem: 'Indisponível: sem preço ativo na tabela atual do cliente.' });
      continue;
    }
    const precoAnterior = Number(io.preco_unitario);
    // Repetição: preço sempre da tabela atual, com o mesmo % de desconto do pedido de origem.
    // Orçamento convertido: mantém o preço praticado, limitado ao preço de tabela atual.
    const precoUnit = repetindo
      ? round2(p.preco_base * (1 - Math.min(100, Math.max(0, Number(io.desconto_pct) || 0)) / 100))
      : round2(Math.min(precoAnterior, p.preco_base));
    if (Number(io.preco_tabela) !== p.preco_base) {
      alteracoes.push({ tipo: 'PRECO', produto_id: p.id, descricao: p.descricao, anterior: Number(io.preco_tabela), atual: p.preco_base,
        mensagem: `${p.descricao}: preço de tabela ${fmt(io.preco_tabela)} → ${fmt(p.preco_base)}.` });
    }
    if (precoUnit !== precoAnterior) {
      alteracoes.push({ tipo: 'PRECO_PRATICADO', produto_id: p.id, descricao: p.descricao, anterior: precoAnterior, atual: precoUnit,
        mensagem: repetindo
          ? `${p.descricao}: preço ${fmt(precoAnterior)} → ${fmt(precoUnit)} (tabela atual${Number(io.desconto_pct) > 0 ? ` com o mesmo desconto de ${String(Number(io.desconto_pct)).replace('.', ',')}%` : ''}).`
          : `${p.descricao}: preço praticado ajustado de ${fmt(precoAnterior)} para o preço de tabela ${fmt(precoUnit)}.` });
    }
    if (precoUnit < p.preco_base && !p.desconto_vigente) {
      alteracoes.push({ tipo: 'DESCONTO_FORA_VIGENCIA', produto_id: p.id, descricao: p.descricao,
        mensagem: `${p.descricao}: não há desconto vigente hoje para este produto. Com desconto, o pedido precisa de aprovação do gerente; sem desconto, use o preço de tabela ${fmt(p.preco_base)}.` });
    } else if (precoUnit < p.preco_minimo) {
      alteracoes.push({ tipo: 'DESCONTO', produto_id: p.id, descricao: p.descricao,
        mensagem: `${p.descricao}: ${fmt(precoUnit)} ficou abaixo do mínimo atual ${fmt(p.preco_minimo)} (confira o preço).` });
    }
    const descontoUnit = Math.max(0, p.preco_base - precoUnit);
    itens.push({
      produto_id: p.id, descricao: p.descricao, grupo: p.grupo, codigo: p.codigo_sap, quantidade: Number(io.quantidade),
      preco_tabela: p.preco_base, preco_minimo: p.preco_minimo, desconto_max_pct: p.desconto_max_pct, preco_unitario: precoUnit,
      desconto_vigente: p.desconto_vigente, desconto_inicio: p.desconto_inicio, desconto_fim: p.desconto_fim,
      desconto_pct: p.preco_base > 0 ? round2((descontoUnit / p.preco_base) * 100) : 0,
      desconto_valor: round2(descontoUnit * Number(io.quantidade)), valor_total: round2(precoUnit * Number(io.quantidade)),
    });
  }
  if (!itens.length) throw badRequest('Nenhum item do pedido de origem está disponível na tabela atual do cliente.', { removidos });

  const listas = await listasComerciais(conn);
  let condicao = origem.condicao_pagamento;
  if (!listas.condicoesPagamento.some((c) => c.descricao === condicao)) {
    const nova = listas.condicoesPagamento.find((c) => c.descricao === cliente.condicao_pagamento)?.descricao ?? listas.condicoesPagamento[0]?.descricao ?? null;
    alteracoes.push({ tipo: 'CONDICAO', mensagem: `A condição "${condicao ?? '—'}" deixou de valer; trocada por "${nova ?? '—'}". Confira.` });
    condicao = nova;
  }
  let tipoPedido = origem.tipo_pedido;
  if (!listas.tiposPedido.some((t) => t.descricao === tipoPedido)) {
    const novo = listas.tiposPedido[0]?.descricao ?? null;
    alteracoes.push({ tipo: 'TIPO_PEDIDO', mensagem: `O tipo de pedido "${tipoPedido ?? '—'}" deixou de valer; trocado por "${novo ?? '—'}".` });
    tipoPedido = novo;
  }
  const total = round2(itens.reduce((s, i) => s + i.valor_total, 0));
  const avaliacao = await avaliarRegras(conn, { cliente, tabela, itens, total });
  const revalidacao = {
    origem: { id: origem.id, numero: origem.numero_interno, tipo },
    alteracoes, removidos, gerado_em: new Date().toISOString(),
  };
  const [r] = await conn.query(
    `INSERT INTO pedidos
      (numero_interno, cliente_id, vendedor_id, codigo_representante_sap, tabela_preco_id, status, origem,
       condicao_pagamento, data_entrega, observacao, observacoes, valor_total, total, user_id, data_pedido, data_faturamento,
       vendedor, tipo_pedido, tipo_frete, tabela_preco, pedido_orcamento, chave_idempotencia, regras_resultado, revalidacao,
       versao, orcamento_origem_id, repete_pedido_id, observacao_interna, local_frete)
     VALUES (NULL, ?, ?, ?, ?, 'RASCUNHO', 'WEB', ?, NULL, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1, ?, ?, ?, ?)`,
    [cliente.id, vendedor.id, vendedor.codigo_representante_sap, tabela.id, condicao, origem.observacao ?? null, origem.observacao ?? null,
      total, total, usuario.id, dataPedidoAgora(), hojeOperacao(), rotuloVendedor(vendedor), tipoPedido, origem.tipo_frete ?? 'CIF', tabela.nome, chave,
      JSON.stringify(avaliacao), JSON.stringify(revalidacao),
      tipo === 'ORCAMENTO' ? origem.id : null, repetindo ? origem.id : null, origem.observacao_interna ?? null, origem.local_frete ?? null],
  );
  await inserirItens(conn, r.insertId, itens);
  return { id: r.insertId, revalidacao };
}

export async function converterOrcamento(usuario, id) {
  const conn = await getPool().getConnection();
  let resultado;
  try {
    await conn.beginTransaction();
    const orc = await pedidoDaCarteira(conn, usuario, id, { paraAtualizar: true }); // trava: cliques simultâneos esperam aqui
    if (!orc.pedido_orcamento) throw badRequest('Este registro não é um orçamento.');
    if (orc.status === 'ORCAMENTO_CONVERTIDO' && orc.pedido_convertido_id) {
      await conn.commit();
      return { pedido: await obterPedido(usuario, orc.pedido_convertido_id), repetido: true };
    }
    if (orc.status !== 'ORCAMENTO') throw conflict(`Orçamento em ${orc.status} não pode ser convertido.`);
    resultado = await copiarParaRascunho(conn, usuario, orc, { tipo: 'ORCAMENTO', chave: null });
    await conn.query("UPDATE pedidos SET status = 'ORCAMENTO_CONVERTIDO', pedido_convertido_id = ? WHERE id = ?", [resultado.id, orc.id]);
    await registrarEvento(conn, orc.id, usuario.id, 'CONVERTIDO', { de: 'ORCAMENTO', para: 'ORCAMENTO_CONVERTIDO', detalhe: `Pedido gerado: id ${resultado.id}` });
    await registrarEvento(conn, resultado.id, usuario.id, 'CRIADO_DE_ORCAMENTO', { versao: 1, para: 'RASCUNHO', detalhe: `Orçamento ${orc.numero_interno ?? orc.id}` });
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, resultado.id), repetido: false, revalidacao: resultado.revalidacao };
}

export async function ultimoPedidoRepetivel(conn, clienteId) {
  const [[row]] = await conn.query(
    `SELECT id, numero_interno, status, valor_total, COALESCE(created_at, criado_em) AS data
       FROM pedidos WHERE cliente_id = ? AND pedido_orcamento = 0 AND status IN (?)
      ORDER BY COALESCE(created_at, criado_em) DESC, id DESC LIMIT 1`, [clienteId, STATUS_REPETIVEIS]);
  return row ?? null;
}

export async function repetirPedido(usuario, id, body = {}) {
  const chave = texto(body.chave_idempotencia) || null;
  if (chave && !/^[A-Za-z0-9-]{8,64}$/.test(chave)) throw badRequest('Chave de envio inválida.');
  if (chave) {
    const existente = await buscarPorChave(getPool(), chave);
    if (existente) return respostaRepetida(usuario, existente);
  }
  const conn = await getPool().getConnection();
  let resultado;
  try {
    await conn.beginTransaction();
    const origem = await pedidoDaCarteira(conn, usuario, id);
    if (origem.pedido_orcamento || !STATUS_REPETIVEIS.includes(origem.status)) throw conflict('Este pedido não pode ser repetido.');
    resultado = await copiarParaRascunho(conn, usuario, origem, { tipo: 'REPETICAO', chave });
    await registrarEvento(conn, resultado.id, usuario.id, 'CRIADO_POR_REPETICAO', { versao: 1, para: 'RASCUNHO', detalhe: `Pedido ${origem.numero_interno ?? origem.id}` });
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    if (chave && error?.code === 'ER_DUP_ENTRY') {
      const existente = await buscarPorChave(getPool(), chave);
      if (existente) return respostaRepetida(usuario, existente);
    }
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, resultado.id), repetido: false, revalidacao: resultado.revalidacao };
}

export async function repetirUltimoPedido(usuario, clienteId, body) {
  const cliente = await clienteDaCarteira(getPool(), usuario, clienteId);
  const ultimo = await ultimoPedidoRepetivel(getPool(), cliente.id);
  if (!ultimo) throw notFound('Este cliente não tem pedido que possa ser repetido.');
  return repetirPedido(usuario, ultimo.id, body);
}

// ─── Cancelamento ──────────────────────────────────────────────────────────

export async function cancelarPedido(usuario, id, body) {
  const motivo = texto(body?.motivo).slice(0, 255);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const p = await pedidoDaCarteira(conn, usuario, id, { paraAtualizar: true }); // acesso antes de validar o corpo (Etapa 3)
    if (motivo.length < 3) throw badRequest('Informe o motivo.');
    if (await envioPendente(conn, p.id)) throw conflict('Há um envio ao SAP com resultado incerto. O administrador precisa conferir antes.');
    if (p.pedido_orcamento) {
      if (p.status !== 'ORCAMENTO') throw conflict('Este orçamento já foi encerrado.');
      await conn.query("UPDATE pedidos SET status = 'ORCAMENTO_PERDIDO', motivo_perda = ? WHERE id = ?", [motivo, p.id]);
      await registrarEvento(conn, p.id, usuario.id, 'ORCAMENTO_PERDIDO', { de: p.status, para: 'ORCAMENTO_PERDIDO', detalhe: motivo });
    } else {
      if (!STATUS_CANCELAVEIS.includes(p.status)) throw conflict(`Pedido na situação "${ROTULO_STATUS[p.status] ?? p.status}" não pode ser cancelado no CRM.`);
      await conn.query("UPDATE pedidos SET status = 'CANCELADO', motivo_perda = ? WHERE id = ?", [motivo, p.id]);
      await conn.query("UPDATE pedido_aprovacoes SET status = 'SUBSTITUIDO' WHERE pedido_id = ? AND status = 'PENDENTE'", [p.id]);
      await registrarEvento(conn, p.id, usuario.id, 'CANCELADO', { de: p.status, para: 'CANCELADO', detalhe: motivo });
      // Rascunho vindo de orçamento cancelado: o orçamento volta a ficar em aberto.
      if (p.orcamento_origem_id) {
        const [r] = await conn.query("UPDATE pedidos SET status = 'ORCAMENTO', pedido_convertido_id = NULL WHERE id = ? AND pedido_convertido_id = ? AND status = 'ORCAMENTO_CONVERTIDO'",
          [p.orcamento_origem_id, p.id]);
        if (r.affectedRows) await registrarEvento(conn, p.orcamento_origem_id, usuario.id, 'REABERTO', { para: 'ORCAMENTO', detalhe: `Pedido ${p.id} cancelado` });
      }
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, id) };
}

// Exclusão: quem tem o pedido na carteira (o próprio representante, o gerente dele ou o Admin) pode excluir enquanto o
// documento não saiu do CRM. Enviado/confirmado/rejeitado pelo SAP, orçamento convertido ou perdido e cancelado ficam
// (são histórico). O registro da exclusão vai para cadastro_eventos, porque os eventos do pedido somem junto com ele.
export const STATUS_EXCLUIVEIS = ['RASCUNHO', 'REPROVADO', 'ORCAMENTO', 'AGUARDANDO_APROVACAO', 'PENDENTE_TXT'];

export async function excluirPedido(usuario, id) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const pedido = await pedidoDaCarteira(conn, usuario, id, { paraAtualizar: true });
    if (!STATUS_EXCLUIVEIS.includes(pedido.status)) {
      throw conflict(`${pedido.pedido_orcamento ? 'Orçamento' : 'Pedido'} na situação "${ROTULO_STATUS[pedido.status] ?? pedido.status}" não pode ser excluído.`);
    }
    if (await envioPendente(conn, pedido.id)) throw conflict('Há um envio ao SAP com resultado incerto. O administrador precisa conferir antes.');
    // Rascunho vindo de um orçamento: o orçamento volta a ficar em aberto (como no cancelamento).
    if (pedido.orcamento_origem_id) {
      const [r] = await conn.query("UPDATE pedidos SET status = 'ORCAMENTO', pedido_convertido_id = NULL WHERE id = ? AND pedido_convertido_id = ? AND status = 'ORCAMENTO_CONVERTIDO'",
        [pedido.orcamento_origem_id, pedido.id]);
      if (r.affectedRows) await registrarEvento(conn, pedido.orcamento_origem_id, usuario.id, 'REABERTO', { para: 'ORCAMENTO', detalhe: `Pedido ${pedido.id} excluído` });
    }
    await conn.query('UPDATE pedidos SET pedido_convertido_id = NULL WHERE pedido_convertido_id = ?', [pedido.id]);
    await conn.query(
      'INSERT INTO cadastro_eventos (entidade, entidade_id, acao, antes, depois, usuario_id) VALUES (?, ?, ?, ?, ?, ?)',
      ['pedido', String(pedido.id), 'EXCLUIDO', JSON.stringify({
        numero: pedido.numero_interno ?? null, orcamento: Boolean(pedido.pedido_orcamento), status: pedido.status,
        cliente_id: pedido.cliente_id, vendedor_id: pedido.vendedor_id, valor_total: pedido.valor_total,
      }), null, usuario.id],
    );
    await conn.query('DELETE FROM pedido_itens WHERE pedido_id = ?', [pedido.id]);
    await conn.query('DELETE FROM pedidos WHERE id = ?', [pedido.id]);
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

// Etapa da negociação de um orçamento em aberto (migração 022). Vazia = "Orçamento em aberto".
export const ETAPAS_ORCAMENTO = ['PROPOSTA_ENVIADA', 'AGUARDANDO_CLIENTE', 'NEGOCIANDO', 'FECHANDO'];
const ROTULO_ETAPA = { PROPOSTA_ENVIADA: 'Proposta enviada', AGUARDANDO_CLIENTE: 'Aguardando cliente', NEGOCIANDO: 'Negociando', FECHANDO: 'Fechando pedido' };

function etapaOrcamento(valor) {
  const etapa = valor == null || valor === '' ? null : String(valor).trim().toUpperCase();
  if (etapa && !ETAPAS_ORCAMENTO.includes(etapa)) throw badRequest('Situação do orçamento inválida.');
  return etapa;
}

export async function alterarEtapaOrcamento(usuario, id, body = {}) {
  const etapa = body?.etapa == null || body.etapa === '' ? null : String(body.etapa).trim().toUpperCase();
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const p = await pedidoDaCarteira(conn, usuario, id, { paraAtualizar: true });
    if (etapa && !ETAPAS_ORCAMENTO.includes(etapa)) throw badRequest('Etapa inválida.');
    if (p.status !== 'ORCAMENTO') throw conflict('Só o orçamento em aberto tem etapa de negociação.');
    if ((p.etapa_orcamento ?? null) !== etapa) {
      await conn.query('UPDATE pedidos SET etapa_orcamento = ? WHERE id = ?', [etapa, p.id]);
      await registrarEvento(conn, p.id, usuario.id, 'ETAPA_ORCAMENTO', {
        detalhe: `${ROTULO_ETAPA[p.etapa_orcamento] ?? 'Em aberto'} → ${ROTULO_ETAPA[etapa] ?? 'Em aberto'}`,
      });
    }
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, id) };
}

export { HttpError, noEscopo };
