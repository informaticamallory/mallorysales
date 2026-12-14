// Notificações internas por e-mail (Etapa 2): aviso de novo cliente para a Administração de Vendas e o Financeiro.
//
// Regras:
//   - Um aviso por cliente novo (notificacoes UNIQUE tipo + entidade_id). Editar o cadastro, repetir o mesmo envio
//     ou reprocessar a fila não cria outro aviso.
//   - Um envio por grupo de destinatários (notificacao_envios UNIQUE notificacao + grupo), com o resultado de cada
//     tentativa em notificacao_tentativas.
//   - Falha temporária (conexão, 4xx) tenta de novo com espera crescente; falha permanente (5xx, sem destinatário,
//     SMTP não configurado) ou tentativas esgotadas viram FALHA, mostrada ao Admin, que corrige e reenvia.
//   - Antes de enviar, o envio é "reservado" (ENVIANDO com prazo): dois processos não enviam o mesmo aviso.
//   - Os destinatários são lidos no momento do envio: corrigir a lista e reenviar usa a lista nova.
import { getPool, withTransaction } from '../db/pool.js';
import { appUrl, notificacaoAtrasoSeg, notificacaoIntervaloSeg, smtpConfig } from '../config.js';
import { badRequest, notFound } from '../utils/http.js';
import { enderecoValido, enviarEmail as enviarSmtp, ErroSmtp } from '../utils/smtp.js';
import { exigirAdmin } from './acesso.js';
import { registrarEvento } from './adminCadastrosService.js';

export const GRUPOS = { ADM_VENDAS: 'Administração de Vendas', FINANCEIRO: 'Financeiro' };
export const MAX_TENTATIVAS = 5;
const ESPERAS_MIN = [1, 5, 15, 60]; // espera antes da 2ª, 3ª, 4ª e 5ª tentativa
const RESERVA_MIN = 3;

// Permite trocar o envio real nos testes automáticos (o padrão é o SMTP configurado no .env).
let transporte = (mensagem) => enviarSmtp(smtpConfig(), mensagem);
export function definirTransporte(fn) { transporte = fn ?? ((m) => enviarSmtp(smtpConfig(), m)); }

const html = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// ─── Enfileirar ──────────────────────────────────────────────────────────────

// Chamado dentro da transação que inclui o cliente. Retorna true se criou o aviso agora.
export async function enfileirarNovoCliente(conn, clienteId, usuario) {
  const [r] = await conn.query('INSERT IGNORE INTO notificacoes (tipo, entidade_id, criado_por) VALUES (?, ?, ?)',
    ['NOVO_CLIENTE', clienteId, usuario?.id ?? null]);
  if (!r.affectedRows) return false;
  for (const grupo of Object.keys(GRUPOS)) {
    await conn.query(
      `INSERT INTO notificacao_envios (notificacao_id, grupo, situacao, proxima_tentativa_em)
       VALUES (?, ?, 'PENDENTE', NOW() + INTERVAL ? SECOND)`, [r.insertId, grupo, Math.max(0, notificacaoAtrasoSeg())]);
  }
  return true;
}

// ─── Conteúdo ────────────────────────────────────────────────────────────────

async function conteudoNovoCliente(conn, clienteId) {
  const [[c]] = await conn.query(
    `SELECT c.id, c.razao_social, c.nome_fantasia, c.cnpj, c.documento, c.cidade, c.uf, c.criado_em, c.cadastro_situacao,
            u.nome AS responsavel, u.perfil AS responsavel_perfil, v.nome AS representante, g.nome AS grupo
       FROM clientes c
       LEFT JOIN notificacoes n ON n.tipo = 'NOVO_CLIENTE' AND n.entidade_id = c.id
       LEFT JOIN usuarios u ON u.id = COALESCE(n.criado_por, c.user_id)
       LEFT JOIN usuarios v ON v.id = c.vendedor_id
       LEFT JOIN grupos_clientes g ON g.id = c.grupo_id
      WHERE c.id = ?`, [clienteId]);
  if (!c) return null;
  const [anexos] = await conn.query('SELECT nome_original FROM anexos WHERE cliente_id = ? AND removido_em IS NULL ORDER BY id', [clienteId]);
  const nome = c.nome_fantasia || c.razao_social;
  const link = `${appUrl()}/cliente/${c.id}`;
  const linhas = [
    ['Cliente', `${c.razao_social}${c.nome_fantasia && c.nome_fantasia !== c.razao_social ? ` (${c.nome_fantasia})` : ''}`],
    ['CNPJ', c.cnpj || c.documento || '—'],
    ['Cidade', [c.cidade, c.uf].filter(Boolean).join(' / ') || '—'],
    ['Grupo', c.grupo || 'Sem grupo'],
    ['Representante da carteira', c.representante || '—'],
    ['Responsável pelo cadastro', c.responsavel || '—'],
    ['Anexos', anexos.length ? anexos.map((a) => a.nome_original).join(', ') : 'nenhum até o envio deste aviso'],
  ];
  const assunto = `[CRM] Novo cliente para análise: ${nome}`;
  const texto = ['Um novo cliente foi cadastrado no CRM e está em análise.', '',
    ...linhas.map(([k, v]) => `${k}: ${v}`), '', `Abrir no CRM: ${link}`, '',
    'Os anexos ficam disponíveis no cadastro do cliente, conforme as permissões de acesso.',
    'Mensagem automática do CRM MalloSales. Não responda este e-mail.'].join('\n');
  const corpoHtml = `<p>Um novo cliente foi cadastrado no CRM e está em análise.</p><table cellpadding="4">${
    linhas.map(([k, v]) => `<tr><td><b>${html(k)}</b></td><td>${html(v)}</td></tr>`).join('')
  }</table><p><a href="${html(link)}">Abrir o cliente no CRM</a></p><p style="color:#666;font-size:12px">Os anexos ficam disponíveis no cadastro do cliente, conforme as permissões de acesso. Mensagem automática do CRM MalloSales.</p>`;
  return { assunto, texto, html: corpoHtml };
}

