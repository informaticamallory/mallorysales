// Grupos de clientes e polos (Etapa 2).
//
// Modelo (decisão do dono do produto): cada cadastro de cliente é um POLO (filial/unidade, com CNPJ e pedidos
// próprios). O GRUPO DE CLIENTES reúne polos: clientes.grupo_id (NULL = "Sem grupo").
//
// Acesso (sempre no backend):
//   - A árvore mostra só os polos da carteira do usuário e só os grupos que têm algum desses polos. Totais e produtos
//     somam apenas os polos e pedidos visíveis ao usuário.
//   - Criar grupo e vincular/desvincular polo: Admin e Comercial (polo da própria carteira). Editar ou excluir grupo:
//     Admin; Comercial só quando todos os polos do grupo são da carteira dele. Representante só consulta
//     (criação/edição pelo Representante é decisão pendente).
import { pode } from '../auth/permissoes.js';
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/http.js';
import { dataValida, hojeOperacao } from '../utils/datas.js';
import { clienteDaCarteira, filtroCarteiraClientes, filtroCarteiraPedidos, idsCarteira } from './acesso.js';
import { registrarEvento } from './adminCadastrosService.js';

// ─── Classificação do histórico comercial ────────────────────────────────────
// Compra = pedido liberado no CRM (decisão do dono do produto, com o SAP adiado). Aguardando aprovação ou com erro
// = pedido pendente. Orçamento à parte. Cancelados e reprovados não entram no histórico.
export const STATUS_COMPRA = ['PENDENTE_TXT', 'TXT_GERADO', 'ENVIADO_SAP', 'IMPORTADO'];
export const STATUS_PENDENTE = ['AGUARDANDO_APROVACAO', 'ERRO_SAP', 'RASCUNHO'];
const lista = (xs) => xs.map((s) => `'${s}'`).join(',');
export const SQL_COMPRA = `(COALESCE(p.pedido_orcamento, 0) = 0 AND p.status IN (${lista(STATUS_COMPRA)}))`;
export const SQL_CLASSE = `CASE
  WHEN p.status IN ('CANCELADO','REPROVADO') THEN NULL
  WHEN COALESCE(p.pedido_orcamento, 0) = 1 THEN 'ORCAMENTO'
  WHEN p.status IN (${lista(STATUS_COMPRA)}) THEN 'COMPRA'
  WHEN p.status IN (${lista(STATUS_PENDENTE)}) THEN 'PENDENTE'
  ELSE NULL END`;
export const SQL_DATA = 'DATE(COALESCE(p.created_at, p.criado_em))';

export function periodo(searchParams) {
  const hoje = hojeOperacao();
  const ate = searchParams?.get?.('ate') || hoje;
  let de = searchParams?.get?.('de');
  if (!de) {
    const d = new Date(`${ate}T12:00:00Z`);
    d.setUTCFullYear(d.getUTCFullYear() - 1);
    de = d.toISOString().slice(0, 10);
  }
  if (!dataValida(de) || !dataValida(ate)) throw badRequest('Período inválido (use AAAA-MM-DD).');
  if (de > ate) throw badRequest('A data inicial do período é maior que a final.');
  return { de, ate };
}

const texto = (v) => (v == null ? '' : String(v).trim());
const podeGerir = (u) => pode(u, 'gerir_grupos');

function exigirGestor(usuario) {
  if (!podeGerir(usuario)) {
    throw forbidden('Criar e editar grupos e vincular clientes é feito pelo Comercial ou pelo Admin.');
  }
}

// Grupo visível ao usuário: Admin vê todos; demais veem grupos com algum polo da carteira ou criados por eles.
async function grupoVisivel(conn, usuario, grupoId, { paraAtualizar = false } = {}) {
  const id = Number(grupoId);
  if (!Number.isInteger(id) || id <= 0) throw notFound('Grupo não encontrado.');
  const [[g]] = await conn.query(`SELECT * FROM grupos_clientes WHERE id = ?${paraAtualizar ? ' FOR UPDATE' : ''}`, [id]);
  if (!g) throw notFound('Grupo não encontrado.');
  if (usuario.visaoTotal || Number(g.criado_por) === Number(usuario.id)) return g;
  const [[v]] = await conn.query('SELECT COUNT(*) AS n FROM clientes WHERE grupo_id = ? AND vendedor_id IN (?)', [id, idsCarteira(usuario)]);
  if (!v.n) throw notFound('Grupo não encontrado.');
  return g;
}

