import { getPool } from '../db/pool.js';
import { registrarEvento } from './adminCadastrosService.js';
import { hashSenha } from '../auth/senha.js';
import { revogarSessoesDoUsuario, usuarioPublico } from '../auth/sessao.js';
import { badRequest, conflict, notFound } from '../utils/http.js';
import { definirAreasDoUsuario } from './perfilAcessoService.js';

const PERFIS = ['VENDEDOR', 'GERENTE', 'ADMIN'];
const SENHA_MIN = 6;

const texto = (v) => (v == null ? '' : String(v).trim());
// Lê o campo aceitando os dois nomes (camelCase da tela ou snake_case). null é um valor (limpar o campo),
// não "não informado": só a ausência da chave mantém o valor atual (correção F1 da Etapa 1).
const tem = (obj, chave) => Object.prototype.hasOwnProperty.call(obj ?? {}, chave);
function campo(body, ...chaves) {
  for (const c of chaves) if (tem(body, c)) return body[c];
  return undefined;
}

// Lista de usuários e representantes com o tamanho da carteira (clientes vinculados) e a equipe.
export async function listarUsuarios() {
  const [rows] = await getPool().query(
    `SELECT u.*,
            (SELECT COUNT(*) FROM clientes c WHERE c.vendedor_id = u.id) AS clientes_carteira,
            (SELECT COUNT(*) FROM usuarios e WHERE e.gerente_id = u.id) AS equipe,
            (SELECT GROUP_CONCAT(ua.area_id) FROM usuario_areas ua WHERE ua.usuario_id = u.id) AS area_ids,
            pa.nome AS perfil_acesso_nome
       FROM usuarios u LEFT JOIN perfis_acesso pa ON pa.id = u.perfil_acesso_id ORDER BY u.nome`,
  );
  // Equipes do gerente (um código SAP cada) e quantos representantes estão em cada uma.
  const [eqs] = await getPool().query(
    `SELECT e.gerente_id, e.codigo_sap, e.nome, e.regiao,
            (SELECT COUNT(*) FROM usuarios r WHERE r.equipe_sap = e.codigo_sap AND r.ativo = 1) AS representantes
       FROM gerente_equipes e WHERE e.ativo = 1 ORDER BY e.id`);
  const equipesDe = (id) => eqs.filter((e) => e.gerente_id === id)
    .map((e) => ({ codigo: e.codigo_sap, nome: e.nome, regiao: e.regiao, representantes: Number(e.representantes) }));
  return rows.map((r) => ({
    equipes: equipesDe(r.id), equipeSap: r.equipe_sap ?? null,
    ...usuarioPublico(r), clientesCarteira: Number(r.clientes_carteira), equipe: Number(r.equipe),
    areaIds: r.area_ids ? String(r.area_ids).split(',').map(Number) : [], perfilAcessoNome: r.perfil_acesso_nome ?? null,
  }));
}

// O que fica na trilha de alterações (nunca a senha nem o hash).
const paraTrilha = (r) => r && ({
  login: r.login, nome: r.nome, email: r.email, perfil: r.perfil, ativo: r.ativo,
  codigo_representante_sap: r.codigo_representante_sap, referencia_landix: r.referencia_landix ?? null, gerente_id: r.gerente_id ?? null,
  perfil_acesso_id: r.perfil_acesso_id ?? null,
});

