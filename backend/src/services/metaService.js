// Metas comerciais (Etapa 5).
//
// Tipos:
//   - CLIENTE: meta de um polo (cliente_id). Realizado = itens dos pedidos que contam (SQL_COMPRA) daquele cliente com a
//     data do pedido dentro da vigência da meta. Não tem representante próprio: o representante exibido é o dono atual
//     da carteira do cliente (clientes.vendedor_id). vendedor_id enviado para meta de cliente é ignorado.
//   - CLIENTE_PRODUTO: meta de um produto para um cliente (cliente_id + produto_id). Realizado = itens daquele produto
//     nos pedidos que contam do cliente, dentro da vigência. Como a de cliente: sem representante próprio (exibe o dono
//     da carteira do cliente) e mesmas permissões.
//   - PRODUTO: meta de um produto para um representante (produto_id + vendedor_id). Realizado = itens daquele produto nos
//     pedidos que contam com pedidos.vendedor_id = vendedor_id, dentro da vigência.
// Quantidade = soma de pedido_itens.quantidade; valor = soma de pedido_itens.valor_total (líquido de desconto, sem
// impostos). Nome (opcional, até 80): identifica metas pontuais ("Meta anual", "Black Friday"); metas de nomes
// diferentes coexistem mesmo com alvo e período iguais. Uma venda conta em todas as metas cujo período a inclui. Margem: a meta (%) pode ser cadastrada, mas o realizado é null (sem custo de produto). Saldo = meta − realizado.
//
// Permissões (sempre no backend):
//   - Criar/alterar/desativar: Admin (tudo) e Comercial (clientes da carteira dele + equipe; representantes da equipe,
//     incluindo ele próprio). Representante → 403. Cliente fora da carteira → 404; representante fora da equipe → 403.
//   - Consultar: Admin tudo; Comercial metas de clientes da carteira/equipe e de produto de representantes da equipe;
//     Representante metas de cliente da própria carteira e de produto com vendedor_id = ele. Fora do escopo → 404.
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, conflict, forbidden, HttpError, notFound } from '../utils/http.js';
import { dataValida } from '../utils/datas.js';
import { clienteDaCarteira, idsCarteira, noEscopo } from './acesso.js';
import { SQL_COMPRA, SQL_DATA } from './grupoService.js';
import { lerFiltros, MARGEM, numeros, podeGerirMetas } from './indicadoresService.js';

const { round2, round3 } = numeros;
const texto = (v) => (v == null ? '' : String(v).trim());
const TIPOS = ['CLIENTE', 'CLIENTE_PRODUTO', 'PRODUTO'];
// Tipos ligados a um cliente (dono = representante da carteira do cliente).
const DO_CLIENTE = new Set(['CLIENTE', 'CLIENTE_PRODUTO']);
const LIMITE_METAS = 50000;

function exigirGestor(usuario) {
  if (!podeGerirMetas(usuario)) throw forbidden('Metas são cadastradas pelo Comercial ou pelo Admin.');
}

// ─── Leitura ────────────────────────────────────────────────────────────────

const SELECT_METAS = `
  SELECT m.*, c.razao_social AS cliente_razao, c.nome_fantasia AS cliente_fantasia, c.vendedor_id AS cliente_vendedor_id,
         c.grupo_id, g.nome AS grupo_nome, pr.codigo_sap AS produto_codigo, pr.descricao AS produto_descricao,
         uv.nome AS vendedor_nome, ucv.nome AS cliente_vendedor_nome
    FROM metas m
    LEFT JOIN clientes c ON c.id = m.cliente_id
    LEFT JOIN grupos_clientes g ON g.id = c.grupo_id
    LEFT JOIN produtos pr ON pr.id = m.produto_id
    LEFT JOIN usuarios uv ON uv.id = m.vendedor_id
    LEFT JOIN usuarios ucv ON ucv.id = c.vendedor_id`;

