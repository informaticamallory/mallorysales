// Etapa 4 — armazenamento no aparelho (IndexedDB, sem dependência).
// Banco "mallosales-offline":
//   pacotes  (chave usuario_id): pacote de dados offline da conta + baixado_em
//   pedidos  (chave id_local, índice usuario_id): pedidos/orçamentos lançados no aparelho
// Toda leitura/escrita "da conta atual" usa o usuário da sessão local; pedido de outra conta nunca é
// listado, alterado nem sincronizado. A separação é lógica (mesmo aparelho/navegador), não criptografada.
import { registrarAoSair, usuarioDaSessaoLocal } from "@/integrations/supabase/client";
import type { PacoteOffline } from "./tipos";

export type SituacaoLocal = "PENDENTE" | "SINCRONIZANDO" | "REVISAO" | "BLOQUEADO" | "SINCRONIZADO";

export type ItemPayload = { produto_id: number; quantidade: number; preco_unitario: number; preco_tabela: number; data_entrega?: string };
export type PayloadOffline = {
  chave_idempotencia: string;
  criado_por: number;
  lancado_em: string;
  acao: "confirmar" | "orcamento";
  numero_interno: string;
  cliente_id: number;
  condicao_pagamento: string;
  tipo_pedido: string;
  tipo_frete: string;
  data_faturamento: string;
  data_entrega: string;
  validade_orcamento: string;
  observacao: string;
  observacao_interna?: string;
  data_pedido_cliente?: string;
  local_frete?: string;
  tabela_preco_id: number | null;
  solicitar_aprovacao?: boolean;
  justificativa?: string;
  itens: ItemPayload[];
};

export type Diferenca = {
  tipo: "PRECO_TABELA" | "PRODUTO_INDISPONIVEL" | "TABELA_ALTERADA" | "CONDICAO_INATIVA" | "TIPO_PEDIDO_INATIVO" | "NUMERO_DUPLICADO" | "REGRA" | "VALIDACAO" | string;
  mensagem: string;
  produto_id?: number;
  codigo?: string | null;
  descricao?: string;
  preco_tabela_capturado?: number | null;
  preco_tabela_atual?: number;
  preco_unitario?: number | null;
  condicao_pagamento?: string | null;
  tipo_pedido?: string | null;
  numero_interno?: string;
  tabela_atual?: string;
  situacao?: string;
  ocorrencias?: { regra: string; titulo: string; efeito: string; mensagem: string }[];
};

export type ExibicaoLocal = {
  cliente: string;
  polo: string | null;
  grupo: string | null;
  itens: { produto_id: number; descricao: string; codigo: string | null; quantidade: number; preco_unitario: number; total: number }[];
  total: number;
};

export type PedidoLocal = {
  id_local: string;
  usuario_id: number;
  usuario_login: string;
  criado_em: string;
  atualizado_em: string;
  situacao: SituacaoLocal;
  modo: "pedido" | "orcamento";
  payload: PayloadOffline;
  exibicao: ExibicaoLocal;
  original: PayloadOffline;
  diferencas: Diferenca[] | null;
  atual: Record<string, unknown> | null;
  motivo: string | null;
  pedido_id: number | null;
  numero: string | null;
  ultimo_erro: string | null;
  tentativas: number;
};

export type PacoteGuardado = { usuario_id: number; baixado_em: string; pacote: PacoteOffline };

const NOME = "mallosales-offline";
const VERSAO = 1;
export const EVENTO_PEDIDOS = "crm-offline-pedidos";
export const EVENTO_PACOTE = "crm-offline-pacote";

let conexao: Promise<IDBDatabase> | null = null;

export function indexedDbDisponivel() {
  return typeof indexedDB !== "undefined";
}

function abrir(): Promise<IDBDatabase> {
  if (!indexedDbDisponivel()) return Promise.reject(new Error("Este navegador não permite guardar dados no aparelho (IndexedDB indisponível)."));
  if (conexao) return conexao;
  conexao = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(NOME, VERSAO);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains("pacotes")) db.createObjectStore("pacotes", { keyPath: "usuario_id" });
      if (!db.objectStoreNames.contains("pedidos")) {
        const s = db.createObjectStore("pedidos", { keyPath: "id_local" });
        s.createIndex("usuario_id", "usuario_id", { unique: false });
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); conexao = null; };
      resolve(db);
    };
    req.onerror = () => { conexao = null; reject(req.error ?? new Error("Falha ao abrir o armazenamento do aparelho.")); };
    req.onblocked = () => { conexao = null; reject(new Error("Armazenamento do aparelho bloqueado por outra aba. Feche as outras abas do MalloSales.")); };
  });
  return conexao;
}

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

async function store(nome: "pacotes" | "pedidos", modo: IDBTransactionMode) {
  const db = await abrir();
  const tx = db.transaction(nome, modo);
  const fim = new Promise<void>((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error("Gravação no aparelho cancelada (espaço insuficiente?)."));
  });
  return { s: tx.objectStore(nome), fim };
}

function avisar(evento: string) {
  if (typeof window !== "undefined") window.dispatchEvent(new Event(evento));
  try { canal?.postMessage(evento); } catch { /* canal fechado */ }
}

