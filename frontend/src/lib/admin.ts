// Etapa 1 — cadastros exclusivos do Admin. O servidor confere o perfil em todas as rotas.
import { apiFetch } from "@/integrations/supabase/client";

// IBS tem cadastro separado por esfera (Estadual e Municipal); no cálculo os dois se somam. "IBS" só em registros antigos.
export type Tributo = "CBS" | "IBS_UF" | "IBS_MUN" | "IBS";
export const ROTULO_TRIBUTO: Record<Tributo, string> = { CBS: "CBS", IBS_UF: "IBS Estad.", IBS_MUN: "IBS Munic.", IBS: "IBS (sem esfera)" };
export const rotuloTributo = (t?: string | null) => (t ? ROTULO_TRIBUTO[t as Tributo] ?? t : "—");

export type Usuario = {
  id: number;
  login: string;
  nome: string;
  email: string | null;
  perfil: "VENDEDOR" | "GERENTE" | "ADMIN" | string;
  perfilRotulo?: string;
  codigoRepresentanteSap: string | null;
  referenciaLandix: string | null;
  ativo: boolean;
  gerenteId: number | null;
  clientesCarteira?: number;
  equipe?: number;
  cargo?: string | null;
  nomeContato?: string | null;
  equipeVendas?: string | null;
  grupoSuperior?: string | null;
  ufRegiao?: string | null;
  telefone?: string | null;
  senhaPendente?: boolean;
  perfilAcessoId?: number | null;
  perfilAcessoNome?: string | null;
  areaIds?: number[];
};

export type Permissao = { chave: string; rotulo: string; descricao: string; bases: string[] };
export type PerfilAcesso = {
  id: number; nome: string; base: "VENDEDOR" | "GERENTE" | "ADMIN"; descricao: string | null;
  sistema: boolean; ativo: boolean; permissoes: string[]; usuarios: number;
};
export type Area = { id: number; nome: string; ativo: boolean; membros: { id: number; nome: string; perfil: string; cargo: string | null; ativo: boolean }[] };
export type PainelPerfis = { permissoes: Permissao[]; perfis: PerfilAcesso[]; areas: Area[] };

export type LinhaImportacao = {
  linha: number;
  codigo: string;
  nome: string;
  cargo: string | null;
  login: string | null;
  resp: string | null;
  acao: "CRIAR" | "ATUALIZAR" | "SEM_MUDANCA" | "ERRO";
  mudancas: string[];
  erros: string[];
  avisos: string[];
};
export type ResultadoImportacao = {
  modo: "previa" | "aplicar";
  resumo: { total: number; criar: number; atualizar: number; sem_mudanca: number; erro: number };
  linhas: LinhaImportacao[];
  avisos: string[];
};

export type Produto = {
  id: number;
  codigo: string | null;
  descricao: string;
  unidade: string | null;
  categoria: string | null;
  ncm_codigo: string | null;
  ncm_descricao: string | null;
  ativo: boolean;
  tabelas?: number;
};

export type TabelaPreco = {
  id: number;
  codigo: string | null;
  nome: string;
  vigencia_inicio: string | null;
  vigencia_fim: string | null;
  ativa: boolean;
  itens?: number;
  clientes?: number;
};

export type ItemPreco = {
  id: number;
  produto_id: number;
  produto_codigo: string | null;
  produto_descricao: string;
  unidade: string | null;
  produto_ativo: boolean;
  preco_base: number;
  desconto_max_pct: number;
  preco_minimo: number;
  ativo: boolean;
};

export type Ncm = { codigo: string; descricao: string; ativo: boolean; produtos?: number; ipi_vigente?: number | null };

export type Vigencia = {
  id: number;
  aliquota: number;
  vigencia_inicio: string;
  vigencia_fim: string | null;
  observacao: string | null;
  situacao: "VIGENTE" | "FUTURA" | "ENCERRADA";
  atualizado_por_nome?: string | null;
  tributo?: Tributo;
  ncm_codigo?: string | null;
  ncm_descricao?: string | null;
};

export type EventoCadastro = {
  id: number;
  acao: string;
  antes: Record<string, unknown> | null;
  depois: Record<string, unknown> | null;
  criado_em: string;
  usuario_nome: string | null;
};

const json = (method: string, body: unknown) => ({ method, body: JSON.stringify(body) });
const qs = (p: Record<string, string | undefined>) => {
  const s = new URLSearchParams(Object.entries(p).filter(([, v]) => v) as [string, string][]).toString();
  return s ? `?${s}` : "";
};