function escopoMetas(usuario) {
  if (usuario.visaoTotal) return { sql: '', params: [] };
  const ids = idsCarteira(usuario);
  return {
    sql: "((m.tipo IN ('CLIENTE','CLIENTE_PRODUTO') AND c.vendedor_id IN (?)) OR (m.tipo = 'PRODUTO' AND m.vendedor_id IN (?)))",
    params: [ids, ids],
  };
}

async function realizadoDasMetas(conn, metas) {
  const res = new Map();
  const porTipo = (t) => metas.filter((m) => m.tipo === t).map((m) => m.id);
  const cli = porTipo('CLIENTE');
  const prod = porTipo('PRODUTO');
  const cliProd = porTipo('CLIENTE_PRODUTO');
  const ler = (rows) => rows.forEach((r) => res.set(r.id, { quantidade: round3(r.quantidade), valor: round2(r.valor), pedidos: Number(r.pedidos) }));
  if (cli.length) {
    const [r] = await conn.query(
      `SELECT m.id, COALESCE(SUM(i.quantidade), 0) AS quantidade, COALESCE(SUM(i.valor_total), 0) AS valor, COUNT(DISTINCT p.id) AS pedidos
         FROM metas m
         JOIN pedidos p ON p.cliente_id = m.cliente_id AND ${SQL_COMPRA} AND ${SQL_DATA} BETWEEN m.data_inicio AND m.data_fim
         JOIN pedido_itens i ON i.pedido_id = p.id
        WHERE m.id IN (?) GROUP BY m.id`, [cli]);
    ler(r);
  }
  if (prod.length) {
    const [r] = await conn.query(
      `SELECT m.id, COALESCE(SUM(i.quantidade), 0) AS quantidade, COALESCE(SUM(i.valor_total), 0) AS valor, COUNT(DISTINCT p.id) AS pedidos
         FROM metas m
         JOIN pedidos p ON p.vendedor_id = m.vendedor_id AND ${SQL_COMPRA} AND ${SQL_DATA} BETWEEN m.data_inicio AND m.data_fim
         JOIN pedido_itens i ON i.pedido_id = p.id AND i.produto_id = m.produto_id
        WHERE m.id IN (?) GROUP BY m.id`, [prod]);
    ler(r);
  }
  if (cliProd.length) {
    const [r] = await conn.query(
      `SELECT m.id, COALESCE(SUM(i.quantidade), 0) AS quantidade, COALESCE(SUM(i.valor_total), 0) AS valor, COUNT(DISTINCT p.id) AS pedidos
         FROM metas m
         JOIN pedidos p ON p.cliente_id = m.cliente_id AND ${SQL_COMPRA} AND ${SQL_DATA} BETWEEN m.data_inicio AND m.data_fim
         JOIN pedido_itens i ON i.pedido_id = p.id AND i.produto_id = m.produto_id
        WHERE m.id IN (?) GROUP BY m.id`, [cliProd]);
    ler(r);
  }
  return res;
}

const num = (v) => (v == null ? null : Number(v));
const pct = (realizado, meta) => (meta > 0 ? Math.round((realizado / meta) * 1000) / 10 : null);

