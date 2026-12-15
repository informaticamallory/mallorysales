// Inclusão de novo cliente (Etapa 2).
//
// Decisão do dono do produto: o cadastro direto continua (o cliente nasce ativo, na carteira de quem cadastrou quando
// for Representante). A inclusão abre a "situação do cadastro" (EM_ANALISE) e dispara UM aviso por e-mail para a
// Administração de Vendas e o Financeiro. Os anexos usam o cadastro de anexos do cliente e o mesmo controle de acesso.
//   - Repetir o mesmo envio (mesma chave_idempotencia) devolve o cliente já criado, sem novo aviso.
//   - CNPJ já cadastrado é recusado (cada polo tem o próprio CNPJ).
//   - Editar o cadastro depois não dispara aviso.
//   - Situação: o Admin marca CONCLUIDO ou PENDENCIA (com observação); o Representante, depois de corrigir, devolve
//     para EM_ANALISE. Quem analisa em definitivo (alçada) é decisão pendente do negócio.
import { createHash } from 'node:crypto';
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, conflict, forbidden } from '../utils/http.js';
import { clienteDaCarteira, filtroCarteiraClientes } from './acesso.js';
import { registrarEvento } from './adminCadastrosService.js';
import { TABELAS, selecionarCampos, validarVinculos } from './cadastroService.js';
import { enfileirarNovoCliente, situacaoAvisosCliente } from './notificacaoService.js';
import { aplicarGrupoNosClientes, grupoParaVincular } from './grupoService.js';

export const SITUACOES_CADASTRO = { EM_ANALISE: 'Em análise', PENDENCIA: 'Com pendência', CONCLUIDO: 'Concluído' };
const digitos = (v) => String(v ?? '').replace(/\D/g, '');

function chaveValida(v) {
  if (v == null || v === '') return null;
  const s = String(v).trim();
  if (!/^[A-Za-z0-9_-]{8,64}$/.test(s)) throw badRequest('Chave de envio inválida.');
  return s;
}

async function lerCliente(conn, id) {
  const [[c]] = await conn.query('SELECT * FROM clientes WHERE id = ?', [id]);
  return c;
}

export async function criarCliente(usuario, body) {
  const dados = body?.dados && typeof body.dados === 'object' ? body.dados : body ?? {};
  const chave = chaveValida(body?.chave_idempotencia ?? dados.chave_idempotencia);
  const config = TABELAS.clientes;
  const row = selecionarCampos(dados, config.escrita(usuario));
  config.aoCriar(usuario, row);
  if (!row.razao_social && row.nome) row.razao_social = row.nome;
  if (!row.razao_social) throw badRequest('Razão social é obrigatória.');
  await validarVinculos('clientes', config, usuario, row);

  const grupoInformado = dados.grupo_id ?? body?.grupo_id;
  const doc = digitos(row.cnpj ?? row.documento);
  // Bloqueios por CNPJ e por chave de envio, pegos ANTES de abrir a transação e soltos só depois do commit:
  // o segundo envio simultâneo espera o primeiro terminar e, ao abrir a própria transação, já enxerga o cliente gravado
  // (recusa o CNPJ repetido ou devolve o mesmo cliente para a mesma chave).
  const travas = [];
  if (doc.length >= 11) travas.push(`crm_cli_doc_${doc}`);
  if (chave) travas.push(`crm_cli_k_${createHash('sha1').update(chave).digest('hex')}`);
  const conn = await getPool().getConnection();
  const pegas = [];
  try {
    for (const nome of travas.sort()) {
      const [[lock]] = await conn.query('SELECT GET_LOCK(?, 15) AS ok', [nome]);
      if (!lock?.ok) throw conflict('Outro cadastro igual está sendo gravado agora. Tente de novo em instantes.');
      pegas.push(nome);
    }
    await conn.beginTransaction();
    try {
      const resultado = await gravarCliente(conn, usuario, row, chave, doc, grupoInformado);
      await conn.commit();
      return resultado;
    } catch (error) {
      await conn.rollback();
      throw error;
    }
  } finally {
    for (const nome of pegas) await conn.query('SELECT RELEASE_LOCK(?)', [nome]).catch(() => {});
    conn.release();
  }
}