async function todosPolosNaCarteira(conn, usuario, grupoId) {
  if (usuario.visaoTotal) return true;
  const [[r]] = await conn.query(
    'SELECT COUNT(*) AS fora FROM clientes WHERE grupo_id = ? AND (vendedor_id IS NULL OR vendedor_id NOT IN (?))', [grupoId, idsCarteira(usuario)]);
  return Number(r.fora) === 0;
}

export async function grupoParaVincular(conn, usuario, grupoId) {
  exigirGestor(usuario);
  const g = await grupoVisivel(conn, usuario, grupoId);
  if (!g.ativo) throw badRequest('O grupo está inativo.');
  return g;
}

// ─── Árvore Grupo → Polo → Produtos ──────────────────────────────────────────

export async function arvore(usuario, searchParams) {
  const pool = getPool();
  const { de, ate } = periodo(searchParams);
  const busca = texto(searchParams?.get?.('busca')).toLowerCase();
  const escopoC = filtroCarteiraClientes(usuario, 'c');
  const [polos] = await pool.query(
    `SELECT c.id, c.razao_social, c.nome_fantasia, c.cnpj, c.documento, c.cidade, c.uf, c.grupo_id, c.ativo, c.bloqueado,
            c.cadastro_situacao, c.vendedor_id, u.nome AS representante
       FROM clientes c LEFT JOIN usuarios u ON u.id = c.vendedor_id
      ${escopoC.sql ? `WHERE ${escopoC.sql}` : ''}
      ORDER BY COALESCE(c.nome_fantasia, c.razao_social) LIMIT 5000`, escopoC.params);
  const idsPolos = polos.map((p) => p.id);

  const [grupos] = await pool.query(
    `SELECT g.id, g.nome, g.observacao, g.ativo, g.criado_por FROM grupos_clientes g
      ${usuario.visaoTotal ? '' : 'WHERE g.id IN (?) OR g.criado_por = ?'} ORDER BY g.nome`,
    usuario.visaoTotal ? [] : [[...new Set(polos.map((p) => p.grupo_id).filter(Boolean)), 0], usuario.id]);

  const compras = new Map();
  const produtos = new Map();
  const ultimas = new Map();
  if (idsPolos.length) {
    const escopoP = filtroCarteiraPedidos(usuario, 'p');
    const extra = escopoP.sql ? `AND ${escopoP.sql}` : '';
    const [ag] = await pool.query(
      `SELECT p.cliente_id, ${SQL_CLASSE} AS classe, COUNT(*) AS documentos, COALESCE(SUM(p.valor_total), 0) AS valor
         FROM pedidos p WHERE p.cliente_id IN (?) AND ${SQL_DATA} BETWEEN ? AND ? ${extra}
        GROUP BY p.cliente_id, classe`, [idsPolos, de, ate, ...escopoP.params]);
    for (const r of ag) {
      if (!r.classe) continue;
      const atual = compras.get(r.cliente_id) ?? { COMPRA: { documentos: 0, valor: 0 }, PENDENTE: { documentos: 0, valor: 0 }, ORCAMENTO: { documentos: 0, valor: 0 } };
      atual[r.classe] = { documentos: Number(r.documentos), valor: Number(r.valor) };
      compras.set(r.cliente_id, atual);
    }
    const [ult] = await pool.query(
      `SELECT p.cliente_id, MAX(${SQL_DATA}) AS ultima FROM pedidos p WHERE p.cliente_id IN (?) AND ${SQL_COMPRA} ${extra} GROUP BY p.cliente_id`,
      [idsPolos, ...escopoP.params]);
    for (const r of ult) ultimas.set(r.cliente_id, r.ultima);
    const [prod] = await pool.query(
      `SELECT p.cliente_id, i.produto_id, MAX(i.codigo) AS codigo, MAX(i.descricao) AS descricao,
              SUM(i.quantidade) AS quantidade, SUM(i.valor_total) AS valor
         FROM pedidos p JOIN pedido_itens i ON i.pedido_id = p.id
        WHERE p.cliente_id IN (?) AND ${SQL_COMPRA} AND ${SQL_DATA} BETWEEN ? AND ? ${extra}
        GROUP BY p.cliente_id, i.produto_id`, [idsPolos, de, ate, ...escopoP.params]);
    for (const r of prod) {
      const l = produtos.get(r.cliente_id) ?? [];
      l.push({ produto_id: r.produto_id, codigo: r.codigo, descricao: r.descricao, quantidade: Number(r.quantidade), valor: Number(r.valor) });
      produtos.set(r.cliente_id, l);
    }
  }

  const vazio = { COMPRA: { documentos: 0, valor: 0 }, PENDENTE: { documentos: 0, valor: 0 }, ORCAMENTO: { documentos: 0, valor: 0 } };
  const montarPolo = (p) => ({
    id: p.id,
    nome: p.nome_fantasia || p.razao_social,
    razao_social: p.razao_social,
    cnpj: p.cnpj || p.documento || null,
    cidade: p.cidade,
    uf: p.uf,
    ativo: Boolean(p.ativo),
    bloqueado: Boolean(p.bloqueado),
    cadastro_situacao: p.cadastro_situacao,
    representante: p.representante,
    grupo_id: p.grupo_id,
    resumo: compras.get(p.id) ?? vazio,
    ultima_compra: ultimas.get(p.id) ?? null,
    produtos: (produtos.get(p.id) ?? []).sort((a, b) => b.quantidade - a.quantidade || b.valor - a.valor).slice(0, 5),
  });
  const somar = (ps) => ({
    polos: ps.length,
    compras: ps.reduce((s, p) => s + p.resumo.COMPRA.documentos, 0),
    valor_compras: Math.round(ps.reduce((s, p) => s + p.resumo.COMPRA.valor, 0) * 100) / 100,
  });
  const casa = (s) => !busca || String(s ?? '').toLowerCase().includes(busca);
  const poloCasa = (p) => casa(p.nome_fantasia) || casa(p.razao_social) || casa(p.cnpj) || casa(p.documento) || casa(p.cidade);

  const fora = new Map();
  if (!usuario.visaoTotal && grupos.length) {
    const [r] = await pool.query(
      `SELECT grupo_id, SUM(vendedor_id IS NULL OR vendedor_id NOT IN (?)) AS fora FROM clientes WHERE grupo_id IN (?) GROUP BY grupo_id`,
      [idsCarteira(usuario), grupos.map((g) => g.id)]);
    for (const x of r) fora.set(x.grupo_id, Number(x.fora));
  }

  const resultado = [];
  for (const g of grupos) {
    const doGrupo = polos.filter((p) => p.grupo_id === g.id);
    const ps = (casa(g.nome) ? doGrupo : doGrupo.filter(poloCasa)).map(montarPolo);
    if (busca && !ps.length && !casa(g.nome)) continue;
    const gestor = podeGerir(usuario);
    resultado.push({
      id: g.id, nome: g.nome, observacao: g.observacao, ativo: Boolean(g.ativo),
      polos: ps, totais: somar(ps),
      pode_editar: usuario.isAdmin || (gestor && (fora.get(g.id) ?? 0) === 0),
      pode_excluir: (usuario.isAdmin || (gestor && Number(g.criado_por) === Number(usuario.id))) && doGrupo.length === 0 && (fora.get(g.id) ?? 0) === 0,
    });
  }
  const semGrupo = polos.filter((p) => !p.grupo_id && poloCasa(p)).map(montarPolo);
  return {
    periodo: { de, ate },
    grupos: resultado,
    sem_grupo: { polos: semGrupo, totais: somar(semGrupo) },
    permissoes: { gerir_grupos: podeGerir(usuario), vincular_polos: podeGerir(usuario) },
    observacao: 'Compras = pedidos liberados no CRM no período. Pedidos pendentes e orçamentos aparecem à parte. '
      + 'Compras feitas fora do CRM (histórico anterior) ainda não têm origem definida e não aparecem.',
  };
}

