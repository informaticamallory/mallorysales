// Tipos e chamadas de pedidos, orçamentos, aprovação, envio ao SAP e anexos (Fase 2).
import { apiDownload, apiFetch } from "@/integrations/supabase/client";

export type Efeito = "AVISO" | "APROVACAO" | "BLOQUEIO";
export type Ocorrencia = { regra: string; titulo: string; efeito: Efeito; mensagem: string; produtos?: number[]; responsavel?: "REPRESENTANTE" | "COMERCIAL" };
export type Avaliacao = {
  ocorrencias: Ocorrencia[];
  situacao: "APTO" | "REQUER_APROVACAO" | "BLOQUEADO";
  regras_aprovacao: string[];
  avaliado_em: string;
};

export type ItemPedido = {
  id?: number;
  produto_id: number;
  descricao: string;
  grupo?: string | null;
  codigo?: string | null;
  quantidade: number;
  preco_tabela: number;
  preco_unitario: number;
  desconto_pct?: number;
  valor_total: number;
  data_entrega?: string | null;
};

export type Revalidacao = {
  origem: { id: number; numero: string | null; tipo: "ORCAMENTO" | "REPETICAO" };
  alteracoes: { tipo: string; mensagem: string; produto_id?: number; anterior?: number; atual?: number }[];
  removidos: { produto_id: number; descricao: string; codigo: string | null; mensagem: string }[];
  gerado_em: string;
};

export type Pedido = {
  id: number;
  numero_interno: string | null;
  numero_sap?: string | null;
  referencia_sap?: string | null;
  cliente_id: number | null;
  cliente_nome?: string | null;
  cliente_fantasia?: string | null;
  cliente_cidade?: string | null;
  cliente_uf?: string | null;
  grupo_id?: number | null;
  grupo_nome?: string | null;
  vendedor_nome?: string | null;
  vendedor_id?: number;
  total: number;
  valor_total?: number;
  status: string;
  versao?: number;
  data_pedido: string | null;
  data_entrega: string | null;
  data_faturamento: string | null;
  validade_orcamento?: string | null;
  condicao_pagamento: string | null;
  vendedor: string | null;
  tipo_pedido: string | null;
  tipo_frete: string | null;
  tabela_preco: string | null;
  pedido_orcamento: boolean | number | null;
  etapa_orcamento?: string | null;
  observacao?: string | null;
  observacoes?: string | null;
  observacao_interna?: string | null;
  erro_mensagem?: string | null;
  erro_detalhe?: string | null;
  motivo_perda?: string | null;
  envio_status?: string | null;
  orcamento_origem_id?: number | null;
  repete_pedido_id?: number | null;
  pedido_convertido_id?: number | null;
  regras_resultado?: Avaliacao | null;
  revalidacao?: Revalidacao | null;
  data_pedido_cliente?: string | null;
  local_frete?: string | null;
  situacao_sap?: SituacaoSap | null;
  valor_faturado_sap?: number | string | null;
  pct_separacao_sap?: number | string | null;
  pct_entregue_sap?: number | string | null;
  pct_faturado_sap?: number | string | null;
  total_com_impostos?: number | null;
  cliente_codigo_sap?: string | null;
  enviado_sap_em?: string | null;
  created_at: string;
};

