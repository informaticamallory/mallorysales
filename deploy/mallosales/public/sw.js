// MalloSales — service worker gerado no build (Etapa 4). Não editar: veja vite.config.ts.
const VERSAO = "27816e228c48";
const CACHE_APP = "mallosales-app-" + VERSAO;
const CACHE_CDN = "mallosales-cdn-v1";
const PRECACHE = [
  "/",
  "/index.html",
  "/assets/index-Cyk-PDHl.js",
  "/assets/index-O979bupC.css",
  "/icons/apple-touch-icon.png",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/icon-maskable-512.png",
  "/manifest.webmanifest"
];
const API_ORIGEM = "http://localhost:3333";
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
