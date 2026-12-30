// Etapa 5: indicadores do Dashboard, metas e relatórios (tipos, chamadas e filtros compartilhados na URL).
// Todos os filtros são validados no backend (escopo de carteira); a tela só repassa o que o usuário escolheu.
import { useNavigate, useRouterState } from "@tanstack/react-router";
import { apiDownload, apiFetch } from "@/integrations/supabase/client";
import { hojeLocal } from "@/lib/format";

export type Indisponivel = { disponivel: false; motivo: string };

export type FiltrosPainel = { de: string; ate: string; grupo_id?: string; cliente_id?: string; produto_id?: string; vendedor_id?: string };
export const CHAVES_FILTRO = ["grupo_id", "cliente_id", "produto_id", "vendedor_id"] as const;
export type ChaveFiltro = (typeof CHAVES_FILTRO)[number];
export const ROTULO_FILTRO: Record<ChaveFiltro, string> = { grupo_id: "grupo", cliente_id: "cliente", produto_id: "produto", vendedor_id: "representante" };

export type OpcoesFiltros = {
  periodo_padrao: { de: string; ate: string };
  grupos: { id: number; nome: string }[];
  polos: { id: number; codigo_sap: string | null; nome: string; razao_social: string; cnpj: string | null; cidade: string | null; uf: string | null; grupo_id: number | null; vendedor_id: number | null }[];
  produtos: { id: number; codigo: string | null; descricao: string; categoria: string | null; ativo: boolean }[];
  representantes: { id: number; nome: string; perfil: string; ativo: boolean }[];
  pode_filtrar_representante: boolean;
  pode_gerir_metas: boolean;
  margem: Indisponivel;
  valor_faturado: Indisponivel;
};

export type FiltrosResposta = {
  de: string; ate: string; cliente_id: number | null; grupo_id: number | "sem" | null; produto_id: number | null; vendedor_id: number | null;
  nomes: Partial<Record<"grupo" | "cliente" | "produto" | "representante", string>>; ignorados: ChaveFiltro[];
};

export type PontoEvolucao = { chave: string; rotulo: string; valor: number; pedidos: number; quantidade: number };
export type ResumoIndicadores = {
  filtros: FiltrosResposta;
  cards: { valor: number; pedidos: number; ticket_medio: number; clientes_compradores: number; quantidade: number; valor_faturado?: number; pedidos_com_faturamento?: number };
  pedidos_fora_do_realizado: number;
  evolucao: { granularidade: "dia" | "semana" | "mes"; pontos: PontoEvolucao[] };
  valor_faturado: Indisponivel;
  margem: Indisponivel;
  regra: string;
};

export type Situacao = {
  chave: string; rotulo: string; status: string[]; conta_no_realizado: boolean;
  documentos: number; valor: number; documentos_que_contam: number; valor_que_conta: number;
};
export type PedidosIndicadores = {
  filtros: FiltrosResposta; situacoes: Situacao[];
  totais: { documentos: number; valor: number; documentos_que_contam: number; valor_que_conta: number };
  valor_faturado: Indisponivel; regra: string;
};

export type LinhaPolo = {
  polo_id: number; polo: string; razao_social: string; cnpj: string | null; cidade: string | null; uf: string | null;
  grupo_id: number | null; grupo: string; representante: string | null; pedidos: number; quantidade: number; valor: number;
};
export type LinhaGrupo = { grupo_id: number | null; grupo: string; polos: number; pedidos: number; quantidade: number; valor: number };
export type ClientesIndicadores = {
  filtros: FiltrosResposta; grupos: LinhaGrupo[]; polos: LinhaPolo[];
  totais: { polos: number; pedidos: number; quantidade: number; valor: number }; margem: Indisponivel;
};

export type LinhaProduto = { posicao: number; produto_id: number; codigo: string | null; descricao: string | null; quantidade: number; valor: number; pedidos: number; clientes: number };
export type ProdutosIndicadores = {
  filtros: FiltrosResposta; ordem: "quantidade" | "valor"; ranking: LinhaProduto[]; truncado: boolean;
  totais: { produtos: number; quantidade: number; valor: number; pedidos: number }; margem: Indisponivel;
};

