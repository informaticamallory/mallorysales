import { createHash, randomBytes } from 'node:crypto';
import { sessaoTtlHoras } from '../config.js';
import { getPool } from '../db/pool.js';
import { hashFicticioParaTempoConstante, hashSenha, verificarSenha } from './senha.js';
import { lerPermissoes } from './permissoes.js';
import { badRequest, unauthorized } from '../utils/http.js';

const sha256 = (valor) => createHash('sha256').update(valor).digest('hex');

// Perfis com visão de todas as carteiras. Desde a Fase 2 o GERENTE vê a própria carteira e a da
// equipe (representantes com usuarios.gerente_id = ele), definida pelo administrador.
// Etapa 1: os códigos internos continuam VENDEDOR / GERENTE / ADMIN; na tela eles se chamam
// Representante / Comercial / Admin (ver PERFIL_ROTULO).
export const PERFIS_VISAO_TOTAL = new Set(['ADMIN']);
export const PERFIL_ROTULO = { VENDEDOR: 'Representante', GERENTE: 'Comercial', ADMIN: 'Admin' };

export function usuarioPublico(row) {
  return {
    id: row.id,
    login: row.login,
    nome: row.nome,
    email: row.email,
    perfil: row.perfil,
    perfilRotulo: PERFIL_ROTULO[row.perfil] ?? row.perfil,
    codigoRepresentanteSap: row.codigo_representante_sap,
    referenciaLandix: row.referencia_landix ?? null,
    ativo: Boolean(row.ativo),
    gerenteId: row.gerente_id ?? null,
    perfilAcessoId: row.perfil_acesso_id ?? null,
    cargo: row.cargo ?? null,
    nomeContato: row.nome_contato ?? null,
    equipeVendas: row.equipe_vendas ?? null,
    grupoSuperior: row.grupo_superior ?? null,
    ufRegiao: row.uf_regiao ?? null,
    telefone: row.telefone ?? null,
    senhaPendente: Number(row.senha_pendente ?? 0) === 1,
    trocarSenha: Number(row.trocar_senha ?? 0) === 1,
  };
}

// Valida login e senha. Retorna { token, expiraEm, usuario } ou null.
export async function autenticar(login, senha) {
  const loginNormalizado = String(login ?? '').trim().toLowerCase();
  const senhaTexto = String(senha ?? '');
  if (!loginNormalizado || !senhaTexto) return null;

  // Entra pelo login ou pelo e-mail (único por usuário). Se o texto for o login de um e o e-mail de outro, vale o login.
  const [[usuario]] = await getPool().query(
    'SELECT * FROM usuarios WHERE login = ? OR (email IS NOT NULL AND LOWER(email) = ?) ORDER BY (login = ?) DESC LIMIT 1',
    [loginNormalizado, loginNormalizado, loginNormalizado]);
  if (!usuario) {
    await verificarSenha(senhaTexto, await hashFicticioParaTempoConstante());
    return null;
  }
  const valida = await verificarSenha(senhaTexto, usuario.senha_hash);
  // senha_pendente: criado pela importação e ainda sem senha definida pelo Admin.
  if (!valida || !usuario.ativo || Number(usuario.senha_pendente ?? 0) === 1) return null;

  const token = randomBytes(32).toString('base64url');
  // Validade calculada pelo relógio do MySQL, o mesmo usado na conferência do token.
  await getPool().query(
    'INSERT INTO sessoes (usuario_id, token_hash, expira_em) VALUES (?, ?, DATE_ADD(NOW(), INTERVAL ? MINUTE))',
    [usuario.id, sha256(token), Math.round(sessaoTtlHoras() * 60)],
  );
  const expiraEm = new Date(Date.now() + sessaoTtlHoras() * 3600 * 1000);
  return { token, expiraEm: expiraEm.toISOString(), usuario: usuarioPublico(usuario) };
}

// Troca da senha pelo próprio usuário (obrigatória quando a senha é provisória: trocar_senha = 1).
export async function trocarPropriaSenha(usuario, body = {}) {
  const atual = String(body.senha_atual ?? '');
  const nova = String(body.nova_senha ?? '');
  if (!atual || !nova) throw badRequest('Informe a senha atual e a nova senha.');
  if (nova.length < 6) throw badRequest('A nova senha deve ter pelo menos 6 caracteres.');
  if (nova === atual) throw badRequest('A nova senha precisa ser diferente da atual.');
  const [[row]] = await getPool().query('SELECT senha_hash FROM usuarios WHERE id = ?', [usuario.id]);
  if (!row || !(await verificarSenha(atual, row.senha_hash))) throw badRequest('Senha atual incorreta.');
  await getPool().query('UPDATE usuarios SET senha_hash = ?, trocar_senha = 0, senha_pendente = 0 WHERE id = ?', [await hashSenha(nova), usuario.id]);
  // As outras sessões abertas do usuário são encerradas; a atual continua.
  await getPool().query('UPDATE sessoes SET revogado_em = NOW() WHERE usuario_id = ? AND id <> ? AND revogado_em IS NULL', [usuario.id, usuario.sessaoId]);
  return { ok: true };
}

