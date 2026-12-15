// Etapa 2: grupos de clientes, polos (Visão 360°), inclusão de novo cliente e notificações por e-mail.
import { apiFetch } from "@/integrations/supabase/client";

export type Classe = "COMPRA" | "PENDENTE" | "ORCAMENTO";
export type Resumo = Record<Classe, { documentos: number; valor: number }>;
export type ProdutoResumo = { produto_id: number; codigo: string | null; descricao: string | null; quantidade: number; valor: number };

export type PoloArvore = {
  id: number; nome: string; razao_social: string; cnpj: string | null; cidade: string | null; uf: string | null;
  ativo: boolean; bloqueado: boolean; cadastro_situacao: string | null; representante: string | null; grupo_id: number | null;
  resumo: Resumo; ultima_compra: string | null; produtos: ProdutoResumo[];
};
export type GrupoArvore = {
  id: number; nome: string; observacao: string | null; ativo: boolean;
  vendedor_id?: number | null; representante?: string | null; tabela_preco_id?: number | null; tabela_preco?: string | null; polos: PoloArvore[];
  totais: { polos: number; compras: number; valor_compras: number }; pode_editar: boolean; pode_excluir: boolean;
};
export type Arvore = {
  periodo: { de: string; ate: string };
  grupos: GrupoArvore[];
  sem_grupo: { polos: PoloArvore[]; totais: GrupoArvore["totais"] };
  permissoes: { gerir_grupos: boolean; vincular_polos: boolean; definir_carteira_grupo?: boolean };
  observacao: string;
};

export type ItemDocumento = { produto_id: number; codigo: string | null; descricao: string | null; quantidade: number; preco_unitario: number; valor: number; destaque: boolean };
export type Documento = {
  id: number; numero: string | null; numero_sap: string | null; data: string; classe: Classe; status: string; orcamento: boolean;
  total: number; condicao_pagamento: string | null; data_faturamento: string | null; representante: string | null; itens: ItemDocumento[];
};
export type ItemRanking = { posicao: number; produto_id: number; codigo: string | null; descricao: string | null; quantidade: number; valor: number; compras: number; ultima_compra: string | null };
export type VisaoPolo = {
  polo: { id: number; nome: string; razao_social: string; cnpj: string | null; cidade: string | null; uf: string | null; grupo: { id: number; nome: string } | null };
  periodo: { de: string; ate: string };
  ordem: "quantidade" | "valor";
  ranking: ItemRanking[];
  produto: { produto_id: number; codigo: string | null; descricao: string | null; no_ranking: boolean } | null;
  historico: Documento[];
  historico_truncado: boolean;
  totais: Resumo;
  fontes: { crm_primeiro_registro: string | null; ultima_compra_crm: string | null; ultima_compra_sap: string | null; historico_anterior: string; mensagem: string };
};

export type SituacaoCadastro = "EM_ANALISE" | "PENDENCIA" | "CONCLUIDO";
export const SITUACAO_CADASTRO: Record<SituacaoCadastro, { label: string; cor: string }> = {
  EM_ANALISE: { label: "Em análise", cor: "bg-sky-100 text-sky-800" },
  PENDENCIA: { label: "Com pendência", cor: "bg-amber-100 text-amber-800" },
  CONCLUIDO: { label: "Concluído", cor: "bg-emerald-100 text-emerald-800" },
};
export type AvisoCliente = { grupo: string; grupo_nome: string; situacao: string; enviado_em: string | null };
export type CadastroCliente = {
  situacao: SituacaoCadastro | null; situacao_rotulo: string | null; observacao: string | null; situacao_em: string | null;
  avisos: AvisoCliente[]; pode_analisar: boolean; pode_devolver: boolean;
  eventos: { id: number; acao: string; antes: Record<string, unknown> | null; depois: Record<string, unknown> | null; criado_em: string; usuario_nome: string | null }[];
};
export type LinhaCadastro = {
  id: number; razao_social: string; nome_fantasia: string | null; cnpj: string | null; documento: string | null; cidade: string | null; uf: string | null;
  cadastro_situacao: SituacaoCadastro; cadastro_observacao: string | null; cadastro_situacao_em: string | null; criado_em: string;
  representante: string | null; cadastrado_por: string | null; grupo: string | null; anexos: number; avisos_enviados: number; avisos_total: number;
};

export type GrupoDestinatarios = { codigo: "ADM_VENDAS" | "FINANCEIRO"; nome: string; emails: string[] };
export type EnvioAviso = {
  id: number; grupo: string; grupo_nome: string; situacao: "PENDENTE" | "ENVIANDO" | "ENVIADO" | "FALHA"; tentativas: number;
  proxima_tentativa_em: string | null; enviado_em: string | null; destinatarios: string | null; ultimo_erro: string | null;
  criado_em: string; cliente_id: number; cliente_nome: string | null; tentativas_total?: number;
};