function montarMeta(row, real, usuario) {
  const r = real ?? { quantidade: 0, valor: 0, pedidos: 0 };
  const metaQ = num(row.meta_quantidade);
  const metaV = num(row.meta_valor);
  const doCliente = DO_CLIENTE.has(row.tipo);
  const cliente = doCliente ? (row.cliente_fantasia || row.cliente_razao || `Cliente ${row.cliente_id}`) : null;
  const produto = row.tipo !== 'CLIENTE' ? `${row.produto_codigo ? `${row.produto_codigo} - ` : ''}${row.produto_descricao ?? ''}`.trim() : null;
  return {
    id: row.id,
    tipo: row.tipo,
    nome: row.nome ?? null,
    cliente_id: row.cliente_id,
    cliente,
    cliente_razao_social: doCliente ? row.cliente_razao : null,
    grupo_id: doCliente ? row.grupo_id : null,
    grupo: doCliente ? (row.grupo_nome ?? 'Sem grupo') : null,
    produto_id: row.produto_id,
    produto_codigo: row.produto_codigo ?? null,
    produto,
    vendedor_id: row.tipo === 'PRODUTO' ? row.vendedor_id : row.cliente_vendedor_id,
    representante: row.tipo === 'PRODUTO' ? row.vendedor_nome : row.cliente_vendedor_nome,
    alvo: row.tipo === 'CLIENTE' ? `Cliente ${cliente}` : row.tipo === 'CLIENTE_PRODUTO' ? `Cliente ${cliente} · produto ${produto}` : `Produto ${produto}`,
    data_inicio: String(row.data_inicio).slice(0, 10),
    data_fim: String(row.data_fim).slice(0, 10),
    meta: { quantidade: metaQ, valor: metaV, margem_pct: num(row.meta_margem_pct) },
    realizado: { quantidade: r.quantidade, valor: r.valor, margem: null, pedidos: r.pedidos },
    saldo: {
      quantidade: metaQ == null ? null : round3(metaQ - r.quantidade),
      valor: metaV == null ? null : round2(metaV - r.valor),
      margem: null,
    },
    atingido_pct: { quantidade: metaQ == null ? null : pct(r.quantidade, metaQ), valor: metaV == null ? null : pct(r.valor, metaV), margem: null },
    margem: MARGEM,
    observacao: row.observacao,
    ativo: Boolean(row.ativo),
    pode_editar: podeGerirMetas(usuario),
    criado_em: row.criado_em,
    atualizado_em: row.atualizado_em,
  };
}

function totaisMetas(metas) {
  const dim = (k) => {
    const com = metas.filter((m) => m.meta[k] != null);
    const meta = com.reduce((s, m) => s + m.meta[k], 0);
    const realizado = com.reduce((s, m) => s + m.realizado[k], 0);
    const r = k === 'valor' ? round2 : round3;
    return { metas: com.length, meta: r(meta), realizado: r(realizado), saldo: r(meta - realizado), atingido_pct: pct(realizado, meta) };
  };
  return {
    metas: metas.length,
    quantidade: dim('quantidade'),
    valor: dim('valor'),
    margem: { metas: metas.filter((m) => m.meta.margem_pct != null).length, meta: null, realizado: null, saldo: null, atingido_pct: null, disponivel: false },
  };
}