export const adminApi = {
  usuarios: () => apiFetch<{ users: Usuario[] }>("/api/users"),
  salvarUsuario: (id: number | null, body: unknown) =>
    id ? apiFetch<{ user: Usuario }>(`/api/users/${id}`, json("PATCH", body)) : apiFetch<{ user: Usuario }>("/api/users", json("POST", body)),
  perfis: () => apiFetch<PainelPerfis>("/api/admin/perfis"),
  salvarPerfil: (id: number | null, body: unknown) =>
    apiFetch<{ id: number }>(id ? `/api/admin/perfis/${id}` : "/api/admin/perfis", json(id ? "PATCH" : "POST", body)),
  salvarArea: (id: number | null, body: unknown) =>
    apiFetch<{ id: number }>(id ? `/api/admin/areas/${id}` : "/api/admin/areas", json(id ? "PATCH" : "POST", body)),
  importarUsuarios: (modo: "previa" | "aplicar", body: { nome_arquivo: string; conteudo_base64: string }) =>
    apiFetch<ResultadoImportacao>(`/api/users/importar?modo=${modo}`, json("POST", body)),

  produtos: (p: { busca?: string; situacao?: string; sem_ncm?: string }) => apiFetch<{ produtos: Produto[] }>(`/api/admin/produtos${qs(p)}`),
  salvarProduto: (id: number | null, body: unknown) =>
    id ? apiFetch<{ produto: Produto }>(`/api/admin/produtos/${id}`, json("PATCH", body)) : apiFetch<{ produto: Produto }>("/api/admin/produtos", json("POST", body)),

  tabelas: () => apiFetch<{ tabelas: TabelaPreco[] }>("/api/admin/tabelas-preco"),
  salvarTabela: (id: number | null, body: unknown) =>
    id ? apiFetch<{ tabela: TabelaPreco }>(`/api/admin/tabelas-preco/${id}`, json("PATCH", body)) : apiFetch<{ tabela: TabelaPreco }>("/api/admin/tabelas-preco", json("POST", body)),
  itensTabela: (id: number) => apiFetch<{ tabela: TabelaPreco; itens: ItemPreco[] }>(`/api/admin/tabelas-preco/${id}/itens`),
  salvarItem: (tabelaId: number, body: unknown) => apiFetch<{ item: ItemPreco }>(`/api/admin/tabelas-preco/${tabelaId}/itens`, json("PUT", body)),

  ncm: (busca?: string) => apiFetch<{ ncm: Ncm[] }>(`/api/admin/ncm${qs({ busca })}`),
  salvarNcm: (codigo: string | null, body: unknown) =>
    codigo ? apiFetch<{ ncm: Ncm }>(`/api/admin/ncm/${codigo}`, json("PATCH", body)) : apiFetch<{ ncm: Ncm }>("/api/admin/ncm", json("POST", body)),
  ipi: (codigo: string) => apiFetch<{ ncm: Ncm; vigencias: Vigencia[] }>(`/api/admin/ncm/${codigo}/ipi`),
  criarIpi: (codigo: string, body: unknown) => apiFetch<{ vigencia: Vigencia; encerrou_anterior_id: number | null }>(`/api/admin/ncm/${codigo}/ipi`, json("POST", body)),
  alterarIpi: (id: number, body: unknown) => apiFetch<{ vigencia: Vigencia }>(`/api/admin/ipi/${id}`, json("PATCH", body)),
  excluirIpi: (id: number) => apiFetch<{ ok: true }>(`/api/admin/ipi/${id}`, { method: "DELETE" }),

  cbsIbs: (p: { tributo?: string; ncm?: string; situacao?: string }) => apiFetch<{ aliquotas: Vigencia[] }>(`/api/admin/cbs-ibs${qs(p)}`),
  criarCbsIbs: (body: unknown) => apiFetch<{ vigencia: Vigencia; encerrou_anterior_id: number | null }>("/api/admin/cbs-ibs", json("POST", body)),
  alterarCbsIbs: (id: number, body: unknown) => apiFetch<{ vigencia: Vigencia }>(`/api/admin/cbs-ibs/${id}`, json("PATCH", body)),
  excluirCbsIbs: (id: number) => apiFetch<{ ok: true }>(`/api/admin/cbs-ibs/${id}`, { method: "DELETE" }),

  historico: (entidade: string, id: number | string) => apiFetch<{ eventos: EventoCadastro[] }>(`/api/admin/historico/${entidade}/${id}`),
};

export const PERFIS = [
  { valor: "VENDEDOR", rotulo: "Representante" },
  { valor: "GERENTE", rotulo: "Comercial" },
  { valor: "ADMIN", rotulo: "Admin" },
] as const;

export const rotuloPerfil = (p: string) => PERFIS.find((x) => x.valor === p)?.rotulo ?? p;

export const fmtNcm = (c: string | null | undefined) => (c && c.length === 8 ? `${c.slice(0, 4)}.${c.slice(4, 6)}.${c.slice(6)}` : c ?? "");

export const fmtPct = (n: number | null | undefined) =>
  n == null ? "—" : `${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 4 })}%`;

export const dataBr = (d: string | null | undefined) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");

export const SITUACAO_VIGENCIA: Record<Vigencia["situacao"], { label: string; cor: string }> = {
  VIGENTE: { label: "Vigente", cor: "bg-emerald-100 text-emerald-700" },
  FUTURA: { label: "Futura", cor: "bg-sky-100 text-sky-700" },
  ENCERRADA: { label: "Encerrada", cor: "bg-slate-100 text-slate-600" },
};
