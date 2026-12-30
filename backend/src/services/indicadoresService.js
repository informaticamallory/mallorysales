// Indicadores do Dashboard (Etapa 5): resumo, pedidos por situação, clientes (grupo → polo) e produtos.
//
// Regras de cálculo (decididas com o dono do produto; ver docs/etapa5-regras-calculo.md):
//   - Realizado = itens (pedido_itens) dos pedidos que satisfazem SQL_COMPRA (não orçamento; PENDENTE_TXT, TXT_GERADO,
//     ENVIADO_SAP, IMPORTADO), com a data do pedido dentro do período (inclusivo). Cálculo sempre ao vivo: pedido
//     cancelado depois sai do realizado.
//   - Data do pedido = SQL_DATA (data de criação no CRM; a mesma usada pela Carteira de Pedidos e pela árvore de grupos).
//     A coluna pedidos.data_pedido é texto (dd/mm/aaaa hh:mm) gravado no mesmo instante, por isso não é usada no filtro.
//   - Quantidade = soma de pedido_itens.quantidade; Valor = soma de pedido_itens.valor_total (líquido de desconto, sem
//     impostos). Valor faturado e margem: indisponíveis (nunca 0).
//
// Escopo (sempre no backend; a identidade vem do token):
//   - Pedidos: filtroCarteiraPedidos (Representante = os próprios; Comercial = equipe; Admin = tudo).
//   - cliente_id fora da carteira → 404; grupo_id sem polo visível → 404; produto inexistente → 404;
//     vendedor_id fora do escopo → 403 (inclusive Representante enviando outro representante).
import { pode } from '../auth/permissoes.js';
import { getPool } from '../db/pool.js';
import { badRequest, forbidden, notFound } from '../utils/http.js';
import { dataValida, hojeOperacao } from '../utils/datas.js';
import { clienteDaCarteira, filtroCarteiraClientes, filtroCarteiraPedidos, idsCarteira, noEscopo } from './acesso.js';
import { SQL_COMPRA, SQL_DATA, STATUS_COMPRA } from './grupoService.js';

export const VALOR_FATURADO = Object.freeze({
  disponivel: false,
  motivo: 'Valor faturado: aparece no Resumo do Dashboard, com as notas fiscais informadas pelo SAP (sem as estornadas).',
});
export const MARGEM = Object.freeze({
  disponivel: false,
  motivo: 'Sem custo de produto cadastrado e sem definição de margem aprovada pela empresa.',
});
export const AVISO_DEVOLUCOES = 'Devoluções não são descontadas: ainda não há fonte de dados de devolução.';

const texto = (v) => (v == null ? '' : String(v).trim());
const round2 = (n) => Math.round((Number(n ?? 0) + Number.EPSILON) * 100) / 100;
const round3 = (n) => Math.round((Number(n ?? 0) + Number.EPSILON) * 1000) / 1000;
export const numeros = { round2, round3 };

export const podeGerirMetas = (usuario) => pode(usuario, 'gerir_metas');
export const podeFiltrarRepresentante = (usuario) => pode(usuario, 'filtrar_representante');

// ─── Filtros compartilhados (Dashboard, metas e relatórios) ─────────────────

function idPositivo(valor, rotulo) {
  const v = texto(valor);
  if (!v) return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`${rotulo} inválido.`);
  return n;
}

export function periodoPadrao(hoje = hojeOperacao()) {
  return { de: `${hoje.slice(0, 8)}01`, ate: hoje };
}

const nomeCliente = (c) => c.nome_fantasia || c.razao_social || c.nome || `Cliente ${c.id}`;

