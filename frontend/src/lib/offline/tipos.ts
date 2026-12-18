// Etapa 4 — tipos do pacote offline (GET /api/offline/pacote) e das opções do editor de pedido.

export type ProdutoTabela = {
  id: number;
  codigo_sap: string | null;
  descricao: string;
  unidade: string;
  grupo: string;
  preco_base: number;
  desconto_max_pct: number;
  preco_minimo: number;
  ncm_codigo?: string | null;
  // vigência do desconto máximo (migração 018): fora dela desconto_max_pct = 0 e desconto pede aprovação do gerente
  desconto_vigente?: boolean;
  desconto_inicio?: string | null;
  desconto_fim?: string | null;
  // preço com vigência (migração 020): tabela de onde veio o preço (ordem de busca do cliente) e a vigência dele
  tabela_origem?: string | null;
  preco_inicio?: string | null;
  preco_fim?: string | null;
};

// Alíquota de CBS/IBS (%) com vigência; ncm_codigo null = vale para todos os produtos.
export type AliquotaCbsIbs = { tributo: string; ncm_codigo: string | null; aliquota: number; vigencia_inicio: string; vigencia_fim: string | null };
// Alíquota de IPI (%) de um NCM com vigência.
export type AliquotaIpi = { ncm_codigo: string; aliquota: number; vigencia_inicio: string; vigencia_fim: string | null };

// Mesmo formato de /api/comercial/opcoes-pedido (o editor usa os dois).
export type OpcoesPedido = {
  cliente?: { id: number; razao_social: string | null; condicao_pagamento: string | null };
  vendedor: { id: number; nome: string; codigo: string | null; rotulo: string } | null;
  tabela: { id: number; nome: string; vigencia_inicio: string; vigencia_fim: string | null } | null;
  produtos: ProdutoTabela[];
  // Só vem online (/api/comercial/opcoes-pedido); sem ela a CBS/IBS aparece como "—".
  aliquotasCbsIbs?: AliquotaCbsIbs[];
  // Idem: IPI por NCM com vigência (cadastro NCM e IPI); sem ela o IPI aparece como "—".
  aliquotasIpi?: AliquotaIpi[];
  grupos: string[];
  condicoesPagamento: { id: number; descricao: string; prazo_medio_dias?: number | null }[];
  tiposPedido: { id: number; descricao: string }[];
  tiposFrete: string[];
  condicaoPadrao: string | null;
  problemas: string[];
};

export type ClientePacote = {
  id: number;
  codigo_sap?: string | null;
  razao_social: string | null;
  nome_fantasia: string | null;
  nome: string | null;
  cnpj: string | null;
  documento: string | null;
  cidade: string | null;
  uf: string | null;
  grupo_id: number | null;
  condicao_pagamento: string | null;
  tabela_preco_id: number | null;
  vendedor_id: number | null;
  ativo: boolean;
  problemas: string[];
};

export type PacoteOffline = {
  gerado_em: string;
  usuario: { id: number; login: string; nome: string; perfil: string };
  clientes: ClientePacote[];
  grupos: { id: number; nome: string }[];
  vendedores: { id: number; nome: string; codigo: string | null; rotulo: string }[];
  tabelas: { id: number; nome: string; vigencia_inicio: string; vigencia_fim: string | null; produtos: ProdutoTabela[] }[];
  condicoesPagamento: { id: number; descricao: string; prazo_medio_dias?: number | null }[];
  tiposPedido: { id: number; descricao: string }[];
  tiposFrete: string[];
  resumo: { clientes: number; clientes_aptos: number; tabelas: number; produtos: number; condicoes: number };
  pendencias: string[];
};
