// Envio do orçamento ou pedido por e-mail, com o PDF em anexo (Etapa 3).
//
//   - Acesso: o documento precisa estar na carteira do usuário (obterPedido → 404 fora dela).
//   - O PDF é gerado na hora do envio a partir dos dados GRAVADOS (o mesmo do botão "PDF").
//   - Destinatários: escolhidos na tela (vêm preenchidos com os e-mails do cadastro do cliente e podem ser trocados);
//     validados aqui, no máximo 10. "copia_para_mim" acrescenta o e-mail do próprio usuário.
//   - Cada envio fica registrado em pedido_emails (ENVIADO ou FALHA, com o erro) e na trilha do pedido.
//   - chave_idempotencia: repetir o mesmo envio (clique duplo, reenvio da tela) devolve o registro já feito, sem mandar
//     outro e-mail. Uma nova tentativa depois de falha usa uma chave nova.
import { createHash } from 'node:crypto';
import { getPool } from '../db/pool.js';
import { smtpConfig } from '../config.js';
import { badRequest, conflict } from '../utils/http.js';
import { enderecoValido, enviarEmail as enviarSmtp } from '../utils/smtp.js';
import { gerarPdfPedido, ROTULO_STATUS } from './anexoService.js';
import { obterPedido, registrarEvento } from './pedidoService.js';

const MAX_DESTINATARIOS = 10;
export const STATUS_SEM_ENVIO = ['RASCUNHO', 'CANCELADO'];

let transporte = (mensagem) => enviarSmtp(smtpConfig(), mensagem);
// Para os testes trocarem o servidor de e-mail.
export function definirTransporteDocumento(fn) { transporte = fn ?? ((m) => enviarSmtp(smtpConfig(), m)); }

const moeda = (n) => Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const texto = (v) => (v == null ? '' : String(v).trim());

function nomeDocumento(p) {
  return `${p.pedido_orcamento ? 'Orçamento' : 'Pedido'} ${p.numero_interno ?? `(id ${p.id})`}`;
}

function conteudo(p, usuario, mensagem) {
  const cliente = p.cliente?.razao_social ?? p.cliente_nome ?? '';
  const linhas = [
    mensagem ? `${mensagem}\n` : null,
    `${nomeDocumento(p)} — ${cliente}`,
    p.cliente?.nome_fantasia && p.cliente.nome_fantasia !== cliente ? `Fantasia: ${p.cliente.nome_fantasia}` : null,
    `Situação: ${ROTULO_STATUS[p.status] ?? p.status}`,
    `Condição de pagamento: ${p.condicao_pagamento ?? '—'}`,
    `Itens: ${p.itens.length} · Total: ${moeda(p.valor_total)}`,
    p.pedido_orcamento && p.validade_orcamento ? `Validade do orçamento: ${String(p.validade_orcamento).slice(0, 10).split('-').reverse().join('/')}` : null,
    '',
    'O documento completo segue em PDF anexo.',
    '',
    `Enviado por ${usuario.nome ?? 'CRM'} pelo CRM MalloSales.`,
  ].filter((l) => l !== null);
  return linhas.join('\n');
}

const linha = (r) => ({
  id: r.id, tipo_documento: r.tipo_documento, status_documento: r.status_documento, versao: r.versao,
  destinatarios: String(r.destinatarios ?? '').split(',').filter(Boolean), assunto: r.assunto, mensagem: r.mensagem,
  arquivo_nome: r.arquivo_nome, arquivo_sha256: r.arquivo_sha256, arquivo_bytes: r.arquivo_bytes,
  situacao: r.situacao, erro: r.erro, criado_em: r.criado_em, concluido_em: r.concluido_em,
  usuario_nome: r.usuario_nome ?? null,
});

export async function emailsDoPedido(conn, pedidoId) {
  const [rows] = await conn.query(
    `SELECT e.*, u.nome AS usuario_nome FROM pedido_emails e LEFT JOIN usuarios u ON u.id = e.usuario_id
      WHERE e.pedido_id = ? ORDER BY e.id DESC LIMIT 50`, [pedidoId]);
  return rows.map(linha);
}

async function lerEnvio(conn, id) {
  const [[r]] = await conn.query(
    'SELECT e.*, u.nome AS usuario_nome FROM pedido_emails e LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.id = ?', [id]);
  return r ? linha(r) : null;
}