function dadosUsuario(body, { exigirSenha }) {
  const dados = {};
  if (body.login !== undefined) {
    dados.login = texto(body.login).toLowerCase();
    if (!/^[a-z0-9._-]{3,80}$/.test(dados.login)) throw badRequest('Login deve ter de 3 a 80 caracteres (letras, números, ponto, _ ou -).');
  }
  if (body.nome !== undefined) {
    dados.nome = texto(body.nome);
    if (!dados.nome) throw badRequest('Informe o nome.');
  }
  if (body.email !== undefined) dados.email = texto(body.email) || null;
  // Dados da representação: nome da pessoa (o "nome" é o da empresa), telefone/WhatsApp e UF/região.
  for (const [chave, coluna, max] of [['nomeContato', 'nome_contato', 150], ['telefone', 'telefone', 255], ['ufRegiao', 'uf_regiao', 120]]) {
    const v = campo(body, chave, coluna);
    if (v !== undefined) dados[coluna] = texto(v).slice(0, max) || null;
  }
  const codigo = campo(body, 'codigoRepresentanteSap', 'codigo_representante_sap');
  if (codigo !== undefined) dados.codigo_representante_sap = texto(codigo) || null;
  const landix = campo(body, 'referenciaLandix', 'referencia_landix');
  if (landix !== undefined) {
    dados.referencia_landix = texto(landix) || null;
    if (dados.referencia_landix && dados.referencia_landix.length > 40) throw badRequest('Referência LANDIX com no máximo 40 caracteres.');
  }
  if (body.perfil !== undefined) {
    dados.perfil = texto(body.perfil).toUpperCase();
    if (!PERFIS.includes(dados.perfil)) throw badRequest('Perfil inválido.');
  }
  if (body.ativo !== undefined) dados.ativo = body.ativo ? 1 : 0;
  const gerente = campo(body, 'gerenteId', 'gerente_id');
  if (gerente !== undefined) dados.gerente_id = gerente === null || gerente === '' ? null : Number(gerente);
  const perfilAcesso = campo(body, 'perfilAcessoId', 'perfil_acesso_id');
  if (perfilAcesso !== undefined) dados.perfil_acesso_id = perfilAcesso === null || perfilAcesso === '' ? null : Number(perfilAcesso);
  const areas = campo(body, 'areaIds', 'area_ids');
  if (areas !== undefined) dados.areaIds = Array.isArray(areas) ? areas : [];
  const senha = body.password ?? body.senha;
  if (senha !== undefined && senha !== null && String(senha) !== '') {
    if (String(senha).length < SENHA_MIN) throw badRequest(`A senha deve ter pelo menos ${SENHA_MIN} caracteres.`);
    dados.senha = String(senha);
    dados.trocar_senha = body.trocar_senha === true || body.trocarSenha === true ? 1 : 0;
  } else if (exigirSenha) {
    throw badRequest('Informe a senha.');
  }
  return dados;
}

// Gerente da equipe: precisa ser um usuário GERENTE ativo e diferente do próprio usuário.
async function validarGerente(dados, usuarioId = null) {
  if (dados.gerente_id === undefined || dados.gerente_id === null) return;
  if (!Number.isInteger(dados.gerente_id) || dados.gerente_id <= 0) throw badRequest('Responsável Comercial inválido.');
  if (usuarioId != null && Number(usuarioId) === dados.gerente_id) throw badRequest('O usuário não pode ser o próprio responsável Comercial.');
  const [[g]] = await getPool().query('SELECT perfil, ativo FROM usuarios WHERE id = ?', [dados.gerente_id]);
  if (!g || g.perfil !== 'GERENTE' || !g.ativo) throw badRequest('O responsável escolhido não existe, não é do perfil Comercial ou está inativo.');
  // Analista ligado a um Gerente: a cadeia não pode voltar para o próprio usuário.
  if (usuarioId != null) {
    let atual = dados.gerente_id;
    for (let n = 0; n < 10 && atual; n += 1) {
      if (Number(atual) === Number(usuarioId)) throw badRequest('Esse responsável já está abaixo deste usuário na equipe.');
      const [[p]] = await getPool().query('SELECT gerente_id FROM usuarios WHERE id = ?', [atual]);
      atual = p?.gerente_id ?? null;
    }
  }
}

async function gravar(sql, params) {
  try {
    return await getPool().query(sql, params);
  } catch (error) {
    if (error.code === 'ER_DUP_ENTRY') {
      const msg = (String(error.sqlMessage ?? '').match(/for key '([^']+)'/) ?? [])[1] ?? '';
      const qual = /referencia_landix/.test(msg) ? 'esta referência LANDIX' : /codigo_representante_sap/.test(msg) ? 'este código de representante SAP'
        : /email/.test(msg) ? 'este e-mail' : /login/.test(msg) ? 'este login' : 'estes dados';
      throw conflict(`Já existe outro usuário com ${qual}.`);
    }
    throw error;
  }
}

// Perfil de acesso escolhido define o tipo (usuarios.perfil). Trocar só o tipo desliga um perfil de outro tipo.
async function resolverPerfilAcesso(dados, atual = null) {
  if (dados.perfil_acesso_id !== undefined && dados.perfil_acesso_id !== null) {
    if (!Number.isInteger(dados.perfil_acesso_id) || dados.perfil_acesso_id <= 0) throw badRequest('Perfil de acesso inválido.');
    const [[pa]] = await getPool().query('SELECT base, ativo FROM perfis_acesso WHERE id = ?', [dados.perfil_acesso_id]);
    if (!pa || !pa.ativo) throw badRequest('O perfil de acesso escolhido não existe ou está inativo.');
    dados.perfil = pa.base;
    return;
  }
  if (dados.perfil && atual?.perfil_acesso_id && dados.perfil_acesso_id === undefined) {
    const [[pa]] = await getPool().query('SELECT base FROM perfis_acesso WHERE id = ?', [atual.perfil_acesso_id]);
    if (pa?.base !== dados.perfil) dados.perfil_acesso_id = null;
  }
}