// Lista as metas visíveis ao usuário, já com realizado, saldo e % atingido.
// Filtros: de/ate (metas cuja vigência intercepta o período), tipo, situacao (ativas|inativas|todas),
// cliente_id e grupo_id (selecionam metas de cliente), produto_id (metas de produto), vendedor_id (das duas).
export async function listarMetas(usuario, sp, { filtros = null } = {}) {
  const pool = getPool();
  const f = filtros ?? await lerFiltros(usuario, sp);
  const get = (k) => texto(sp?.get?.(k));
  const cond = [];
  const params = [];
  const escopo = escopoMetas(usuario);
  if (escopo.sql) { cond.push(escopo.sql); params.push(...escopo.params); }
  cond.push('m.data_inicio <= ? AND m.data_fim >= ?'); params.push(f.ate, f.de);
  const situacao = get('situacao').toLowerCase() || 'ativas';
  if (situacao === 'ativas') cond.push('m.ativo = 1');
  else if (situacao === 'inativas') cond.push('m.ativo = 0');
  else if (situacao !== 'todas') throw badRequest('Situação inválida (use ativas, inativas ou todas).');
  const tipo = get('tipo').toUpperCase();
  if (tipo) {
    if (!TIPOS.includes(tipo)) throw badRequest('Tipo de meta inválido (use CLIENTE, CLIENTE_PRODUTO ou PRODUTO).');
    cond.push('m.tipo = ?'); params.push(tipo);
  }
  if (f.clienteId) { cond.push("m.tipo IN ('CLIENTE','CLIENTE_PRODUTO') AND m.cliente_id = ?"); params.push(f.clienteId); }
  if (f.semGrupo) cond.push("m.tipo IN ('CLIENTE','CLIENTE_PRODUTO') AND c.grupo_id IS NULL");
  else if (f.grupoId) { cond.push("m.tipo IN ('CLIENTE','CLIENTE_PRODUTO') AND c.grupo_id = ?"); params.push(f.grupoId); }
  if (f.produtoId) { cond.push("m.tipo IN ('PRODUTO','CLIENTE_PRODUTO') AND m.produto_id = ?"); params.push(f.produtoId); }
  if (f.vendedorId) {
    cond.push("((m.tipo IN ('CLIENTE','CLIENTE_PRODUTO') AND c.vendedor_id = ?) OR (m.tipo = 'PRODUTO' AND m.vendedor_id = ?))");
    params.push(f.vendedorId, f.vendedorId);
  }
  // Nomes das metas do recorte (para o filtro "Nome da meta"), antes de filtrar pelo nome.
  const [nomesRows] = await pool.query(
    `SELECT DISTINCT m.nome FROM metas m LEFT JOIN clientes c ON c.id = m.cliente_id
      WHERE ${cond.join(' AND ')} AND m.nome IS NOT NULL ORDER BY m.nome LIMIT 200`, params);
  const nomeMeta = get('nome');
  if (nomeMeta === '-') cond.push('m.nome IS NULL');
  else if (nomeMeta) { cond.push('m.nome = ?'); params.push(nomeMeta); }
  const [rows] = await pool.query(
    `${SELECT_METAS} WHERE ${cond.join(' AND ')} ORDER BY m.data_inicio DESC, m.tipo, m.id DESC LIMIT ?`, [...params, LIMITE_METAS + 1]);
  if (rows.length > LIMITE_METAS) throw new HttpError(422, `Mais de ${LIMITE_METAS} metas para os filtros. Refine o período.`);
  const real = await realizadoDasMetas(pool, rows);
  const metas = rows.map((r) => montarMeta(r, real.get(r.id), usuario));
  return {
    filtros: { de: f.de, ate: f.ate, cliente_id: f.clienteId, grupo_id: f.semGrupo ? 'sem' : f.grupoId, produto_id: f.produtoId, vendedor_id: f.vendedorId, nomes: f.nomes, situacao, tipo: tipo || null, nome: nomeMeta || null },
    nomes_metas: nomesRows.map((r) => r.nome),
    metas,
    totais: totaisMetas(metas),
    margem: MARGEM,
    pode_gerir: podeGerirMetas(usuario),
    regra: 'Realizado = itens dos pedidos que contam (não orçamento; aguardando envio, enviado ao SAP ou confirmado) com data do pedido dentro da vigência da meta. Meta de cliente: pedidos do cliente. Meta de cliente/produto: pedidos do cliente com o produto. Meta de produto: pedidos do representante com o produto. Uma venda conta em todas as metas cujo período a inclui.',
  };
}

async function metaVisivel(conn, usuario, metaId, { paraAtualizar = false } = {}) {
  const id = Number(metaId);
  if (!Number.isInteger(id) || id <= 0) throw notFound('Meta não encontrada.');
  const [[row]] = await conn.query(`${SELECT_METAS} WHERE m.id = ?${paraAtualizar ? ' FOR UPDATE' : ''}`, [id]);
  if (!row) throw notFound('Meta não encontrada.');
  const dono = DO_CLIENTE.has(row.tipo) ? row.cliente_vendedor_id : row.vendedor_id;
  if (!usuario.visaoTotal && !idsCarteira(usuario).includes(Number(dono))) throw notFound('Meta não encontrada.');
  return row;
}

export async function obterMeta(usuario, metaId) {
  const pool = getPool();
  const row = await metaVisivel(pool, usuario, metaId);
  const real = await realizadoDasMetas(pool, [row]);
  const [eventos] = await pool.query(
    `SELECT e.id, e.acao, e.antes, e.depois, e.criado_em, u.nome AS usuario_nome FROM meta_eventos e
       LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.meta_id = ? ORDER BY e.id DESC LIMIT 100`, [row.id]);
  const json = (v) => (v == null ? null : typeof v === 'string' ? JSON.parse(v) : v);
  return { meta: { ...montarMeta(row, real.get(row.id), usuario), eventos: eventos.map((e) => ({ ...e, antes: json(e.antes), depois: json(e.depois) })) } };
}

