// Aba "Perfis e áreas" da Administração: perfis de acesso (tipo base + permissões) e áreas de venda (membros).
// Só o Admin. O perfil Admin é do sistema: não muda de tipo nem de permissões.
import { getPool, withTransaction } from '../db/pool.js';
import { PERMISSOES, permissoesValidas, lerPermissoes } from '../auth/permissoes.js';
import { revogarSessoesDoUsuario } from '../auth/sessao.js';
import { exigirAdmin } from './acesso.js';
import { registrarEvento } from './adminCadastrosService.js';
import { badRequest, conflict, notFound } from '../utils/http.js';

const BASES = ['VENDEDOR', 'GERENTE', 'ADMIN'];
const texto = (v) => (v == null ? '' : String(v).trim());
const ids = (lista) => [...new Set((Array.isArray(lista) ? lista : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];

export async function painelPerfis(usuario) {
  exigirAdmin(usuario);
  const pool = getPool();
  const [perfis] = await pool.query(
    `SELECT pa.*, (SELECT COUNT(*) FROM usuarios u WHERE u.perfil_acesso_id = pa.id) AS usuarios
       FROM perfis_acesso pa ORDER BY FIELD(pa.base, 'VENDEDOR', 'GERENTE', 'ADMIN'), pa.nome`);
  const [areas] = await pool.query('SELECT * FROM areas ORDER BY nome');
  const [membros] = await pool.query(
    `SELECT ua.area_id, u.id, u.nome, u.perfil, u.cargo, u.ativo FROM usuario_areas ua JOIN usuarios u ON u.id = ua.usuario_id ORDER BY u.nome`);
  return {
    permissoes: PERMISSOES,
    perfis: perfis.map((p) => ({
      id: p.id, nome: p.nome, base: p.base, descricao: p.descricao, sistema: Boolean(p.sistema), ativo: Boolean(p.ativo),
      permissoes: lerPermissoes(p.base, p.permissoes ?? []), usuarios: Number(p.usuarios),
    })),
    areas: areas.map((a) => ({
      id: a.id, nome: a.nome, ativo: Boolean(a.ativo),
      membros: membros.filter((m) => m.area_id === a.id).map((m) => ({ id: m.id, nome: m.nome, perfil: m.perfil, cargo: m.cargo, ativo: Boolean(m.ativo) })),
    })),
  };
}

async function gravar(fn) {
  try {
    return await fn();
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') throw conflict('Já existe um registro com este nome.');
    throw error;
  }
}

export async function salvarPerfil(usuario, id, body = {}) {
  exigirAdmin(usuario);
  const nome = texto(body.nome);
  if (!nome || nome.length > 60) throw badRequest('Informe o nome do perfil (até 60 caracteres).');
  const descricao = texto(body.descricao).slice(0, 255) || null;
  const ativo = body.ativo === undefined ? 1 : (body.ativo ? 1 : 0);

  return gravar(() => withTransaction(async (conn) => {
    const [[atual]] = id ? await conn.query('SELECT * FROM perfis_acesso WHERE id = ? FOR UPDATE', [id]) : [[null]];
    if (id && !atual) throw notFound('Perfil não encontrado.');
    let base = texto(body.base).toUpperCase() || atual?.base || 'VENDEDOR';
    if (!BASES.includes(base)) throw badRequest('Tipo do perfil inválido.');
    if (atual?.sistema && (base !== atual.base || !ativo)) throw badRequest('O perfil Admin é do sistema: não muda de tipo nem pode ser desativado.');
    if (!atual && base === 'ADMIN') throw badRequest('Só existe um perfil Admin (do sistema).');
    if (atual?.sistema) base = 'ADMIN';
    const permissoes = permissoesValidas(base, body.permissoes);
    const [[{ n }]] = id ? await conn.query('SELECT COUNT(*) n FROM usuarios WHERE perfil_acesso_id = ?', [id]) : [[{ n: 0 }]];
    if (atual && !ativo && n > 0) throw badRequest(`Há ${n} usuário(s) neste perfil: mude-os de perfil antes de desativá-lo.`);

    let perfilId = id;
    if (atual) {
      await conn.query('UPDATE perfis_acesso SET nome = ?, base = ?, permissoes = ?, descricao = ?, ativo = ? WHERE id = ?',
        [nome, base, JSON.stringify(permissoes), descricao, ativo, id]);
    } else {
      const [r] = await conn.query('INSERT INTO perfis_acesso (nome, base, permissoes, descricao, ativo) VALUES (?, ?, ?, ?, ?)',
        [nome, base, JSON.stringify(permissoes), descricao, ativo]);
      perfilId = r.insertId;
    }
    const antes = atual && { nome: atual.nome, base: atual.base, permissoes: lerPermissoes(atual.base, atual.permissoes ?? []), ativo: atual.ativo };
    await registrarEvento(conn, usuario, 'perfil_acesso', perfilId, atual ? 'ALTERADO' : 'CRIADO', antes, { nome, base, permissoes, ativo });

    // Mudou o tipo: os usuários do perfil passam ao novo tipo e as sessões abertas são encerradas.
    let revogar = [];
    if (atual && base !== atual.base) {
      const [us] = await conn.query('SELECT id FROM usuarios WHERE perfil_acesso_id = ?', [id]);
      if (us.some((u) => Number(u.id) === Number(usuario.id))) throw badRequest('Você não pode mudar o tipo do próprio perfil.');
      await conn.query('UPDATE usuarios SET perfil = ? WHERE perfil_acesso_id = ?', [base, id]);
      revogar = us.map((u) => u.id);
    }
    return { id: perfilId, revogar };
  })).then(async ({ id: perfilId, revogar }) => {
    for (const uid of revogar) await revogarSessoesDoUsuario(uid);
    return { id: perfilId };
  });
}

export async function salvarArea(usuario, id, body = {}) {
  exigirAdmin(usuario);
  const nome = texto(body.nome);
  if (!nome || nome.length > 120) throw badRequest('Informe o nome da área (até 120 caracteres).');
  const ativo = body.ativo === undefined ? 1 : (body.ativo ? 1 : 0);
  const membros = body.membros === undefined ? null : ids(body.membros);

  return gravar(() => withTransaction(async (conn) => {
    const [[atual]] = id ? await conn.query('SELECT * FROM areas WHERE id = ? FOR UPDATE', [id]) : [[null]];
    if (id && !atual) throw notFound('Área não encontrada.');
    let areaId = id;
    if (atual) await conn.query('UPDATE areas SET nome = ?, ativo = ? WHERE id = ?', [nome, ativo, id]);
    else areaId = (await conn.query('INSERT INTO areas (nome, ativo) VALUES (?, ?)', [nome, ativo]))[0].insertId;

    let antesMembros = [];
    if (membros) {
      const [validos] = membros.length ? await conn.query("SELECT id FROM usuarios WHERE id IN (?) AND perfil <> 'ADMIN'", [membros]) : [[]];
      if (validos.length !== membros.length) throw badRequest('Membro inválido: escolha representantes ou usuários Comercial.');
      [antesMembros] = await conn.query('SELECT usuario_id FROM usuario_areas WHERE area_id = ?', [areaId]);
      await conn.query('DELETE FROM usuario_areas WHERE area_id = ?', [areaId]);
      if (membros.length) await conn.query('INSERT INTO usuario_areas (usuario_id, area_id) VALUES ?', [membros.map((m) => [m, areaId])]);
    }
    await registrarEvento(conn, usuario, 'area', areaId, atual ? 'ALTERADO' : 'CRIADO',
      atual ? { nome: atual.nome, ativo: atual.ativo, ...(membros ? { membros: antesMembros.map((m) => m.usuario_id) } : {}) } : null,
      { nome, ativo, ...(membros ? { membros } : {}) });
    return { id: areaId };
  }));
}

// Usado no cadastro do usuário e na importação: substitui as áreas do usuário.
export async function definirAreasDoUsuario(conn, usuarioId, areaIds) {
  const lista = ids(areaIds);
  if (lista.length) {
    const [validas] = await conn.query('SELECT id FROM areas WHERE id IN (?)', [lista]);
    if (validas.length !== lista.length) throw badRequest('Área inválida.');
  }
  await conn.query('DELETE FROM usuario_areas WHERE usuario_id = ?', [usuarioId]);
  if (lista.length) await conn.query('INSERT INTO usuario_areas (usuario_id, area_id) VALUES ?', [lista.map((a) => [usuarioId, a])]);
}
