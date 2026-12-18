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
  equipes?: { codigo: string; nome: string | null; regiao: string | null; representantes: number }[];
  equipeSap?: string | null;
  trocarSenha?: boolean;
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
  cargo?: string | null;
  login?: string | null;
  resp?: string | null;
  gerente?: string | null;
  descricao?: string;
  // importação de preços / cliente × tabelas
  tabela?: string;
  preco?: number | null;
  vigencia?: string;
  // importação de clientes
  representante?: string;
  endereco?: string;
  endereco_original?: string;
  acao: "CRIAR" | "ATUALIZAR" | "SEM_MUDANCA" | "ERRO" | "EQUIPE" | "JUNTAR";
  mudancas: string[];
  erros: string[];
  avisos: string[];
};
export type ResultadoImportacao = {
  modo: "previa" | "aplicar";
  resumo: { total: number; criar: number; atualizar: number; sem_mudanca: number; erro: number; juntar?: number; equipe?: number };
  linhas: LinhaImportacao[];
  avisos?: string[];
};

export type Produto = {
  id: number;
  codigo: string | null;
  descricao: string;
  unidade: string | null;
  categoria: string | null;
  ncm_codigo: string | null;
  ncm_descricao: string | null;
  imagem_url?: string | null;
  ativo: boolean;
  tabelas?: number;
} & Partial<Record<CampoMedida, string | number | null>>;

// Cadastro completo do produto (planilha CADASTRO DE PRODUTOS), por aba. Espelha backend/src/services/produtoMedidas.js.
export type GrupoMedida = "geral" | "individual" | "master";
export const CAMPOS_MEDIDAS = [
  { c: "grupo_mercadoria_codigo", rotulo: "Cód. grupo", grupo: "geral", tipo: "texto", max: 20 },
  { c: "linha_produto", rotulo: "Linha de produtos", grupo: "geral", tipo: "texto", max: 100 },
  { c: "familia_produto", rotulo: "Família de produtos", grupo: "geral", tipo: "texto", max: 100 },
  { c: "curva_abc", rotulo: "Curva ABC", grupo: "geral", tipo: "texto", max: 5 },
  { c: "curva_abc_descricao", rotulo: "Desc. curva ABC", grupo: "geral", tipo: "texto", max: 100 },
  { c: "centro", rotulo: "Centros", grupo: "geral", tipo: "texto", max: 60 },
  { c: "fabricado", rotulo: "Fabricado em (centros)", grupo: "geral", tipo: "texto", max: 60 },
  { c: "codigo_barras", rotulo: "EAN/GTIN 13", grupo: "individual", tipo: "texto", max: 20 },
  { c: "peso_liquido", rotulo: "Peso líquido", grupo: "individual", tipo: "numero" },
  { c: "peso_bruto", rotulo: "Peso bruto", grupo: "individual", tipo: "numero" },
  { c: "unidade_peso", rotulo: "UM peso", grupo: "individual", tipo: "unidade" },
  { c: "comprimento", rotulo: "Comprimento", grupo: "individual", tipo: "numero" },
  { c: "largura", rotulo: "Largura", grupo: "individual", tipo: "numero" },
  { c: "altura", rotulo: "Altura", grupo: "individual", tipo: "numero" },
  { c: "unidade_dimensao", rotulo: "UM dimensões", grupo: "individual", tipo: "unidade" },
  { c: "volume", rotulo: "Volume", grupo: "individual", tipo: "numero" },
  { c: "unidade_volume", rotulo: "UM volume", grupo: "individual", tipo: "unidade" },
  { c: "gtin_master", rotulo: "GTIN 14", grupo: "master", tipo: "texto", max: 20 },
  { c: "unidades_caixa_master", rotulo: "Unidades por caixa", grupo: "master", tipo: "inteiro" },
  { c: "master_peso_liquido", rotulo: "Peso líquido", grupo: "master", tipo: "numero" },
  { c: "master_peso_bruto", rotulo: "Peso bruto", grupo: "master", tipo: "numero" },
  { c: "master_unidade_peso", rotulo: "UM peso", grupo: "master", tipo: "unidade" },
  { c: "master_comprimento", rotulo: "Comprimento", grupo: "master", tipo: "numero" },
  { c: "master_largura", rotulo: "Largura", grupo: "master", tipo: "numero" },
  { c: "master_altura", rotulo: "Altura", grupo: "master", tipo: "numero" },
  { c: "master_unidade_dimensao", rotulo: "UM dimensões", grupo: "master", tipo: "unidade" },
  { c: "master_volume", rotulo: "Volume", grupo: "master", tipo: "numero" },
  { c: "master_unidade_volume", rotulo: "UM volume", grupo: "master", tipo: "unidade" },
] as const satisfies readonly { c: string; rotulo: string; grupo: GrupoMedida; tipo: string; max?: number }[];
export type CampoMedida = (typeof CAMPOS_MEDIDAS)[number]["c"];