// ─── Gravação ───────────────────────────────────────────────────────────────

const MAX_OBJETIVO = 1e11;

function objetivo(valor, rotulo, { max = MAX_OBJETIVO, casas = 2 } = {}) {
  if (valor === undefined || valor === null || valor === '') return null;
  const n = Number(String(valor).replace(',', '.'));
  if (!Number.isFinite(n)) throw badRequest(`${rotulo} inválida.`);
  if (n < 0) throw badRequest(`${rotulo} não pode ser negativa.`);
  if (n > max) throw badRequest(`${rotulo} acima do limite permitido.`);
  return casas === 3 ? round3(n) : round2(n);
}

function idOpcional(valor, rotulo) {
  if (valor === undefined || valor === null || valor === '') return null;
  const n = Number(valor);
  if (!Number.isInteger(n) || n <= 0) throw badRequest(`${rotulo} inválido.`);
  return n;
}

// Valida e normaliza os dados da meta (body já mesclado com a meta atual na alteração).
async function dadosMeta(conn, usuario, body) {
  const tipo = texto(body.tipo).toUpperCase();
  if (!TIPOS.includes(tipo)) throw badRequest('Informe o tipo da meta: CLIENTE, CLIENTE_PRODUTO ou PRODUTO.');
  const nome = texto(body.nome).replace(/\s+/g, ' ');
  if (nome.length > 80) throw badRequest('O nome da meta tem no máximo 80 caracteres.');
  const inicio = texto(body.data_inicio).slice(0, 10);
  const fim = texto(body.data_fim).slice(0, 10);
  if (!dataValida(inicio) || !dataValida(fim)) throw badRequest('Informe o período da meta (início e fim, AAAA-MM-DD).');
  if (fim < inicio) throw badRequest('A data final da meta é anterior à inicial.');
  const metaQ = objetivo(body.meta_quantidade, 'Meta de quantidade', { casas: 3 });
  const metaV = objetivo(body.meta_valor, 'Meta de valor');
  const metaM = objetivo(body.meta_margem_pct, 'Meta de margem', { max: 100 });
  if (!(metaQ > 0) && !(metaV > 0) && !(metaM > 0)) throw badRequest('Informe pelo menos um objetivo maior que zero: quantidade, valor ou margem.');
  const observacao = texto(body.observacao).slice(0, 500) || null;
  const row = {
    tipo, nome: nome || null, cliente_id: null, produto_id: null, vendedor_id: null, data_inicio: inicio, data_fim: fim,
    meta_quantidade: metaQ, meta_valor: metaV, meta_margem_pct: metaM, observacao,
  };
  if (tipo === 'CLIENTE') {
    if (idOpcional(body.produto_id, 'Produto')) throw badRequest('Meta de cliente não leva produto. Use uma meta de produto.');
    const clienteId = idOpcional(body.cliente_id, 'Cliente');
    if (!clienteId) throw badRequest('Informe o cliente da meta.');
    const cliente = await clienteDaCarteira(conn, usuario, clienteId); // fora da carteira/equipe → 404
    row.cliente_id = cliente.id;
  } else if (tipo === 'CLIENTE_PRODUTO') {
    const clienteId = idOpcional(body.cliente_id, 'Cliente');
    if (!clienteId) throw badRequest('Informe o cliente da meta.');
    const produtoId = idOpcional(body.produto_id, 'Produto');
    if (!produtoId) throw badRequest('Informe o produto da meta.');
    const cliente = await clienteDaCarteira(conn, usuario, clienteId); // fora da carteira/equipe → 404
    const [[produto]] = await conn.query('SELECT id FROM produtos WHERE id = ?', [produtoId]);
    if (!produto) throw badRequest('Produto não encontrado.');
    row.cliente_id = cliente.id;
    row.produto_id = produto.id;
  } else {
    if (idOpcional(body.cliente_id, 'Cliente')) throw badRequest('Meta de produto não leva cliente. Use uma meta de cliente.');
    const produtoId = idOpcional(body.produto_id, 'Produto');
    if (!produtoId) throw badRequest('Informe o produto da meta.');
    const vendedorId = idOpcional(body.vendedor_id, 'Representante');
    if (!vendedorId) throw badRequest('Informe o representante da meta de produto.');
    if (!noEscopo(usuario, vendedorId)) throw forbidden('Você só cadastra metas para representantes da sua equipe.');
    const [[produto]] = await conn.query('SELECT id FROM produtos WHERE id = ?', [produtoId]);
    if (!produto) throw badRequest('Produto não encontrado.');
    const [[vend]] = await conn.query('SELECT id, perfil FROM usuarios WHERE id = ?', [vendedorId]);
    if (!vend) throw badRequest('Representante não encontrado.');
    if (!['VENDEDOR', 'GERENTE'].includes(vend.perfil)) throw badRequest('O usuário escolhido não é representante nem Comercial.');
    row.produto_id = produto.id;
    row.vendedor_id = vend.id;
  }
  return row;
}