// Integração SAP em JSON (layout 1.0): situação resumida e acompanhamento a partir dos eventos do SAP.
export type SituacaoSap = "RECEBIDO" | "CRIADO" | "EM_ANALISE" | "LIBERADO" | "EM_ENTREGA" | "EM_FATURAMENTO" | "FATURADO_PARCIAL" | "FATURADO" | "CANCELADO";
// Parte de uma nota ligada a uma remessa (pelo campo "remessa" do SAP ou deduzida pela ordem da saída).
export type NotaDaRemessa = { documento: string; nf_numero: string | null; nf_serie: string | null; nf_chave: string | null; data: string | null; em: string | null; seq_item: string; quantidade: number; valor: number | null; deduzido: boolean };
export type RemessaSap = {
  documento: string; data: string | null; criada_em: string | null; eliminada: boolean; saida: string | null; saida_em: string | null;
  status: "EM_SEPARACAO" | "EXPEDIDA" | "FATURADA_PARCIAL" | "FATURADA" | "ELIMINADA";
  itens: { seq_item: string; quantidade: number }[];
  notas: NotaDaRemessa[];
};
export type MensagemSap = { seq_item: string | null; tipo: string | null; codigo: string | null; texto: string | null };
export type AcompanhamentoSap = {
  situacao: SituacaoSap | null;
  ordem_sap: string | null;
  bloqueios: { credito: boolean; remessa: string | null; faturamento: string | null; incompleto: boolean } | null;
  em_analise: boolean;
  valor_liquido: number | null;
  valor_faturado: number;
  itens: Record<string, { item_sap?: string | null; qtd_pedida?: number | null; qtd_confirmada?: number | null; preco_aplicado?: number | null; data_confirmada?: string | null; motivo_recusa?: string | null; qtd_entregue: number; qtd_faturada: number; qtd_a_faturar?: number; qtd_em_separacao?: number; qtd_sem_remessa?: number }>;
  resumo?: { base: number; faturado: number; a_faturar: number; em_separacao: number; sem_remessa: number; itens_com_saldo: number; notas: number; remessas_a_faturar: number; remessas_em_separacao: number };
  remessas: RemessaSap[];
  notas_sem_remessa?: NotaDaRemessa[];
  notas: { documento: string; data: string | null; em?: string | null; nf_numero: string | null; nf_serie: string | null; nf_chave: string | null; valor_liquido: number | null; valor_nf: number | null; estornada: boolean }[];
  eventos: { id: number; evento: string; status: string; data_hora_evento: string | null; documento: string | null; ordem_sap: string | null; valor_liquido: number | null; nf_numero: string | null; nf_serie: string | null; bloqueio_credito: boolean; bloqueio_remessa: string | null; bloqueio_faturamento: string | null; incompleto: boolean; mensagens: MensagemSap[] }[];
};

export type Evento = { id: number; evento: string; versao: number | null; status_anterior: string | null; status_novo: string | null; detalhe: string | null; criado_em: string; usuario_nome: string | null };
export type AprovacaoPedido = {
  id: number; versao: number; status: "PENDENTE" | "APROVADO" | "REPROVADO" | "SUBSTITUIDO"; regras: Ocorrencia[] | null;
  justificativa: string | null; solicitado_em: string; decidido_em: string | null; motivo: string | null;
  solicitado_por_nome: string; decidido_por_nome: string | null;
};
export type EnvioPedido = { id: number; referencia: string; tentativa: number; versao: number; arquivo: string; status: string; mensagem: string | null; criado_em: string; atualizado_em: string; usuario_nome: string | null };

export type PedidoCompleto = Pedido & {
  itens: ItemPedido[];
  cliente?: { razao_social: string; nome_fantasia: string | null; codigo_sap: string | null; cnpj: string | null; cidade: string | null; uf: string | null; grupo_id?: number | null; grupo_nome?: string | null };
  representante?: { id: number; nome: string; codigo: string | null } | null;
  emails?: EmailDocumento[];
  emails_cliente?: { email: string; origem: string }[];
  pode_enviar_email?: boolean;
  eventos: Evento[];
  aprovacoes: AprovacaoPedido[];
  envios: EnvioPedido[];
  orcamento_origem: { id: number; numero_interno: string | null } | null;
  acompanhamento_sap?: AcompanhamentoSap | null;
  pode_editar: boolean;
  pode_enviar: boolean;
  pode_cancelar: boolean;
  pode_converter: boolean;
  pode_solicitar_aprovacao: boolean;
  pode_conferir_envio: boolean;
};

export type ItemFila = {
  aprovacao_id: number; versao: number; versao_atual: number; aprovacao_status: string; regras: Ocorrencia[]; justificativa: string | null;
  solicitado_em: string; decidido_em: string | null; motivo: string | null; solicitado_por_nome: string; decidido_por_nome: string | null;
  id: number; numero_interno: string | null; status: string; valor_total: number; condicao_pagamento: string | null; vendedor: string | null;
  cliente_nome: string; cliente_codigo: string | null; qtd_itens: number; pode_decidir: boolean;
};

