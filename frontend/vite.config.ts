import { defineConfig, loadEnv, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// Etapa 4 — service worker escrito à mão, gerado no build (sem dependência).
// Pré-cache: todos os arquivos do bundle (nomes com hash) + arquivos de public/ + index.html.
// Navegação: rede primeiro, cai no index.html guardado. Arquivos do próprio site: cache primeiro.
// CDNs de fontes/ícones: stale-while-revalidate. API (outra origem/porta, VITE_API_URL) nunca passa pelo cache.
function serviceWorkerPlugin(apiUrl: string): Plugin {
  const publicDir = path.resolve(__dirname, "public");
  const listarPublic = (dir: string, base = ""): string[] => {
    try {
      return readdirSync(dir).flatMap((nome) => {
        const completo = path.join(dir, nome);
        const rel = base ? `${base}/${nome}` : nome;
        return statSync(completo).isDirectory() ? listarPublic(completo, rel) : [rel];
      });
    } catch {
      return [];
    }
  };
  let apiOrigem = "";
  try { apiOrigem = new URL(apiUrl).origin; } catch { apiOrigem = ""; }

  return {
    name: "mallosales-service-worker",
    apply: "build",
    generateBundle(_opcoes, bundle) {
      const arquivos = new Set<string>(["/", "/index.html"]);
      const hash = createHash("sha256");
      for (const nome of Object.keys(bundle).sort()) {
        if (nome.endsWith(".map")) continue;
        arquivos.add(`/${nome}`);
        hash.update(nome);
        const item = bundle[nome];
        hash.update(item.type === "chunk" ? item.code : typeof item.source === "string" ? item.source : Buffer.from(item.source));
      }
      for (const rel of listarPublic(publicDir).sort()) {
        if (rel === "sw.js") continue;
        arquivos.add(`/${rel}`);
        hash.update(rel);
        hash.update(readFileSync(path.join(publicDir, rel)));
      }
      const versao = hash.digest("hex").slice(0, 12);
      this.emitFile({ type: "asset", fileName: "sw.js", source: codigoServiceWorker(versao, [...arquivos], apiOrigem) });
    },
  };
}

function codigoServiceWorker(versao: string, arquivos: string[], apiOrigem: string) {
  return `// MalloSales — service worker gerado no build (Etapa 4). Não editar: veja vite.config.ts.
const VERSAO = ${JSON.stringify(versao)};
const CACHE_APP = "mallosales-app-" + VERSAO;
const CACHE_CDN = "mallosales-cdn-v1";
const PRECACHE = ${JSON.stringify(arquivos, null, 2)};
const API_ORIGEM = ${JSON.stringify(apiOrigem)};
const CDNS = ["fonts.googleapis.com", "fonts.gstatic.com", "cdn.jsdelivr.net"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE_APP).then((cache) => cache.addAll(PRECACHE)));
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const nomes = await caches.keys();
    await Promise.all(nomes.filter((n) => n.startsWith("mallosales-") && n !== CACHE_APP && n !== CACHE_CDN).map((n) => caches.delete(n)));
    await self.clients.claim();
  })());
});

// A página pede para ativar a nova versão quando o usuário clica em "Atualizar".
self.addEventListener("message", (event) => {
  if (event.data && event.data.tipo === "SKIP_WAITING") self.skipWaiting();
});

async function redePrimeiroNavegacao(request) {
  try {
    return await fetch(request);
  } catch (erro) {
    const cache = await caches.open(CACHE_APP);
    return (await cache.match("/index.html")) || (await cache.match("/")) || Response.error();
  }
}

async function cachePrimeiro(request) {
  const cache = await caches.open(CACHE_APP);
  const guardado = await cache.match(request, { ignoreSearch: true });
  if (guardado) return guardado;
  const resposta = await fetch(request);
  if (resposta.ok) cache.put(request, resposta.clone()).catch(() => undefined);
  return resposta;
}

async function staleWhileRevalidate(event) {
  const cache = await caches.open(CACHE_CDN);
  const guardado = await cache.match(event.request);
  const rede = fetch(event.request).then((resposta) => {
    if (resposta.ok || resposta.type === "opaque") cache.put(event.request, resposta.clone()).catch(() => undefined);
    return resposta;
  }).catch(() => guardado || Response.error());
  if (guardado) {
    event.waitUntil(rede.then(() => undefined, () => undefined));
    return guardado;
  }
  return rede;
}

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  // API: sempre direto na rede (dados e sessão nunca vêm do cache).
  if ((API_ORIGEM && url.origin === API_ORIGEM) || url.pathname.startsWith("/api/")) return;
  if (CDNS.includes(url.hostname)) {
    event.respondWith(staleWhileRevalidate(event));
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    event.respondWith(redePrimeiroNavegacao(request));
    return;
  }
  event.respondWith(cachePrimeiro(request));
});
`;
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, __dirname, "VITE_");
  return {
    plugins: [react(), serviceWorkerPlugin(env.VITE_API_URL ?? "http://localhost:3333")],
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "src"),
      },
    },
    server: {
      port: 5173,
    },
  };
});