// Lê e valida os filtros. Devolve também os nomes (para cabeçalhos de exportação e para a tela).
export async function lerFiltros(usuario, sp, { conn = getPool() } = {}) {
  const get = (k) => texto(sp?.get?.(k));
  const padrao = periodoPadrao();
  const de = get('de') || (get('ate') ? `${get('ate').slice(0, 8)}01` : padrao.de);
  const ate = get('ate') || (get('de') && get('de') > padrao.ate ? get('de') : padrao.ate);
  if (!dataValida(de) || !dataValida(ate)) throw badRequest('Período inválido (use AAAA-MM-DD).');
  if (de > ate) throw badRequest('A data inicial do período é maior que a final.');

  const f = { de, ate, clienteId: null, grupoId: null, semGrupo: false, produtoId: null, vendedorId: null, nomes: {} };

  const clienteId = idPositivo(get('cliente_id'), 'Cliente');
  if (clienteId) {
    const c = await clienteDaCarteira(conn, usuario, clienteId); // fora da carteira → 404
    f.clienteId = c.id;
    f.nomes.cliente = nomeCliente(c);
  }

  if (get('grupo_id') === 'sem') {
    f.semGrupo = true;
    f.nomes.grupo = 'Sem grupo';
  } else {
    const grupoId = idPositivo(get('grupo_id'), 'Grupo');
    if (grupoId) {
      const [[g]] = await conn.query('SELECT id, nome, criado_por FROM grupos_clientes WHERE id = ?', [grupoId]);
      if (!g) throw notFound('Grupo não encontrado.');
      if (!usuario.visaoTotal && Number(g.criado_por) !== Number(usuario.id)) {
        const [[v]] = await conn.query('SELECT COUNT(*) AS n FROM clientes WHERE grupo_id = ? AND vendedor_id IN (?)', [grupoId, idsCarteira(usuario)]);
        if (!Number(v.n)) throw notFound('Grupo não encontrado.');
      }
      f.grupoId = g.id;
      f.nomes.grupo = g.nome;
    }
  }

  const produtoId = idPositivo(get('produto_id'), 'Produto');
  if (produtoId) {
    const [[p]] = await conn.query('SELECT id, codigo_sap, descricao FROM produtos WHERE id = ?', [produtoId]);
    if (!p) throw notFound('Produto não encontrado.');
    f.produtoId = p.id;
    f.nomes.produto = `${p.codigo_sap ? `${p.codigo_sap} - ` : ''}${p.descricao ?? ''}`.trim();
  }

  const vendedorId = idPositivo(get('vendedor_id'), 'Representante');
  if (vendedorId) {
    if (!noEscopo(usuario, vendedorId)) throw forbidden('Você não pode consultar dados deste representante.');
    const [[u]] = await conn.query('SELECT id, nome FROM usuarios WHERE id = ?', [vendedorId]);
    if (!u) throw notFound('Representante não encontrado.');
    f.vendedorId = u.id;
    f.nomes.representante = u.nome;
  }
  return f;
}

// Descrição dos filtros aplicados (cabeçalho das exportações e da tela).
export function descreverFiltros(f, { ignorar = [] } = {}) {
  const partes = [];
  if (f.nomes.grupo && !ignorar.includes('grupo_id')) partes.push(`Grupo: ${f.nomes.grupo}`);
  if (f.nomes.cliente && !ignorar.includes('cliente_id')) partes.push(`Cliente: ${f.nomes.cliente}`);
  if (f.nomes.produto && !ignorar.includes('produto_id')) partes.push(`Produto: ${f.nomes.produto}`);
  if (f.nomes.representante && !ignorar.includes('vendedor_id')) partes.push(`Representante: ${f.nomes.representante}`);
  return partes;
}

export function filtrosIgnorados(f, ignorar) {
  const chaves = { grupo_id: f.grupoId || f.semGrupo, cliente_id: f.clienteId, produto_id: f.produtoId, vendedor_id: f.vendedorId };
  return ignorar.filter((k) => chaves[k]);
}