export const CLASSE: Record<Classe, { label: string; cor: string }> = {
  COMPRA: { label: "Compra", cor: "bg-emerald-100 text-emerald-800" },
  PENDENTE: { label: "Pedido pendente", cor: "bg-amber-100 text-amber-800" },
  ORCAMENTO: { label: "Orçamento", cor: "bg-violet-100 text-violet-700" },
};

const json = (body: unknown) => JSON.stringify(body);
const qs = (p: Record<string, string | number | null | undefined>) => {
  const s = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== null && v !== undefined && v !== "") s.set(k, String(v));
  const t = s.toString();
  return t ? `?${t}` : "";
};

export const gruposApi = {
  arvore: (p: { de?: string; ate?: string; busca?: string }) => apiFetch<Arvore>(`/api/grupos-clientes/arvore${qs(p)}`),
  criarGrupo: (body: { nome: string; observacao?: string | null; vendedor_id?: number | null; tabela_preco_id?: number | null }) => apiFetch<{ grupo: { id: number } }>("/api/grupos-clientes", { method: "POST", body: json(body) }),
  alterarGrupo: (id: number, body: { nome?: string; observacao?: string | null; ativo?: boolean; vendedor_id?: number | null; tabela_preco_id?: number | null }) =>
    apiFetch<{ grupo: { id: number }; aplicados?: { representante: number; tabela: number } }>(`/api/grupos-clientes/${id}`, { method: "PATCH", body: json(body) }),
  excluirGrupo: (id: number) => apiFetch<{ ok: boolean }>(`/api/grupos-clientes/${id}`, { method: "DELETE" }),
  vincularPolo: (poloId: number, grupoId: number | null) =>
    apiFetch<{ polo_id: number; grupo_id: number | null }>(`/api/polos/${poloId}/grupo`, { method: "PUT", body: json({ grupo_id: grupoId }) }),
  visaoPolo: (poloId: number | string, p: { de?: string; ate?: string; ordem?: string; produto_id?: number | null }) =>
    apiFetch<VisaoPolo>(`/api/polos/${poloId}/visao${qs(p)}`),

  novoCliente: (body: { chave_idempotencia: string; dados: Record<string, unknown> }) =>
    apiFetch<{ cliente: { id: number; cadastro_situacao: string }; repetido: boolean }>("/api/clientes/novo", { method: "POST", body: json(body) }),
  cadastros: (situacao?: string) => apiFetch<{ cadastros: LinhaCadastro[]; contadores: Record<SituacaoCadastro, number> }>(`/api/clientes/cadastros${qs({ situacao })}`),
  cadastroDoCliente: (id: number | string) => apiFetch<CadastroCliente>(`/api/clientes/${id}/cadastro`),
  analisar: (id: number, body: { situacao: SituacaoCadastro; observacao?: string }) =>
    apiFetch<CadastroCliente>(`/api/clientes/${id}/cadastro/analise`, { method: "POST", body: json(body) }),
  devolver: (id: number, observacao?: string) => apiFetch<CadastroCliente>(`/api/clientes/${id}/cadastro/devolver`, { method: "POST", body: json({ observacao }) }),

  destinatarios: () => apiFetch<{ grupos: GrupoDestinatarios[]; smtp_configurado: boolean }>("/api/admin/notificacoes/destinatarios"),
  salvarDestinatarios: (grupo: string, emails: string[]) =>
    apiFetch<GrupoDestinatarios>(`/api/admin/notificacoes/destinatarios/${grupo}`, { method: "PUT", body: json({ emails }) }),
  envios: (situacao?: string) => apiFetch<{ envios: EnvioAviso[]; contadores: { falhas: number; pendentes: number; enviados: number } }>(`/api/admin/notificacoes/envios${qs({ situacao })}`),
  tentativas: (id: number) => apiFetch<{ tentativas: { id: number; resultado: string; destinatarios: string | null; detalhe: string | null; criado_em: string; usuario_nome: string | null }[] }>(`/api/admin/notificacoes/envios/${id}/tentativas`),
  reenviar: (id: number) => apiFetch<{ envio: EnvioAviso; mensagem: string }>(`/api/admin/notificacoes/envios/${id}/reenviar`, { method: "POST" }),
  processar: () => apiFetch<{ processados: number; enviados: number; reagendados: number; falhas: number }>("/api/admin/notificacoes/processar", { method: "POST" }),
};

// Períodos rápidos (a partir de hoje) para o filtro da Visão 360° e da árvore.
export function periodoMeses(meses: number, hoje: string) {
  const d = new Date(`${hoje}T12:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() - meses);
  return { de: d.toISOString().slice(0, 10), ate: hoje };
}

export const fmtQtd = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
