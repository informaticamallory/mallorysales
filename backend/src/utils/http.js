import { corsOrigens } from '../config.js';

export class HttpError extends Error {
  constructor(statusCode, message, extra = {}) {
    super(message);
    this.statusCode = statusCode;
    this.extra = extra;
  }
}

export const badRequest = (message, extra) => new HttpError(400, message, extra);
export const unauthorized = (message = 'Sessão inválida ou expirada. Entre novamente.') => new HttpError(401, message);
export const forbidden = (message = 'Acesso não permitido para o seu perfil.') => new HttpError(403, message);
export const notFound = (message = 'Registro não encontrado') => new HttpError(404, message);
export const conflict = (message, extra) => new HttpError(409, message, extra);

function corsHeaders(request) {
  const origem = request?.headers?.origin;
  if (!origem || !corsOrigens().includes(origem)) return {};
  return {
    'Access-Control-Allow-Origin': origem,
    Vary: 'Origin',
    'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization',
    'Access-Control-Max-Age': '600',
  };
}

export function sendJson(response, statusCode, data) {
  response.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...corsHeaders(response.req),
  });
  response.end(statusCode === 204 ? undefined : JSON.stringify(data));
  return true;
}

// Download de arquivo (PDF, anexo). Nome em ASCII + filename* UTF-8.
export function sendArquivo(response, { conteudo, tipo, nome, inline, cache }) {
  const ascii = String(nome).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^\x20-\x7E]/g, '_').replace(/["\\]/g, '_');
  response.writeHead(200, {
    'Content-Type': tipo,
    'Content-Length': conteudo.length,
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(nome)}`,
    'Cache-Control': cache ?? 'no-store',
    'X-Content-Type-Options': 'nosniff',
    ...corsHeaders(response.req),
    'Access-Control-Expose-Headers': 'Content-Disposition',
  });
  response.end(conteudo);
  return true;
}

const LIMITE_BODY = 15 * 1024 * 1024; // PDF em base64 cabe com folga

export async function readJson(request) {
  const chunks = [];
  let tamanho = 0;
  for await (const chunk of request) {
    tamanho += chunk.length;
    if (tamanho > LIMITE_BODY) throw new HttpError(413, 'Requisição grande demais.');
    chunks.push(chunk);
  }
  const body = Buffer.concat(chunks).toString('utf8');
  if (!body) return {};
  try {
    return JSON.parse(body);
  } catch {
    throw badRequest('JSON inválido no corpo da requisição.');
  }
}

// Converte erros do MySQL em mensagens compreensíveis para a tela.
export function traduzirErroBanco(error) {
  switch (error?.code) {
    case 'ER_DUP_ENTRY':
      return conflict('Já existe um registro com esses dados (valor duplicado).');
    case 'ER_NO_REFERENCED_ROW_2':
      return badRequest('Um dos registros vinculados não existe.');
    case 'ER_ROW_IS_REFERENCED_2':
      return conflict('Este registro está em uso por outros cadastros e não pode ser excluído.');
    case 'ER_TRUNCATED_WRONG_VALUE':
    case 'ER_TRUNCATED_WRONG_VALUE_FOR_FIELD':
    case 'WARN_DATA_TRUNCATED':
    case 'ER_DATA_TOO_LONG':
    case 'ER_WARN_DATA_OUT_OF_RANGE':
    case 'ER_BAD_NULL_ERROR':
    case 'ER_NO_DEFAULT_FOR_FIELD':
      return badRequest(`Valor inválido: ${error.sqlMessage ?? error.message}`);
    default:
      return null;
  }
}