export type Dimensao = "quantidade" | "valor" | "margem";
export type TipoMeta = "CLIENTE" | "CLIENTE_PRODUTO" | "PRODUTO";
export type Meta = {
  id: number; tipo: TipoMeta; nome: string | null;
  cliente_id: number | null; cliente: string | null; cliente_razao_social: string | null; grupo_id: number | null; grupo: string | null;
  produto_id: number | null; produto_codigo: string | null; produto: string | null;
  vendedor_id: number | null; representante: string | null; alvo: string;
  data_inicio: string; data_fim: string;
  meta: { quantidade: number | null; valor: number | null; margem_pct: number | null };
  realizado: { quantidade: number; valor: number; margem: null; pedidos: number };
  saldo: { quantidade: number | null; valor: number | null; margem: null };
  atingido_pct: { quantidade: number | null; valor: number | null; margem: null };
  margem: Indisponivel; observacao: string | null; ativo: boolean; pode_editar: boolean;
};
export type TotalDimensao = { metas: number; meta: number | null; realizado: number | null; saldo: number | null; atingido_pct: number | null };
export type ListaMetas = {
  filtros: FiltrosResposta & { situacao: string; tipo: string | null; nome: string | null };
  nomes_metas: string[];
  metas: Meta[];
  totais: { metas: number; quantidade: TotalDimensao; valor: TotalDimensao; margem: TotalDimensao & { disponivel: false } };
  margem: Indisponivel; pode_gerir: boolean; regra: string;
};
export type MetaEntrada = {
  tipo: TipoMeta; nome?: string | null; cliente_id?: number | null; produto_id?: number | null; vendedor_id?: number | null;
  data_inicio: string; data_fim: string; meta_quantidade?: number | null; meta_valor?: number | null; meta_margem_pct?: number | null; observacao?: string | null;
};

export type TipoRelatorio = "pedidos" | "clientes" | "produtos" | "metas";
export type ColunaRelatorio = { chave: string; titulo: string; tipo: "texto" | "inteiro" | "numero" | "moeda" | "percentual" | "data" };
export type Relatorio = {
  relatorio: TipoRelatorio; titulo: string;
  cabecalho: { titulo: string; filtros: string; gerado: string };
  colunas: ColunaRelatorio[];
  linhas: Record<string, string | number | null | boolean>[];
  total_registros: number; pagina: number; por_pagina: number; paginas: number;
  totais: Record<string, unknown>;
  linha_total: Record<string, string | number | null>;
  notas_totais: string[];
  avisos: string[];
  filtros: FiltrosResposta;
  limite_exportacao: number;
};

// ─── Período ────────────────────────────────────────────────────────────────

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
export function periodoMesAtual(hoje = hojeLocal()) {
  return { de: `${hoje.slice(0, 8)}01`, ate: hoje };
}
export function periodoRapido(tipo: "mes" | "mes_anterior" | "trimestre" | "ano", hoje = hojeLocal()) {
  const [a, m] = hoje.split("-").map(Number);
  if (tipo === "mes") return periodoMesAtual(hoje);
  if (tipo === "mes_anterior") return { de: iso(new Date(a, m - 2, 1)), ate: iso(new Date(a, m - 1, 0)) };
  if (tipo === "trimestre") return { de: iso(new Date(a, m - 3, 1)), ate: hoje };
  return { de: `${a}-01-01`, ate: hoje };
}
export const dataBr = (v: string | null | undefined) => (v ? `${v.slice(8, 10)}/${v.slice(5, 7)}/${v.slice(0, 4)}` : "—");

// ─── Querystring ────────────────────────────────────────────────────────────

export function qsFiltros(f: FiltrosPainel, extra: Record<string, string | number | undefined | null> = {}) {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries({ ...f, ...extra })) if (v !== undefined && v !== null && v !== "") s.set(k, String(v));
  return s.toString();
}

