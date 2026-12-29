export const fmtMoney = (n: number | null | undefined) =>
  new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(Number(n ?? 0));

// "AAAA-MM-DD" é data de calendário: formata sem passar por fuso (new Date() leria como UTC e
// mostraria o dia anterior no Brasil). Data/hora completa continua usando o fuso local.
export const fmtDate = (d: string | null | undefined) => {
  if (!d) return "—";
  const texto = String(d);
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(texto);
  if (m) return `${m[3]}/${m[2]}/${m[1]}`;
  const data = new Date(texto);
  return Number.isNaN(data.getTime()) ? texto : data.toLocaleDateString("pt-BR");
};

// Data de hoje no fuso local, no formato do <input type="date">.
export const hojeLocal = () => {
  const h = new Date();
  return `${h.getFullYear()}-${String(h.getMonth() + 1).padStart(2, "0")}-${String(h.getDate()).padStart(2, "0")}`;
};

export const STAGES = [
  { key: "prospeccao", label: "Prospecção", color: "bg-slate-100 text-slate-700" },
  { key: "qualificacao", label: "Qualificação", color: "bg-blue-100 text-blue-700" },
  { key: "proposta", label: "Proposta", color: "bg-amber-100 text-amber-700" },
  { key: "negociacao", label: "Negociação", color: "bg-orange-100 text-orange-700" },
  { key: "ganho", label: "Ganho", color: "bg-emerald-100 text-emerald-700" },
  { key: "perdido", label: "Perdido", color: "bg-rose-100 text-rose-700" },
] as const;

export type StageKey = (typeof STAGES)[number]["key"];

// Status do pedido (Fase 2). Rótulos na linguagem do representante.
export const PEDIDO_STATUS = [
  { key: "RASCUNHO", label: "Rascunho", color: "bg-slate-100 text-slate-700", aliases: ["rascunho"] },
  { key: "AGUARDANDO_APROVACAO", label: "Aguardando aprovação", color: "bg-amber-100 text-amber-800", aliases: [] },
  { key: "REPROVADO", label: "Reprovado na aprovação", color: "bg-rose-100 text-rose-700", aliases: [] },
  { key: "PENDENTE_TXT", label: "Aguardando envio", color: "bg-sky-100 text-sky-800", aliases: ["pendente"] },
  { key: "TXT_GERADO", label: "Enviado ao SAP", color: "bg-blue-100 text-blue-700", aliases: ["gerado"] },
  { key: "ENVIADO_SAP", label: "Enviado ao SAP", color: "bg-blue-100 text-blue-700", aliases: ["enviado"] },
  { key: "IMPORTADO", label: "Confirmado no SAP", color: "bg-emerald-100 text-emerald-700", aliases: ["concluido"] },
  { key: "ERRO_SAP", label: "Rejeitado pelo SAP", color: "bg-rose-100 text-rose-700", aliases: [] },
  { key: "CANCELADO", label: "Cancelado", color: "bg-slate-200 text-slate-600", aliases: ["cancelado"] },
  { key: "ORCAMENTO", label: "Orçamento em aberto", color: "bg-violet-100 text-violet-700", aliases: [] },
  { key: "ORCAMENTO_CONVERTIDO", label: "Orçamento convertido", color: "bg-emerald-50 text-emerald-700", aliases: [] },
  { key: "ORCAMENTO_PERDIDO", label: "Orçamento perdido", color: "bg-slate-200 text-slate-600", aliases: [] },
] as const;

// Etapa da negociação do orçamento em aberto (migração 022): o status continua ORCAMENTO.
export const ETAPAS_ORCAMENTO = [
  { key: "", label: "Orçamento em aberto" },
  { key: "PROPOSTA_ENVIADA", label: "Proposta enviada" },
  { key: "AGUARDANDO_CLIENTE", label: "Aguardando cliente" },
  { key: "NEGOCIANDO", label: "Negociando" },
  { key: "FECHANDO", label: "Fechando pedido" },
] as const;

// Situação para exibir: orçamento em aberto mostra a etapa da negociação.
// Situação que o SAP informou (integração JSON). Bloqueio aparece como "Em análise no SAP", com alerta, sem assustar.
// Uma cor por etapa; verde só no Faturado (fim do caminho).
export const SITUACAO_SAP: Record<string, { label: string; color: string; icone: string }> = {
  RECEBIDO: { label: "Recebido pelo SAP", color: "bg-blue-100 text-blue-700", icone: "ri-inbox-archive-line" },
  CRIADO: { label: "Criado no SAP", color: "bg-indigo-100 text-indigo-700", icone: "ri-checkbox-circle-line" },
  EM_ANALISE: { label: "Em análise no SAP", color: "bg-amber-100 text-amber-800", icone: "ri-alert-line" },
  LIBERADO: { label: "Liberado", color: "bg-teal-100 text-teal-700", icone: "ri-lock-unlock-line" },
  EM_ENTREGA: { label: "Remessa criada", color: "bg-cyan-100 text-cyan-700", icone: "ri-truck-line" },
  EM_FATURAMENTO: { label: "SM - Em faturamento", color: "bg-fuchsia-100 text-fuchsia-700", icone: "ri-file-list-3-line" },
  FATURADO_PARCIAL: { label: "Parcialmente faturado", color: "bg-orange-100 text-orange-700", icone: "ri-git-branch-line" },
  FATURADO: { label: "Faturado", color: "bg-emerald-600 text-white", icone: "ri-receipt-line" },
  CANCELADO: { label: "Cancelado no SAP", color: "bg-slate-200 text-slate-600", icone: "ri-close-circle-line" },
};

export function situacaoDoPedido(p: { status: unknown; etapa_orcamento?: string | null; situacao_sap?: string | null }) {
  const st = getPedidoStatus(String(p.status ?? ""));
  const sap = p.situacao_sap ? SITUACAO_SAP[p.situacao_sap] : undefined;
  if (sap && (["TXT_GERADO", "ENVIADO_SAP", "IMPORTADO"].includes(st.key) || (st.key === "CANCELADO" && p.situacao_sap === "CANCELADO"))) {
    return { ...st, label: sap.label, color: sap.color, icone: sap.icone };
  }
  if (st.key !== "ORCAMENTO" || !p.etapa_orcamento) return st;
  return { ...st, label: ETAPAS_ORCAMENTO.find((e) => e.key === p.etapa_orcamento)?.label ?? st.label };
}

export function getPedidoStatus(status: string | null | undefined) {
  const value = String(status ?? "").trim();
  const normalized = value.toUpperCase();
  return PEDIDO_STATUS.find((s) =>
    s.key === normalized || (s.aliases as readonly string[]).some((alias) => alias.toUpperCase() === normalized)
  ) ?? { key: normalized, label: value || "—", color: "bg-slate-100 text-slate-700" };
}
