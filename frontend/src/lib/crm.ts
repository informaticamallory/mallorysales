// Tipos e utilitários do CRM (Fase 1): carteira, ficha, interações e agenda.
import { apiFetch } from "@/integrations/supabase/client";

export type Canal = { codigo: string; descricao: string; ativo: boolean; ordem: number };
export type Motivo = { id: number; descricao: string; ativo: boolean; ordem: number };
export type Resultado = { codigo: string; descricao: string; exigeMotivo: boolean };
export type ListasCrm = { canais: Canal[]; motivos: Motivo[]; resultados: Resultado[]; hoje: string };

export type SituacaoRetorno = "ATRASADO" | "HOJE" | "PROXIMO" | "CONCLUIDO" | "CANCELADO";

export type Retorno = {
  id: number;
  cliente_id: number;
  cliente_nome: string;
  cliente_fantasia?: string | null;
  cliente_codigo?: string | null;
  cliente_cidade?: string | null;
  cliente_telefone?: string | null;
  responsavel_id: number;
  responsavel_nome: string;
  data: string;
  hora: string | null;
  canal: string;
  canal_descricao: string;
  descricao: string | null;
  status: "PENDENTE" | "CONCLUIDO" | "CANCELADO";
  situacao: SituacaoRetorno;
  reagendamentos: number;
  motivo_cancelamento?: string | null;
};

export type Compra = {
  situacao: "COM_COMPRA" | "SEM_COMPRA" | "INDISPONIVEL";
  ultima_compra: string | null;
  origem: "CRM" | "SAP" | null;
  dias_sem_compra: number | null;
};

export type ClienteCarteira = {
  id: number;
  codigo_sap: string | null;
  razao_social: string;
  nome_fantasia: string | null;
  cnpj: string | null;
  cidade: string | null;
  uf: string | null;
  telefone: string | null;
  email: string | null;
  ativo: boolean;
  bloqueado: boolean;
  vendedor: string | null;
  compra: Compra;
  sem_compra_recente: boolean;
  proxima_acao: (Pick<Retorno, "id" | "data" | "hora" | "canal" | "canal_descricao" | "descricao"> & { situacao: SituacaoRetorno }) | null;
  retornos_atrasados: number;
  retornos_hoje: number;
  retornos_pendentes: number;
  orcamentos_abertos: number;
  ultima_interacao: string | null;
};

export type Carteira = {
  hoje: string;
  dias: number;
  filtro: string;
  contadores: Record<"total" | "atrasados" | "hoje" | "sem_compra" | "indisponivel" | "orcamentos" | "sem_retorno", number>;
  total_filtrado: number;
  limite: number;
  clientes: ClienteCarteira[];
};

export type Interacao = {
  id: number;
  data_hora: string;
  canal: string;
  canal_descricao: string;
  resultado: string;
  motivo_descricao: string | null;
  observacao: string | null;
  usuario_nome: string;
  contato_nome: string | null;
  retorno_gerado_id: number | null;
};

export type Ficha = {
  hoje: string;
  cliente: Record<string, any> & {
    id: number;
    razao_social: string;
    vendedor: string | null;
    tabela_nome: string | null;
    divergencia_representante: string | null;
    grupo_id?: number | null;
    grupo_nome?: string | null;
    cadastro_situacao?: string | null;
  };
  compra: Compra;
  contatos: { id: number; nome: string; cargo: string | null; email: string | null; telefone: string | null }[];
  interacoes: Interacao[];
  retornos: Retorno[];
  pedidos: {
    id: number; numero_interno: string | null; numero_sap: string | null; status: string; valor_total: number; pedido_orcamento: boolean;
    validade_orcamento: string | null; orcamento_origem_id: number | null; repete_pedido_id: number | null; pedido_convertido_id: number | null; created_at: string;
  }[];
  financeiro: {
    limite_credito: number | null; credito_atualizado_em: string | null; saldo_aberto: number; saldo_vencido: number;
    titulos_vencidos: number; titulos_atualizado_em: string | null;
  };
  ultimo_pedido_repetivel: { id: number; numero_interno: string | null; status: string; valor_total: number; data: string } | null;
};