// Filtros guardados na URL (?aba=&de=&ate=&grupo_id=&cliente_id=&produto_id=&vendedor_id=): compartilháveis e
// mantidos ao recarregar. Ids vão como número para a URL ficar limpa.
export function useFiltrosNaUrl(rota: "/dashboard" | "/relatorios") {
  const navigate = useNavigate();
  const search = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const txt = (v: unknown) => (v === undefined || v === null || v === "" ? undefined : String(v));
  const padrao = periodoMesAtual();
  const filtros: FiltrosPainel = {
    de: txt(search.de) ?? padrao.de,
    ate: txt(search.ate) ?? padrao.ate,
    grupo_id: txt(search.grupo_id),
    cliente_id: txt(search.cliente_id),
    produto_id: txt(search.produto_id),
    vendedor_id: txt(search.vendedor_id),
  };
  const atualizar = (patch: Record<string, string | number | undefined | null>) => {
    const novo: Record<string, string | number> = {};
    for (const [k, v] of Object.entries({ ...search, ...patch })) {
      if (v === undefined || v === null || v === "") continue;
      const s = String(v);
      novo[k] = /^\d+$/.test(s) && (k.endsWith("_id") || k === "pagina") ? Number(s) : s;
    }
    navigate({ to: rota as never, search: novo as never, replace: true });
  };
  return { search, filtros, txt, atualizar };
}

// ─── API ────────────────────────────────────────────────────────────────────

const json = (body: unknown) => JSON.stringify(body);

export const indicadoresApi = {
  filtros: () => apiFetch<OpcoesFiltros>("/api/indicadores/filtros"),
  resumo: (f: FiltrosPainel) => apiFetch<ResumoIndicadores>(`/api/indicadores/resumo?${qsFiltros(f)}`),
  pedidos: (f: FiltrosPainel) => apiFetch<PedidosIndicadores>(`/api/indicadores/pedidos?${qsFiltros(f)}`),
  clientes: (f: FiltrosPainel) => apiFetch<ClientesIndicadores>(`/api/indicadores/clientes?${qsFiltros(f)}`),
  produtos: (f: FiltrosPainel, ordem: "quantidade" | "valor") => apiFetch<ProdutosIndicadores>(`/api/indicadores/produtos?${qsFiltros(f, { ordem })}`),
};

// Cadastro em lote: várias metas do mesmo cliente (ou representante), período e nome numa transação só.
export type LoteEntrada = {
  tipo: TipoMeta; nome: string | null; cliente_id: number | null; vendedor_id: number | null; data_inicio: string; data_fim: string; observacao: string | null;
  itens: { id?: number; produto_id: number; meta_quantidade: number | null; meta_valor: number | null; meta_margem_pct: number | null }[];
  meta_cliente: { id?: number; meta_quantidade?: number | null; meta_valor?: number | null; meta_margem_pct?: number | null } | null;
  remover_ids: number[];
};
export type LoteResultado = { criadas: number; alteradas: number; desativadas: number; ids: number[] };

export const metasApi = {
  salvarLote: (body: LoteEntrada) => apiFetch<LoteResultado>("/api/metas/lote", { method: "POST", body: json(body) }),
  listar: (f: FiltrosPainel, situacao = "ativas", nome = "") => apiFetch<ListaMetas>(`/api/metas?${qsFiltros(f, { situacao, nome })}`),
  criar: (body: MetaEntrada) => apiFetch<{ meta: Meta }>("/api/metas", { method: "POST", body: json(body) }),
  alterar: (id: number, body: Partial<MetaEntrada> & { ativo?: boolean }) => apiFetch<{ meta: Meta }>(`/api/metas/${id}`, { method: "PUT", body: json(body) }),
  desativar: (id: number) => apiFetch<{ meta: Meta }>(`/api/metas/${id}`, { method: "DELETE" }),
};

export const relatoriosApi = {
  consultar: (tipo: TipoRelatorio, f: FiltrosPainel, extra: Record<string, string | number | undefined>) =>
    apiFetch<Relatorio>(`/api/relatorios/${tipo}?${qsFiltros(f, extra)}`),
  exportar: (tipo: TipoRelatorio, formato: "xlsx" | "pdf", f: FiltrosPainel, extra: Record<string, string | number | undefined>) => {
    const { pagina: _p, por_pagina: _pp, ...resto } = extra;
    return apiDownload(`/api/relatorios/${tipo}.${formato}?${qsFiltros(f, resto)}`, `relatorio-${tipo}.${formato}`);
  },
};

// ─── Formatação ─────────────────────────────────────────────────────────────

export const fmtNum = (n: number | null | undefined) => (n == null ? "—" : Number(n).toLocaleString("pt-BR", { maximumFractionDigits: 3 }));
export const fmtPct = (n: number | null | undefined) => (n == null ? "—" : `${Number(n).toLocaleString("pt-BR", { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%`);
export const fmtCompacto = (n: number) => Number(n).toLocaleString("pt-BR", { notation: "compact", maximumFractionDigits: 1 });