async function gravarAreas(usuarioId, areaIds, usuarioLogado) {
  if (areaIds === undefined) return;
  const conn = await getPool().getConnection();
  try {
    const [antes] = await conn.query('SELECT area_id FROM usuario_areas WHERE usuario_id = ? ORDER BY area_id', [usuarioId]);
    await conn.beginTransaction();
    await definirAreasDoUsuario(conn, usuarioId, areaIds);
    const [depois] = await conn.query('SELECT area_id FROM usuario_areas WHERE usuario_id = ? ORDER BY area_id', [usuarioId]);
    const a = antes.map((r) => r.area_id).join(',');
    const d = depois.map((r) => r.area_id).join(',');
    if (a !== d) await registrarEvento(conn, usuarioLogado, 'usuario', usuarioId, 'ALTERADO', { areas: a || null }, { areas: d || null });
    await conn.commit();
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}

export async function criarUsuario(body, usuarioLogado = null) {
  const dados = dadosUsuario(body, { exigirSenha: true });
  if (!dados.login || !dados.nome) throw badRequest('Login e nome são obrigatórios.');
  await resolverPerfilAcesso(dados);
  await validarGerente(dados);
  const [result] = await gravar(
    `INSERT INTO usuarios (login, senha_hash, codigo_representante_sap, referencia_landix, nome, email, nome_contato, telefone, uf_regiao,
       perfil, perfil_acesso_id, ativo, gerente_id, trocar_senha)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [dados.login, await hashSenha(dados.senha), dados.codigo_representante_sap ?? null, dados.referencia_landix ?? null, dados.nome,
      dados.email ?? null, dados.nome_contato ?? null, dados.telefone ?? null, dados.uf_regiao ?? null, dados.perfil ?? 'VENDEDOR', dados.perfil_acesso_id ?? null, dados.ativo ?? 1, dados.gerente_id ?? null, dados.trocar_senha ?? 0],
  );
  await gravarAreas(result.insertId, dados.areaIds, usuarioLogado);
  const [[row]] = await getPool().query('SELECT * FROM usuarios WHERE id = ?', [result.insertId]);
  await registrarEvento(getPool(), usuarioLogado, 'usuario', row.id, 'CRIADO', null, paraTrilha(row));
  return usuarioPublico(row);
}

export async function atualizarUsuario(id, body, usuarioLogado) {
  const [[atual]] = await getPool().query('SELECT * FROM usuarios WHERE id = ?', [id]);
  if (!atual) throw notFound('Usuário não encontrado.');
  const dados = dadosUsuario(body, { exigirSenha: false });
  await resolverPerfilAcesso(dados, atual);
  if (Number(id) === Number(usuarioLogado.id) && (dados.ativo === 0 || (dados.perfil && dados.perfil !== 'ADMIN'))) {
    throw badRequest('Você não pode desativar nem rebaixar o próprio usuário.');
  }
  await validarGerente(dados, id);
  const colunas = [];
  const params = [];
  for (const campo of ['login', 'nome', 'email', 'nome_contato', 'telefone', 'uf_regiao', 'codigo_representante_sap', 'referencia_landix', 'perfil', 'perfil_acesso_id', 'ativo', 'gerente_id']) {
    if (dados[campo] !== undefined) {
      colunas.push(`${campo} = ?`);
      params.push(dados[campo]);
    }
  }
  if (dados.senha) {
    colunas.push('senha_hash = ?', 'senha_pendente = 0', 'trocar_senha = ?'); // usuário importado passa a ter acesso
    params.push(await hashSenha(dados.senha), dados.trocar_senha);
  }
  if (colunas.length) await gravar(`UPDATE usuarios SET ${colunas.join(', ')} WHERE id = ?`, [...params, id]);
  await gravarAreas(Number(id), dados.areaIds, usuarioLogado);
  // Troca de senha, desativação ou mudança de perfil encerram as sessões abertas do usuário.
  if (dados.senha || dados.ativo === 0 || (dados.perfil && dados.perfil !== atual.perfil)) await revogarSessoesDoUsuario(id);
  const [[row]] = await getPool().query('SELECT * FROM usuarios WHERE id = ?', [id]);
  const antes = paraTrilha(atual);
  const depois = paraTrilha(row);
  const mudou = Object.keys(depois).filter((c) => String(antes[c] ?? '') !== String(depois[c] ?? ''));
  if (mudou.length || dados.senha) {
    await registrarEvento(getPool(), usuarioLogado, 'usuario', row.id, 'ALTERADO',
      Object.fromEntries(mudou.map((c) => [c, antes[c]])),
      { ...Object.fromEntries(mudou.map((c) => [c, depois[c]])), ...(dados.senha ? { senha: 'alterada' } : {}) });
  }
  return usuarioPublico(row);
}