export async function enviarDocumento(usuario, pedidoId, body = {}) {
  const chave = texto(body.chave_idempotencia) || null;
  if (chave && !/^[A-Za-z0-9_-]{8,64}$/.test(chave)) throw badRequest('Chave de envio inválida.');
  const pool = getPool();
  const p = await obterPedido(usuario, pedidoId); // 404 fora da carteira

  if (chave) {
    const [[existente]] = await pool.query('SELECT id, pedido_id, usuario_id FROM pedido_emails WHERE chave_idempotencia = ?', [chave]);
    if (existente) {
      if (Number(existente.pedido_id) !== Number(p.id) || Number(existente.usuario_id) !== Number(usuario.id)) {
        throw conflict('Esta chave de envio já foi usada.');
      }
      return { envio: await lerEnvio(pool, existente.id), repetido: true };
    }
  }
  if (STATUS_SEM_ENVIO.includes(String(p.status).toUpperCase())) {
    throw conflict(p.status === 'RASCUNHO' ? 'Confirme o pedido antes de enviá-lo por e-mail.' : 'Documento cancelado não pode ser enviado.');
  }

  const bruto = Array.isArray(body.destinatarios) ? body.destinatarios : String(body.destinatarios ?? '').split(/[\s,;]+/);
  const destinos = [...new Set(bruto.map((e) => texto(e).toLowerCase()).filter(Boolean))];
  const invalidos = destinos.filter((e) => !enderecoValido(e) || e.length > 180);
  if (invalidos.length) throw badRequest(`E-mail inválido: ${invalidos.join(', ')}`);
  if (body.copia_para_mim) {
    const [[eu]] = await pool.query('SELECT email FROM usuarios WHERE id = ?', [usuario.id]);
    const meu = texto(eu?.email).toLowerCase();
    if (!meu || !enderecoValido(meu)) throw badRequest('Seu usuário não tem e-mail cadastrado para receber a cópia.');
    if (!destinos.includes(meu)) destinos.push(meu);
  }
  if (!destinos.length) throw badRequest('Informe ao menos um destinatário.');
  if (destinos.length > MAX_DESTINATARIOS) throw badRequest(`Informe no máximo ${MAX_DESTINATARIOS} destinatários.`);
  const mensagem = texto(body.mensagem).slice(0, 2000) || null;

  const pdf = gerarPdfPedido(p);
  const sha = createHash('sha256').update(pdf.conteudo).digest('hex');
  const assunto = `${nomeDocumento(p)} — ${p.cliente?.nome_fantasia || p.cliente?.razao_social || p.cliente_nome || ''}`.slice(0, 300);

  let envioId;
  try {
    const [r] = await pool.query(
      `INSERT INTO pedido_emails (pedido_id, versao, tipo_documento, status_documento, destinatarios, assunto, mensagem,
         arquivo_nome, arquivo_sha256, arquivo_bytes, situacao, chave_idempotencia, usuario_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'ENVIANDO', ?, ?)`,
      [p.id, p.versao ?? null, p.pedido_orcamento ? 'ORCAMENTO' : 'PEDIDO', p.status, destinos.join(','), assunto, mensagem,
        pdf.nome, sha, pdf.conteudo.length, chave, usuario.id]);
    envioId = r.insertId;
  } catch (error) {
    if (chave && error?.code === 'ER_DUP_ENTRY') {
      const [[existente]] = await pool.query('SELECT id FROM pedido_emails WHERE chave_idempotencia = ?', [chave]);
      if (existente) return { envio: await lerEnvio(pool, existente.id), repetido: true };
    }
    throw error;
  }

  let situacao = 'ENVIADO';
  let erro = null;
  let resposta = null;
  try {
    const r = await transporte({
      para: destinos, assunto, texto: conteudo(p, usuario, mensagem),
      anexos: [{ nome: pdf.nome, tipo: 'application/pdf', conteudo: pdf.conteudo }],
    });
    resposta = String(r?.resposta ?? '').slice(0, 500) || null;
  } catch (e) {
    situacao = 'FALHA';
    erro = String(e?.message ?? e).slice(0, 1000);
  }
  await pool.query('UPDATE pedido_emails SET situacao = ?, erro = ?, smtp_resposta = ?, concluido_em = NOW() WHERE id = ?',
    [situacao, erro, resposta, envioId]);
  await registrarEvento(pool, p.id, usuario.id, situacao === 'ENVIADO' ? 'EMAIL_ENVIADO' : 'EMAIL_FALHOU', {
    versao: p.versao ?? null,
    detalhe: `${p.pedido_orcamento ? 'Orçamento' : 'Pedido'} para ${destinos.join(', ')}${erro ? ` — ${erro}` : ''}`,
  });
  return { envio: await lerEnvio(pool, envioId), repetido: false };
}