// Outras abas do mesmo aparelho também atualizam a lista.
const canal: BroadcastChannel | null = typeof BroadcastChannel !== "undefined" ? new BroadcastChannel("mallosales-offline") : null;
canal?.addEventListener("message", (e) => {
  if (typeof e.data === "string" && typeof window !== "undefined") window.dispatchEvent(new Event(e.data));
});

export function usuarioAtualId(): number | null {
  const id = Number(usuarioDaSessaoLocal()?.id);
  return Number.isInteger(id) && id > 0 ? id : null;
}

// ─── Pacotes ───────────────────────────────────────────────────────────────

export async function lerPacoteDaConta(): Promise<PacoteGuardado | null> {
  const uid = usuarioAtualId();
  if (uid == null) return null;
  const { s } = await store("pacotes", "readonly");
  const r = (await req(s.get(uid))) as PacoteGuardado | undefined;
  return r && r.usuario_id === uid && r.pacote?.usuario?.id === uid ? r : null;
}

export async function salvarPacoteDaConta(pacote: PacoteOffline) {
  const uid = usuarioAtualId();
  if (uid == null || pacote.usuario?.id !== uid) throw new Error("O pacote baixado não é da conta conectada.");
  const { s, fim } = await store("pacotes", "readwrite");
  s.put({ usuario_id: uid, baixado_em: new Date().toISOString(), pacote } satisfies PacoteGuardado);
  await fim;
  avisar(EVENTO_PACOTE);
}

export async function apagarPacote(usuarioId: number) {
  const { s, fim } = await store("pacotes", "readwrite");
  s.delete(usuarioId);
  await fim;
  avisar(EVENTO_PACOTE);
}

// "Sair" apaga clientes/preços da conta; os pedidos pendentes continuam guardados.
registrarAoSair((usuarioId) => (indexedDbDisponivel() ? apagarPacote(usuarioId) : undefined));

// ─── Pedidos locais ────────────────────────────────────────────────────────

async function pedidosDoUsuario(uid: number): Promise<PedidoLocal[]> {
  const { s } = await store("pedidos", "readonly");
  const lista = (await req(s.index("usuario_id").getAll(uid))) as PedidoLocal[];
  return lista.filter((p) => p.usuario_id === uid).sort((a, b) => a.criado_em.localeCompare(b.criado_em));
}

export async function listarPedidosDaConta(): Promise<PedidoLocal[]> {
  const uid = usuarioAtualId();
  return uid == null ? [] : pedidosDoUsuario(uid);
}

export async function obterPedidoDaConta(idLocal: string): Promise<PedidoLocal | null> {
  const uid = usuarioAtualId();
  if (uid == null) return null;
  const { s } = await store("pedidos", "readonly");
  const p = (await req(s.get(idLocal))) as PedidoLocal | undefined;
  return p && p.usuario_id === uid ? p : null;
}

export async function salvarPedidoNovo(p: PedidoLocal) {
  const uid = usuarioAtualId();
  if (uid == null || p.usuario_id !== uid) throw new Error("Sessão do aparelho não corresponde ao pedido.");
  const { s, fim } = await store("pedidos", "readwrite");
  const existente = (await req(s.get(p.id_local))) as PedidoLocal | undefined;
  if (existente && existente.usuario_id !== uid) throw new Error("Identificador de pedido já usado por outra conta.");
  if (!existente) s.put(p); // clique duplo: o primeiro registro vale
  await fim;
  avisar(EVENTO_PEDIDOS);
}

// Atualiza um pedido da conta atual dentro de uma transação (lê e grava juntos).
// `dono`: só a sincronização usa — é a conta capturada no início dela (dona do pedido). Serve para registrar
// o resultado de um 401, quando a sessão local acabou de ser encerrada; nunca atualiza pedido de outra conta.
export async function atualizarPedidoDaConta(idLocal: string, patch: Partial<PedidoLocal> | ((p: PedidoLocal) => Partial<PedidoLocal> | null), dono?: number) {
  const uid = dono ?? usuarioAtualId();
  if (uid == null) return null;
  const { s, fim } = await store("pedidos", "readwrite");
  const atual = (await req(s.get(idLocal))) as PedidoLocal | undefined;
  let novo: PedidoLocal | null = null;
  if (atual && atual.usuario_id === uid) {
    const mudanca = typeof patch === "function" ? patch(atual) : patch;
    if (mudanca) {
      novo = { ...atual, ...mudanca, id_local: atual.id_local, usuario_id: atual.usuario_id, atualizado_em: new Date().toISOString() };
      s.put(novo);
    }
  }
  await fim;
  if (novo) avisar(EVENTO_PEDIDOS);
  return novo;
}

export async function excluirPedidoDaConta(idLocal: string) {
  const uid = usuarioAtualId();
  if (uid == null) return;
  const { s, fim } = await store("pedidos", "readwrite");
  const atual = (await req(s.get(idLocal))) as PedidoLocal | undefined;
  if (atual && atual.usuario_id === uid) s.delete(idLocal);
  await fim;
  avisar(EVENTO_PEDIDOS);
}

// Só para o aviso da tela de login: quantos pedidos não sincronizados a conta informada deixou no aparelho.
export async function contarNaoSincronizados(usuarioId: number): Promise<number> {
  if (!indexedDbDisponivel()) return 0;
  return (await pedidosDoUsuario(usuarioId)).filter((p) => p.situacao !== "SINCRONIZADO").length;
}
