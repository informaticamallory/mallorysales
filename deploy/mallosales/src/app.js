import http from 'node:http';
import { DB_CONFIG, PORT } from './config.js';
import { statusMigracoes } from './db/migrator.js';
import { dispatch } from './router.js';
import { HttpError, sendJson, traduzirErroBanco } from './utils/http.js';
import { pastaFrontend, servirFrontend } from './utils/estatico.js';

export function criarServidor() {
  const frontend = pastaFrontend(); // null em desenvolvimento (o Vite serve as telas)
  return http.createServer(async (request, response) => {
    try {
      if (frontend && await servirFrontend(request, response, frontend)) return;
      await dispatch(request, response);
    } catch (error) {
      if (response.headersSent) return;
      const conhecido = error instanceof HttpError ? error : traduzirErroBanco(error);
      if (conhecido) {
        sendJson(response, conhecido.statusCode, { message: conhecido.message, ...conhecido.extra });
        return;
      }
      // Erro inesperado: registra só método, caminho e erro (nunca corpo, senha ou token).
      const resumo = error?.sql !== undefined
        ? `erro de banco ${error.code ?? ''} (${error.errno ?? '?'})` // sem SQL nem valores
        : (error?.stack ?? String(error));
      console.error(`[${new Date().toISOString()}] ${request.method} ${request.url?.split('?')[0]} -> ${resumo}`);
      sendJson(response, 500, { message: 'Erro interno no servidor. Tente novamente.' });
    }
  });
}

export async function verificarBanco() {
  const { pendentes } = await statusMigracoes(DB_CONFIG);
  if (pendentes.length) {
    throw new Error(
      `O banco ${DB_CONFIG.database} tem ${pendentes.length} migração(ões) pendente(s): ` +
      `${pendentes.map((m) => m.arquivo).join(', ')}. Rode "npm run db:migrate" antes de iniciar a API.`,
    );
  }
}
