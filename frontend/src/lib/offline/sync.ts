// Etapa 4 — sincronização dos pedidos lançados no aparelho (POST /api/offline/pedidos).
// Um por vez, só da conta conectada, com trava (memória + navigator.locks, para não rodar em duas abas).
// O pedido só vira SINCRONIZADO depois da resposta do servidor; a chave (id_local) garante que reenviar
// um pedido já gravado devolve o mesmo pedido.
import { useEffect, useState } from "react";
import { apiFetch, type ApiError } from "@/integrations/supabase/client";
import { navegadorOnline } from "./conexao";
import {
  atualizarPedidoDaConta, EVENTO_PEDIDOS, indexedDbDisponivel, listarPedidosDaConta, usuarioAtualId,
  type Diferenca, type PedidoLocal,
} from "./db";

export const EVENTO_SINCRONIZADO = "crm-offline-sincronizado";

export type ResultadoSync = { enviados: number; revisao: number; bloqueados: number; pendentes: number; semConexao: boolean; sessaoExpirada: boolean; ocupado?: boolean };

type RespostaSync = { pedido: { id: number; numero_interno: string | null; status?: string }; repetido: boolean };

let rodando = false;

async function comTrava<T>(fn: () => Promise<T>): Promise<T | null> {
  if (rodando) return null;
  rodando = true;
  try {
    const locks = (navigator as Navigator & { locks?: { request: (n: string, o: { ifAvailable: boolean }, cb: (l: unknown) => Promise<T | null>) => Promise<T | null> } }).locks;
    if (locks?.request) {
      return await locks.request("mallosales-sincronizacao", { ifAvailable: true }, async (lock) => (lock ? fn() : null));
    }
    return await fn();
  } finally {
    rodando = false;
  }
}

async function enviarUm(p: PedidoLocal, r: ResultadoSync): Promise<"continuar" | "parar"> {
  await atualizarPedidoDaConta(p.id_local, { situacao: "SINCRONIZANDO" });
  try {
    const resp = await apiFetch<RespostaSync>("/api/offline/pedidos", { method: "POST", body: JSON.stringify(p.payload) });
    await atualizarPedidoDaConta(p.id_local, {
      situacao: "SINCRONIZADO", pedido_id: resp.pedido.id, numero: resp.pedido.numero_interno ?? null,
      diferencas: null, atual: null, motivo: null, ultimo_erro: null, tentativas: p.tentativas + 1,
    });
    r.enviados += 1;
    return "continuar";
  } catch (err) {
    const e = err as ApiError;
    const tentativas = p.tentativas + 1;
    if (e.codigo === "SEM_CONEXAO" || e.status === undefined) {
      await atualizarPedidoDaConta(p.id_local, { situacao: "PENDENTE", ultimo_erro: "Sem conexão com o servidor.", tentativas });
      r.semConexao = true;
      return "parar";
    }
    if (e.status === 401) {
      // Sessão vencida: o pedido continua pendente; a sessão local já foi encerrada pelo apiFetch e a guarda leva ao login.
      // Grava com a conta dona do pedido (a sessão local já não existe neste ponto).
      await atualizarPedidoDaConta(p.id_local, { situacao: "PENDENTE", ultimo_erro: "Sessão expirada: entre novamente para sincronizar.", tentativas }, p.usuario_id);
      r.sessaoExpirada = true;
      return "parar";
    }
    if (e.status === 409 && e.codigo === "REVISAO_NECESSARIA") {
      await atualizarPedidoDaConta(p.id_local, {
        situacao: "REVISAO", diferencas: (e.dados?.diferencas as Diferenca[]) ?? [], atual: (e.dados?.atual as Record<string, unknown>) ?? null,
        motivo: e.message, ultimo_erro: null, tentativas,
      });
      r.revisao += 1;
      return "continuar";
    }
    if (e.status === 403 || e.status === 422 || e.status === 400 || e.status === 409 || e.status === 404) {
      await atualizarPedidoDaConta(p.id_local, { situacao: "BLOQUEADO", motivo: e.message || "O servidor recusou o pedido.", ultimo_erro: null, tentativas });
      r.bloqueados += 1;
      return "continuar";
    }
    // Erro do servidor (5xx): tenta de novo depois.
    await atualizarPedidoDaConta(p.id_local, { situacao: "PENDENTE", ultimo_erro: e.message || "Erro no servidor.", tentativas });
    return "continuar";
  }
}

// Processa os PENDENTE da conta atual (ou só os ids informados). Devolve null se já estava rodando.
export async function sincronizarPendentes(opcoes: { ids?: string[] } = {}): Promise<ResultadoSync | null> {
  if (!indexedDbDisponivel() || usuarioAtualId() == null) return null;
  const resultado = await comTrava(async () => {
    const r: ResultadoSync = { enviados: 0, revisao: 0, bloqueados: 0, pendentes: 0, semConexao: false, sessaoExpirada: false };
    const uid = usuarioAtualId();
    let lista = await listarPedidosDaConta();
    // Envio interrompido (aba fechada no meio): volta para pendente; a chave evita duplicidade.
    for (const p of lista.filter((x) => x.situacao === "SINCRONIZANDO")) {
      await atualizarPedidoDaConta(p.id_local, (atual) => (atual.situacao === "SINCRONIZANDO" ? { situacao: "PENDENTE" } : null));
    }
    lista = (await listarPedidosDaConta()).filter((p) => p.situacao === "PENDENTE" && (!opcoes.ids || opcoes.ids.includes(p.id_local)));
    if (lista.length && !navegadorOnline()) {
      r.semConexao = true;
    } else {
      for (const p of lista) {
        if (usuarioAtualId() !== uid) break; // troca de conta no meio: para
        if ((await enviarUm(p, r)) === "parar") break;
      }
    }
    r.pendentes = (await listarPedidosDaConta()).filter((p) => p.situacao === "PENDENTE").length;
    return r;
  });
  if (resultado?.enviados) window.dispatchEvent(new Event(EVENTO_SINCRONIZADO));
  return resultado ?? { enviados: 0, revisao: 0, bloqueados: 0, pendentes: 0, semConexao: false, sessaoExpirada: false, ocupado: true };
}

// Pedidos guardados no aparelho da conta atual, atualizados a cada mudança (inclusive de outra aba).
export function usePedidosLocais() {
  const [pedidos, setPedidos] = useState<PedidoLocal[]>([]);
  const [carregado, setCarregado] = useState(false);
  useEffect(() => {
    let vivo = true;
    const ler = () => listarPedidosDaConta().catch(() => [] as PedidoLocal[]).then((l) => { if (vivo) { setPedidos(l); setCarregado(true); } });
    void ler();
    window.addEventListener(EVENTO_PEDIDOS, ler);
    window.addEventListener("crm-auth-change", ler);
    return () => {
      vivo = false;
      window.removeEventListener(EVENTO_PEDIDOS, ler);
      window.removeEventListener("crm-auth-change", ler);
    };
  }, []);
  return { pedidos, carregado };
}

export const ROTULO_SITUACAO: Record<PedidoLocal["situacao"], { label: string; cor: string }> = {
  PENDENTE: { label: "Pendente de sincronização", cor: "bg-amber-100 text-amber-800" },
  SINCRONIZANDO: { label: "Sincronizando...", cor: "bg-sky-100 text-sky-800" },
  REVISAO: { label: "Revisão necessária", cor: "bg-orange-100 text-orange-800" },
  BLOQUEADO: { label: "Bloqueado", cor: "bg-rose-100 text-rose-800" },
  SINCRONIZADO: { label: "Sincronizado", cor: "bg-emerald-100 text-emerald-800" },
};