// ─── Processar a fila ────────────────────────────────────────────────────────

async function reservar(conn, id) {
  const [r] = await conn.query(
    `UPDATE notificacao_envios SET situacao = 'ENVIANDO', em_envio_ate = NOW() + INTERVAL ? MINUTE
      WHERE id = ? AND (situacao = 'PENDENTE' OR (situacao = 'ENVIANDO' AND em_envio_ate < NOW()))`, [RESERVA_MIN, id]);
  return r.affectedRows === 1;
}

async function registrarTentativa(conn, envioId, resultado, destinatarios, detalhe, usuario) {
  await conn.query(
    'INSERT INTO notificacao_tentativas (envio_id, resultado, destinatarios, detalhe, usuario_id) VALUES (?, ?, ?, ?, ?)',
    [envioId, resultado, destinatarios ? destinatarios.slice(0, 2000) : null, detalhe ? String(detalhe).slice(0, 500) : null, usuario?.id ?? null]);
}

async function processarEnvio(envioId, { usuario = null } = {}) {
  const pool = getPool();
  if (!(await reservar(pool, envioId))) return null;
  const [[envio]] = await pool.query(
    `SELECT e.*, n.tipo, n.entidade_id FROM notificacao_envios e JOIN notificacoes n ON n.id = e.notificacao_id WHERE e.id = ?`, [envioId]);
  const [dest] = await pool.query('SELECT email FROM notificacao_destinatarios WHERE grupo = ? AND ativo = 1 ORDER BY email', [envio.grupo]);
  const para = dest.map((d) => d.email);
  const lista = para.join(', ');
  const tentativa = envio.tentativas + 1;

  const falhar = async (resultado, mensagem, permanente) => {
    const definitiva = permanente || tentativa >= MAX_TENTATIVAS;
    const espera = ESPERAS_MIN[Math.min(tentativa - 1, ESPERAS_MIN.length - 1)];
    await pool.query(
      `UPDATE notificacao_envios SET situacao = ?, tentativas = ?, ultimo_erro = ?, destinatarios = ?, em_envio_ate = NULL,
              proxima_tentativa_em = ${definitiva ? 'NULL' : 'NOW() + INTERVAL ? MINUTE'} WHERE id = ?`,
      definitiva ? [ 'FALHA', tentativa, mensagem.slice(0, 500), lista || null, envioId ]
        : [ 'PENDENTE', tentativa, mensagem.slice(0, 500), lista || null, espera, envioId ]);
    await registrarTentativa(pool, envioId, resultado, lista, mensagem, usuario);
    return { id: envioId, situacao: definitiva ? 'FALHA' : 'PENDENTE', erro: mensagem };
  };

  if (!para.length) {
    return falhar('SEM_DESTINATARIO', `Nenhum destinatário ativo cadastrado para ${GRUPOS[envio.grupo]}.`, true);
  }
  const conteudo = envio.tipo === 'NOVO_CLIENTE' ? await conteudoNovoCliente(pool, envio.entidade_id) : null;
  if (!conteudo) return falhar('ERRO_PERMANENTE', 'O registro do aviso não existe mais.', true);
  try {
    const r = await transporte({ para, ...conteudo });
    await pool.query(
      `UPDATE notificacao_envios SET situacao = 'ENVIADO', tentativas = ?, enviado_em = NOW(), destinatarios = ?, assunto = ?,
              smtp_resposta = ?, ultimo_erro = NULL, em_envio_ate = NULL, proxima_tentativa_em = NULL WHERE id = ?`,
      [tentativa, lista, conteudo.assunto.slice(0, 255), String(r?.resposta ?? 'aceito').slice(0, 255), envioId]);
    await registrarTentativa(pool, envioId, 'ENVIADO', lista, r?.resposta ?? null, usuario);
    return { id: envioId, situacao: 'ENVIADO' };
  } catch (error) {
    const permanente = error instanceof ErroSmtp ? error.permanente : false;
    return falhar(permanente ? 'ERRO_PERMANENTE' : 'ERRO_TEMPORARIO', error?.message ?? 'Erro desconhecido no envio.', permanente);
  }
}