// Condições SQL sobre pedidos (alias p) e clientes (alias c). O item (alias i) só entra quando incluirProduto.
export function condicoesPedidos(usuario, f, { incluirProduto = true, comPeriodo = true } = {}) {
  const cond = [];
  const params = [];
  const escopo = filtroCarteiraPedidos(usuario, 'p');
  if (escopo.sql) { cond.push(escopo.sql); params.push(...escopo.params); }
  if (comPeriodo) { cond.push(`${SQL_DATA} BETWEEN ? AND ?`); params.push(f.de, f.ate); }
  if (f.clienteId) { cond.push('p.cliente_id = ?'); params.push(f.clienteId); }
  if (f.semGrupo) cond.push('c.grupo_id IS NULL');
  else if (f.grupoId) { cond.push('c.grupo_id = ?'); params.push(f.grupoId); }
  if (f.vendedorId) { cond.push('p.vendedor_id = ?'); params.push(f.vendedorId); }
  if (incluirProduto && f.produtoId) { cond.push('i.produto_id = ?'); params.push(f.produtoId); }
  return { where: cond.length ? cond.join(' AND ') : '1 = 1', params };
}

// FROM padrão do realizado: itens dos pedidos que contam. `joins` acrescenta tabelas só para exibição.
export const JOIN_EXIBICAO_POLO = 'LEFT JOIN grupos_clientes g ON g.id = c.grupo_id LEFT JOIN usuarios u ON u.id = c.vendedor_id';
export const JOIN_EXIBICAO_PRODUTO = 'LEFT JOIN produtos pr ON pr.id = i.produto_id';

export function fromRealizado(usuario, f, { joins = '', ...opcoes } = {}) {
  const c = condicoesPedidos(usuario, f, opcoes);
  return {
    sql: `FROM pedidos p JOIN clientes c ON c.id = p.cliente_id JOIN pedido_itens i ON i.pedido_id = p.id ${joins}
      WHERE ${SQL_COMPRA} AND ${c.where}`,
    params: c.params,
  };
}

const filtrosResposta = (f, ignorados) => ({
  de: f.de, ate: f.ate, cliente_id: f.clienteId, grupo_id: f.semGrupo ? 'sem' : f.grupoId, produto_id: f.produtoId,
  vendedor_id: f.vendedorId, nomes: f.nomes, ignorados,
});

// ─── Opções dos filtros (já restritas ao escopo) ────────────────────────────

export async function opcoesFiltros(usuario) {
  const pool = getPool();
  const escopoC = filtroCarteiraClientes(usuario, 'c');
  const [polos] = await pool.query(
    `SELECT c.id, c.codigo_sap, c.razao_social, c.nome_fantasia, c.cnpj, c.cidade, c.uf, c.grupo_id, c.vendedor_id
       FROM clientes c ${escopoC.sql ? `WHERE ${escopoC.sql}` : ''}
      ORDER BY COALESCE(c.nome_fantasia, c.razao_social) LIMIT 10000`, escopoC.params);
  const [grupos] = await pool.query(
    `SELECT g.id, g.nome FROM grupos_clientes g
      ${usuario.visaoTotal ? '' : 'WHERE g.id IN (SELECT c.grupo_id FROM clientes c WHERE c.vendedor_id IN (?) AND c.grupo_id IS NOT NULL) OR g.criado_por = ?'}
      ORDER BY g.nome`, usuario.visaoTotal ? [] : [idsCarteira(usuario), usuario.id]);
  const [produtos] = await pool.query(
    'SELECT id, codigo_sap AS codigo, descricao, categoria, ativo FROM produtos ORDER BY descricao LIMIT 10000');
  let representantes = [];
  if (podeFiltrarRepresentante(usuario)) {
    const ids = usuario.visaoTotal ? null : idsCarteira(usuario);
    [representantes] = await pool.query(
      `SELECT id, nome, perfil, ativo FROM usuarios
        WHERE ${ids ? 'id IN (?)' : "perfil IN ('VENDEDOR','GERENTE')"} ORDER BY nome`, ids ? [ids] : []);
  }
  return {
    periodo_padrao: periodoPadrao(),
    grupos,
    polos: polos.map((p) => ({ id: p.id, codigo_sap: p.codigo_sap ?? null, nome: nomeCliente(p), razao_social: p.razao_social, cnpj: p.cnpj, cidade: p.cidade, uf: p.uf, grupo_id: p.grupo_id, vendedor_id: p.vendedor_id })),
    produtos: produtos.map((p) => ({ ...p, ativo: Boolean(p.ativo) })),
    representantes: representantes.map((r) => ({ id: r.id, nome: r.nome, perfil: r.perfil, ativo: Boolean(r.ativo) })),
    pode_filtrar_representante: podeFiltrarRepresentante(usuario),
    pode_gerir_metas: podeGerirMetas(usuario),
    margem: MARGEM,
    valor_faturado: VALOR_FATURADO,
  };
}

