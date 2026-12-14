// Etapa 4 — registro do service worker (só no build de produção) e instalação do aplicativo.
import { useSyncExternalStore } from "react";
import { toast } from "sonner";

type BeforeInstallPromptEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: "accepted" | "dismissed" }> };

let convite: BeforeInstallPromptEvent | null = null;
let controlando = typeof navigator !== "undefined" && Boolean(navigator.serviceWorker?.controller);
const ouvintes = new Set<() => void>();
const avisar = () => ouvintes.forEach((fn) => fn());
const inscrever = (fn: () => void) => {
  ouvintes.add(fn);
  return () => { ouvintes.delete(fn); };
};

export function swControlando() {
  return controlando;
}

export function podeInstalar() {
  return convite != null;
}

export async function instalarApp() {
  if (!convite) return false;
  const e = convite;
  convite = null;
  avisar();
  await e.prompt();
  const escolha = await e.userChoice.catch(() => ({ outcome: "dismissed" as const }));
  return escolha.outcome === "accepted";
}

let estado = { controlando, instalavel: false };
const snapshot = () => {
  if (estado.controlando !== controlando || estado.instalavel !== (convite != null)) estado = { controlando, instalavel: convite != null };
  return estado;
};
export function usePwa() {
  return useSyncExternalStore(inscrever, snapshot, snapshot);
}

function avisarNovaVersao(reg: ServiceWorkerRegistration) {
  const novo = reg.waiting;
  if (!novo) return;
  toast("Nova versão do MalloSales disponível", {
    id: "nova-versao",
    duration: Infinity,
    description: "Atualize para usar a versão mais recente. Pedidos guardados no aparelho são mantidos.",
    action: { label: "Atualizar", onClick: () => { atualizarSolicitado = true; novo.postMessage({ tipo: "SKIP_WAITING" }); } },
  });
}

let atualizarSolicitado = false;

// As folhas de estilo da CDN (fontes e ícones) foram baixadas antes de o service worker controlar a página:
// busca de novo (o SW guarda) a CSS e os arquivos .woff2 usados (Google Fonts: só latin/latin-ext).
const CACHE_CDN = "mallosales-cdn-v1";
async function aquecerCacheCdn() {
  if (!("caches" in window) || !navigator.serviceWorker?.controller) return;
  const folhas = [...document.querySelectorAll<HTMLLinkElement>('link[rel="stylesheet"]')]
    .map((l) => l.href).filter((h) => /fonts\.googleapis\.com|cdn\.jsdelivr\.net/.test(h));
  const cache = await caches.open(CACHE_CDN);
  for (const href of folhas) {
    try {
      if (await cache.match(href)) continue;
      const css = await (await fetch(href)).text();
      const urls = href.includes("fonts.googleapis.com")
        ? [...css.matchAll(/\/\*\s*latin(?:-ext)?\s*\*\/\s*@font-face\s*\{[^}]*?url\(([^)]+)\)/g)].map((m) => m[1])
        : [...css.matchAll(/url\(["']?([^"')]+\.woff2[^"')]*)["']?\)/g)].map((m) => m[1]);
      await Promise.all([...new Set(urls)].map((u) => fetch(new URL(u, href).href).catch(() => undefined)));
    } catch {
      // sem conexão agora: tenta na próxima abertura
    }
  }
}

export function registrarServiceWorker() {
  if (typeof window === "undefined") return;
  window.addEventListener("beforeinstallprompt", (e) => {
    e.preventDefault();
    convite = e as BeforeInstallPromptEvent;
    avisar();
  });
  window.addEventListener("appinstalled", () => {
    convite = null;
    avisar();
    toast.success("Aplicativo instalado");
  });

  if (!import.meta.env.PROD || !("serviceWorker" in navigator)) return;
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    controlando = Boolean(navigator.serviceWorker.controller);
    avisar();
    // Só recarrega quando o usuário pediu a atualização (a primeira instalação apenas passa a controlar).
    if (atualizarSolicitado) window.location.reload();
    else window.setTimeout(() => void aquecerCacheCdn(), 1500);
  });
  window.addEventListener("load", () => {
    if (navigator.serviceWorker.controller) window.setTimeout(() => void aquecerCacheCdn(), 3000);
    navigator.serviceWorker.register("/sw.js").then((reg) => {
      if (reg.waiting && navigator.serviceWorker.controller) avisarNovaVersao(reg);
      reg.addEventListener("updatefound", () => {
        const instalando = reg.installing;
        instalando?.addEventListener("statechange", () => {
          if (instalando.state === "installed" && navigator.serviceWorker.controller) avisarNovaVersao(reg);
        });
      });
      // Confere atualizações ao voltar para o app.
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible") reg.update().catch(() => undefined);
      });
    }).catch(() => undefined);
  });
}
