// Fase 3 — roteiro de visitas e atendimento em campo.
// Uma visita é um retorno da agenda do tipo "Visita": reagendar e cancelar usam crmApi.reagendar/cancelar.
import { apiFetch, PREFIXO_RASCUNHO, usuarioDaSessaoLocal } from "@/integrations/supabase/client";

export type SituacaoVisita = "ATRASADO" | "HOJE" | "PROXIMO" | "CONCLUIDO" | "CANCELADO";

export type Visita = {
  id: number;
  cliente_id: number;
  responsavel_id: number;
  cliente_nome: string;
  cliente_fantasia: string | null;
  cliente_codigo: string | null;
  cliente_telefone: string | null;
  cliente_cidade: string | null;
  cliente_uf: string | null;
  cliente_ativo: boolean;
  cliente_bloqueado: boolean;
  endereco: string | null;
  data: string;
  hora: string | null;
  ordem: number | null;
  objetivo: string | null;
  status: "PENDENTE" | "CONCLUIDO" | "CANCELADO";
  situacao: SituacaoVisita;
  reagendamentos: number;
  motivo_cancelamento: string | null;
  atendimento: { interacao_id: number; resultado: string; data_hora: string; observacao: string | null; motivo_nao_venda: string | null } | null;
};

export type VisitaDetalhe = Visita & {
  hoje: string;
  posicao: number | null;
  total_do_dia: number;
  proxima_visita: { id: number; cliente_nome: string; hora: string | null } | null;
  contatos: { id: number; nome: string; cargo: string | null; telefone: string | null }[];
  eventos: {
    id: number; acao: string; data_anterior: string | null; hora_anterior: string | null; data_nova: string | null;
    hora_nova: string | null; observacao: string | null; criado_em: string; usuario_nome: string;
  }[];
  proximo_contato: { id: number; data: string; hora: string | null; canal: string; canal_descricao: string; descricao: string | null; status: string } | null;
};

export type Roteiro = {
  hoje: string;
  data: string;
  responsaveis: { id: number; nome: string; codigo: string | null }[];
  editavel: boolean;
  responsavel: { id: number; nome: string; codigo: string | null };
  resumo: { total: number; pendentes: number; concluidas: number; canceladas: number; sem_endereco: number };
  proxima_visita_id: number | null;
  visitas: Visita[];
  reagendadas: { id: number; cliente_id: number; cliente_nome: string; cliente_fantasia: string | null; data: string; hora: string | null; status: string }[];
  candidatos: { id: number; cliente_id: number; cliente_nome: string; cliente_fantasia: string | null; cliente_cidade: string | null; data: string; hora: string | null; objetivo: string | null; situacao: SituacaoVisita }[];
};

const post = <T,>(url: string, body: unknown) => apiFetch<T>(url, { method: "POST", body: JSON.stringify(body) });

export const roteiroApi = {
  dia: (data: string, responsavelId?: number | null) =>
    apiFetch<Roteiro>(`/api/roteiro?${new URLSearchParams({ data, ...(responsavelId ? { responsavel_id: String(responsavelId) } : {}) })}`),
  criarVisita: (body: { cliente_id: number; data: string; hora?: string | null; objetivo?: string; responsavel_id?: number | null; chave_idempotencia: string }) =>
    post<{ visita: VisitaDetalhe; repetido: boolean }>("/api/roteiro/visitas", body),
  incluir: (retornoId: number, data: string) => post<{ visita: VisitaDetalhe }>("/api/roteiro/incluir", { retorno_id: retornoId, data }),
  ordenar: (data: string, ids: number[], responsavelId?: number | null) =>
    apiFetch<{ visitas: Visita[] }>("/api/roteiro/ordem", { method: "PUT", body: JSON.stringify({ data, ids, responsavel_id: responsavelId ?? undefined }) }),
  visita: (id: number | string) => apiFetch<{ visita: VisitaDetalhe }>(`/api/visitas/${id}`),
  registrarAtendimento: (id: number, body: unknown) =>
    post<{ visita: VisitaDetalhe; repetido: boolean; retorno: { id: number; data: string } | null }>(`/api/visitas/${id}/atendimento`, body),
};

export const SITUACAO_VISITA: Record<SituacaoVisita, { label: string; cor: string }> = {
  ATRASADO: { label: "Atrasada", cor: "bg-rose-100 text-rose-700" },
  HOJE: { label: "Planejada", cor: "bg-amber-100 text-amber-800" },
  PROXIMO: { label: "Planejada", cor: "bg-sky-100 text-sky-700" },
  CONCLUIDO: { label: "Concluída", cor: "bg-emerald-100 text-emerald-700" },
  CANCELADO: { label: "Cancelada", cor: "bg-slate-200 text-slate-600" },
};

// Rótulos dos resultados no contexto da visita (mesmos códigos do CRM).
export const RESULTADOS_VISITA: { codigo: string; label: string; icone: string }[] = [
  { codigo: "VENDA", label: "Venda realizada", icone: "ri-shopping-cart-2-line" },
  { codigo: "SEM_VENDA", label: "Atendido, sem venda", icone: "ri-close-circle-line" },
  { codigo: "NAO_ATENDEU", label: "Não atendeu / indisponível", icone: "ri-door-closed-line" },
  { codigo: "ACOMPANHAMENTO", label: "Acompanhamento", icone: "ri-chat-3-line" },
];
export const rotuloResultado = (codigo: string | null | undefined) => RESULTADOS_VISITA.find((r) => r.codigo === codigo)?.label ?? codigo ?? "";

// Abre a navegação no app de mapas do aparelho (Google Maps no Android; no iPhone abre o Google Maps
// ou o navegador). O endereço só sai do aparelho quando o representante toca no botão.
export const linkMapa = (endereco: string) => `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(endereco)}`;

// ─── Rascunho do atendimento guardado no aparelho ────────────────────────────
// Se a gravação falhar (sem sinal, servidor fora), o que foi digitado continua disponível,
// inclusive após recarregar a página. Separado por usuário e apagado ao sair da sessão.
const chaveRascunho = (visitaId: number) => {
  const u = usuarioDaSessaoLocal();
  return u ? `${PREFIXO_RASCUNHO}visita_${u.id}_${visitaId}` : null;
};

export function lerRascunho<T>(visitaId: number): T | null {
  const chave = chaveRascunho(visitaId);
  if (!chave) return null;
  try {
    const raw = localStorage.getItem(chave);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

export function salvarRascunho(visitaId: number, valor: unknown) {
  const chave = chaveRascunho(visitaId);
  if (!chave) return;
  try {
    localStorage.setItem(chave, JSON.stringify(valor));
  } catch {
    // armazenamento cheio ou bloqueado: o formulário continua na tela
  }
}

export function apagarRascunho(visitaId: number) {
  const chave = chaveRascunho(visitaId);
  if (chave) localStorage.removeItem(chave);
}

export function novaChave() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}