// ─── Manutenção dos grupos ───────────────────────────────────────────────────

function dadosGrupo(body, { exigirNome }) {
  const out = {};
  if (exigirNome || body.nome !== undefined) {
    const nome = texto(body.nome);
    if (!nome) throw badRequest('Informe o nome do grupo.');
    if (nome.length > 160) throw badRequest('Nome do grupo com no máximo 160 caracteres.');
    out.nome = nome;
  }
  if (body.observacao !== undefined) out.observacao = texto(body.observacao).slice(0, 500) || null;
  if (body.ativo !== undefined) out.ativo = body.ativo === true || body.ativo === 1 || body.ativo === '1' || body.ativo === 'true' ? 1 : 0;
  return out;
}

const duplicado = (e) => (e?.code === 'ER_DUP_ENTRY' ? conflict('Já existe um grupo com este nome.') : e);

export async function criarGrupo(usuario, body) {
  exigirGestor(usuario);
  const row = dadosGrupo(body ?? {}, { exigirNome: true });
  return withTransaction(async (conn) => {
    const [r] = await conn.query('INSERT INTO grupos_clientes (nome, observacao, ativo, criado_por, atualizado_por) VALUES (?, ?, ?, ?, ?)',
      [row.nome, row.observacao ?? null, row.ativo ?? 1, usuario.id, usuario.id]).catch((e) => { throw duplicado(e); });
    await registrarEvento(conn, usuario, 'grupo_cliente', r.insertId, 'CRIADO', null, row);
    const [[g]] = await conn.query('SELECT * FROM grupos_clientes WHERE id = ?', [r.insertId]);
    return { grupo: g };
  });
}