export const crmApi = {
  listas: () => apiFetch<ListasCrm>("/api/crm/listas"),
  carteira: (params: URLSearchParams) => apiFetch<Carteira>(`/api/carteira?${params.toString()}`),
  ficha: (id: number | string) => apiFetch<Ficha>(`/api/carteira/clientes/${id}`),
  registrarContato: (clienteId: number, body: unknown) =>
    apiFetch<{ interacao: Interacao; retorno: Retorno | null }>(`/api/carteira/clientes/${clienteId}/interacoes`, { method: "POST", body: JSON.stringify(body) }),
  agenda: (params: URLSearchParams) =>
    apiFetch<{ hoje: string; contadores: { atrasados: number; hoje: number; proximos: number }; retornos: Retorno[] }>(`/api/agenda?${params.toString()}`),
  criarRetorno: (body: unknown) => apiFetch<{ retorno: Retorno }>("/api/agenda", { method: "POST", body: JSON.stringify(body) }),
  reagendar: (id: number, body: unknown) => apiFetch<{ retorno: Retorno }>(`/api/agenda/${id}/reagendar`, { method: "POST", body: JSON.stringify(body) }),
  concluir: (id: number, body: unknown = {}) => apiFetch<{ retorno: Retorno }>(`/api/agenda/${id}/concluir`, { method: "POST", body: JSON.stringify(body) }),
  cancelar: (id: number, body: unknown) => apiFetch<{ retorno: Retorno }>(`/api/agenda/${id}/cancelar`, { method: "POST", body: JSON.stringify(body) }),
};

export const SITUACAO_RETORNO: Record<SituacaoRetorno, { label: string; cor: string }> = {
  ATRASADO: { label: "Atrasado", cor: "bg-rose-100 text-rose-700" },
  HOJE: { label: "Hoje", cor: "bg-amber-100 text-amber-800" },
  PROXIMO: { label: "Próximo", cor: "bg-sky-100 text-sky-700" },
  CONCLUIDO: { label: "Concluído", cor: "bg-emerald-100 text-emerald-700" },
  CANCELADO: { label: "Cancelado", cor: "bg-slate-100 text-slate-600" },
};

export const RESULTADO_COR: Record<string, string> = {
  VENDA: "bg-emerald-100 text-emerald-700",
  SEM_VENDA: "bg-rose-100 text-rose-700",
  NAO_ATENDEU: "bg-slate-100 text-slate-600",
  ACOMPANHAMENTO: "bg-sky-100 text-sky-700",
};

export const CANAL_ICONE: Record<string, string> = {
  LIGACAO: "ri-phone-line",
  WHATSAPP: "ri-whatsapp-line",
  VISITA: "ri-map-pin-user-line",
  EMAIL: "ri-mail-line",
};

// "AAAA-MM-DD" -> "DD/MM"; com o dia da semana quando pedido.
export function dataCurta(iso: string | null | undefined, comSemana = false) {
  if (!iso) return "—";
  const [a, m, d] = iso.slice(0, 10).split("-");
  if (!comSemana) return `${d}/${m}`;
  const semana = ["dom", "seg", "ter", "qua", "qui", "sex", "sáb"][new Date(Number(a), Number(m) - 1, Number(d)).getDay()];
  return `${semana} ${d}/${m}`;
}

// "AAAA-MM-DD HH:MM:SS" (fuso da operação, vindo do backend) -> "DD/MM/AAAA HH:MM"
export function dataHora(valor: string | null | undefined) {
  if (!valor) return "—";
  const m = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(valor);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : valor;
}

export function somarDias(iso: string, dias: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
}

export function textoCompra(compra: Compra) {
  if (compra.situacao === "COM_COMPRA") {
    const quando = compra.dias_sem_compra === 0 ? "hoje" : `há ${compra.dias_sem_compra} dia(s)`;
    return `Última compra ${quando}${compra.origem === "CRM" ? " (pedido no CRM)" : " (SAP)"}`;
  }
  if (compra.situacao === "SEM_COMPRA") return "Sem compras registradas (SAP)";
  return "Histórico de compras indisponível";
}

export const somenteDigitos = (v: string | null | undefined) => String(v ?? "").replace(/\D/g, "");