export type TabelaPreco = {
  id: number;
  codigo: string | null;
  // A924 = hierarquia (PL-..., GS-..., numérico) · A925 = cliente (código do cliente). Vazio = tabela antiga.
  tipo_sap?: "A924" | "A925" | null;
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
  // vigência do desconto máximo (vazio = vale sempre); fora dela o desconto máximo vale 0% nos pedidos
  desconto_inicio?: string | null;
  desconto_fim?: string | null;
  desconto_vigente?: boolean;
  ativo: boolean;
  // Preço com vigência (migração 020). Sem vigências, vale preco_base. preco_vigente = o que vale hoje (null = sem preço hoje).
  precos?: PrecoVigencia[];
  preco_vigente?: number | null;
};
export type PrecoVigencia = { id: number; item_id: number; preco: number; vigencia_inicio: string; vigencia_fim: string | null; observacao: string | null; situacao: "VIGENTE" | "FUTURA" | "ENCERRADA" };
export type PassoConsultaPreco = { ordem: number; tabela: string; tipo_sap: string | null; preco: number | null; periodo: string | null; motivo: string | null; usado: boolean };
export type ConsultaPreco = { cliente: { codigo: string; razao_social: string }; produto: { codigo: string; descricao: string }; data: string; passos: PassoConsultaPreco[]; preco: number | null };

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
  uf_origem?: string;
  uf_destino?: string;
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

  importarProdutos: async (modo: "previa" | "aplicar", body: { nome_arquivo: string; conteudo_base64: string }) => {
    const r = await apiFetch<ResultadoImportacao & { linhas: (LinhaImportacao & { descricao?: string })[] }>(`/api/admin/produtos/importar?modo=${modo}`, json("POST", body));
    return { ...r, linhas: r.linhas.map((l) => ({ ...l, nome: l.descricao ?? "" })) };
  },
  produtos: (p: { busca?: string; situacao?: string; sem_ncm?: string }) => apiFetch<{ produtos: Produto[] }>(`/api/admin/produtos${qs(p)}`),
  salvarImagemProduto: (id: number, body: { nome_arquivo: string; conteudo_base64: string }) =>
    apiFetch<{ imagem_url: string }>(`/api/admin/produtos/${id}/imagem`, json("PUT", body)),
  removerImagemProduto: (id: number) => apiFetch<{ imagem_url: null }>(`/api/admin/produtos/${id}/imagem`, { method: "DELETE" }),
  salvarProduto: (id: number | null, body: unknown) =>
    id ? apiFetch<{ produto: Produto }>(`/api/admin/produtos/${id}`, json("PATCH", body)) : apiFetch<{ produto: Produto }>("/api/admin/produtos", json("POST", body)),

  tabelas: () => apiFetch<{ tabelas: TabelaPreco[] }>("/api/admin/tabelas-preco"),
  salvarTabela: (id: number | null, body: unknown) =>
    id ? apiFetch<{ tabela: TabelaPreco }>(`/api/admin/tabelas-preco/${id}`, json("PATCH", body)) : apiFetch<{ tabela: TabelaPreco }>("/api/admin/tabelas-preco", json("POST", body)),
  itensTabela: (id: number) => apiFetch<{ tabela: TabelaPreco; itens: ItemPreco[] }>(`/api/admin/tabelas-preco/${id}/itens`),
  salvarItem: (tabelaId: number, body: unknown) => apiFetch<{ item: ItemPreco }>(`/api/admin/tabelas-preco/${tabelaId}/itens`, json("PUT", body)),
  alterarPrecoVigencia: (id: number, body: unknown) => apiFetch<{ vigencia: PrecoVigencia }>(`/api/admin/preco-vigencias/${id}`, json("PATCH", body)),
  excluirPrecoVigencia: (id: number) => apiFetch<{ ok: true }>(`/api/admin/preco-vigencias/${id}`, { method: "DELETE" }),
  importarPrecos: (modo: "previa" | "aplicar", body: { nome_arquivo: string; conteudo_base64: string }) =>
    apiFetch<ResultadoImportacao>(`/api/admin/precos/importar?modo=${modo}`, json("POST", body)),
  importarClienteTabelas: (modo: "previa" | "aplicar", body: { nome_arquivo: string; conteudo_base64: string }) =>
    apiFetch<ResultadoImportacao>(`/api/admin/clientes-tabelas/importar?modo=${modo}`, json("POST", body)),
  importarClientes: (modo: "previa" | "aplicar", body: { nome_arquivo: string; conteudo_base64: string }) =>
    apiFetch<ResultadoImportacao>(`/api/admin/clientes/importar?modo=${modo}`, json("POST", body)),
  consultaPreco: (p: { cliente: string; produto: string; data: string }) => apiFetch<ConsultaPreco>(`/api/admin/precos/consulta${qs(p)}`),
  tabelasDoCliente: (clienteId: number) => apiFetch<{ tabelas: { ordem: number; id: number; codigo: string | null; tipo_sap: string | null; nome: string; ativa: boolean }[] }>(`/api/admin/clientes/${clienteId}/tabelas-preco`),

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

  icms: (p: { origem?: string; destino?: string; situacao?: string }) => apiFetch<{ aliquotas: Vigencia[] }>(`/api/admin/icms${qs(p)}`),
  criarIcms: (body: unknown) => apiFetch<{ vigencia: Vigencia; encerrou_anterior_id: number | null }>("/api/admin/icms", json("POST", body)),
  alterarIcms: (id: number, body: unknown) => apiFetch<{ vigencia: Vigencia }>(`/api/admin/icms/${id}`, json("PATCH", body)),
  excluirIcms: (id: number) => apiFetch<{ ok: true }>(`/api/admin/icms/${id}`, { method: "DELETE" }),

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