// Resolve o usuário a partir do cabeçalho Authorization: Bearer <token>.
// A identidade, o perfil e o vínculo de representante vêm sempre do banco.
export async function usuarioDaRequisicao(request) {
  const header = String(request.headers.authorization ?? '');
  const match = header.match(/^Bearer\s+([A-Za-z0-9_-]{20,})$/);
  if (!match) throw unauthorized('Faça login para continuar.');
  const [[row]] = await getPool().query(
    `SELECT u.*, s.id AS sessao_id, pa.permissoes AS pa_permissoes, pa.nome AS pa_nome, pa.ativo AS pa_ativo
       FROM sessoes s JOIN usuarios u ON u.id = s.usuario_id
       LEFT JOIN perfis_acesso pa ON pa.id = u.perfil_acesso_id
      WHERE s.token_hash = ? AND s.revogado_em IS NULL AND s.expira_em > NOW() AND u.ativo = 1
      LIMIT 1`,
    [sha256(match[1])],
  );
  if (!row) throw unauthorized();
  const usuario = usuarioPublico(row);
  const visaoTotal = PERFIS_VISAO_TOTAL.has(usuario.perfil);
  // Perfil de acesso inativo ou ausente: vale o padrão do tipo (o mesmo acesso de antes dos perfis).
  const permissoes = lerPermissoes(usuario.perfil, row.pa_ativo ? row.pa_permissoes : null);
  const carteiraIds = await carteiraDoUsuario(usuario, permissoes);
  return {
    ...usuario,
    perfilAcessoNome: row.pa_nome ?? null,
    permissoes,
    sessaoId: row.sessao_id,
    visaoTotal,
    isAdmin: usuario.perfil === 'ADMIN',
    isGerente: usuario.perfil === 'GERENTE',
    carteiraIds,
  };
}

// Carteiras que o usuário enxerga. Representante: a própria. Comercial: a própria, a equipe pela cadeia RESP.
// (Gerente → Analistas → Representantes, até 4 níveis, com proteção contra ciclo) e todos os usuários das áreas
// ativas dele. Com "ver todas as áreas": todas as carteiras (sem virar Admin: visaoTotal continua só do Admin).
async function carteiraDoUsuario(usuario, permissoes) {
  const pool = getPool();
  // "Ver todas as áreas" vale para qualquer tipo (inclusive Representante), sem virar Admin.
  if (usuario.perfil !== 'ADMIN' && permissoes.includes('ver_todas_areas')) {
    const [todos] = await pool.query("SELECT id FROM usuarios WHERE perfil <> 'ADMIN'");
    return [...new Set([usuario.id, ...todos.map((t) => t.id)])];
  }
  if (usuario.perfil !== 'GERENTE') return [usuario.id];
  const vistos = new Set([usuario.id]);
  const [daArea] = await pool.query(
    `SELECT DISTINCT ua2.usuario_id AS id FROM usuario_areas ua
       JOIN areas a ON a.id = ua.area_id AND a.ativo = 1
       JOIN usuario_areas ua2 ON ua2.area_id = ua.area_id
      WHERE ua.usuario_id = ?`, [usuario.id]);
  daArea.forEach((r) => vistos.add(r.id));
  let nivel = [usuario.id];
  for (let n = 0; n < 4 && nivel.length; n += 1) {
    const [equipe] = await pool.query('SELECT id FROM usuarios WHERE gerente_id IN (?)', [nivel]);
    nivel = equipe.map((e) => e.id).filter((id) => !vistos.has(id));
    nivel.forEach((id) => vistos.add(id));
  }
  return [...vistos];
}

export async function revogarSessao(sessaoId) {
  await getPool().query('UPDATE sessoes SET revogado_em = NOW() WHERE id = ?', [sessaoId]);
}

export async function revogarSessoesDoUsuario(usuarioId) {
  await getPool().query('UPDATE sessoes SET revogado_em = NOW() WHERE usuario_id = ? AND revogado_em IS NULL', [usuarioId]);
}
