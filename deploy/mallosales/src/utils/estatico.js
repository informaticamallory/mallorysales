// Serve o frontend (build do Vite) pelo mesmo endereço da API, para hospedagens com um único app Node
// (ex.: Hostinger Business). Ativo quando FRONTEND_DIR aponta para a pasta do build, ou quando existe
// <backend>/public/index.html. Rotas /api/* nunca passam por aqui.
import { existsSync } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const TIPOS = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.ico': 'image/x-icon',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.map': 'application/json; charset=utf-8',
};

export function pastaFrontend() {
  const configurada = process.env.FRONTEND_DIR;
  if (configurada) return existsSync(join(configurada, 'index.html')) ? resolve(configurada) : null;
  const padrao = resolve(__dirname, '..', '..', 'public');
  return existsSync(join(padrao, 'index.html')) ? padrao : null;
}

const SEGURANCA = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'SAMEORIGIN',
};

// Retorna true se respondeu. Arquivos com hash (assets/) ficam em cache longo; index.html e o service worker, nunca.
export async function servirFrontend(request, response, pasta) {
  if (!['GET', 'HEAD'].includes(request.method)) return false;
  const caminho = decodeURIComponent(new URL(request.url, 'http://x').pathname);
  if (caminho === '/api' || caminho.startsWith('/api/')) return false;
  let arquivo = resolve(pasta, '.' + normalize(caminho));
  if (arquivo !== pasta && !arquivo.startsWith(pasta + sep)) return false; // fora da pasta
  let info = await stat(arquivo).catch(() => null);
  if (info?.isDirectory()) { arquivo = join(arquivo, 'index.html'); info = await stat(arquivo).catch(() => null); }
  // Rota da aplicação (ex.: /pedidos): devolve o index.html. Arquivo com extensão que não existe: 404.
  if (!info) {
    if (extname(caminho)) { response.writeHead(404, SEGURANCA).end(); return true; }
    arquivo = join(pasta, 'index.html');
  }
  const ext = extname(arquivo).toLowerCase();
  const nome = arquivo.slice(pasta.length + 1).replaceAll('\\', '/');
  const cache = nome.startsWith('assets/') ? 'public, max-age=31536000, immutable' : 'no-cache';
  const corpo = await readFile(arquivo);
  response.writeHead(200, { ...SEGURANCA, 'Content-Type': TIPOS[ext] ?? 'application/octet-stream', 'Cache-Control': cache, 'Content-Length': corpo.length });
  response.end(request.method === 'HEAD' ? undefined : corpo);
  return true;
}