export async function alterarGrupo(usuario, grupoId, body) {
  exigirGestor(usuario);
  const row = dadosGrupo(body ?? {}, { exigirNome: false });
  return withTransaction(async (conn) => {
    const atual = await grupoVisivel(conn, usuario, grupoId, { paraAtualizar: true });
    if (!(await todosPolosNaCarteira(conn, usuario, atual.id))) {
      throw forbidden('Este grupo tem clientes de outras carteiras. A alteração é feita pelo Admin.');
    }
    const campos = Object.keys(row);
    if (campos.length) {
      await conn.query(`UPDATE grupos_clientes SET ${campos.map((c) => `\`${c}\` = ?`).join(', ')}, atualizado_por = ? WHERE id = ?`,
        [...campos.map((c) => row[c]), usuario.id, atual.id]).catch((e) => { throw duplicado(e); });
      const antes = Object.fromEntries(campos.map((c) => [c, atual[c]]));
      await registrarEvento(conn, usuario, 'grupo_cliente', atual.id, 'ALTERADO', antes, row);
    }
    const [[g]] = await conn.query('SELECT * FROM grupos_clientes WHERE id = ?', [atual.id]);
    return { grupo: g };
  });
}

export async function excluirGrupo(usuario, grupoId) {
  exigirGestor(usuario);
  return withTransaction(async (conn) => {
    const g = await grupoVisivel(conn, usuario, grupoId, { paraAtualizar: true });
    if (!usuario.isAdmin && Number(g.criado_por) !== Number(usuario.id)) throw forbidden('Só quem criou o grupo ou o Admin pode excluí-lo.');
    const [[n]] = await conn.query('SELECT COUNT(*) AS n FROM clientes WHERE grupo_id = ?', [g.id]);
    if (n.n > 0) throw conflict('O grupo ainda tem clientes. Desvincule os clientes ou inative o grupo.');
    await conn.query('DELETE FROM grupos_clientes WHERE id = ?', [g.id]);
    await registrarEvento(conn, usuario, 'grupo_cliente', g.id, 'EXCLUIDO', { nome: g.nome }, null);
    return { ok: true };
  });
}

// Vincula (grupo_id) ou desvincula (null) um polo da carteira do usuário.
export async function vincularPolo(usuario, poloId, body) {
  exigirGestor(usuario);
  return withTransaction(async (conn) => {
    const polo = await clienteDaCarteira(conn, usuario, poloId, { paraAtualizar: true });
    const destino = body?.grupo_id == null || body.grupo_id === '' ? null : (await grupoParaVincular(conn, usuario, body.grupo_id)).id;
    if ((polo.grupo_id ?? null) !== destino) {
      await conn.query('UPDATE clientes SET grupo_id = ? WHERE id = ?', [destino, polo.id]);
      await registrarEvento(conn, usuario, 'polo_grupo', polo.id, 'ALTERADO', { grupo_id: polo.grupo_id ?? null }, { grupo_id: destino });
    }
    return { polo_id: polo.id, grupo_id: destino };
  });
}