// Processa os envios vencidos. Retorna o resumo do que foi feito.
export async function processarPendentes({ limite = 50, usuario = null } = {}) {
  const [ids] = await getPool().query(
    `SELECT id FROM notificacao_envios
      WHERE (situacao = 'PENDENTE' AND (proxima_tentativa_em IS NULL OR proxima_tentativa_em <= NOW()))
         OR (situacao = 'ENVIANDO' AND em_envio_ate < NOW())
      ORDER BY id LIMIT ?`, [limite]);
  const resultados = [];
  for (const { id } of ids) {
    const r = await processarEnvio(id, { usuario });
    if (r) resultados.push(r);
  }
  return {
    processados: resultados.length,
    enviados: resultados.filter((r) => r.situacao === 'ENVIADO').length,
    reagendados: resultados.filter((r) => r.situacao === 'PENDENTE').length,
    falhas: resultados.filter((r) => r.situacao === 'FALHA').length,
  };
}

let temporizador = null;
let emAndamento = false;
async function ciclo() {
  if (emAndamento) return;
  emAndamento = true;
  try { await processarPendentes(); } catch (error) { console.error(`Fila de notificações: ${error.message}`); } finally { emAndamento = false; }
}
export function iniciarProcessamentoAutomatico() {
  const seg = notificacaoIntervaloSeg();
  if (!(seg > 0) || temporizador) return false;
  temporizador = setInterval(ciclo, seg * 1000);
  temporizador.unref?.();
  setTimeout(ciclo, 2000).unref?.();
  return true;
}

// ─── Admin: destinatários, acompanhamento e reenvio ──────────────────────────

export async function listarDestinatarios(usuario) {
  exigirAdmin(usuario);
  const [rows] = await getPool().query('SELECT grupo, email, ativo FROM notificacao_destinatarios ORDER BY grupo, email');
  return {
    grupos: Object.entries(GRUPOS).map(([codigo, nome]) => ({
      codigo, nome, emails: rows.filter((r) => r.grupo === codigo && r.ativo).map((r) => r.email),
    })),
    smtp_configurado: Boolean(smtpConfig().host && smtpConfig().remetente),
  };
}

// Substitui a lista de e-mails de um grupo (Administração de Vendas ou Financeiro).
export async function salvarDestinatarios(usuario, grupo, body) {
  exigirAdmin(usuario);
  if (!GRUPOS[grupo]) throw notFound('Grupo de destinatários não encontrado.');
  const bruto = Array.isArray(body?.emails) ? body.emails : String(body?.emails ?? '').split(/[\s,;]+/);
  const emails = [...new Set(bruto.map((e) => String(e).trim().toLowerCase()).filter(Boolean))];
  const invalidos = emails.filter((e) => !enderecoValido(e) || e.length > 180);
  if (invalidos.length) throw badRequest(`E-mail inválido: ${invalidos.join(', ')}.`);
  if (emails.length > 20) throw badRequest('Informe no máximo 20 e-mails por grupo.');
  return withTransaction(async (conn) => {
    const [atuais] = await conn.query('SELECT email FROM notificacao_destinatarios WHERE grupo = ? AND ativo = 1 ORDER BY email FOR UPDATE', [grupo]);
    await conn.query('DELETE FROM notificacao_destinatarios WHERE grupo = ?', [grupo]);
    for (const email of emails) {
      await conn.query('INSERT INTO notificacao_destinatarios (grupo, email, criado_por) VALUES (?, ?, ?)', [grupo, email, usuario.id]);
    }
    await registrarEvento(conn, usuario, 'notificacao_destinatarios', grupo, 'ALTERADO',
      { emails: atuais.map((a) => a.email) }, { emails });
    return { grupo, nome: GRUPOS[grupo], emails };
  });
}

const linhaEnvio = (e) => ({
  id: e.id, grupo: e.grupo, grupo_nome: GRUPOS[e.grupo], situacao: e.situacao, tentativas: e.tentativas,
  proxima_tentativa_em: e.proxima_tentativa_em, enviado_em: e.enviado_em, destinatarios: e.destinatarios,
  ultimo_erro: e.ultimo_erro, criado_em: e.criado_em, notificacao_id: e.notificacao_id,
  cliente_id: e.entidade_id, cliente_nome: e.cliente_nome ?? null,
  tentativas_total: e.tentativas_total != null ? Number(e.tentativas_total) : undefined,
});