const CAMPOS = ['tipo', 'nome', 'cliente_id', 'produto_id', 'vendedor_id', 'data_inicio', 'data_fim', 'meta_quantidade', 'meta_valor', 'meta_margem_pct', 'observacao'];

async function semDuplicada(conn, row, ignorarId = null) {
  const [[dup]] = await conn.query(
    `SELECT id FROM metas WHERE ativo = 1 AND tipo = ? AND cliente_id <=> ? AND produto_id <=> ? AND vendedor_id <=> ?
        AND data_inicio = ? AND data_fim = ? AND LOWER(IFNULL(nome, '')) = LOWER(?) ${ignorarId ? 'AND id <> ?' : ''} LIMIT 1 FOR UPDATE`,
    [row.tipo, row.cliente_id, row.produto_id, row.vendedor_id, row.data_inicio, row.data_fim, row.nome ?? '', ...(ignorarId ? [ignorarId] : [])]);
  if (dup) throw conflict('Já existe uma meta ativa igual (mesmo nome, tipo, alvo, representante e período).', { meta_id: dup.id });
}

const duplicada = (e) => (e?.code === 'ER_DUP_ENTRY' ? conflict('Já existe uma meta ativa igual (mesmo nome, tipo, alvo, representante e período).') : e);

async function registrarEvento(conn, usuario, metaId, acao, antes, depois) {
  await conn.query('INSERT INTO meta_eventos (meta_id, usuario_id, acao, antes, depois) VALUES (?, ?, ?, ?, ?)',
    [metaId, usuario.id, acao, antes ? JSON.stringify(antes) : null, depois ? JSON.stringify(depois) : null]);
}

async function inserirMeta(conn, usuario, body) {
  const row = await dadosMeta(conn, usuario, body ?? {});
  await semDuplicada(conn, row);
  const [r] = await conn.query(
    `INSERT INTO metas (${CAMPOS.join(', ')}, ativo, criado_por, atualizado_por) VALUES (${CAMPOS.map(() => '?').join(', ')}, 1, ?, ?)`,
    [...CAMPOS.map((c) => row[c]), usuario.id, usuario.id]).catch((e) => { throw duplicada(e); });
  await registrarEvento(conn, usuario, r.insertId, 'CRIADA', null, row);
  return r.insertId;
}

export async function criarMeta(usuario, body) {
  exigirGestor(usuario);
  const id = await withTransaction((conn) => inserirMeta(conn, usuario, body));
  return obterMeta(usuario, id);
}

const NUMERICOS = new Set(['cliente_id', 'produto_id', 'vendedor_id', 'meta_quantidade', 'meta_valor', 'meta_margem_pct']);
const normalizar = (campo, v) => (v == null ? null : NUMERICOS.has(campo) ? Number(v) : String(v));

export async function alterarMeta(usuario, metaId, body) {
  exigirGestor(usuario);
  const id = await withTransaction((conn) => atualizarMeta(conn, usuario, metaId, body));
  return obterMeta(usuario, id);
}