// ─── Resumo ─────────────────────────────────────────────────────────────────

function granularidade(de, ate) {
  const dias = Math.round((Date.parse(`${ate}T00:00:00Z`) - Date.parse(`${de}T00:00:00Z`)) / 86400000) + 1;
  if (dias <= 31) return 'dia';
  if (dias <= 120) return 'semana';
  return 'mes';
}

const addDias = (iso, n) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const segunda = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`);
  return addDias(iso, -((d.getUTCDay() + 6) % 7));
};
const br = (iso) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const MESES = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

function montarEvolucao(de, ate, porDia) {
  const g = granularidade(de, ate);
  const pontos = new Map();
  const chaveDe = (dia) => (g === 'dia' ? dia : g === 'semana' ? segunda(dia) : dia.slice(0, 7));
  const rotulo = (chave) => (g === 'dia' ? br(chave) : g === 'semana' ? `sem. ${br(chave < de ? de : chave)}` : `${MESES[Number(chave.slice(5, 7)) - 1]}/${chave.slice(2, 4)}`);
  for (let dia = de; dia <= ate; dia = addDias(dia, 1)) {
    const k = chaveDe(dia);
    if (!pontos.has(k)) pontos.set(k, { chave: k, rotulo: rotulo(k), valor: 0, pedidos: 0, quantidade: 0 });
  }
  for (const r of porDia) {
    const p = pontos.get(chaveDe(String(r.dia).slice(0, 10)));
    if (!p) continue;
    p.valor = round2(p.valor + Number(r.valor));
    p.pedidos += Number(r.pedidos);
    p.quantidade = round3(p.quantidade + Number(r.quantidade));
  }
  return { granularidade: g, pontos: [...pontos.values()] };
}

export async function resumo(usuario, sp) {
  const f = await lerFiltros(usuario, sp);
  const pool = getPool();
  const base = fromRealizado(usuario, f);
  const [[t]] = await pool.query(
    `SELECT COALESCE(SUM(i.valor_total), 0) AS valor, COALESCE(SUM(i.quantidade), 0) AS quantidade,
            COUNT(DISTINCT p.id) AS pedidos, COUNT(DISTINCT p.cliente_id) AS clientes ${base.sql}`, base.params);
  // Valor faturado: notas fiscais informadas pelo SAP (sem estornos), dos pedidos do período (pedido inteiro).
  const [[fat]] = await pool.query(
    `SELECT COALESCE(SUM(x.v), 0) AS valor, COUNT(x.v) AS pedidos FROM (SELECT DISTINCT p.id, p.valor_faturado_sap AS v ${base.sql}) x`, base.params);
  const [porDia] = await pool.query(
    `SELECT ${SQL_DATA} AS dia, SUM(i.valor_total) AS valor, SUM(i.quantidade) AS quantidade, COUNT(DISTINCT p.id) AS pedidos
       ${base.sql} GROUP BY dia ORDER BY dia`, base.params);
  // Documentos do período que ainda NÃO contam (rascunho, aguardando aprovação, erro no SAP): só para informação.
  const semProduto = condicoesPedidos(usuario, f, { incluirProduto: false });
  const [[pend]] = await pool.query(
    `SELECT COUNT(*) AS n FROM pedidos p JOIN clientes c ON c.id = p.cliente_id
      WHERE ${semProduto.where} AND COALESCE(p.pedido_orcamento, 0) = 0 AND p.status IN ('RASCUNHO','AGUARDANDO_APROVACAO','ERRO_SAP')
      ${f.produtoId ? 'AND EXISTS (SELECT 1 FROM pedido_itens i WHERE i.pedido_id = p.id AND i.produto_id = ?)' : ''}`,
    [...semProduto.params, ...(f.produtoId ? [f.produtoId] : [])]);
  const valor = round2(t.valor);
  const pedidos = Number(t.pedidos);
  return {
    filtros: filtrosResposta(f, []),
    cards: {
      valor,
      pedidos,
      ticket_medio: pedidos ? round2(valor / pedidos) : 0,
      clientes_compradores: Number(t.clientes),
      quantidade: round3(t.quantidade),
      valor_faturado: round2(fat.valor),
      pedidos_com_faturamento: Number(fat.pedidos),
    },
    pedidos_fora_do_realizado: Number(pend.n),
    evolucao: montarEvolucao(f.de, f.ate, porDia),
    valor_faturado: VALOR_FATURADO,
    margem: MARGEM,
    regra: `Valor em pedidos = soma dos itens (líquido de desconto, sem impostos) dos pedidos em ${STATUS_COMPRA.join(', ')} (orçamentos não contam), pela data do pedido. ${AVISO_DEVOLUCOES}`,
  };
}

// ─── Pedidos por situação ───────────────────────────────────────────────────

export const SITUACOES = [
  { chave: 'RASCUNHO', rotulo: 'Rascunho', status: ['RASCUNHO'], conta: false },
  { chave: 'AGUARDANDO_APROVACAO', rotulo: 'Aguardando aprovação', status: ['AGUARDANDO_APROVACAO'], conta: false },
  { chave: 'REPROVADO', rotulo: 'Reprovado na aprovação', status: ['REPROVADO'], conta: false },
  { chave: 'PENDENTE_TXT', rotulo: 'Aguardando envio', status: ['PENDENTE_TXT'], conta: true },
  { chave: 'ENVIADO_SAP', rotulo: 'Enviado ao SAP', status: ['TXT_GERADO', 'ENVIADO_SAP'], conta: true },
  { chave: 'IMPORTADO', rotulo: 'Confirmado no SAP', status: ['IMPORTADO'], conta: true },
  { chave: 'ERRO_SAP', rotulo: 'Rejeitado pelo SAP', status: ['ERRO_SAP'], conta: false },
  { chave: 'CANCELADO', rotulo: 'Cancelado', status: ['CANCELADO'], conta: false },
  { chave: 'ORCAMENTO', rotulo: 'Orçamento em aberto', status: ['ORCAMENTO'], conta: false },
  { chave: 'ORCAMENTO_CONVERTIDO', rotulo: 'Orçamento convertido', status: ['ORCAMENTO_CONVERTIDO'], conta: false },
  { chave: 'ORCAMENTO_PERDIDO', rotulo: 'Orçamento perdido', status: ['ORCAMENTO_PERDIDO'], conta: false },
];
export const ROTULO_SITUACAO = Object.fromEntries(SITUACOES.flatMap((s) => s.status.map((st) => [st, s.rotulo])));

// Valor do documento = soma dos itens (mesma base do realizado).
export const SQL_VALOR_ITENS = '(SELECT COALESCE(SUM(ii.valor_total), 0) FROM pedido_itens ii WHERE ii.pedido_id = p.id)';
export const SQL_QTD_ITENS = '(SELECT COALESCE(SUM(ii.quantidade), 0) FROM pedido_itens ii WHERE ii.pedido_id = p.id)';

export async function pedidosPorSituacao(usuario, sp) {
  const f = await lerFiltros(usuario, sp);
  const ignorados = filtrosIgnorados(f, ['produto_id']);
  const c = condicoesPedidos(usuario, f, { incluirProduto: false });
  const [rows] = await getPool().query(
    `SELECT x.status, COUNT(*) AS documentos, SUM(x.valor) AS valor,
            SUM(x.conta) AS documentos_que_contam, SUM(CASE WHEN x.conta = 1 THEN x.valor ELSE 0 END) AS valor_que_conta
       FROM (SELECT UPPER(p.status) AS status, ${SQL_VALOR_ITENS} AS valor, IF(${SQL_COMPRA}, 1, 0) AS conta
               FROM pedidos p JOIN clientes c ON c.id = p.cliente_id WHERE ${c.where}) x
      GROUP BY x.status`, c.params);
  const porStatus = new Map(rows.map((r) => [r.status, r]));
  const usados = new Set();
  const situacoes = SITUACOES.map((s) => {
    const linhas = s.status.map((st) => { usados.add(st); return porStatus.get(st); }).filter(Boolean);
    const soma = (k) => linhas.reduce((acc, r) => acc + Number(r[k] ?? 0), 0);
    return {
      chave: s.chave, rotulo: s.rotulo, status: s.status, conta_no_realizado: s.conta,
      documentos: soma('documentos'), valor: round2(soma('valor')),
      documentos_que_contam: soma('documentos_que_contam'), valor_que_conta: round2(soma('valor_que_conta')),
    };
  });
  const outros = rows.filter((r) => !usados.has(r.status));
  if (outros.length) {
    const soma = (k) => outros.reduce((acc, r) => acc + Number(r[k] ?? 0), 0);
    situacoes.push({
      chave: 'OUTROS', rotulo: 'Outras situações', status: outros.map((r) => r.status), conta_no_realizado: false,
      documentos: soma('documentos'), valor: round2(soma('valor')),
      documentos_que_contam: soma('documentos_que_contam'), valor_que_conta: round2(soma('valor_que_conta')),
    });
  }
  const total = (k) => situacoes.reduce((acc, s) => acc + Number(s[k]), 0);
  return {
    filtros: filtrosResposta(f, ignorados),
    situacoes,
    totais: {
      documentos: total('documentos'), valor: round2(total('valor')),
      documentos_que_contam: total('documentos_que_contam'), valor_que_conta: round2(total('valor_que_conta')),
    },
    valor_faturado: VALOR_FATURADO,
    regra: `Entram no realizado só os pedidos (não orçamentos) em ${STATUS_COMPRA.join(', ')}. As demais situações aparecem para acompanhamento.`,
  };
}

// ─── Clientes (grupo → polo) ────────────────────────────────────────────────

// base = fromRealizado(..., { joins: JOIN_EXIBICAO_POLO })
export const SQL_POLOS = (base) => `
  SELECT c.id, c.razao_social, c.nome_fantasia, c.cnpj, c.cidade, c.uf, c.grupo_id, g.nome AS grupo_nome, u.nome AS representante,
         COUNT(DISTINCT p.id) AS pedidos, SUM(i.quantidade) AS quantidade, SUM(i.valor_total) AS valor
    ${base.sql}
   GROUP BY c.id, c.razao_social, c.nome_fantasia, c.cnpj, c.cidade, c.uf, c.grupo_id, g.nome, u.nome`;

export const linhaPolo = (r) => ({
  polo_id: r.id, polo: nomeCliente(r), razao_social: r.razao_social, cnpj: r.cnpj, cidade: r.cidade, uf: r.uf,
  grupo_id: r.grupo_id, grupo: r.grupo_nome ?? 'Sem grupo', representante: r.representante,
  pedidos: Number(r.pedidos), quantidade: round3(r.quantidade), valor: round2(r.valor),
});

export async function clientes(usuario, sp) {
  const f = await lerFiltros(usuario, sp);
  const base = fromRealizado(usuario, f, { joins: JOIN_EXIBICAO_POLO });
  const [rows] = await getPool().query(`${SQL_POLOS(base)} ORDER BY valor DESC, c.id`, base.params);
  const polos = rows.map(linhaPolo);
  const grupos = new Map();
  for (const p of polos) {
    const k = p.grupo_id ?? 0;
    const g = grupos.get(k) ?? { grupo_id: p.grupo_id, grupo: p.grupo, polos: 0, pedidos: 0, quantidade: 0, valor: 0 };
    g.polos += 1; g.pedidos += p.pedidos; g.quantidade = round3(g.quantidade + p.quantidade); g.valor = round2(g.valor + p.valor);
    grupos.set(k, g);
  }
  return {
    filtros: filtrosResposta(f, []),
    grupos: [...grupos.values()].sort((a, b) => b.valor - a.valor),
    polos,
    totais: {
      polos: polos.length,
      pedidos: polos.reduce((s, p) => s + p.pedidos, 0),
      quantidade: round3(polos.reduce((s, p) => s + p.quantidade, 0)),
      valor: round2(polos.reduce((s, p) => s + p.valor, 0)),
    },
    margem: MARGEM,
  };
}

// ─── Produtos ───────────────────────────────────────────────────────────────

export const SQL_PRODUTOS = (base) => `
  SELECT i.produto_id, MAX(COALESCE(pr.codigo_sap, i.codigo)) AS codigo, MAX(COALESCE(pr.descricao, i.descricao)) AS descricao,
         SUM(i.quantidade) AS quantidade, SUM(i.valor_total) AS valor, COUNT(DISTINCT p.id) AS pedidos, COUNT(DISTINCT p.cliente_id) AS clientes
    ${base.sql}
   GROUP BY i.produto_id`;

export const linhaProduto = (r) => ({
  produto_id: r.produto_id, codigo: r.codigo, descricao: r.descricao,
  quantidade: round3(r.quantidade), valor: round2(r.valor), pedidos: Number(r.pedidos), clientes: Number(r.clientes),
});

export function ordemProdutos(sp) {
  const ordem = texto(sp?.get?.('ordem')).toLowerCase() || 'quantidade';
  if (!['quantidade', 'valor'].includes(ordem)) throw badRequest('Ordem inválida (use quantidade ou valor).');
  return ordem;
}

export async function produtos(usuario, sp) {
  const f = await lerFiltros(usuario, sp);
  const ordem = ordemProdutos(sp);
  const base = fromRealizado(usuario, f, { joins: JOIN_EXIBICAO_PRODUTO });
  const [rows] = await getPool().query(
    `${SQL_PRODUTOS(base)} ORDER BY ${ordem === 'valor' ? 'valor DESC, quantidade DESC' : 'quantidade DESC, valor DESC'}, i.produto_id LIMIT 101`, base.params);
  const [[t]] = await getPool().query(
    `SELECT COUNT(DISTINCT i.produto_id) AS produtos, COALESCE(SUM(i.quantidade), 0) AS quantidade, COALESCE(SUM(i.valor_total), 0) AS valor,
            COUNT(DISTINCT p.id) AS pedidos ${base.sql}`, base.params);
  return {
    filtros: filtrosResposta(f, []),
    ordem,
    ranking: rows.slice(0, 100).map((r, idx) => ({ posicao: idx + 1, ...linhaProduto(r) })),
    truncado: rows.length > 100,
    totais: { produtos: Number(t.produtos), quantidade: round3(t.quantidade), valor: round2(t.valor), pedidos: Number(t.pedidos) },
    margem: MARGEM,
  };
}
