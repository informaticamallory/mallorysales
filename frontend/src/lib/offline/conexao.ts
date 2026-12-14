// Etapa 4 — estado da conexão com a API.
// Offline = navigator.onLine === false OU a última chamada à API falhou por rede (servidor inalcançável).
// Qualquer resposta da API (mesmo 4xx/5xx) prova que há conexão e limpa a falha.
import { useSyncExternalStore } from "react";

// Em desenvolvimento a API roda à parte (porta 3333). No build de produção, sem VITE_API_URL, a API é o
// mesmo endereço das telas (o backend serve as duas coisas, ex.: Hostinger).
export const API_URL: string = import.meta.env.VITE_API_URL ?? (import.meta.env.PROD ? "" : "http://localhost:3333");

let falhaRede = false;
const ouvintes = new Set<() => void>();

function avisar() {
  ouvintes.forEach((fn) => fn());
}

export function marcarFalhaRede() {
  if (falhaRede) return;
  falhaRede = true;
  avisar();
  agendarSondagem();
}

export function marcarSucessoRede() {
  if (!falhaRede) return;
  falhaRede = false;
  avisar();
}

export function navegadorOnline() {
  return typeof navigator === "undefined" ? true : navigator.onLine !== false;
}

export function estaOffline() {
  return !navegadorOnline() || falhaRede;
}

export function inscreverConexao(fn: () => void) {
  ouvintes.add(fn);
  return () => {
    ouvintes.delete(fn);
  };
}

// Sonda a API (rota pública) para descobrir se ela voltou a responder.
export async function sondarApi(timeoutMs = 6000): Promise<boolean> {
  if (!navegadorOnline()) return false;
  const ctrl = new AbortController();
  const t = window.setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    await fetch(`${API_URL}/api/health`, { cache: "no-store", signal: ctrl.signal });
    marcarSucessoRede();
    return true;
  } catch {
    marcarFalhaRede();
    return false;
  } finally {
    window.clearTimeout(t);
  }
}

// Enquanto a API estiver inalcançável (com o navegador "online"), sonda a cada 30 s.
let sondagem: number | null = null;
function agendarSondagem() {
  if (typeof window === "undefined" || sondagem != null) return;
  sondagem = window.setInterval(() => {
    if (!falhaRede) {
      window.clearInterval(sondagem!);
      sondagem = null;
      return;
    }
    if (navegadorOnline()) void sondarApi();
  }, 30_000);
}

if (typeof window !== "undefined") {
  // O evento "online" pode chegar antes de a rede responder de fato: sonda logo e de novo em 2 s, 5 s e 10 s,
  // em vez de esperar a sondagem periódica de 30 s.
  window.addEventListener("online", () => {
    avisar();
    void sondarApi();
    for (const atraso of [2000, 5000, 10000]) window.setTimeout(() => { if (falhaRede && navegadorOnline()) void sondarApi(); }, atraso);
  });
  window.addEventListener("offline", avisar);
}

const snapshot = () => !estaOffline();

// true = online (navegador com rede e última chamada à API sem falha de rede).
export function useOnline(): boolean {
  return useSyncExternalStore(inscreverConexao, snapshot, () => true);
}