async function atualizarMeta(conn, usuario, metaId, body, info = {}) {
  {
    const atual = await metaVisivel(conn, usuario, metaId, { paraAtualizar: true });
    const b = body ?? {};
    if (b.tipo !== undefined && texto(b.tipo).toUpperCase() !== atual.tipo) throw badRequest('O tipo da meta não pode ser alterado. Desative esta e crie outra.');
    const base = Object.fromEntries(CAMPOS.map((c) => [c, atual[c]]));
    base.data_inicio = String(atual.data_inicio).slice(0, 10);
    base.data_fim = String(atual.data_fim).slice(0, 10);
    const mescla = { ...base };
    for (const c of CAMPOS) if (b[c] !== undefined) mescla[c] = b[c];
    if (DO_CLIENTE.has(atual.tipo)) mescla.vendedor_id = null;
    const row = await dadosMeta(conn, usuario, mescla);
    let ativo = Number(atual.ativo);
    if (b.ativo !== undefined) ativo = b.ativo === true || b.ativo === 1 || b.ativo === '1' || b.ativo === 'true' ? 1 : 0;
    if (ativo) await semDuplicada(conn, row, atual.id);
    const mudou = CAMPOS.filter((c) => normalizar(c, row[c]) !== normalizar(c, base[c]));
    if (!mudou.length && ativo === Number(atual.ativo)) return atual.id;
    info.mudou = true;
    await conn.query(
      `UPDATE metas SET ${CAMPOS.map((c) => `\`${c}\` = ?`).join(', ')}, ativo = ?, atualizado_por = ? WHERE id = ?`,
      [...CAMPOS.map((c) => row[c]), ativo, usuario.id, atual.id]).catch((e) => { throw duplicada(e); });
    const antes = Object.fromEntries(mudou.map((c) => [c, base[c] ?? null]));
    const depois = Object.fromEntries(mudou.map((c) => [c, row[c] ?? null]));
    if (ativo !== Number(atual.ativo)) { antes.ativo = Number(atual.ativo); depois.ativo = ativo; }
    await registrarEvento(conn, usuario, atual.id, ativo === Number(atual.ativo) ? 'ALTERADA' : (ativo ? 'REATIVADA' : 'DESATIVADA'), antes, depois);
    return atual.id;
  }
}

async function inativarMeta(conn, usuario, metaId) {
  const atual = await metaVisivel(conn, usuario, metaId, { paraAtualizar: true });
  // Comercial só desativa meta que ele mesmo poderia cadastrar (a visibilidade já usa a mesma carteira/equipe).
  if (atual.ativo) {
    await conn.query('UPDATE metas SET ativo = 0, atualizado_por = ? WHERE id = ?', [usuario.id, atual.id]);
    await registrarEvento(conn, usuario, atual.id, 'DESATIVADA', { ativo: 1 }, { ativo: 0 });
  }
  return atual;
}

export async function desativarMeta(usuario, metaId) {
  exigirGestor(usuario);
  const id = await withTransaction(async (conn) => (await inativarMeta(conn, usuario, metaId)).id);
  return obterMeta(usuario, id);
}

// ─── Lote (cadastro em lote, 2026-12-30) ────────────────────────────────────
// Um lote = metas com o mesmo alvo principal (cliente, ou representante nas metas de produto), período e nome. Não há
// coluna de lote: a tela agrupa por essa chave. Body:
//   { tipo, nome, cliente_id | vendedor_id, data_inicio, data_fim, observacao,
//     itens: [{ id?, produto_id, meta_quantidade, meta_valor, meta_margem_pct }],   ← CLIENTE_PRODUTO / PRODUTO
//     meta_cliente: { id?, meta_quantidade, meta_valor, meta_margem_pct } | null,    ← CLIENTE e (opcional) CLIENTE_PRODUTO
//     remover_ids: [id] }                                                            ← edição: metas tiradas do lote
// Tudo numa transação: um erro em qualquer item desfaz o lote inteiro. Metas tiradas do lote são desativadas (não
// apagadas). Metas já existentes (id) precisam ser do mesmo usuário-escopo e do tipo certo.
const MAX_ITENS_LOTE = 500;

export async function salvarLote(usuario, body) {
  exigirGestor(usuario);
  const b = body ?? {};
  const tipo = texto(b.tipo).toUpperCase();
  if (!TIPOS.includes(tipo)) throw badRequest('Informe o tipo da meta: CLIENTE, CLIENTE_PRODUTO ou PRODUTO.');
  const itens = Array.isArray(b.itens) ? b.itens : [];
  const remover = (Array.isArray(b.remover_ids) ? b.remover_ids : []).map((v) => idOpcional(v, 'Meta'));
  const metaCliente = b.meta_cliente && typeof b.meta_cliente === 'object' ? b.meta_cliente : null;
  if (tipo === 'CLIENTE' && itens.length) throw badRequest('Meta de cliente não leva produtos. Use o tipo Cliente / produto.');
  if (tipo === 'PRODUTO' && metaCliente) throw badRequest('Meta de produto do representante não leva meta de cliente.');
  if (tipo === 'CLIENTE' && !metaCliente) throw badRequest('Informe os objetivos da meta do cliente.');
  if (tipo !== 'CLIENTE' && !itens.length) throw badRequest('Adicione pelo menos um produto ao lote.');
  if (itens.length > MAX_ITENS_LOTE) throw badRequest(`O lote aceita no máximo ${MAX_ITENS_LOTE} produtos.`);
  const produtos = itens.map((i) => Number(i?.produto_id));
  const repetido = produtos.find((p, k) => produtos.indexOf(p) !== k);
  if (repetido) throw badRequest('O mesmo produto aparece duas vezes no lote.');

  const comum = {
    tipo, nome: b.nome, data_inicio: b.data_inicio, data_fim: b.data_fim, observacao: b.observacao,
    cliente_id: tipo === 'PRODUTO' ? null : b.cliente_id, vendedor_id: tipo === 'PRODUTO' ? b.vendedor_id : null,
  };
  const objetivos = (o) => ({ meta_quantidade: o.meta_quantidade, meta_valor: o.meta_valor, meta_margem_pct: o.meta_margem_pct });
  const resultado = await withTransaction(async (conn) => {
    const r = { criadas: 0, alteradas: 0, desativadas: 0, ids: [] };
    // Desativa primeiro: um produto tirado e incluído de novo não conflita com ele mesmo.
    for (const id of remover) {
      const m = await inativarMeta(conn, usuario, id);
      if (m.ativo) r.desativadas += 1;
    }
    const conflitos = [];
    const gravar = async (id, dados, rotulo) => {
      try {
        if (id) {
          const atual = await metaVisivel(conn, usuario, id);
          if (atual.tipo !== dados.tipo) throw badRequest('Meta de outro tipo não pode entrar neste lote.');
          const info = {};
          r.ids.push(await atualizarMeta(conn, usuario, id, { ...dados, ativo: true }, info));
          if (info.mudou) r.alteradas += 1;
        } else {
          r.ids.push(await inserirMeta(conn, usuario, dados));
          r.criadas += 1;
        }
      } catch (e) {
        if (e instanceof HttpError && e.statusCode === 409) { conflitos.push(rotulo); return; }
        if (e instanceof HttpError && e.statusCode === 400) throw badRequest(`${rotulo}: ${e.message}`);
        throw e;
      }
    };
    if (metaCliente) {
      await gravar(idOpcional(metaCliente.id, 'Meta'), { ...comum, tipo: 'CLIENTE', ...objetivos(metaCliente) }, 'Meta do cliente');
    }
    for (const i of itens) {
      const [[p]] = await conn.query('SELECT codigo_sap FROM produtos WHERE id = ?', [Number(i?.produto_id) || 0]);
      await gravar(idOpcional(i?.id, 'Meta'), { ...comum, produto_id: i?.produto_id, ...objetivos(i ?? {}) }, `Produto ${p?.codigo_sap ?? i?.produto_id ?? '?'}`);
    }
    if (conflitos.length) {
      throw conflict(`Já existe meta ativa igual (mesmo nome e período) para: ${conflitos.join(', ')}. Nada foi gravado.`, { conflitos });
    }
    return r;
  });
  return resultado;
}