export type EmailDocumento = {
  id: number; tipo_documento: "PEDIDO" | "ORCAMENTO"; status_documento: string | null; versao: number | null; destinatarios: string[];
  assunto: string; arquivo_nome: string | null; arquivo_bytes: number | null; situacao: "ENVIANDO" | "ENVIADO" | "FALHA";
  erro: string | null; criado_em: string; concluido_em: string | null; usuario_nome: string | null;
};

export type FiltrosCarteira = { de?: string; ate?: string; status?: string; tipo?: "" | "pedido" | "orcamento"; cliente_id?: string; grupo_id?: string; vendedor_id?: string; busca?: string };
export type OpcoesFiltro = {
  representantes: { id: number; nome: string; codigo: string | null }[]; grupos: { id: number; nome: string }[]; pode_filtrar_representante: boolean;
  // filtro "Cliente" da carteira de pedidos: só os clientes que têm pedido
  clientes: { id: number; razao_social: string | null; nome: string | null; nome_fantasia: string | null; grupo_id: number | null }[];
};

export type Anexo = { id: number; cliente_id: number; pedido_id: number | null; numero_pedido: string | null; nome: string; tipo_mime: string; tamanho: number; criado_em: string; usuario_nome: string | null };

export const EFEITO_INFO: Record<Efeito, { label: string; cor: string; icone: string; acao: string }> = {
  AVISO: { label: "Aviso", cor: "border-sky-200 bg-sky-50 text-sky-900", icone: "ri-information-line", acao: "Não impede a venda." },
  APROVACAO: { label: "Precisa de aprovação", cor: "border-amber-200 bg-amber-50 text-amber-900", icone: "ri-shield-user-line", acao: "Corrija o pedido ou solicite aprovação do Comercial." },
  BLOQUEIO: { label: "Bloqueio", cor: "border-rose-200 bg-rose-50 text-rose-900", icone: "ri-forbid-line", acao: "Corrija o pedido para continuar." },
};

export const EVENTO_LABEL: Record<string, string> = {
  CRIADO: "Pedido criado", ORCAMENTO_CRIADO: "Orçamento criado", ALTERADO: "Alterado", SOLICITOU_APROVACAO: "Aprovação solicitada",
  APROVADO: "Aprovado", REPROVADO: "Reprovado", CONVERTIDO: "Convertido em pedido", CRIADO_DE_ORCAMENTO: "Criado a partir de orçamento",
  CRIADO_POR_REPETICAO: "Criado ao repetir pedido", CANCELADO: "Cancelado", ORCAMENTO_PERDIDO: "Orçamento perdido", REABERTO: "Orçamento reaberto",
  ENVIADO: "Enviado ao SAP", FALHA_ENVIO: "Falha de comunicação no envio", ENVIO_INCERTO: "Envio com resultado incerto",
  ENVIO_RECONCILIADO: "Envio reconciliado", ENVIO_CONFERIDO_RECEBIDO: "Conferido: SAP recebeu", ENVIO_CONFERIDO_NAO_RECEBIDO: "Conferido: SAP não recebeu",
  CONFIRMADO_SAP: "Confirmado pelo SAP", REJEITADO_SAP: "Rejeitado pelo SAP", EMAIL_ENVIADO: "Enviado por e-mail", EMAIL_FALHOU: "Falha no envio por e-mail",
};

export const ENVIO_LABEL: Record<string, string> = {
  PREPARANDO: "Preparando", ENVIADO: "Enviado", FALHA: "Falha de comunicação", INCERTO: "Resultado incerto",
  NAO_RECEBIDO: "SAP não recebeu", CONFIRMADO: "Confirmado", REJEITADO: "Rejeitado",
};

const post = <T,>(caminho: string, body?: unknown) => apiFetch<T>(caminho, { method: "POST", body: body === undefined ? undefined : JSON.stringify(body) });