export async function listarEnvios(usuario, searchParams) {
  exigirAdmin(usuario);
  const situacao = searchParams?.get?.('situacao');
  const cond = [];
  const params = [];
  if (situacao && ['PENDENTE', 'ENVIANDO', 'ENVIADO', 'FALHA'].includes(situacao)) { cond.push('e.situacao = ?'); params.push(situacao); }
  const [rows] = await getPool().query(
    `SELECT e.*, n.entidade_id, COALESCE(c.nome_fantasia, c.razao_social) AS cliente_nome,
            (SELECT COUNT(*) FROM notificacao_tentativas t WHERE t.envio_id = e.id) AS tentativas_total
       FROM notificacao_envios e JOIN notificacoes n ON n.id = e.notificacao_id LEFT JOIN clientes c ON c.id = n.entidade_id
      ${cond.length ? `WHERE ${cond.join(' AND ')}` : ''} ORDER BY e.id DESC LIMIT 300`, params);
  const [[cont]] = await getPool().query(
    `SELECT SUM(situacao = 'FALHA') AS falhas, SUM(situacao IN ('PENDENTE','ENVIANDO')) AS pendentes, SUM(situacao = 'ENVIADO') AS enviados
       FROM notificacao_envios`);
  return {
    envios: rows.map(linhaEnvio),
    contadores: { falhas: Number(cont.falhas ?? 0), pendentes: Number(cont.pendentes ?? 0), enviados: Number(cont.enviados ?? 0) },
  };
}

export async function tentativasDoEnvio(usuario, envioId) {
  exigirAdmin(usuario);
  const [rows] = await getPool().query(
    `SELECT t.id, t.resultado, t.destinatarios, t.detalhe, t.criado_em, u.nome AS usuario_nome
       FROM notificacao_tentativas t LEFT JOIN usuarios u ON u.id = t.usuario_id WHERE t.envio_id = ? ORDER BY t.id DESC`, [Number(envioId)]);
  return { tentativas: rows };
}

// Reenvio pelo Admin: só para quem ficou sem envio (FALHA ou PENDENTE). Não cria outro aviso: reaproveita o mesmo envio,
// e um envio já ENVIADO nunca é repetido.
export async function reenviar(usuario, envioId) {
  exigirAdmin(usuario);
  const id = Number(envioId);
  const [[envio]] = await getPool().query('SELECT id, situacao FROM notificacao_envios WHERE id = ?', [id]);
  if (!envio) throw notFound('Envio não encontrado.');
  if (envio.situacao === 'ENVIADO') return { envio: linhaEnvio({ ...envio, situacao: 'ENVIADO' }), mensagem: 'Este aviso já foi enviado; nada foi reenviado.' };
  if (envio.situacao === 'ENVIANDO') return { envio, mensagem: 'Este aviso está sendo enviado agora.' };
  await getPool().query(
    "UPDATE notificacao_envios SET situacao = 'PENDENTE', tentativas = 0, proxima_tentativa_em = NOW(), em_envio_ate = NULL WHERE id = ? AND situacao IN ('FALHA','PENDENTE')", [id]);
  const r = await processarEnvio(id, { usuario });
  const [[atual]] = await getPool().query(
    `SELECT e.*, n.entidade_id, COALESCE(c.nome_fantasia, c.razao_social) AS cliente_nome FROM notificacao_envios e
       JOIN notificacoes n ON n.id = e.notificacao_id LEFT JOIN clientes c ON c.id = n.entidade_id WHERE e.id = ?`, [id]);
  // Outro clique simultâneo pode ter feito o envio: a mensagem segue a situação gravada, não só o resultado deste processo.
  const mensagem = atual.situacao === 'ENVIADO' ? 'Aviso enviado.'
    : atual.situacao === 'ENVIANDO' ? 'Este aviso está sendo enviado agora.'
      : `Não foi enviado: ${r?.erro ?? atual.ultimo_erro ?? 'tente de novo.'}`;
  return { envio: linhaEnvio(atual), mensagem };
}

// Situação dos avisos de um cliente, sem expor os endereços (para a tela do cliente).
export async function situacaoAvisosCliente(conn, clienteId) {
  const [rows] = await conn.query(
    `SELECT e.grupo, e.situacao, e.enviado_em FROM notificacao_envios e JOIN notificacoes n ON n.id = e.notificacao_id
      WHERE n.tipo = 'NOVO_CLIENTE' AND n.entidade_id = ? ORDER BY e.grupo`, [clienteId]);
  return rows.map((r) => ({ grupo: r.grupo, grupo_nome: GRUPOS[r.grupo], situacao: r.situacao, enviado_em: r.enviado_em }));
}