async function gravarCliente(conn, usuario, row, chave, doc, grupoInformado) {
  if (chave) {
    const [[mesmo]] = await conn.query('SELECT * FROM clientes WHERE chave_cadastro = ?', [chave]);
    if (mesmo) {
      await clienteDaCarteira(conn, usuario, mesmo.id).catch(() => { throw conflict('Esta chave de envio já foi usada.'); });
      return { cliente: mesmo, repetido: true, aviso_criado: false };
    }
  }
  if (grupoInformado != null && grupoInformado !== '') {
    const grupo = await grupoParaVincular(conn, usuario, grupoInformado);
    row.grupo_id = grupo.id;
  }
  if (doc.length >= 11) {
    const [[dup]] = await conn.query(
      `SELECT id, vendedor_id, COALESCE(nome_fantasia, razao_social) AS nome FROM clientes
        WHERE REGEXP_REPLACE(COALESCE(NULLIF(cnpj, ''), documento, ''), '[^0-9]', '') = ? LIMIT 1`, [doc]);
    if (dup) {
      const visivel = await clienteDaCarteira(conn, usuario, dup.id).then(() => true, () => false);
      throw conflict(visivel
        ? `Já existe cliente com este CNPJ: ${dup.nome} (código ${dup.id}).`
        : 'Este CNPJ já está cadastrado em outra carteira. Procure o Comercial ou o Admin.',
      visivel ? { cliente_id: dup.id } : undefined);
    }
  }
  row.cadastro_situacao = 'EM_ANALISE';
  row.chave_cadastro = chave;
  const colunas = Object.keys(row);
  const [r] = await conn.query(
    `INSERT INTO clientes (${colunas.map((c) => `\`${c}\``).join(', ')}, cadastro_situacao_em, cadastro_situacao_por)
     VALUES (${colunas.map(() => '?').join(', ')}, NOW(), ?)`, [...colunas.map((c) => row[c]), usuario.id]);
  // Grupo com representante/tabela padrão preenche o que o cliente novo não tem.
  if (row.grupo_id) await aplicarGrupoNosClientes(conn, row.grupo_id, r.insertId);
  const avisoCriado = await enfileirarNovoCliente(conn, r.insertId, usuario);
  await registrarEvento(conn, usuario, 'cliente_cadastro', r.insertId, 'CRIADO', null,
    { situacao: 'EM_ANALISE', razao_social: row.razao_social, cnpj: row.cnpj ?? row.documento ?? null, grupo_id: row.grupo_id ?? null });
  return { cliente: await lerCliente(conn, r.insertId), repetido: false, aviso_criado: avisoCriado };
}

// Compatibilidade: POST /api/clientes (tela antiga e chamadas genéricas) passa pelo mesmo fluxo e também avisa.
export async function criarPelaRotaGenerica(usuario, body) {
  if (Array.isArray(body)) {
    const criados = [];
    for (const item of body) criados.push((await criarCliente(usuario, item)).cliente);
    return criados;
  }
  return (await criarCliente(usuario, body)).cliente;
}

// ─── Acompanhamento ──────────────────────────────────────────────────────────

export async function listarCadastros(usuario, searchParams) {
  const escopo = filtroCarteiraClientes(usuario, 'c');
  const cond = ['c.cadastro_situacao IS NOT NULL'];
  const params = [];
  if (escopo.sql) { cond.push(escopo.sql); params.push(...escopo.params); }
  const situacao = searchParams?.get?.('situacao');
  if (situacao && SITUACOES_CADASTRO[situacao]) { cond.push('c.cadastro_situacao = ?'); params.push(situacao); }
  const [rows] = await getPool().query(
    `SELECT c.id, c.razao_social, c.nome_fantasia, c.cnpj, c.documento, c.cidade, c.uf, c.cadastro_situacao, c.cadastro_observacao,
            c.cadastro_situacao_em, c.criado_em, v.nome AS representante, cr.nome AS cadastrado_por, g.nome AS grupo,
            (SELECT COUNT(*) FROM anexos a WHERE a.cliente_id = c.id AND a.removido_em IS NULL) AS anexos,
            (SELECT SUM(e.situacao = 'ENVIADO') FROM notificacao_envios e JOIN notificacoes n ON n.id = e.notificacao_id
              WHERE n.tipo = 'NOVO_CLIENTE' AND n.entidade_id = c.id) AS avisos_enviados,
            (SELECT COUNT(*) FROM notificacao_envios e JOIN notificacoes n ON n.id = e.notificacao_id
              WHERE n.tipo = 'NOVO_CLIENTE' AND n.entidade_id = c.id) AS avisos_total
       FROM clientes c
       LEFT JOIN usuarios v ON v.id = c.vendedor_id
       LEFT JOIN notificacoes nn ON nn.tipo = 'NOVO_CLIENTE' AND nn.entidade_id = c.id
       LEFT JOIN usuarios cr ON cr.id = COALESCE(nn.criado_por, c.user_id)
       LEFT JOIN grupos_clientes g ON g.id = c.grupo_id
      WHERE ${cond.join(' AND ')}
      ORDER BY FIELD(c.cadastro_situacao, 'PENDENCIA', 'EM_ANALISE', 'CONCLUIDO'), c.cadastro_situacao_em DESC, c.id DESC
      LIMIT 500`, params);
  const [[cont]] = await getPool().query(
    `SELECT SUM(c.cadastro_situacao = 'EM_ANALISE') AS em_analise, SUM(c.cadastro_situacao = 'PENDENCIA') AS pendencia,
            SUM(c.cadastro_situacao = 'CONCLUIDO') AS concluido
       FROM clientes c WHERE c.cadastro_situacao IS NOT NULL${escopo.sql ? ` AND ${escopo.sql}` : ''}`, escopo.params);
  return {
    cadastros: rows.map((r) => ({
      ...r, anexos: Number(r.anexos), avisos_enviados: Number(r.avisos_enviados ?? 0), avisos_total: Number(r.avisos_total ?? 0),
      situacao_rotulo: SITUACOES_CADASTRO[r.cadastro_situacao],
    })),
    contadores: { EM_ANALISE: Number(cont.em_analise ?? 0), PENDENCIA: Number(cont.pendencia ?? 0), CONCLUIDO: Number(cont.concluido ?? 0) },
  };
}

export async function cadastroDoCliente(usuario, clienteId, conn = getPool()) {
  const cliente = await clienteDaCarteira(conn, usuario, clienteId);
  const [eventos] = await conn.query(
    `SELECT e.id, e.acao, e.antes, e.depois, e.criado_em, u.nome AS usuario_nome
       FROM cadastro_eventos e LEFT JOIN usuarios u ON u.id = e.usuario_id
      WHERE e.entidade = 'cliente_cadastro' AND e.entidade_id = ? ORDER BY e.id DESC LIMIT 100`, [String(cliente.id)]);
  return {
    situacao: cliente.cadastro_situacao,
    situacao_rotulo: SITUACOES_CADASTRO[cliente.cadastro_situacao] ?? null,
    observacao: cliente.cadastro_observacao,
    situacao_em: cliente.cadastro_situacao_em,
    avisos: await situacaoAvisosCliente(conn, cliente.id),
    eventos: eventos.map((e) => ({ ...e, antes: typeof e.antes === 'string' ? JSON.parse(e.antes) : e.antes,
      depois: typeof e.depois === 'string' ? JSON.parse(e.depois) : e.depois })),
    pode_analisar: Boolean(usuario.isAdmin),
    pode_devolver: cliente.cadastro_situacao === 'PENDENCIA',
  };
}

async function mudarSituacao(usuario, clienteId, nova, observacao, { exigirAtual = null } = {}) {
  return withTransaction(async (conn) => {
    const cliente = await clienteDaCarteira(conn, usuario, clienteId, { paraAtualizar: true });
    if (!cliente.cadastro_situacao) throw conflict('Este cliente não passou pelo fluxo de inclusão de novo cliente.');
    if (exigirAtual && cliente.cadastro_situacao !== exigirAtual) {
      throw conflict(`A situação do cadastro mudou para "${SITUACOES_CADASTRO[cliente.cadastro_situacao]}". Atualize a tela.`);
    }
    await conn.query(
      'UPDATE clientes SET cadastro_situacao = ?, cadastro_observacao = ?, cadastro_situacao_em = NOW(), cadastro_situacao_por = ? WHERE id = ?',
      [nova, observacao, usuario.id, cliente.id]);
    await registrarEvento(conn, usuario, 'cliente_cadastro', cliente.id, 'SITUACAO',
      { situacao: cliente.cadastro_situacao, observacao: cliente.cadastro_observacao }, { situacao: nova, observacao });
    return cadastroDoCliente(usuario, cliente.id, conn);
  });
}

// Admin: conclui ou aponta pendência. Não dispara aviso por e-mail.
export async function analisarCadastro(usuario, clienteId, body) {
  if (!usuario.isAdmin) throw forbidden('A análise do cadastro é feita pelo Admin.');
  const nova = String(body?.situacao ?? '');
  if (!SITUACOES_CADASTRO[nova]) throw badRequest('Situação inválida. Use EM_ANALISE, PENDENCIA ou CONCLUIDO.');
  const observacao = String(body?.observacao ?? '').trim().slice(0, 500) || null;
  if (nova === 'PENDENCIA' && !observacao) throw badRequest('Descreva a pendência para o representante corrigir.');
  return mudarSituacao(usuario, clienteId, nova, observacao);
}

// Representante (ou quem tem o cliente na carteira): depois de corrigir a pendência, devolve para análise.
export async function devolverParaAnalise(usuario, clienteId, body) {
  const observacao = String(body?.observacao ?? '').trim().slice(0, 500) || null;
  return mudarSituacao(usuario, clienteId, 'EM_ANALISE', observacao, { exigirAtual: 'PENDENCIA' });
}