export const pedidosApi = {
  obter: (id: number) => apiFetch<{ pedido: PedidoCompleto }>(`/api/pedidos/${id}`).then((r) => r.pedido),
  avaliar: (body: unknown) => post<{ total: number | null; avaliacao: Avaliacao | null; problemas: string[] }>("/api/pedidos/avaliar", body),
  enviar: (id: number) => post<{ fileName: string; pedido: PedidoCompleto }>(`/api/pedidos/${id}/enviar`),
  converter: (id: number) => post<{ pedido: PedidoCompleto; repetido: boolean }>(`/api/pedidos/${id}/converter`),
  repetir: (id: number, chave: string) => post<{ pedido: PedidoCompleto; repetido: boolean }>(`/api/pedidos/${id}/repetir`, { chave_idempotencia: chave }),
  repetirUltimo: (clienteId: number, chave: string) => post<{ pedido: PedidoCompleto; repetido: boolean }>(`/api/clientes/${clienteId}/repetir-ultimo-pedido`, { chave_idempotencia: chave }),
  excluir: (id: number) => apiFetch<{ ok: boolean }>(`/api/pedidos/${id}`, { method: "DELETE" }),
  etapa: (id: number, etapa: string) => post<{ pedido: PedidoCompleto }>(`/api/pedidos/${id}/etapa`, { etapa }),
  cancelar: (id: number, motivo: string) => post<{ pedido: PedidoCompleto }>(`/api/pedidos/${id}/cancelar`, { motivo }),
  solicitarAprovacao: (id: number, justificativa: string) => post<{ pedido: PedidoCompleto }>(`/api/pedidos/${id}/solicitar-aprovacao`, { justificativa }),
  decidir: (id: number, decisao: "aprovar" | "reprovar", versao: number, motivo: string) => post<{ pedido: PedidoCompleto }>(`/api/pedidos/${id}/${decisao}`, { versao, motivo }),
  conferirEnvio: (id: number, resultado: "RECEBIDO" | "NAO_RECEBIDO", observacao: string) => post<{ pedido: PedidoCompleto }>(`/api/pedidos/${id}/envio/conferir`, { resultado, observacao }),
  fila: (situacao: "pendentes" | "decididas") => apiFetch<{ aprovacoes: ItemFila[]; em_uso: boolean }>(`/api/aprovacoes?situacao=${situacao}`),
  listar: (f: FiltrosCarteira) => {
    const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== undefined && v !== "") as [string, string][]).toString();
    return apiFetch<{ pedidos: Pedido[]; truncado: boolean }>(`/api/pedidos${qs ? `?${qs}` : ""}`);
  },
  filtros: () => apiFetch<OpcoesFiltro>("/api/pedidos/filtros"),
  enviarEmail: (id: number, body: { destinatarios: string[]; mensagem?: string; copia_para_mim?: boolean; chave_idempotencia: string }) =>
    post<{ envio: EmailDocumento; repetido: boolean }>(`/api/pedidos/${id}/email`, body),
  pdf: (id: number) => apiDownload(`/api/pedidos/${id}/pdf`, `pedido_${id}.pdf`),
  anexosCliente: (clienteId: number) => apiFetch<{ anexos: Anexo[] }>(`/api/clientes/${clienteId}/anexos`).then((r) => r.anexos),
  anexar: (clienteId: number, body: { nome: string; conteudo_base64: string; pedido_id?: number | null }) => post<{ anexo: Anexo }>(`/api/clientes/${clienteId}/anexos`, body),
  baixarAnexo: (anexo: Anexo) => apiDownload(`/api/anexos/${anexo.id}/download`, anexo.nome),
  removerAnexo: (id: number) => apiFetch<{ ok: boolean }>(`/api/anexos/${id}`, { method: "DELETE" }),
};

export const TAMANHO_MAX_ANEXO = 10 * 1024 * 1024;

export function arquivoParaBase64(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result ?? "").split(",")[1] ?? "");
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

// Chave única por ação aberta: reenvio ou clique duplo devolvem o mesmo registro.
export function novaChave() {
  const c: Crypto = globalThis.crypto;
  if (typeof c.randomUUID === "function") return c.randomUUID();
  const bytes = c.getRandomValues(new Uint8Array(16));
  return Array.from(bytes, (b: number) => b.toString(16).padStart(2, "0")).join("");
}

export const dataHoraBr = (v: string | null | undefined) => {
  if (!v) return "—";
  const s = String(v).replace("T", " ");
  const m = /^(\d{4})-(\d{2})-(\d{2})[ ](\d{2}):(\d{2})/.exec(s);
  return m ? `${m[3]}/${m[2]}/${m[1]} ${m[4]}:${m[5]}` : s;
};

export const tamanhoArquivo = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
