import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Fragment, useEffect, useState, useMemo, useRef } from "react";
import { apiFetch, supabase, type ApiError } from "@/integrations/supabase/client";
import { AppLayout } from "@/components/app-layout";
import { AnexosPainel, RegrasPainel, RevalidacaoPainel } from "@/components/pedido-paineis";
import { aliquotaCbsIbs, aliquotaIpi, calcularImpostos, BotaoColunas, BotaoInfoImpostos, colunasDoGrid, FAIXAS, useColunasItens } from "@/components/pedido-itens-colunas";
import { BotaoColunasCarteira, PuxadorLargura, useColunasCarteira } from "@/components/carteira-colunas";
import { AlertaAnaliseSap, FluxoDocumentosSap, itemSap, ResumoSap, TimelineUnificada } from "@/components/acompanhamento-sap";
import { ETAPAS_ORCAMENTO, fmtMoney, fmtDate, getPedidoStatus, hojeLocal, situacaoDoPedido } from "@/lib/format";
import {
  dataHoraBr, novaChave, pedidosApi,
  type Avaliacao, type EmailDocumento, type FiltrosCarteira, type Ocorrencia, type Pedido, type PedidoCompleto, type Revalidacao,
} from "@/lib/pedidos";
import { toast } from "sonner";
import { PedidosNoAparelho } from "@/components/pedidos-aparelho";
import { erroSemConexao, usuarioDaSessaoLocal } from "@/integrations/supabase/client";
import { useOnline } from "@/lib/offline/conexao";
import {
  atualizarPedidoDaConta, obterPedidoDaConta, salvarPedidoNovo,
  type Diferenca, type ExibicaoLocal, type PayloadOffline, type PedidoLocal,
} from "@/lib/offline/db";
import { clienteDoPacote, opcoesDoPacote, usePacoteOffline } from "@/lib/offline/pacote";
import { sincronizarPendentes } from "@/lib/offline/sync";
import { avisarResultado } from "@/lib/offline/automatico";
import type { OpcoesPedido, PacoteOffline, ProdutoTabela } from "@/lib/offline/tipos";

export const Route = createFileRoute("/_authenticated/pedidos")({
  head: () => ({ meta: [{ title: "Pedidos — CRM" }] }),
  component: PedidosPage,
});

type ClienteOption = {
  id: number;
  nome?: string | null;
  razao_social?: string | null;
  nome_fantasia?: string | null;
  documento?: string | null;
  cnpj?: string | null;
  email?: string | null;
  email_xml?: string | null;
  telefone?: string | null;
  ativo?: boolean;
  grupo_id?: number | null;
  vendedor_id?: number | null;
  codigo_sap?: string | null;
  cidade?: string | null;
  uf?: string | null;
};

// ProdutoTabela e OpcoesPedido (formato de /api/comercial/opcoes-pedido) vêm de lib/offline/tipos:
// o editor usa o mesmo formato online e offline (montado a partir do pacote do aparelho).

// Linha editável: quantidade e preço como texto, para permitir digitação livre.
// data_entrega vazia = segue a data de entrega do cabeçalho.
type LinhaItem = { produto_id: number; quantidade: string; preco_unitario: string; descricao: string; grupo?: string | null; codigo?: string | null; data_entrega?: string };

type Acao = "rascunho" | "confirmar" | "orcamento";

type EditorState = {
  id?: number;
  status?: string;
  modo: "pedido" | "orcamento";
  chave: string;
  revalidacao?: Revalidacao | null;
  // resposta do servidor ao confirmar: regras que pedem aprovação ou bloqueiam
  retornoRegras?: { codigo: string; mensagem: string; ocorrencias: Ocorrencia[] } | null;
  justificativa: string;
  // Etapa 4: editor offline (dados do pacote do aparelho; grava no IndexedDB como PENDENTE).
  offline?: boolean;
  // Etapa 4: revisão de um pedido do aparelho que o CRM devolveu com diferenças (editor online).
  revisao?: RevisaoLocal | null;
  pedido: {
    numero_interno: string;
    cliente_id: number | null;
    condicao_pagamento: string;
    tipo_pedido: string;
    tipo_frete: string;
    data_faturamento: string;
    data_entrega: string;
    data_pedido_cliente: string; // data do pedido do cliente (opcional; vai ao SAP)
    local_frete: string; // local do frete (Local do Incoterms no SAP); sugerido com Cidade/UF do cliente
    validade_orcamento: string;
    etapa_orcamento: string; // situação da negociação (só orçamento; "" = em aberto)
    observacao: string;
    observacao_interna: string;
    data_pedido?: string | null;
  };
  itens: Record<number, LinhaItem>;
};

type RevisaoLocal = {
  idLocal: string;
  diferencas: Diferenca[];
  // escolha por produto com preço de tabela alterado: manter o preço digitado ou usar o novo preço de tabela
  escolhas: Record<number, "digitado" | "tabela">;
  solicitarAprovacao: boolean;
};

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;

// "#123" quando há número; sem número (rascunho/orçamento), o id interno entre parênteses.
const pedidoNumero = (pedido: Partial<Pedido>) => (pedido.numero_interno ? `#${pedido.numero_interno}` : pedido.id ? `(sem nº, id ${pedido.id})` : "—");
const parseNumero = (valor: string) => Number(String(valor ?? "").replace(",", "."));
// Preço no campo sempre com vírgula decimal; a tecla ponto também vira vírgula e só uma vírgula é aceita.
const precoComVirgula = (valor: string) => String(valor ?? "").replace(".", ",");
const digitarPreco = (valor: string) => {
  const limpo = valor.replace(/\./g, ",").replace(/[^\d,]/g, "");
  const i = limpo.indexOf(",");
  return i < 0 ? limpo : limpo.slice(0, i + 1) + limpo.slice(i + 1).replace(/,/g, "").slice(0, 2);
};
const EDITAVEIS = ["RASCUNHO", "AGUARDANDO_APROVACAO", "REPROVADO", "PENDENTE_TXT", "ERRO_SAP", "ORCAMENTO"];
const ENVIAVEIS = ["PENDENTE_TXT", "ERRO_SAP"];
// Exclusão: só o que ainda não saiu do CRM (mesma regra do servidor).
const EXCLUIVEIS = ["RASCUNHO", "REPROVADO", "ORCAMENTO", "AGUARDANDO_APROVACAO", "PENDENTE_TXT"];

const filtroCls = "mt-1 block h-9 w-full rounded-lg border border-slate-200 bg-white px-2.5 text-xs text-slate-700 focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/20";
const rotuloCls = "block text-[11px] font-semibold text-slate-500";

// Etapa 5: filtros da Carteira recebidos pela URL (links do Dashboard). Devolve null quando não há nenhum.
const CHAVES_URL = ["status", "de", "ate", "grupo_id", "cliente_id", "vendedor_id", "tipo"] as const;
function filtrosDaUrl(busca: Record<string, unknown> | undefined): FiltrosCarteira | null {
  if (!busca) return null;
  const f: Record<string, string> = {};
  for (const k of CHAVES_URL) {
    const v = busca[k];
    if (v !== undefined && v !== null && v !== "") f[k] = String(v);
  }
  if (f.tipo && f.tipo !== "pedido" && f.tipo !== "orcamento") delete f.tipo;
  return Object.keys(f).length ? (f as FiltrosCarteira) : null;
}

// Abas da carteira (modelo aprovado): pelo andamento no SAP. "Em Processamento" = já está no SAP e ainda sem nota.
type LinhaCarteira = { status: unknown; situacao_sap?: string | null };
const NO_SAP = ["TXT_GERADO", "ENVIADO_SAP", "IMPORTADO"];
const FILTROS: { chave: string; label: string; teste: (p: LinhaCarteira) => boolean }[] = [
  { chave: "todos", label: "Todos", teste: () => true },
  { chave: "parciais", label: "Parciais", teste: (p) => p.situacao_sap === "FATURADO_PARCIAL" && String(p.status).toUpperCase() !== "CANCELADO" },
  { chave: "faturados", label: "Faturados", teste: (p) => p.situacao_sap === "FATURADO" && String(p.status).toUpperCase() !== "CANCELADO" },
  { chave: "processamento", label: "Em Processamento", teste: (p) => NO_SAP.includes(String(p.status).toUpperCase()) && !["FATURADO", "FATURADO_PARCIAL", "CANCELADO"].includes(String(p.situacao_sap ?? "")) },
];

// Progresso do pedido no SAP (entrega / fatura), gravado no pedido a cada retorno do SAP (migração 026).
function ProgressoSap({ p }: { p: Pedido }) {
  const n = (v: unknown) => (v == null || v === "" ? null : Number(v));
  const e = n(p.pct_entregue_sap), f = n(p.pct_faturado_sap), sep = n(p.pct_separacao_sap);
  if (!p.situacao_sap || e == null || f == null) {
    // Sem retorno do SAP ainda: diz o motivo no lugar das barras.
    const st = String(p.status).toUpperCase();
    const [icone, texto] = p.pedido_orcamento ? ["ri-draft-line", "Orçamento – não vai ao SAP"]
      : st === "ERRO_SAP" ? ["ri-error-warning-line", "Rejeitado pelo SAP"]
      : st === "CANCELADO" ? ["ri-close-circle-line", "Cancelado"]
      : p.situacao_sap ? ["ri-refresh-line", "Progresso no próximo retorno do SAP"]
      : NO_SAP.includes(st) ? ["ri-time-line", "Aguardando retorno do SAP"]
      : ["ri-send-plane-line", "Não enviado ao SAP"];
    return <span className="inline-flex max-w-[190px] items-start gap-1.5 text-xs leading-snug text-slate-400"><i className={`${icone} mt-px`} aria-hidden />{texto}</span>;
  }
  const pc = (v: number) => `${Math.round(v)}%`;
  const separando = e === 0 && (sep ?? 0) > 0;
  const barra = (rotulo: string, valor: string, largura: number, cor: string) => (
    <div>
      <div className="flex justify-between text-[11px] font-medium text-slate-500"><span>{rotulo}</span><span>{valor}</span></div>
      <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-slate-100"><div className={`h-full rounded-full ${cor}`} style={{ width: `${Math.min(100, largura)}%` }} /></div>
    </div>
  );
  return (
    <div className="min-w-[170px] space-y-2">
      {separando
        ? barra(`${pc(sep ?? 0)} em separação`, "Sep.", sep ?? 0, "bg-slate-300")
        : barra("Entregue", pc(e), e, e >= 100 ? "bg-emerald-500" : "bg-sky-500")}
      {barra("Faturado", pc(f), f, f >= 100 ? "bg-emerald-500" : "bg-primary")}
    </div>
  );
}

// Situação na lista: só a etiqueta (a etapa do orçamento é escolhida dentro do orçamento). A situação do SAP leva ícone.
function situacaoNaLista(p: Pedido) {
  const st = situacaoDoPedido(p);
  return <span className={`inline-flex items-center gap-1 whitespace-nowrap px-2.5 py-1 text-xs rounded-full font-medium ${st.color}`}>{"icone" in st && st.icone ? <i className={st.icone} aria-hidden /> : null}{st.label}</span>;
}

function PedidosPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const busca = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [viewId, setViewId] = useState<number | null>(null);
  const [linhaAberta, setLinhaAberta] = useState<number | null>(null);
  // Menu ⋮ da linha (posição fixa na tela, para não ser cortado pela rolagem da tabela).
  const [menu, setMenu] = useState<{ p: Pedido; x: number; y: number } | null>(null);
  const cols = useColunasCarteira();
  const [arrastoCol, setArrastoCol] = useState<string | null>(null);
  // Botões de ação de um pedido: só ícones na coluna Ações (telas largas); com texto ao abrir pelo toque.
  function acoesDoPedido(p: Pedido, rotulo: boolean) {
    const status = String(p.status).toUpperCase();
    const incerto = p.envio_status === "INCERTO" || p.envio_status === "PREPARANDO";
    return (
      <>
        <ActionButton rotulo={rotulo} title="Visualizar" icon="ri-eye-line" onClick={() => setViewId(p.id)} />
        <ActionButton rotulo={rotulo} title="Baixar PDF" icon="ri-file-pdf-2-line" onClick={() => pedidosApi.pdf(p.id).catch((e: Error) => toast.error(e.message))} />
        <ActionButton rotulo={rotulo} title={["RASCUNHO", "CANCELADO"].includes(status) ? "Rascunho e cancelado não são enviados por e-mail" : "Enviar por e-mail com PDF"} texto="E-mail" icon="ri-mail-send-line" disabled={["RASCUNHO", "CANCELADO"].includes(status)} onClick={() => setEmailId(p.id)} />
        <ActionButton rotulo={rotulo} title={EDITAVEIS.includes(status) && !incerto ? "Editar" : "Não pode ser editado"} texto="Editar" icon="ri-edit-line" disabled={!EDITAVEIS.includes(status) || incerto} onClick={() => openEdit(p.id)} />
        {ENVIAVEIS.includes(status) && !incerto && <ActionButton rotulo={rotulo} title="Abrir para enviar ao SAP" texto="Enviar ao SAP" icon="ri-send-plane-line" onClick={() => setViewId(p.id)} />}
        <ActionButton rotulo={rotulo} danger texto="Excluir" icon="ri-delete-bin-line"
          title={!EXCLUIVEIS.includes(status) ? `${situacaoDoPedido(p).label}: não pode ser excluído` : incerto ? "Envio ao SAP aguardando conferência: não pode ser excluído" : "Excluir"}
          disabled={!EXCLUIVEIS.includes(status) || incerto} onClick={() => setExcluindo(p)} />
      </>
    );
  }
  const [isAdmin, setIsAdmin] = useState(false);
  const [excluindo, setExcluindo] = useState<Pedido | null>(null);
  const excluir = useMutation({
    mutationFn: (id: number) => pedidosApi.excluir(id),
    onSuccess: (_r, id) => { toast.success("Excluído"); setExcluindo(null); atualizarListas(id); },
    onError: (e: Error) => toast.error(e.message),
  });
  const [filtro, setFiltro] = useState("todos");
  const [busca2, setBusca2] = useState<FiltrosCarteira>({});
  const [emailId, setEmailId] = useState<number | null>(null);
  const online = useOnline();
  const { guardado } = usePacoteOffline();
  const [salvandoLocal, setSalvandoLocal] = useState(false);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      setIsAdmin(String(data.user?.perfil ?? "").toUpperCase() === "ADMIN");
    });
  }, []);

  // Carteira de Pedidos: período, tipo, grupo, cliente/polo, representante e busca são filtrados no servidor,
  // sempre dentro da carteira do usuário; as situações (chips) filtram o resultado na tela, com contagem.
  const { data: lista0, isLoading, error: erroLista } = useQuery({
    queryKey: ["pedidos-all", busca2],
    queryFn: () => pedidosApi.listar(busca2),
    // Com pedido aguardando o SAP, a lista se atualiza sozinha (o retorno é lido no servidor a cada minuto).
    refetchInterval: (q) => (q.state.data?.pedidos.some((x) => ["TXT_GERADO", "ENVIADO_SAP"].includes(String(x.status))) ? 60_000 : false),
  });
  const { data: opcoesFiltro } = useQuery({ queryKey: ["pedidos-filtros"], queryFn: () => pedidosApi.filtros(), staleTime: 60_000 });
  // A carteira pode ter milhares de clientes: o filtro "Cliente" lista só quem tem pedido, e o campo de cliente
  // do pedido busca no servidor enquanto o usuário digita (ver PedidoEditor).
  const data = { pedidos: lista0?.pedidos ?? [], clientes: (opcoesFiltro?.clientes ?? []) as ClienteOption[] };
  // Etapa 4: sem conexão a lista do servidor não carrega; a tela mostra só os pedidos do aparelho.
  const semConexaoLista = !online || erroSemConexao(erroLista);

  const clienteById = (id: number | null | undefined) => data.clientes.find((c) => Number(c.id) === Number(id));
  const filtrosAtivos = Object.values(busca2).filter((v) => v !== undefined && v !== "").length;
  const setFiltroServidor = (patch: Partial<FiltrosCarteira>) => setBusca2((atual) => ({ ...atual, ...patch }));
  const clientesDoGrupo = data.clientes.filter((c) => !busca2.grupo_id || (busca2.grupo_id === "sem" ? !c.grupo_id : String(c.grupo_id) === busca2.grupo_id));
  const pendentes = data.pedidos.filter((p) => String(p.status).toUpperCase() === "PENDENTE_TXT");
  const filtroAtual = FILTROS.find((f) => f.chave === filtro) ?? FILTROS[0];
  const noFiltro = (f: (typeof FILTROS)[number], p: LinhaCarteira) => f.teste(p);
  const lista = data.pedidos.filter((p) => noFiltro(filtroAtual, p));
  const contagem = (f: (typeof FILTROS)[number]) => data.pedidos.filter((p) => noFiltro(f, p)).length;

  const novoEditor = (modo: "pedido" | "orcamento", clienteId: number | null = null): EditorState => ({
    modo,
    chave: novaChave(),
    justificativa: "",
    pedido: {
      numero_interno: "",
      cliente_id: clienteId,
      condicao_pagamento: "",
      tipo_pedido: "",
      tipo_frete: "CIF",
      data_faturamento: hojeLocal(),
      data_entrega: "",
      data_pedido_cliente: modo === "orcamento" ? "" : hojeLocal(),
      local_frete: "",
      validade_orcamento: "",
      etapa_orcamento: "",
      observacao: "",
      observacao_interna: "",
    },
    itens: {},
  });

  // Novo pedido/orçamento: online, o fluxo de sempre; sem conexão, o editor offline com os dados do aparelho.
  function abrirNovo(modo: "pedido" | "orcamento") {
    if (online) {
      setEditor(novoEditor(modo));
      return;
    }
    if (!guardado) {
      toast.error("Sem conexão e sem dados offline neste aparelho. Com conexão, use \"Atualizar dados agora\" no indicador do topo.");
      return;
    }
    setEditor({ ...novoEditor(modo), offline: true });
  }

  // Monta o registro do aparelho a partir do editor (payload do POST /api/offline/pedidos + dados de exibição).
  function montarLocal(state: EditorState, opcoes: OpcoesPedido, nomes: { cliente: string; polo: string | null; grupo: string | null }) {
    const catalogo = new Map(opcoes.produtos.map((p) => [p.id, p]));
    const linhas = Object.values(state.itens).filter((i) => parseNumero(i.quantidade) > 0);
    const itens = linhas.map((i) => ({
      produto_id: i.produto_id,
      quantidade: parseNumero(i.quantidade),
      preco_unitario: round2(parseNumero(i.preco_unitario)),
      preco_tabela: catalogo.get(i.produto_id)?.preco_base ?? NaN,
      ...(i.data_entrega ? { data_entrega: i.data_entrega } : {}),
    }));
    const exibicao: ExibicaoLocal = {
      ...nomes,
      itens: linhas.map((i) => {
        const q = parseNumero(i.quantidade);
        const preco = round2(parseNumero(i.preco_unitario));
        return { produto_id: i.produto_id, descricao: catalogo.get(i.produto_id)?.descricao ?? i.descricao, codigo: catalogo.get(i.produto_id)?.codigo_sap ?? i.codigo ?? null, quantidade: q, preco_unitario: preco, total: round2(q * preco) };
      }),
      total: 0,
    };
    exibicao.total = round2(exibicao.itens.reduce((s, i) => s + i.total, 0));
    const p = state.pedido;
    const dados = {
      numero_interno: p.numero_interno.trim(), cliente_id: Number(p.cliente_id), condicao_pagamento: p.condicao_pagamento, tipo_pedido: p.tipo_pedido,
      tipo_frete: p.tipo_frete, data_faturamento: p.data_faturamento, data_entrega: p.data_entrega,
      data_pedido_cliente: state.modo === "orcamento" ? "" : p.data_pedido_cliente,
      local_frete: p.local_frete.trim(),
      validade_orcamento: state.modo === "orcamento" ? p.validade_orcamento : "", observacao: p.observacao, observacao_interna: p.observacao_interna,
      tabela_preco_id: opcoes.tabela?.id ?? null, itens,
    };
    return { dados, exibicao };
  }

  async function salvarNoAparelho(state: EditorState, pacote: PacoteOffline) {
    const user = usuarioDaSessaoLocal();
    const opcoes = opcoesDoPacote(pacote, state.pedido.cliente_id);
    const cliente = clienteDoPacote(pacote, state.pedido.cliente_id);
    if (!user || pacote.usuario.id !== user.id) { toast.error("Os dados offline não são da conta conectada. Atualize os dados com conexão."); return; }
    if (!opcoes || !cliente) { toast.error("Cliente não encontrado nos dados offline deste aparelho."); return; }
    setSalvandoLocal(true);
    try {
      const nomes = {
        cliente: cliente.razao_social ?? cliente.nome ?? `Cliente ${cliente.id}`,
        polo: cliente.nome_fantasia ?? null,
        grupo: pacote.grupos.find((g) => g.id === cliente.grupo_id)?.nome ?? null,
      };
      const { dados, exibicao } = montarLocal(state, opcoes, nomes);
      const agora = new Date().toISOString();
      const payload: PayloadOffline = {
        chave_idempotencia: state.chave, criado_por: user.id, lancado_em: agora,
        acao: state.modo === "orcamento" ? "orcamento" : "confirmar", ...dados,
      };
      const registro: PedidoLocal = {
        id_local: state.chave, usuario_id: user.id, usuario_login: user.login, criado_em: agora, atualizado_em: agora,
        situacao: "PENDENTE", modo: state.modo, payload, exibicao, original: payload, diferencas: null, atual: null,
        motivo: null, pedido_id: null, numero: null, ultimo_erro: null, tentativas: 0,
      };
      await salvarPedidoNovo(registro);
      toast.success(`${state.modo === "orcamento" ? "Orçamento" : "Pedido"} salvo no aparelho — Pendente de sincronização`);
      setEditor(null);
      if (online) avisarResultado(await sincronizarPendentes({ ids: [registro.id_local] }), { silencioso: true });
    } catch (e) {
      toast.error(`Não foi possível guardar no aparelho: ${(e as Error).message}`);
    } finally {
      setSalvandoLocal(false);
    }
  }

  function editorDeRevisao(p: PedidoLocal): EditorState {
    const pl = p.payload;
    return {
      modo: p.modo,
      chave: p.id_local,
      justificativa: pl.justificativa ?? "",
      revisao: { idLocal: p.id_local, diferencas: p.diferencas ?? [], escolhas: {}, solicitarAprovacao: Boolean(pl.solicitar_aprovacao) },
      pedido: {
        numero_interno: pl.numero_interno ?? "", cliente_id: pl.cliente_id, condicao_pagamento: pl.condicao_pagamento ?? "",
        tipo_pedido: pl.tipo_pedido ?? "", tipo_frete: pl.tipo_frete ?? "CIF", data_faturamento: pl.data_faturamento ?? "",
        data_entrega: pl.data_entrega ?? "", data_pedido_cliente: pl.data_pedido_cliente ?? "", local_frete: pl.local_frete ?? "", validade_orcamento: pl.validade_orcamento ?? "", etapa_orcamento: "", observacao: pl.observacao ?? "",
        observacao_interna: pl.observacao_interna ?? "",
      },
      itens: Object.fromEntries(pl.itens.map((i) => {
        const ex = p.exibicao.itens.find((x) => x.produto_id === i.produto_id);
        return [i.produto_id, { produto_id: i.produto_id, quantidade: String(i.quantidade), preco_unitario: String(i.preco_unitario), descricao: ex?.descricao ?? `Produto ${i.produto_id}`, codigo: ex?.codigo ?? null, data_entrega: i.data_entrega ?? "" }];
      })),
    };
  }

  // Revisão confirmada pelo Representante: novo payload com os preços de tabela atuais (mantém o original) e sincroniza.
  async function confirmarRevisao(state: EditorState, opcoes: OpcoesPedido | undefined) {
    const rev = state.revisao;
    if (!rev || !opcoes) return;
    setSalvandoLocal(true);
    try {
      const registro = await obterPedidoDaConta(rev.idLocal);
      if (!registro) { toast.error("Este pedido não está mais no aparelho."); setEditor(null); return; }
      const { dados, exibicao } = montarLocal(state, opcoes, { cliente: registro.exibicao.cliente, polo: registro.exibicao.polo, grupo: registro.exibicao.grupo });
      const payload: PayloadOffline = {
        ...registro.payload, ...dados,
        solicitar_aprovacao: rev.solicitarAprovacao, justificativa: state.justificativa,
      };
      await atualizarPedidoDaConta(rev.idLocal, { payload, exibicao, situacao: "PENDENTE", diferencas: null, atual: null, motivo: null, ultimo_erro: null });
      const r = await sincronizarPendentes({ ids: [rev.idLocal] });
      const depois = await obterPedidoDaConta(rev.idLocal);
      if (depois?.situacao === "SINCRONIZADO") {
        toast.success(`${registro.modo === "orcamento" ? "Orçamento" : "Pedido"} revisado e gravado no CRM${depois.numero ? ` — nº ${depois.numero}` : ""}.`);
        setEditor(null);
        atualizarListas(depois.pedido_id ?? undefined);
      } else if (depois?.situacao === "REVISAO") {
        toast.warning("O CRM ainda encontrou diferenças. Revise de novo.");
        setEditor(editorDeRevisao(depois));
      } else if (depois?.situacao === "BLOQUEADO") {
        toast.error(depois.motivo ?? "O pedido não pôde ser sincronizado.");
        setEditor(null);
      } else {
        toast.info(r?.ocupado ? "Revisão guardada; a sincronização em andamento vai enviá-la em seguida." : "Revisão guardada no aparelho; será sincronizada quando houver conexão.");
        setEditor(null);
      }
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSalvandoLocal(false);
    }
  }

  // Atalhos vindos da ficha do cliente: ?novo=pedido|orcamento&cliente=ID e ?ver=ID
  // Etapa 5: filtros vindos do Dashboard: ?status=&de=&ate=&grupo_id=&cliente_id=&vendedor_id=&tipo= (aplicados na
  // abertura; o servidor valida o escopo como em qualquer filtro da Carteira).
  useEffect(() => {
    const doUrl = filtrosDaUrl(busca);
    if (doUrl) {
      setBusca2(doUrl);
      setFiltro("todos");
    }
    const novo = String(busca?.novo ?? "");
    const ver = Number(busca?.ver ?? 0);
    if (novo === "pedido" || novo === "orcamento") setEditor(novoEditor(novo, Number(busca?.cliente) || null));
    else if (ver > 0) setViewId(ver);
    else if (!doUrl) return;
    navigate({ to: "/pedidos", search: {} as never, replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [busca?.novo, busca?.ver, busca?.cliente, busca?.status, busca?.de, busca?.ate, busca?.grupo_id, busca?.cliente_id, busca?.vendedor_id, busca?.tipo]);

  function editorDePedido(p: PedidoCompleto): EditorState {
    return {
      id: p.id,
      status: p.status,
      modo: p.pedido_orcamento ? "orcamento" : "pedido",
      chave: novaChave(),
      revalidacao: p.status === "RASCUNHO" ? p.revalidacao ?? null : null,
      justificativa: "",
      pedido: {
        numero_interno: p.numero_interno ?? "",
        cliente_id: p.cliente_id,
        condicao_pagamento: p.condicao_pagamento ?? "",
        tipo_pedido: p.tipo_pedido ?? "",
        tipo_frete: p.tipo_frete ?? "CIF",
        data_faturamento: (p.data_faturamento ?? "").slice(0, 10),
        data_entrega: (p.data_entrega ?? "").slice(0, 10),
        // pedido sem data do pedido do cliente (convertido, repetido) sugere a de hoje
        data_pedido_cliente: (p.data_pedido_cliente ?? "").slice(0, 10) || (p.pedido_orcamento ? "" : hojeLocal()),
        local_frete: p.local_frete ?? "",
        validade_orcamento: (p.validade_orcamento ?? "").slice(0, 10),
        etapa_orcamento: p.etapa_orcamento ?? "",
        observacao: p.observacao ?? p.observacoes ?? "",
        observacao_interna: p.observacao_interna ?? "",
        data_pedido: p.data_pedido,
      },
      itens: Object.fromEntries(p.itens.map((i) => [i.produto_id, {
        produto_id: i.produto_id,
        quantidade: String(i.quantidade),
        preco_unitario: String(i.preco_unitario),
        descricao: i.descricao,
        grupo: i.grupo,
        codigo: i.codigo,
        // igual à do cabeçalho = segue o cabeçalho
        data_entrega: i.data_entrega && i.data_entrega.slice(0, 10) !== (p.data_entrega ?? "").slice(0, 10) ? i.data_entrega.slice(0, 10) : "",
      }])),
    };
  }

  async function openEdit(pedidoId: number) {
    try {
      const p = await pedidosApi.obter(pedidoId);
      if (!p.pode_editar) {
        toast.error(["TXT_GERADO", "ENVIADO_SAP", "IMPORTADO"].includes(p.status) ? "Este pedido já foi enviado ao SAP e não pode mais ser editado." : "Este pedido não pode ser editado agora.");
        return;
      }
      setViewId(null);
      setEditor(editorDePedido(p));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const atualizarListas = (pedidoId?: number) => {
    qc.invalidateQueries({ queryKey: ["pedidos-all"] });
    qc.invalidateQueries({ queryKey: ["pedidos-filtros"] });
    qc.invalidateQueries({ queryKey: ["ficha"] });
    qc.invalidateQueries({ queryKey: ["aprovacoes"] });
    if (pedidoId) qc.invalidateQueries({ queryKey: ["pedido", pedidoId] });
  };

  const save = useMutation({
    mutationFn: async ({ state, acao, solicitar }: { state: EditorState; acao: Acao; solicitar?: boolean }) => {
      const itens = Object.values(state.itens)
        .filter((i) => parseNumero(i.quantidade) > 0)
        .map((i) => ({ produto_id: i.produto_id, quantidade: parseNumero(i.quantidade), preco_unitario: parseNumero(i.preco_unitario), ...(i.data_entrega ? { data_entrega: i.data_entrega } : {}) }));
      const body = JSON.stringify({
        ...state.pedido, acao, itens, chave_idempotencia: state.chave,
        solicitar_aprovacao: Boolean(solicitar), justificativa: state.justificativa,
      });
      const r = state.id
        ? await apiFetch<{ pedido: PedidoCompleto }>(`/api/pedidos/${state.id}`, { method: "PUT", body })
        : await apiFetch<{ pedido: PedidoCompleto; repetido?: boolean }>("/api/pedidos", { method: "POST", body });
      return { ...r, acao };
    },
    onSuccess: (result) => {
      const p = result.pedido;
      const st = getPedidoStatus(p.status).label;
      const tipo = p.pedido_orcamento ? "Orçamento" : "Pedido";
      toast.success("repetido" in result && result.repetido ? `${tipo} ${pedidoNumero(p)} já estava salvo` : `${tipo} ${pedidoNumero(p)} salvo — ${st}`);
      atualizarListas(p.id);
      setEditor(null);
      setViewId(p.id);
    },
    // Em caso de erro o formulário continua aberto, com os dados, para correção.
    onError: (e: ApiError, vars) => {
      if (e.codigo === "REQUER_APROVACAO" || e.codigo === "BLOQUEADO") {
        setEditor({ ...vars.state, retornoRegras: { codigo: e.codigo, mensagem: e.message, ocorrencias: (e.regras ?? []) as Ocorrencia[] } });
        toast.warning(e.codigo === "BLOQUEADO" ? "Pedido bloqueado por regra comercial. Veja o motivo." : "Este pedido precisa de aprovação do Comercial.");
        return;
      }
      toast.error(e.message);
    },
  });

  const enviarPendentes = useMutation({
    mutationFn: async () => {
      if (!window.confirm(`Enviar ao SAP os ${pendentes.length} pedido(s) aguardando envio?`)) return null;
      let ok = 0;
      const falhas: string[] = [];
      for (const p of pendentes) {
        try {
          await pedidosApi.enviar(p.id);
          ok += 1;
        } catch (e) {
          falhas.push(`${pedidoNumero(p)}: ${(e as Error).message}`);
        }
      }
      return { ok, falhas };
    },
    onSuccess: (r) => {
      if (!r) return;
      if (r.ok) toast.success(`${r.ok} pedido(s) enviado(s) ao SAP`);
      r.falhas.forEach((f) => toast.error(f, { duration: 10000 }));
      atualizarListas();
    },
  });

  return (
    <AppLayout title="Pedidos">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Carteira de pedidos</h1>
            <p className="text-sm text-muted-foreground">
              {data.pedidos.length} registro(s){filtrosAtivos ? " com os filtros aplicados" : ""}
              {lista0?.truncado ? " — mostrando os 1000 mais recentes; use os filtros para refinar" : ""}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {pendentes.length > 0 && (
              <button
                type="button"
                onClick={() => enviarPendentes.mutate()}
                disabled={enviarPendentes.isPending}
                className="px-4 py-2 rounded-md border border-slate-200 bg-white text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60 flex items-center gap-2"
              >
                <i className="ri-send-plane-line" /> Enviar ao SAP os aguardando envio ({pendentes.length})
              </button>
            )}
            <button type="button" onClick={() => abrirNovo("orcamento")} className="px-4 py-2 rounded-md border border-violet-200 bg-violet-50 text-sm font-medium text-violet-800 hover:bg-violet-100 flex items-center gap-2">
              <i className="ri-draft-line" /> Novo orçamento{online ? "" : " (offline)"}
            </button>
            <button type="button" onClick={() => abrirNovo("pedido")} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 flex items-center gap-2">
              <i className="ri-add-line" /> Novo pedido{online ? "" : " (offline)"}
            </button>
          </div>
        </div>

        <PedidosNoAparelho onRevisar={(p) => setEditor(editorDeRevisao(p))} onAbrir={(id) => setViewId(id)} />

        <section className="overflow-hidden rounded-2xl border border-slate-200 bg-card shadow-sm">
          <div className="space-y-4 border-b border-slate-200 p-4">
            <div className={`grid grid-cols-1 gap-3 sm:grid-cols-2 ${opcoesFiltro?.pode_filtrar_representante ? "lg:grid-cols-7" : "lg:grid-cols-6"}`}>
              <label className={rotuloCls}>De
                <input type="date" max="9999-12-31" value={busca2.de ?? ""} onChange={(e) => setFiltroServidor({ de: e.target.value })} className={filtroCls} />
              </label>
              <label className={rotuloCls}>Até
                <input type="date" max="9999-12-31" value={busca2.ate ?? ""} onChange={(e) => setFiltroServidor({ ate: e.target.value })} className={filtroCls} />
              </label>
              <label className={rotuloCls}>Tipo
                <select value={busca2.tipo ?? ""} onChange={(e) => setFiltroServidor({ tipo: e.target.value as FiltrosCarteira["tipo"] })} className={filtroCls}>
                  <option value="">Pedidos e orçamentos</option><option value="pedido">Só pedidos</option><option value="orcamento">Só orçamentos</option>
                </select>
              </label>
              <label className={rotuloCls}>Grupo
                <select value={busca2.grupo_id ?? ""} onChange={(e) => setFiltroServidor({ grupo_id: e.target.value, cliente_id: "" })} className={filtroCls}>
                  <option value="">Todos os grupos</option><option value="sem">Sem grupo</option>
                  {opcoesFiltro?.grupos.map((g) => <option key={g.id} value={String(g.id)}>{g.nome}</option>)}
                </select>
              </label>
              <label className={rotuloCls}>Cliente
                <select value={busca2.cliente_id ?? ""} onChange={(e) => setFiltroServidor({ cliente_id: e.target.value })} className={filtroCls}>
                  <option value="">Todos os clientes</option>
                  {clientesDoGrupo.map((c) => <option key={c.id} value={String(c.id)}>{c.razao_social ?? c.nome}{c.nome_fantasia && c.nome_fantasia !== c.razao_social ? ` — ${c.nome_fantasia}` : ""}</option>)}
                </select>
              </label>
              {opcoesFiltro?.pode_filtrar_representante ? (
                <label className={rotuloCls}>Representante
                  <select value={busca2.vendedor_id ?? ""} onChange={(e) => setFiltroServidor({ vendedor_id: e.target.value })} className={filtroCls}>
                    <option value="">Todos</option>
                    {opcoesFiltro.representantes.map((r) => <option key={r.id} value={String(r.id)}>{r.nome}</option>)}
                  </select>
                </label>
              ) : null}
              <label className={rotuloCls}>Busca rápida
                <span className="relative mt-1 block">
                  <i className="ri-search-line pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-sm text-slate-400" aria-hidden />
                  <input value={busca2.busca ?? ""} onChange={(e) => setFiltroServidor({ busca: e.target.value })} placeholder="Nº, SAP, cliente, CNPJ..." className={`${filtroCls} !mt-0 pl-8`} />
                </span>
              </label>
            </div>

          {busca2.status && (
            <div role="status" className="flex flex-wrap items-center gap-2 rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-xs text-sky-900">
              <i className="ri-filter-3-line" />
              Filtro do Dashboard — situação: <strong>{[...new Set(busca2.status.split(",").map((s) => getPedidoStatus(s).label))].join(", ")}</strong>
              <button type="button" onClick={() => setFiltroServidor({ status: undefined })} className="ml-auto rounded px-2 py-0.5 font-medium underline hover:bg-sky-100">
                Remover este filtro
              </button>
            </div>
          )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="flex flex-wrap items-center gap-2">
                {FILTROS.map((f) => (
                  <button key={f.chave} type="button" onClick={() => setFiltro(f.chave)}
                    className={`rounded-full px-3.5 py-1.5 text-xs transition-colors ${filtro === f.chave ? "bg-primary font-semibold text-white shadow-sm" : "bg-slate-100 font-medium text-slate-600 hover:bg-slate-200"}`}>
                    {f.label} ({contagem(f)})
                  </button>
                ))}
                {filtrosAtivos > 0 && (
                  <button type="button" onClick={() => setBusca2({})} className="rounded-full px-3 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800">
                    <i className="ri-filter-off-line mr-1" />Limpar filtros
                  </button>
                )}
              </div>
              <div className="flex items-center gap-3">
                <p className="hidden items-center gap-1.5 text-[11px] text-slate-400 xl:flex"><i className="ri-information-line text-sm" aria-hidden />Clique em uma linha para abrir a Árvore de Documentos SAP</p>
                <div className="hidden md:block"><BotaoColunasCarteira ctl={cols} /></div>
              </div>
            </div>
          </div>

          {/* Celular (abaixo de 768 px): um cartão por pedido; tocar abre as ações, que quebram linha (sem rolar para o lado). */}
          <div className="space-y-2 p-3 md:hidden">
            {semConexaoLista && !lista0 && <p className="rounded-lg border border-slate-200/80 bg-card/95 py-10 text-center text-sm text-muted-foreground"><i className="ri-wifi-off-line mr-1" />Sem conexão — exibindo só os pedidos do aparelho.</p>}
            {!semConexaoLista && isLoading && <p className="py-10 text-center text-sm text-muted-foreground">Carregando...</p>}
            {!semConexaoLista && erroLista && <p className="py-10 text-center text-sm text-rose-600">{(erroLista as Error).message}</p>}
            {!isLoading && !erroLista && lista.length === 0 && <p className="rounded-lg border border-slate-200/80 bg-card/95 py-10 text-center text-sm text-muted-foreground">Nenhum registro neste filtro.</p>}
            {lista.map((p) => {
              const st = getPedidoStatus(p.status);
              const status = String(p.status).toUpperCase();
              const incerto = p.envio_status === "INCERTO" || p.envio_status === "PREPARANDO";
              const aberto = linhaAberta === p.id;
              const local = [p.cliente_fantasia && p.cliente_fantasia !== p.cliente_nome ? p.cliente_fantasia : null, [p.cliente_cidade, p.cliente_uf].filter(Boolean).join("/") || null, p.grupo_nome ? `Grupo ${p.grupo_nome}` : null].filter(Boolean).join(" · ");
              return (
                <div key={p.id} className={`rounded-lg border shadow-sm transition-colors ${aberto ? "border-primary/50 bg-slate-50/70" : "border-slate-200/80 bg-card/95"}`}>
                  <button type="button" aria-expanded={aberto} onClick={() => setLinhaAberta(aberto ? null : p.id)} className="block w-full px-4 py-3 text-left text-sm">
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0">
                        <span className="font-semibold">{pedidoNumero(p)}</span>
                        {p.pedido_orcamento ? <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-700">Orçamento</span> : null}
                        {p.numero_sap && <span className="ml-2 text-xs text-muted-foreground">SAP {p.numero_sap}</span>}
                      </div>
                      <span className="shrink-0 text-right font-semibold">{fmtMoney(p.total)}<span className="block text-[11px] font-normal text-slate-500">{p.total_com_impostos != null ? `${fmtMoney(p.total_com_impostos)} c/ impostos` : "s/ impostos"}</span></span>
                    </div>
                    <div className="mt-1 break-words">{p.cliente_codigo_sap && <span className="text-slate-500">{p.cliente_codigo_sap} · </span>}{p.cliente_nome ?? clienteById(p.cliente_id)?.razao_social ?? "—"}</div>
                    {local && <div className="text-xs text-muted-foreground">{local}</div>}
                    <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                      {situacaoNaLista(p)}
                      {incerto && <span className="rounded-full bg-amber-100 px-2 py-0.5 text-amber-800">envio incerto</span>}
                      <span>{fmtDate(String(p.created_at ?? "").slice(0, 10))}</span>
                      <span>· {p.vendedor_nome ?? p.vendedor ?? "—"}</span>
                      <i className={`ml-auto text-base ${aberto ? "ri-arrow-up-s-line" : "ri-more-2-fill"}`} aria-hidden />
                    </div>
                    {status === "ERRO_SAP" && p.erro_mensagem && <div className="mt-1 text-xs text-rose-700">{p.erro_mensagem}</div>}
                    {p.situacao_sap && p.pct_entregue_sap != null && <div className="mt-3"><ProgressoSap p={p} /></div>}
                  </button>
                  {aberto && <div className="grid grid-cols-2 gap-2 border-t border-slate-100 px-4 py-3">{acoesDoPedido(p, true)}</div>}
                </div>
              );
            })}
          </div>

          <div className="hidden overflow-x-auto md:block">
            <table className="w-full border-collapse text-left text-sm">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50/80 text-[11px] font-bold uppercase tracking-wider text-slate-500">
                  <th className="whitespace-nowrap px-4 py-3.5">Nº / SAP</th>
                  {cols.colunas.map((c) => {
                    const w = cols.largura(c.chave);
                    return (
                      <th key={c.chave} title={c.dica} draggable
                        onDragStart={(e) => { setArrastoCol(c.chave); e.dataTransfer.effectAllowed = "move"; }}
                        onDragOver={(e) => { if (arrastoCol) { e.preventDefault(); if (arrastoCol !== c.chave) cols.mover(arrastoCol, c.chave); } }}
                        onDragEnd={() => setArrastoCol(null)}
                        style={w ? { width: w, minWidth: w, maxWidth: w } : undefined}
                        className={`relative cursor-grab select-none px-4 py-3.5 ${c.direita ? "text-right" : ""} ${arrastoCol === c.chave ? "bg-primary/10 text-primary" : ""} ${!w && c.chave === "cliente" ? "min-w-[240px]" : !w && c.chave === "progresso" ? "min-w-[190px]" : "whitespace-nowrap"}`}>
                        {c.rotulo}
                        <PuxadorLargura chave={c.chave} ctl={cols} />
                      </th>
                    );
                  })}
                  <th className="px-4 py-3.5 text-center">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {semConexaoLista && !lista0 && <tr><td colSpan={cols.colunas.length + 2} className="py-12 text-center text-muted-foreground"><i className="ri-wifi-off-line mr-1" />Sem conexão — exibindo só os pedidos do aparelho.</td></tr>}
                {!semConexaoLista && isLoading && <tr><td colSpan={cols.colunas.length + 2} className="py-12 text-center text-muted-foreground">Carregando...</td></tr>}
                {!semConexaoLista && erroLista && <tr><td colSpan={cols.colunas.length + 2} className="py-12 text-center text-rose-600">{(erroLista as Error).message}</td></tr>}
                {!isLoading && !erroLista && lista.length === 0 && <tr><td colSpan={cols.colunas.length + 2} className="py-12 text-center text-muted-foreground">Nenhum registro neste filtro.</td></tr>}
                {lista.map((p) => {
                  const status = String(p.status).toUpperCase();
                  const incerto = p.envio_status === "INCERTO" || p.envio_status === "PREPARANDO";
                  const temFluxo = !p.pedido_orcamento && NO_SAP.concat("CANCELADO").includes(status) && Boolean(p.numero_sap || p.situacao_sap);
                  const local = [p.cliente_fantasia && p.cliente_fantasia !== p.cliente_nome ? p.cliente_fantasia : null, [p.cliente_cidade, p.cliente_uf].filter(Boolean).join("/") || null, p.grupo_nome ? `Grupo ${p.grupo_nome}` : null].filter(Boolean).join(" • ");
                  return (
                    <tr key={p.id} onClick={() => setViewId(p.id)} className="cursor-pointer transition-colors hover:bg-slate-50/70">
                      <td className="px-4 py-4 align-middle">
                        <span className="block whitespace-nowrap font-bold text-slate-900">{pedidoNumero(p)}</span>
                        {p.pedido_orcamento ? <span className="mt-0.5 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-[11px] text-violet-700">Orçamento</span> : null}
                        {p.numero_sap && <span className="block whitespace-nowrap text-xs text-slate-500">SAP {p.numero_sap}</span>}
                      </td>
                      {cols.colunas.map((c) => {
                        const w = cols.largura(c.chave);
                        const cls = `px-4 py-4 align-middle ${w ? "overflow-hidden text-ellipsis" : ""}`;
                        const estilo = w ? { maxWidth: w } : undefined;
                        const texto = (v: React.ReactNode, extra = "") => <td key={c.chave} style={estilo} className={`${cls} whitespace-nowrap text-slate-600 ${c.direita ? "text-right" : ""} ${extra}`}>{v || "—"}</td>;
                        const data = (v: string | null | undefined) => texto(v ? fmtDate(String(v).slice(0, 10)) : "");
                        switch (c.chave) {
                          case "cliente": return (
                            <td key={c.chave} style={estilo} className={cls}>
                              <span className="block font-semibold text-slate-800">{p.cliente_codigo_sap && <span className="font-medium text-slate-500">{p.cliente_codigo_sap} · </span>}{p.cliente_nome ?? clienteById(p.cliente_id)?.razao_social ?? "—"}</span>
                              {local && <span className="block text-xs text-slate-500">{local}</span>}
                            </td>
                          );
                          case "representante": return <td key={c.chave} style={estilo} className={`${cls} text-slate-600`}>{p.vendedor_nome ?? p.vendedor ?? "—"}</td>;
                          case "data": return data(p.created_at);
                          case "status": return (
                            <td key={c.chave} style={estilo} className={cls}>
                              {situacaoNaLista(p)}
                              {incerto && <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800" title="Envio aguardando conferência do administrador">envio incerto</span>}
                              {status === "ERRO_SAP" && p.erro_mensagem && <span className="mt-1 block max-w-xs truncate text-xs text-rose-700" title={p.erro_mensagem}>{p.erro_mensagem}</span>}
                            </td>
                          );
                          case "progresso": return <td key={c.chave} style={estilo} className={cls}><ProgressoSap p={p} /></td>;
                          case "valor": return texto(fmtMoney(p.total), "font-bold text-slate-900");
                          case "valor_impostos": return (
                            <td key={c.chave} style={estilo} className={`${cls} whitespace-nowrap text-right`} title="Estimativa do portal; o valor final é o da NF-e do SAP">
                              {p.total_com_impostos != null
                                ? <><span className="block font-bold text-slate-900">{fmtMoney(p.total_com_impostos)}</span><span className="block text-[10px] font-normal text-slate-400">estimado</span></>
                                : <span className="text-xs text-slate-400" title="Sem alíquota de CBS/IBS cadastrada para a data de faturamento">—</span>}
                            </td>
                          );
                          case "tipo_pedido": return texto(p.tipo_pedido);
                          case "data_entrega": return data(p.data_entrega);
                          case "id_portal": return texto(p.referencia_sap, "font-mono text-xs");
                          case "ordem_sap": return texto(p.numero_sap);
                          case "condicao": return texto(p.condicao_pagamento);
                          case "frete": return texto([p.tipo_frete, p.local_frete].filter(Boolean).join(" · "));
                          case "tabela": return texto(p.tabela_preco);
                          case "data_faturamento": return data(p.data_faturamento);
                          case "data_pedido_cliente": return data(p.data_pedido_cliente);
                          case "grupo": return texto(p.grupo_nome);
                          case "cidade": return texto([p.cliente_cidade, p.cliente_uf].filter(Boolean).join("/"));
                          case "valor_faturado": return texto(p.valor_faturado_sap != null && Number(p.valor_faturado_sap) > 0 ? fmtMoney(Number(p.valor_faturado_sap)) : "");
                          case "validade": return data(p.pedido_orcamento ? p.validade_orcamento : null);
                          case "enviado_em": return texto(p.enviado_sap_em ? dataHoraBr(p.enviado_sap_em) : "");
                          case "versao": return texto(p.versao ? `v${p.versao}` : "");
                          default: return <td key={c.chave} />;
                        }
                      })}
                      <td className="px-4 py-4 align-middle">
                        <div className="flex items-center justify-center gap-1">
                          <button type="button" onClick={(e) => { e.stopPropagation(); setViewId(p.id); }} title={temFluxo ? "Abrir o fluxo de documentos" : "Abrir"}
                            className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-200">
                            <i className="ri-eye-line" aria-hidden />{temFluxo ? "Fluxo" : "Abrir"}
                          </button>
                          <button type="button" aria-label={`Mais ações de ${pedidoNumero(p)}`} aria-haspopup="menu"
                            onClick={(e) => { e.stopPropagation(); const r = e.currentTarget.getBoundingClientRect(); setMenu(menu?.p.id === p.id ? null : { p, x: r.right, y: r.bottom }); }}
                            className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800">
                            <i className="ri-more-2-fill" aria-hidden />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>

        {menu && (() => {
          const p = menu.p;
          const status = String(p.status).toUpperCase();
          const incerto = p.envio_status === "INCERTO" || p.envio_status === "PREPARANDO";
          const fechar = () => setMenu(null);
          const item = (icone: string, texto: string, acao: () => void, perigo = false) => (
            <button type="button" role="menuitem" onClick={() => { fechar(); acao(); }}
              className={`flex w-full items-center gap-2 px-3 py-2 text-left text-xs font-medium ${perigo ? "text-rose-700 hover:bg-rose-50" : "text-slate-700 hover:bg-slate-50"}`}>
              <i className={`${icone} text-sm`} aria-hidden />{texto}
            </button>
          );
          const baixo = menu.y + 180 < window.innerHeight;
          return (
            <>
              <button type="button" aria-label="Fechar menu de ações" className="fixed inset-0 z-40 cursor-default" onClick={fechar} />
              <div role="menu" className="fixed z-50 w-44 overflow-hidden rounded-xl border border-slate-200 bg-white py-1 shadow-lg"
                style={{ left: Math.max(8, menu.x - 176), ...(baixo ? { top: menu.y + 4 } : { bottom: window.innerHeight - menu.y + 40 }) }}>
                {item("ri-file-pdf-2-line", "Baixar PDF", () => pedidosApi.pdf(p.id).catch((e: Error) => toast.error(e.message)))}
                {!["RASCUNHO", "CANCELADO"].includes(status) && item("ri-mail-send-line", "Enviar por e-mail", () => setEmailId(p.id))}
                {EDITAVEIS.includes(status) && !incerto && item("ri-edit-line", "Editar", () => openEdit(p.id))}
                {EXCLUIVEIS.includes(status) && !incerto && item("ri-delete-bin-line", "Excluir", () => setExcluindo(p), true)}
              </div>
            </>
          );
        })()}
      </div>

      {viewId != null && (
        <PedidoViewer
          pedidoId={viewId}
          isAdmin={isAdmin}
          onClose={() => setViewId(null)}
          onEmail={() => setEmailId(viewId)}
          onEdit={() => openEdit(viewId)}
          onAbrir={(id) => setViewId(id)}
          onEditarNovo={(p) => { setViewId(null); setEditor(editorDePedido(p)); }}
          atualizar={atualizarListas}
        />
      )}

      {excluindo && (
        <MiniModal titulo={`Excluir ${excluindo.pedido_orcamento ? "o orçamento" : "o pedido"} ${pedidoNumero(excluindo)}?`} perigo rotuloConfirmar="Excluir"
          onClose={() => setExcluindo(null)} desabilitado={excluir.isPending} onConfirmar={() => excluir.mutate(excluindo.id)}>
          <p className="text-sm text-muted-foreground">
            {excluindo.cliente_nome ?? "—"} · {fmtMoney(excluindo.total)}. {excluindo.pedido_orcamento ? "O orçamento" : "O pedido"} e os itens são apagados e não dá para desfazer.
          </p>
        </MiniModal>
      )}

      {emailId != null && <EmailDocumentoModal pedidoId={emailId} onClose={() => setEmailId(null)} atualizar={atualizarListas} />}

      {editor && (
        <PedidoEditor
          state={editor}
          setState={setEditor}
          pacote={editor.offline ? guardado?.pacote ?? null : null}
          pacoteBaixadoEm={guardado?.baixado_em ?? null}
          grupos={editor.offline ? guardado?.pacote.grupos ?? [] : opcoesFiltro?.grupos ?? []}
          clientes={editor.offline ? (guardado?.pacote.clientes ?? []) : null}
          onSave={(state, acao, solicitar, opcoes) => {
            if (state.revisao) void confirmarRevisao(state, opcoes);
            else if (state.offline) { if (guardado) void salvarNoAparelho(state, guardado.pacote); }
            else save.mutate({ state, acao, solicitar });
          }}
          saving={save.isPending || salvandoLocal}
          onCancelado={(id) => { setEditor(null); atualizarListas(id); }}
        />
      )}
    </AppLayout>
  );
}

const telaLarga = () => typeof window !== "undefined" && window.matchMedia("(min-width: 1024px)").matches;

// rotulo: botão com texto (ações abertas pelo toque na linha, telas menores); sem rotulo: só o ícone (coluna Ações).
function ActionButton({ title, icon, onClick, disabled = false, danger = false, rotulo = false, texto }: {
  title: string; icon: string; onClick: () => void; disabled?: boolean; danger?: boolean; rotulo?: boolean; texto?: string;
}) {
  return (
    <button
      type="button"
      title={title}
      aria-label={title}
      disabled={disabled}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      className={`${rotulo ? "flex h-10 items-center justify-center gap-1.5 px-3 text-sm" : "h-9 w-9"} rounded-md border border-slate-200 bg-white/80 shadow-sm transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
        danger ? "text-rose-500 hover:bg-rose-50 hover:text-rose-700" : "text-slate-500 hover:bg-slate-50 hover:text-slate-800"
      }`}
    >
      <i className={icon} />{rotulo && <span>{texto ?? title}</span>}
    </button>
  );
}

// ─── Envio por e-mail (Etapa 3) ──────────────────────────────────────────────

// Escolha dos destinatários → confirmação mostrando para quem vai → envio. O PDF é gerado no servidor a partir dos
// dados gravados e o resultado (enviado ou falha) fica registrado no documento.
function EmailDocumentoModal({ pedidoId, onClose, atualizar }: { pedidoId: number; onClose: () => void; atualizar: (id?: number) => void }) {
  const { data: p, error, refetch } = useQuery({ queryKey: ["pedido", pedidoId], queryFn: () => pedidosApi.obter(pedidoId) });
  const [marcados, setMarcados] = useState<string[] | null>(null);
  const [outros, setOutros] = useState("");
  const [copia, setCopia] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [etapa, setEtapa] = useState<"escolher" | "confirmar" | "resultado">("escolher");
  const [resultado, setResultado] = useState<EmailDocumento | null>(null);
  const chave = useRef(novaChave());
  const sugeridos = p?.emails_cliente ?? [];
  const selecionados = marcados ?? sugeridos.slice(0, 1).map((s) => s.email);
  const extras = outros.split(/[\s,;]+/).map((e) => e.trim().toLowerCase()).filter(Boolean);
  const invalidos = extras.filter((e) => !/^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(e));
  const destinos = [...new Set([...selecionados, ...extras])];
  const orc = Boolean(p?.pedido_orcamento);
  const nomeDoc = p ? `${orc ? "Orçamento" : "Pedido"} ${pedidoNumero(p)}` : "Documento";

  const enviar = useMutation({
    mutationFn: () => pedidosApi.enviarEmail(pedidoId, { destinatarios: destinos, mensagem: mensagem.trim() || undefined, copia_para_mim: copia, chave_idempotencia: chave.current }),
    onSuccess: (r) => {
      setResultado(r.envio);
      setEtapa("resultado");
      if (r.envio.situacao === "FALHA") chave.current = novaChave(); // nova tentativa = novo envio
      atualizar(pedidoId);
      refetch();
    },
    onError: (e: Error) => { toast.error(e.message, { duration: 10000 }); setEtapa("escolher"); },
  });

  const alternar = (email: string) => setMarcados(selecionados.includes(email) ? selecionados.filter((x) => x !== email) : [...selecionados, email]);
  const podeAvancar = Boolean(p) && destinos.length + (copia ? 1 : 0) > 0 && !invalidos.length && destinos.length <= 10;

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label={`Enviar ${nomeDoc} por e-mail`}>
      <div className="w-full max-w-lg rounded-lg bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <div>
            <h3 className="font-semibold">Enviar por e-mail</h3>
            <p className="text-xs text-muted-foreground">{nomeDoc}{p ? ` · ${p.cliente?.razao_social ?? p.cliente_nome ?? ""}` : ""} · PDF em anexo</p>
          </div>
          <button type="button" aria-label="Fechar" onClick={onClose} className="h-9 w-9 rounded-md text-slate-500 hover:bg-slate-100"><i className="ri-close-line text-xl" /></button>
        </div>
        <div className="space-y-4 p-5 text-sm">
          {!p && <p className="text-muted-foreground">{error ? (error as Error).message : "Carregando..."}</p>}
          {p && p.pode_enviar_email === false && <p className="text-rose-700">Rascunhos e documentos cancelados não são enviados por e-mail.</p>}
          {p && p.pode_enviar_email !== false && etapa === "escolher" && (
            <>
              <fieldset>
                <legend className="font-medium">E-mails do cadastro do cliente</legend>
                {sugeridos.length === 0 && <p className="mt-1 text-xs text-amber-800">O cliente não tem e-mail no cadastro. Informe o destinatário abaixo.</p>}
                <div className="mt-1 space-y-1">
                  {sugeridos.map((s) => (
                    <label key={s.email} className="flex items-center gap-2">
                      <input type="checkbox" checked={selecionados.includes(s.email)} onChange={() => alternar(s.email)} />
                      <span className="break-all">{s.email}</span><span className="text-xs text-muted-foreground">({s.origem})</span>
                    </label>
                  ))}
                </div>
              </fieldset>
              <label className="block"><span className="font-medium">Outros destinatários</span>
                <input value={outros} onChange={(e) => setOutros(e.target.value)} placeholder="email@cliente.com.br, outro@cliente.com.br" className="mt-1 w-full rounded-md border border-slate-200 px-3 py-2" />
                {invalidos.length > 0 && <span className="mt-1 block text-xs text-rose-700">E-mail inválido: {invalidos.join(", ")}</span>}
              </label>
              <label className="flex items-center gap-2"><input type="checkbox" checked={copia} onChange={(e) => setCopia(e.target.checked)} />Enviar uma cópia para mim</label>
              <label className="block"><span className="font-medium">Mensagem (opcional)</span>
                <textarea rows={3} maxLength={2000} value={mensagem} onChange={(e) => setMensagem(e.target.value)} className="mt-1 w-full rounded-md border border-slate-200 px-3 py-2" placeholder="Segue o documento para conferência." />
              </label>
            </>
          )}
          {p && etapa === "confirmar" && (
            <div className="space-y-2 rounded-md border border-amber-200 bg-amber-50 p-3">
              <p className="font-semibold">Confirme o envio</p>
              <p>O {orc ? "orçamento" : "pedido"} <b>{pedidoNumero(p)}</b> (total {fmtMoney(p.total)}) será enviado com o PDF dos dados gravados para:</p>
              <ul className="list-disc pl-5">
                {destinos.map((d) => <li key={d} className="break-all">{d}</li>)}
                {copia && <li>você (cópia para o seu e-mail)</li>}
              </ul>
            </div>
          )}
          {etapa === "resultado" && resultado && (
            <div className={`rounded-md border p-3 ${resultado.situacao === "ENVIADO" ? "border-emerald-200 bg-emerald-50 text-emerald-900" : resultado.situacao === "ENVIANDO" ? "border-amber-200 bg-amber-50 text-amber-900" : "border-rose-200 bg-rose-50 text-rose-900"}`} role={resultado.situacao === "FALHA" ? "alert" : "status"}>
              <p className="font-semibold">{resultado.situacao === "ENVIADO" ? "E-mail enviado." : resultado.situacao === "ENVIANDO" ? "Este envio ainda está em andamento. Confira o resultado em “Envios por e-mail” no documento." : "O envio falhou."}</p>
              <p className="mt-1 break-all text-xs">Para: {resultado.destinatarios.join(", ")}</p>
              {resultado.erro && <p className="mt-1 text-xs">Motivo: {resultado.erro}</p>}
              <p className="mt-1 text-xs">O resultado ficou registrado no documento, em “Envios por e-mail”.</p>
            </div>
          )}
        </div>
        <div className="flex justify-end gap-2 border-t border-slate-100 px-5 py-3">
          {etapa === "escolher" && <>
            <button type="button" onClick={onClose} className="rounded-md border border-slate-200 px-4 py-2 text-sm">Cancelar</button>
            <button type="button" disabled={!podeAvancar || p?.pode_enviar_email === false} onClick={() => setEtapa("confirmar")} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">Revisar envio</button>
          </>}
          {etapa === "confirmar" && <>
            <button type="button" disabled={enviar.isPending} onClick={() => setEtapa("escolher")} className="rounded-md border border-slate-200 px-4 py-2 text-sm">Voltar</button>
            <button type="button" disabled={enviar.isPending} onClick={() => enviar.mutate()} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50">{enviar.isPending ? "Enviando..." : "Enviar agora"}</button>
          </>}
          {etapa === "resultado" && <>
            {resultado?.situacao === "FALHA" && <button type="button" onClick={() => setEtapa("escolher")} className="rounded-md border border-slate-200 px-4 py-2 text-sm">Tentar de novo</button>}
            <button type="button" onClick={onClose} className="rounded-md bg-primary px-4 py-2 text-sm font-medium text-white">Fechar</button>
          </>}
        </div>
      </div>
    </div>
  );
}

// ─── Visualização ──────────────────────────────────────────────────────────

function PedidoViewer({ pedidoId, isAdmin, onClose, onEmail, onEdit, onAbrir, onEditarNovo, atualizar }: {
  pedidoId: number;
  isAdmin: boolean;
  onClose: () => void;
  onEmail: () => void;
  onEdit: () => void;
  onAbrir: (id: number) => void;
  onEditarNovo: (p: PedidoCompleto) => void;
  atualizar: (id?: number) => void;
}) {
  const { data: pedido, isLoading, error, refetch } = useQuery({
    queryKey: ["pedido", pedidoId],
    queryFn: () => pedidosApi.obter(pedidoId),
    retry: (n, e) => ((e as ApiError).status ?? 500) >= 500 && n < 2,
    // Aberto e ainda andando no SAP (envio, criação, liberação, entrega): atualiza a cada 30 s.
    refetchInterval: (q) => {
      const d = q.state.data;
      return d && (["TXT_GERADO", "ENVIADO_SAP"].includes(d.status) || (d.status === "IMPORTADO" && d.situacao_sap !== "FATURADO")) ? 30_000 : false;
    },
  });
  const [motivo, setMotivo] = useState<{ tipo: "cancelar"; texto: string } | null>(null);
  const [justificativa, setJustificativa] = useState<string | null>(null);
  const [aba, setAba] = useState<"fluxo" | "itens" | "historico" | null>(null);
  const chaveRepetir = useRef(novaChave());

  const acao = useMutation({
    mutationFn: async (fn: () => Promise<{ pedido: PedidoCompleto } | void>) => fn(),
    onSuccess: () => { atualizar(pedidoId); refetch(); },
    onError: (e: Error) => { toast.error(e.message, { duration: 10000 }); atualizar(pedidoId); refetch(); },
  });

  if (isLoading || !pedido) {
    return (
      <Drawer titulo={`Pedido`} onClose={onClose}>
        <p className="p-6 text-sm text-muted-foreground">{error ? (error as Error).message : "Carregando..."}</p>
      </Drawer>
    );
  }

  const p = pedido;
  const status = situacaoDoPedido(p);
  const orc = Boolean(p.pedido_orcamento);
  const ocorrencias = p.regras_resultado?.ocorrencias ?? [];
  const ultimoEnvio = p.envios[0];
  const dados: [string, React.ReactNode][] = [
    [orc ? "Orçamento" : "Pedido", `${pedidoNumero(p)}`],
    ["Cliente", <Link key="c" to={`/cliente/${p.cliente_id}`} search={{ pedido: p.id } as never} className="text-primary-700 underline">{p.cliente?.razao_social ?? p.cliente_nome ?? "—"}</Link>],
    ["Cliente / Grupo", `${p.cliente?.nome_fantasia || p.cliente?.razao_social || "—"}${[p.cliente?.cidade, p.cliente?.uf].filter(Boolean).length ? ` (${[p.cliente?.cidade, p.cliente?.uf].filter(Boolean).join("/")})` : ""} · ${p.cliente?.grupo_nome ? `Grupo ${p.cliente.grupo_nome}` : "sem grupo"}`],
    ["Situação no CRM", status.label],
    ["Número SAP", p.numero_sap ?? "—"],
    ...(p.referencia_sap ? [["ID portal", p.referencia_sap] as [string, React.ReactNode]] : []),
    ...(p.data_pedido_cliente ? [["Data do pedido do cliente", fmtDate(p.data_pedido_cliente)] as [string, React.ReactNode]] : []),
    ["Condição de pagamento", p.condicao_pagamento ?? "—"],
    ["Faturamento / Entrega", `${fmtDate(p.data_faturamento)} / ${fmtDate(p.data_entrega)}`],
    ["Representante", p.representante ? `${p.representante.nome}${p.representante.codigo ? ` (${p.representante.codigo})` : ""}` : p.vendedor ?? "—"],
    ["Tabela de preço", p.tabela_preco ?? "—"],
    ["Tipo / Frete", `${p.tipo_pedido ?? "—"} / ${p.tipo_frete ?? "—"}${p.local_frete ? ` (${p.local_frete})` : ""}`],
    ["Versão", String(p.versao ?? 1)],
  ];
  if (orc) dados.push(["Validade", fmtDate(p.validade_orcamento)]);
  if (p.orcamento_origem) dados.push(["Origem", <button key="o" type="button" className="text-primary-700 underline" onClick={() => onAbrir(p.orcamento_origem!.id)}>Orçamento #{p.orcamento_origem.numero_interno ?? p.orcamento_origem.id}</button>]);
  if (p.pedido_convertido_id) dados.push(["Pedido gerado", <button key="g" type="button" className="text-primary-700 underline" onClick={() => onAbrir(p.pedido_convertido_id!)}>Abrir pedido</button>]);
  // Faixa "Dados do pedido" (aba Itens e Impostos): só o que o cabeçalho não mostra.
  const noCabecalho = ["Cliente", orc ? "Orçamento" : "Pedido", "Situação no CRM", "Número SAP", "Representante", "Condição de pagamento", "Faturamento / Entrega"];
  const dadosFaixa: [string, React.ReactNode][] = [
    ["Faturamento", fmtDate(p.data_faturamento)],
    ...dados.filter(([l]) => !noCabecalho.includes(l)).map(([l, v]): [string, React.ReactNode] => [l === "Data do pedido do cliente" ? "Pedido do cliente" : l === "Tabela de preço" ? "Tabela" : l, v]),
  ];
  const observacao = p.observacao ?? p.observacoes;
  const aprovacaoPendente = p.aprovacoes.find((a) => a.status === "PENDENTE");
  const precisaAprovacao = p.regras_resultado?.situacao === "REQUER_APROVACAO";
  // Abas do visualizador (layout aprovado no modelo HTML): o fluxo de documentos só existe depois do envio ao SAP.
  const temFluxo = !orc && ["TXT_GERADO", "ENVIADO_SAP", "IMPORTADO", "CANCELADO"].includes(p.status);
  const abaAtual = aba === "fluxo" && !temFluxo ? "itens" : aba ?? (temFluxo ? "fluxo" : "itens");
  const abas: ["fluxo" | "itens" | "historico", string, string][] = [
    ...(temFluxo ? [["fluxo", "ri-git-branch-line", "Fluxo de Documentos (Árvore)"] as ["fluxo", string, string]] : []),
    ["itens", "ri-box-3-line", "Itens e Impostos"],
    ["historico", "ri-history-line", "Histórico & Observações"],
  ];
  const sap = p.acompanhamento_sap;
  const comSap = Boolean(sap && Object.keys(sap.itens).length > 0);
  const representante = p.representante ? `${p.representante.nome}${p.representante.codigo ? ` (${p.representante.codigo})` : ""}` : p.vendedor;
  const unidades = p.itens.reduce((t, it) => t + Number(it.quantidade || 0), 0);

  const cabecalho = (
    <>
      <div className="flex shrink-0 items-start justify-between gap-4 border-b border-slate-200 bg-white px-5 py-4">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2.5">
              <h2 className="text-xl font-extrabold tracking-tight text-slate-900">{orc ? "Orçamento" : "Pedido"} {pedidoNumero(p)}</h2>
              <span className={`inline-flex items-center gap-1.5 rounded-full border border-black/5 px-2.5 py-0.5 text-xs font-semibold ${status.color}`}>{"icone" in status && <i className={status.icone} aria-hidden />}{status.label}</span>
            </div>
            <div className="text-right">
              <p className="text-[10px] font-semibold uppercase leading-none tracking-wide text-slate-400">Total do {orc ? "orçamento" : "pedido"}</p>
              <p className="mt-0.5 text-xl font-extrabold text-slate-900">{fmtMoney(p.total)}</p>
            </div>
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <Link to={`/cliente/${p.cliente_id}`} search={{ pedido: p.id } as never} className="font-medium text-slate-700 hover:underline">{p.cliente?.razao_social ?? p.cliente_nome ?? "—"}</Link>
            {p.numero_sap && <><span>·</span><span>Ordem SAP <strong className="font-semibold text-slate-700">{p.numero_sap}</strong></span></>}
            {representante && <><span>·</span><span className="font-medium text-slate-600">{representante}</span></>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
            <span className="inline-flex items-center gap-1 font-medium text-slate-700"><i className="ri-calendar-line text-primary" aria-hidden />Entrega desejada <strong className="text-slate-900">{fmtDate(p.data_entrega)}</strong></span>
            {p.condicao_pagamento && <><span>·</span><span>{p.condicao_pagamento}</span></>}
            <span>·</span><span>{p.itens.length} {p.itens.length === 1 ? "item" : "itens"}, {unidades.toLocaleString("pt-BR")} un.</span>
          </div>
        </div>
        <button type="button" aria-label="Fechar" onClick={onClose} className="shrink-0 rounded-xl p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-700"><i className="ri-close-line text-xl" /></button>
      </div>

      <div className="shrink-0 space-y-3 border-b border-slate-200 bg-slate-50/80 px-5 py-3.5">
        <ResumoSap a={sap} />
        <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
          <div className="flex flex-wrap items-center gap-2">
          <BotaoMini icone="ri-file-pdf-2-line" onClick={() => pedidosApi.pdf(p.id).catch((e: Error) => toast.error(e.message))}>PDF</BotaoMini>
          {p.pode_enviar_email !== false && <BotaoMini icone="ri-mail-send-line" onClick={onEmail}>E-mail</BotaoMini>}
          {p.pode_cancelar && !orc && <BotaoMini icone="ri-close-circle-line" onClick={() => setMotivo({ tipo: "cancelar", texto: "" })}>Cancelar pedido</BotaoMini>}
          {orc && p.status === "ORCAMENTO" && <BotaoMini icone="ri-thumb-down-line" onClick={() => setMotivo({ tipo: "cancelar", texto: "" })}>Marcar como perdido</BotaoMini>}
          {!orc && ["PENDENTE_TXT", "TXT_GERADO", "ENVIADO_SAP", "IMPORTADO", "ERRO_SAP", "AGUARDANDO_APROVACAO"].includes(p.status) && (
            <BotaoMini icone="ri-repeat-line" disabled={acao.isPending} onClick={() => acao.mutate(async () => {
              const r = await pedidosApi.repetir(p.id, chaveRepetir.current);
              toast.success(r.repetido ? "Rascunho já criado antes; abrindo." : "Novo rascunho criado. Revise e confirme.");
              onEditarNovo(r.pedido);
            })}>Repetir Pedido</BotaoMini>
          )}
          {p.pode_editar && <BotaoMini icone="ri-edit-line" onClick={onEdit}>{p.status === "RASCUNHO" ? "Revisar e confirmar" : "Editar"}</BotaoMini>}
          {p.pode_converter && (
            <BotaoMini primario icone="ri-arrow-right-circle-line" disabled={acao.isPending} onClick={() => acao.mutate(async () => {
              const r = await pedidosApi.converter(p.id);
              toast.success(r.repetido ? "Este orçamento já tinha sido convertido; abrindo o pedido." : "Pedido criado como rascunho. Revise as mudanças e confirme.");
              onEditarNovo(r.pedido);
            })}>Converter em pedido</BotaoMini>
          )}
          {p.pode_solicitar_aprovacao && precisaAprovacao && (
            <BotaoMini icone="ri-shield-user-line" onClick={() => setJustificativa("")}>Solicitar aprovação</BotaoMini>
          )}
          {p.pode_enviar && (
            <BotaoMini primario icone="ri-send-plane-line" disabled={acao.isPending} onClick={() => acao.mutate(async () => {
              const r = await pedidosApi.enviar(p.id);
              toast.success(`Enviado ao SAP (${r.fileName}). A confirmação chega pelo retorno automático.`);
            })}>{acao.isPending ? "Enviando..." : p.status === "ERRO_SAP" ? "Reenviar ao SAP" : "Enviar ao SAP"}</BotaoMini>
          )}
          </div>
          <span className="flex items-center gap-1 text-[11px] font-medium text-slate-500"><i className="ri-time-line text-slate-400" aria-hidden />Criado em {fmtDate(p.created_at)}</span>
        </div>
      </div>

      <div role="tablist" aria-label="Seções do pedido" className="flex shrink-0 items-center gap-6 overflow-x-auto overflow-y-hidden border-b border-slate-200 bg-white px-5">
        {abas.map(([k, icone, texto]) => (
          <button key={k} type="button" role="tab" aria-selected={abaAtual === k} onClick={() => setAba(k)}
            className={`flex shrink-0 items-center gap-1.5 whitespace-nowrap border-b-2 py-3 text-xs ${abaAtual === k ? "border-primary font-bold text-primary-700" : "border-transparent font-semibold text-slate-500 hover:text-slate-800"}`}>
            <i className={icone} aria-hidden />{texto}
          </button>
        ))}
      </div>
    </>
  );

  return (
    <Drawer titulo={`${orc ? "Orçamento" : "Pedido"} ${pedidoNumero(p)}`} cabecalho={cabecalho} onClose={onClose}>
      <div className="space-y-4 p-5">
    {p.status === "ERRO_SAP" && (
      <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
        <p className="font-semibold"><i className="ri-error-warning-line mr-1" />O SAP recusou este pedido</p>
        <p className="mt-1">{p.erro_mensagem ?? "Motivo não informado pelo SAP."}</p>
        <p className="mt-1 text-xs">Corrija o pedido (Editar) e envie de novo. O histórico das tentativas fica guardado.</p>
        {p.erro_detalhe && (
          <details className="mt-2 text-xs"><summary className="cursor-pointer">Detalhe técnico</summary><pre className="mt-1 whitespace-pre-wrap break-all font-mono">{p.erro_detalhe}</pre></details>
        )}
      </div>
    )}
    {p.status === "IMPORTADO" && p.acompanhamento_sap && <AlertaAnaliseSap a={p.acompanhamento_sap} />}
    {["TXT_GERADO", "ENVIADO_SAP"].includes(p.status) && (
      <div className="rounded-md border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-900">
        <i className="ri-time-line mr-1" />{p.situacao_sap === "RECEBIDO"
          ? "Recebido pelo SAP. Aguardando a criação do pedido (o retorno é lido automaticamente)."
          : `Enviado ao SAP ${ultimoEnvio ? `em ${dataHoraBr(ultimoEnvio.criado_em)}` : ""}. Aguardando o SAP pegar o arquivo (lido automaticamente).`}
      </div>
    )}
    {ultimoEnvio && ["INCERTO", "PREPARANDO"].includes(ultimoEnvio.status) && (
      <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <p className="font-semibold"><i className="ri-question-line mr-1" />Envio com resultado incerto</p>
        <p className="mt-1">Não dá para saber se o SAP recebeu a tentativa {ultimoEnvio.tentativa}. O pedido não será reenviado até o administrador conferir no SAP.</p>
        {p.pode_conferir_envio && (
          <div className="mt-2 flex flex-wrap gap-2">
            <Botao icone="ri-check-line" onClick={() => { const obs = window.prompt("Observação da conferência (opcional):") ?? ""; acao.mutate(() => pedidosApi.conferirEnvio(p.id, "RECEBIDO", obs)); }}>SAP recebeu</Botao>
            <Botao icone="ri-close-line" onClick={() => { const obs = window.prompt("Observação da conferência (opcional):") ?? ""; acao.mutate(() => pedidosApi.conferirEnvio(p.id, "NAO_RECEBIDO", obs)); }}>SAP não recebeu (liberar reenvio)</Botao>
          </div>
        )}
      </div>
    )}
    {p.status === "AGUARDANDO_APROVACAO" && aprovacaoPendente && (
      <div className="rounded-md border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
        <i className="ri-shield-user-line mr-1" />Aguardando aprovação do Comercial desde {dataHoraBr(aprovacaoPendente.solicitado_em)} (pedido por {aprovacaoPendente.solicitado_por_nome}).
      </div>
    )}
    {p.status === "REPROVADO" && p.aprovacoes[0]?.status === "REPROVADO" && (
      <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-900">
        <p className="font-semibold">Reprovado por {p.aprovacoes[0].decidido_por_nome} em {dataHoraBr(p.aprovacoes[0].decidido_em)}</p>
        <p className="mt-1">Motivo: {p.aprovacoes[0].motivo}</p>
        <p className="mt-1 text-xs">Corrija o pedido ou solicite nova aprovação com justificativa.</p>
      </div>
    )}
    {p.revalidacao && p.status === "RASCUNHO" && <RevalidacaoPainel revalidacao={p.revalidacao} />}

        {abaAtual === "fluxo" && <FluxoDocumentosSap p={p} />}

        {abaAtual === "itens" && (
          <>
            <div className="overflow-x-auto rounded-xl border border-slate-200">
              <table className="w-full min-w-[560px] border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 font-semibold text-slate-500">
                    <th className="px-3 py-2.5">Item / Produto</th>
                    <th className="px-3 py-2.5 text-center">Pedida</th>
                    {comSap && <><th className="px-3 py-2.5 text-center">Entregue</th><th className="px-3 py-2.5 text-center">Faturada</th></>}
                    <th className="px-3 py-2.5 text-right">{comSap ? "Preço SAP" : "Preço unit."}</th>
                    <th className="px-3 py-2.5 text-right">Total</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {p.itens.length === 0 && <tr><td colSpan={comSap ? 6 : 4} className="px-3 py-6 text-muted-foreground">Sem itens.</td></tr>}
                  {p.itens.map((item, i) => {
                    const s = itemSap(sap, i);
                    const menor = s?.qtd_confirmada != null && Number(s.qtd_confirmada) < Number(s.qtd_pedida ?? item.quantidade);
                    return (
                      <tr key={item.id ?? item.produto_id} className="hover:bg-slate-50/70">
                        <td className="px-3 py-2.5">
                          <div className="font-semibold text-slate-800">{item.descricao}</div>
                          <div className="text-[11px] text-slate-400">{comSap ? `Pos. ${s?.item_sap ?? (i + 1) * 10} · ` : ""}SAP {item.codigo ?? "—"}{item.desconto_pct ? ` · desconto ${item.desconto_pct}%` : ""}</div>
                          {s?.motivo_recusa && <div className="text-[11px] text-rose-700">Recusado: {s.motivo_recusa}</div>}
                        </td>
                        <td className="px-3 py-2.5 text-center font-semibold text-slate-700">
                          {item.quantidade}
                          {menor && <div className="text-[10px] font-medium text-amber-700" title={`O SAP confirmou menos que o pedido${s?.data_confirmada ? ` (para ${fmtDate(s.data_confirmada)})` : ""}`}><i className="ri-alert-line" /> confirmada {s?.qtd_confirmada}</div>}
                        </td>
                        {comSap && <><td className="px-3 py-2.5 text-center font-semibold text-sky-700">{s ? s.qtd_entregue : "—"}</td><td className="px-3 py-2.5 text-center font-semibold text-emerald-700">{s ? s.qtd_faturada : "—"}</td></>}
                        <td className="px-3 py-2.5 text-right text-slate-600">{fmtMoney(comSap && s?.preco_aplicado != null ? s.preco_aplicado : item.preco_unitario)}</td>
                        <td className="px-3 py-2.5 text-right font-bold text-slate-900">{fmtMoney(item.valor_total)}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 p-3 text-[11px] text-slate-500">
              <i className="ri-shield-check-line shrink-0 text-base text-emerald-600" aria-hidden />
              Impostos (ICMS, IPI e CBS/IBS) estimados pelo portal; o valor final é o da NF-e emitida pelo SAP.
            </div>
            <div className="rounded-xl border border-slate-200 p-3.5">
              <p className="mb-2 text-[11px] font-bold uppercase tracking-wide text-slate-500">Dados do {orc ? "orçamento" : "pedido"}</p>
              <dl className="flex flex-wrap gap-x-6 gap-y-2 text-xs">
                {dadosFaixa.map(([rotulo, valor]) => (
                  <div key={rotulo} className="flex items-baseline gap-1.5">
                    <dt className="text-slate-500">{rotulo}</dt>
                    <dd className="font-semibold text-slate-800">{valor}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <RegrasPainel recolhivel ocorrencias={ocorrencias} titulo={`Regras comerciais (avaliadas na última gravação${orc ? ", apenas informativas no orçamento" : ""})`} />
          </>
        )}

        {abaAtual === "historico" && (
          <div className="space-y-4">
            {!orc && (NO_SAP.includes(p.status) || (p.status === "CANCELADO" && Boolean(p.numero_sap))) && (
              <div className="flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3.5 py-2.5 text-xs text-slate-600">
                <i className="ri-lock-line text-sm text-slate-400" aria-hidden />
                Pedidos enviados ao SAP não podem ser editados nem excluídos, nem pelo administrador.
              </div>
            )}
            {(observacao || p.observacao_interna) && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {p.observacao_interna && (
                  <div className="rounded-xl border border-amber-200 bg-amber-50/60 p-3.5">
                    <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-amber-800"><i className="ri-lock-line" aria-hidden />Observação interna</p>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">{p.observacao_interna}</p>
                  </div>
                )}
                {observacao && (
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3.5">
                    <p className="mb-1 flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wide text-slate-700"><i className="ri-file-text-line" aria-hidden />Observação para NF-e</p>
                    <p className="whitespace-pre-wrap text-xs leading-relaxed text-slate-700">{observacao}</p>
                  </div>
                )}
              </div>
            )}
            {p.cliente_id && <AnexosPainel compacto clienteId={p.cliente_id} pedidoId={p.id} />}
            {p.motivo_perda && !p.eventos.some((e) => ["CANCELADO", "ORCAMENTO_PERDIDO"].includes(e.evento)) && (
              <p className="text-xs text-muted-foreground">Motivo do encerramento: {p.motivo_perda}</p>
            )}
            <div className="pt-1"><TimelineUnificada p={p} isAdmin={isAdmin} /></div>
          </div>
        )}
      </div>

      {motivo && (
        <MiniModal titulo={orc ? "Marcar orçamento como perdido" : "Cancelar pedido"} onClose={() => setMotivo(null)}
          onConfirmar={() => acao.mutate(async () => { await pedidosApi.cancelar(p.id, motivo.texto); setMotivo(null); toast.success(orc ? "Orçamento marcado como perdido" : "Pedido cancelado"); })}
          desabilitado={motivo.texto.trim().length < 3 || acao.isPending} aviso={motivo.texto.trim().length < 3 ? "Informe o motivo (mínimo 3 caracteres)." : undefined}>
          <textarea autoFocus rows={3} value={motivo.texto} onChange={(e) => setMotivo({ ...motivo, texto: e.target.value })} className="w-full rounded-md border border-slate-200 p-2 text-sm" placeholder="Motivo" />
          {!orc && p.orcamento_origem_id && <p className="text-xs text-muted-foreground">O orçamento de origem volta a ficar em aberto.</p>}
        </MiniModal>
      )}
      {justificativa != null && (
        <MiniModal titulo="Solicitar aprovação do Comercial" onClose={() => setJustificativa(null)}
          onConfirmar={() => acao.mutate(async () => { await pedidosApi.solicitarAprovacao(p.id, justificativa); setJustificativa(null); toast.success("Aprovação solicitada ao Comercial"); })}
          desabilitado={acao.isPending}>
          <RegrasPainel ocorrencias={ocorrencias.filter((o) => o.efeito === "APROVACAO")} titulo="Regras que precisam de aprovação" />
          <textarea rows={3} value={justificativa} onChange={(e) => setJustificativa(e.target.value)} className="mt-2 w-full rounded-md border border-slate-200 p-2 text-sm" placeholder="Justificativa para quem aprova (opcional)" />
        </MiniModal>
      )}
    </Drawer>
  );
}

function Drawer({ titulo, subtitulo, cabecalho, onClose, rodape, children }: { titulo: string; subtitulo?: string; cabecalho?: React.ReactNode; onClose: () => void; rodape?: React.ReactNode; children: React.ReactNode }) {
  // Com cabeçalho próprio (visualizador do pedido): no celular tudo rola junto; a partir do tablet o cabeçalho fica fixo.
  return (
    <div className="orders-overlay fixed inset-0 bg-slate-950/30 backdrop-blur-[2px] z-50 flex justify-end">
      <button type="button" aria-label="Fechar visualização" onClick={onClose} className="hidden flex-1 cursor-default md:block" />
      <aside aria-label={titulo} className={`orders-drawer flex h-full w-full flex-col bg-card border-l border-slate-200/80 shadow-xl ${cabecalho ? "max-w-3xl overflow-y-auto sm:overflow-hidden" : "max-w-2xl"}`}>
        {cabecalho ?? (
          <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
            <div className="min-w-0">
              <h3 className="font-semibold">{titulo}</h3>
              {subtitulo && <p className="text-xs text-muted-foreground">{subtitulo}</p>}
            </div>
            <button type="button" aria-label="Fechar" onClick={onClose} className="h-9 w-9 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"><i className="ri-close-line text-xl" /></button>
          </div>
        )}
        <div className={cabecalho ? "sm:flex-1 sm:overflow-y-auto" : "flex-1 overflow-y-auto"}>{children}</div>
        {rodape && <div className="border-t border-slate-100 bg-white/95 px-5 py-4 sm:px-6">{rodape}</div>}
      </aside>
    </div>
  );
}

// Botão pequeno das ações rápidas do cabeçalho do pedido.
function BotaoMini({ children, onClick, icone, primario = false, disabled = false }: { children: React.ReactNode; onClick: () => void; icone: string; primario?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium disabled:cursor-not-allowed disabled:opacity-50 ${primario ? "bg-primary text-white hover:bg-primary-600" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
      <i className={`${icone} ${primario ? "" : "text-slate-500"}`} aria-hidden />{children}
    </button>
  );
}

function Botao({ children, onClick, icone, primario = false, disabled = false }: { children: React.ReactNode; onClick: () => void; icone: string; primario?: boolean; disabled?: boolean }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled}
      className={`flex min-h-10 items-center gap-1.5 rounded-md px-3 text-sm font-medium shadow-sm disabled:cursor-not-allowed disabled:opacity-50 ${primario ? "bg-primary text-white hover:bg-primary-600" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
      <i className={icone} />{children}
    </button>
  );
}

function MiniModal({ titulo, children, onClose, onConfirmar, desabilitado, aviso, perigo = false, rotuloConfirmar = "Confirmar" }: { titulo: string; children: React.ReactNode; onClose: () => void; onConfirmar: () => void; desabilitado: boolean; aviso?: string; perigo?: boolean; rotuloConfirmar?: string }) {
  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true" aria-label={titulo}>
      <div className="w-full max-w-md rounded-lg bg-card p-5 shadow-xl">
        <h4 className="mb-3 font-semibold">{titulo}</h4>
        {children}
        {aviso && <p className="mt-2 text-xs text-muted-foreground">{aviso}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-md border border-slate-200 px-4 py-2 text-sm">Voltar</button>
          <button type="button" onClick={onConfirmar} disabled={desabilitado} className={`rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${perigo ? "bg-rose-600 hover:bg-rose-700" : "bg-primary"}`}>{rotuloConfirmar}</button>
        </div>
      </div>
    </div>
  );
}

// ─── Editor ────────────────────────────────────────────────────────────────

const inputCls = "w-full mt-1 px-4 py-3 rounded-md border border-slate-200 bg-white text-sm font-medium shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/60";
const readOnlyCls = "w-full mt-1 px-4 py-3 rounded-md border border-slate-200 bg-slate-50/80 text-sm font-medium text-muted-foreground cursor-not-allowed";

// Situações em que o pedido ainda pode ser cancelado no CRM (espelha STATUS_CANCELAVEIS do backend).
const STATUS_CANCELAVEIS = ["RASCUNHO", "AGUARDANDO_APROVACAO", "REPROVADO", "PENDENTE_TXT", "ERRO_SAP"];

function PedidoEditor({ state, setState, clientes: todosClientes, grupos, onSave, saving, pacote = null, pacoteBaixadoEm = null, onCancelado }: {
  onCancelado?: (id: number) => void;
  state: EditorState;
  setState: (s: EditorState | null) => void;
  clientes: ClienteOption[] | null; // null = online: busca no servidor
  grupos: { id: number; nome: string }[];
  onSave: (s: EditorState, acao: Acao, solicitar?: boolean, opcoes?: OpcoesPedido) => void;
  saving: boolean;
  pacote?: PacoteOffline | null;
  pacoteBaixadoEm?: string | null;
}) {
  const { pedido, itens } = state;
  const orcamento = state.modo === "orcamento";
  // Etapa 4: offline = dados do pacote do aparelho; revisão = pedido do aparelho devolvido pelo CRM com diferenças.
  const offline = Boolean(state.offline);
  const revisao = state.revisao ?? null;
  const clienteFixo = Boolean(state.id || revisao);
  // Grupo → polo: o grupo só restringe a lista de clientes (polos) da carteira; o pedido é sempre do polo escolhido.
  const [grupoCliente, setGrupoCliente] = useState("");
  const nomeGrupo = (id: number | null | undefined) => grupos.find((g) => Number(g.id) === Number(id))?.nome ?? null;
  const [clienteBuscaServidor, setClienteBuscaServidor] = useState("");
  // Online: o cliente escolhido vem pelo id e a lista do campo vem da busca no servidor (a carteira pode ter milhares).
  const buscaNoServidor = todosClientes == null;
  const { data: clienteSelecionado } = useQuery({
    queryKey: ["cliente-do-pedido", pedido.cliente_id],
    queryFn: () => apiFetch<{ clientes: ClienteOption[] }>(`/api/clientes?id=${pedido.cliente_id}`).then((r) => r.clientes[0] ?? null),
    enabled: buscaNoServidor && pedido.cliente_id != null,
    staleTime: 60_000,
  });
  const { data: encontrados = [], isFetching: buscandoClientes } = useQuery({
    queryKey: ["clientes-busca-pedido", clienteBuscaServidor, grupoCliente],
    queryFn: () => apiFetch<{ clientes: ClienteOption[] }>(`/api/clientes/pesquisa?${new URLSearchParams({ q: clienteBuscaServidor, grupo: grupoCliente, ativos: "1", limite: "12" })}`).then((r) => r.clientes),
    enabled: buscaNoServidor,
    placeholderData: (anterior) => anterior,
  });
  const clientes = useMemo(() => {
    if (buscaNoServidor) return [...(clienteSelecionado ? [clienteSelecionado] : []), ...encontrados.filter((c) => Number(c.id) !== Number(clienteSelecionado?.id))];
    return (todosClientes ?? []).filter((c) => !grupoCliente || Number(c.id) === Number(pedido.cliente_id)
      || (grupoCliente === "sem" ? !c.grupo_id : String(c.grupo_id) === grupoCliente));
  }, [buscaNoServidor, clienteSelecionado, encontrados, todosClientes, grupoCliente, pedido.cliente_id]);
  const [grupo, setGrupo] = useState("");
  // Visão do formulário (como no cadastro de cliente): "geral" = tudo numa rolagem; "abas" = Cabeçalho | Itens.
  // A escolha fica guardada no aparelho.
  const [visao, setVisaoState] = useState<"geral" | "abas">(() =>
    (typeof window !== "undefined" && window.localStorage.getItem(VISAO_PEDIDO_KEY) === "abas") ? "abas" : "geral");
  const [aba, setAba] = useState<"cabecalho" | "itens">("cabecalho");
  const mudarVisao = (nova: "geral" | "abas") => { setVisaoState(nova); window.localStorage.setItem(VISAO_PEDIDO_KEY, nova); };
  const escondido = (parte: "cabecalho" | "itens") => visao === "abas" && aba !== parte;
  const [codigoBusca, setCodigoBusca] = useState("");
  const colunasItens = useColunasItens();
  const grid = colunasDoGrid(colunasItens.visiveis); // ordem da planilha do pedido, com as faixas de grupo
  const [impostosAbertos, setImpostosAbertos] = useState<Set<number>>(() => new Set()); // celular: cartões com impostos abertos
  const totalColunas = grid.colunas.length;
  const [clienteOpen, setClienteOpen] = useState(false);
  const [clienteBusca, setClienteBusca] = useState(() => {
    const cliente = clientes.find((c) => Number(c.id) === Number(pedido.cliente_id));
    return cliente ? clienteLabel(cliente) : "";
  });
  const enviando = useRef(false);

  // Vendedor, tabela, preços, grupos e condições do cliente selecionado: tudo vem do banco
  // (offline: do pacote baixado para o aparelho, no mesmo formato).
  // O preço com vigência é o da data de faturamento (sem ela, hoje): mudar a data busca os preços de novo.
  const dataPreco = /^\d{4}-\d{2}-\d{2}$/.test(pedido.data_faturamento ?? "") ? pedido.data_faturamento : "";
  const { data: opcoesServidor, isFetching: carregandoServidor, error: erroServidor } = useQuery({
    queryKey: ["opcoes-pedido", pedido.cliente_id, dataPreco],
    queryFn: () => apiFetch<OpcoesPedido>(`/api/comercial/opcoes-pedido?cliente_id=${pedido.cliente_id}${dataPreco ? `&data=${dataPreco}` : ""}`),
    enabled: pedido.cliente_id != null && !offline,
    staleTime: 0,
    placeholderData: (anterior, consulta) => (consulta?.queryKey[1] === pedido.cliente_id ? anterior : undefined),
  });
  const opcoesOffline = useMemo(() => (offline && pacote ? opcoesDoPacote(pacote, pedido.cliente_id) : null), [offline, pacote, pedido.cliente_id]);
  const opcoes: OpcoesPedido | undefined = offline ? opcoesOffline ?? undefined : opcoesServidor;
  const carregandoOpcoes = offline ? false : carregandoServidor;
  const erroOpcoes: Error | null = offline
    ? (pedido.cliente_id != null && !opcoesOffline ? new Error(pacote ? "Cliente não está nos dados offline deste aparelho." : "Dados offline não disponíveis neste aparelho.") : null)
    : (erroServidor as Error | null);

  useEffect(() => {
    if (!clienteBusca && pedido.cliente_id) {
      const c = clientes.find((x) => Number(x.id) === Number(pedido.cliente_id));
      if (c) setClienteBusca(clienteLabel(c));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clientes.length]);

  // Preenche os padrões assim que as opções do cliente chegam (sem sobrescrever o que já foi escolhido).
  useEffect(() => {
    if (!opcoes) return;
    const patch: Partial<EditorState["pedido"]> = {};
    // Na revisão nada é trocado sem clique do Representante: condição/tipo inativos ficam para ele escolher.
    if (!revisao && !opcoes.condicoesPagamento.some((c) => c.descricao === pedido.condicao_pagamento)) patch.condicao_pagamento = opcoes.condicaoPadrao ?? "";
    if (!revisao && !opcoes.tiposPedido.some((t) => t.descricao === pedido.tipo_pedido)) patch.tipo_pedido = opcoes.tiposPedido[0]?.descricao ?? "";
    if (!opcoes.tiposFrete.includes(pedido.tipo_frete)) patch.tipo_frete = opcoes.tiposFrete[0] ?? "";
    if (Object.keys(patch).length) setPedido(patch);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opcoes]);

  const catalogo = useMemo(() => new Map((opcoes?.produtos ?? []).map((p) => [p.id, p])), [opcoes]);

  // Sem grupo nem busca, a grade mostra os itens do pedido. A lista guarda os produtos que já tiveram quantidade
  // enquanto o editor está aberto: zerar a quantidade não tira a linha no meio da digitação.
  const [noPedido, setNoPedido] = useState<Set<number>>(() => new Set(Object.values(state.itens).filter((i) => parseNumero(i.quantidade) > 0).map((i) => Number(i.produto_id))));
  useEffect(() => {
    const novos = Object.values(itens).filter((i) => parseNumero(i.quantidade) > 0 && !noPedido.has(Number(i.produto_id)));
    if (novos.length) setNoPedido((s) => new Set([...s, ...novos.map((i) => Number(i.produto_id))]));
  }, [itens]); // eslint-disable-line react-hooks/exhaustive-deps
  const qtdNoPedido = Object.values(itens).filter((i) => parseNumero(i.quantidade) > 0).length;
  const [cancelando, setCancelando] = useState<string | null>(null);
  const cancelar = useMutation({
    mutationFn: () => pedidosApi.cancelar(state.id as number, (cancelando ?? "").trim()),
    onSuccess: () => { toast.success("Pedido cancelado"); setCancelando(null); onCancelado?.(state.id as number); },
    onError: (e: Error) => toast.error(e.message, { duration: 10000 }),
  });
  const podeCancelar = Boolean(state.id && !orcamento && !revisao && !state.offline && onCancelado && STATUS_CANCELAVEIS.includes(state.status ?? ""));
  const produtosVisiveis = useMemo(() => {
    const termo = codigoBusca.trim().toLowerCase();
    return (opcoes?.produtos ?? []).filter((produto) => {
      if (termo) return produto.descricao.toLowerCase().includes(termo) || String(produto.codigo_sap ?? "").toLowerCase().includes(termo);
      return grupo ? produto.grupo === grupo : noPedido.has(produto.id);
    });
  }, [codigoBusca, grupo, opcoes, noPedido]);

  function clienteLabel(cliente: ClienteOption) {
    const nome = cliente.razao_social ?? cliente.nome_fantasia ?? cliente.nome ?? "Cliente";
    const doc = cliente.cnpj ?? cliente.documento;
    const rotulo = doc ? `${nome} - ${doc}` : nome;
    return cliente.codigo_sap ? `${cliente.codigo_sap} · ${rotulo}` : rotulo;
  }

  // Online: a busca vai ao servidor 300 ms depois de parar de digitar; com o nome do cliente escolhido, lista os primeiros.
  useEffect(() => {
    if (!buscaNoServidor) return;
    const termo = clienteSelecionado && clienteBusca === clienteLabel(clienteSelecionado) ? "" : clienteBusca.trim();
    const t = setTimeout(() => setClienteBuscaServidor(termo), 300);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [clienteBusca, buscaNoServidor, clienteSelecionado]);

  const clientesFiltrados = useMemo(() => {
    if (buscaNoServidor) return encontrados.slice(0, 12);
    const termo = clienteBusca.trim().toLowerCase();
    const texto = (c: ClienteOption) => [c.nome, c.razao_social, c.nome_fantasia, c.documento, c.cnpj, c.email, c.email_xml, c.telefone].filter(Boolean).join(" ").toLowerCase();
    return (termo ? clientes.filter((c) => texto(c).includes(termo)) : clientes).slice(0, 12);
  }, [clienteBusca, clientes, buscaNoServidor, encontrados]);

  function setPedido(patch: Partial<EditorState["pedido"]>) {
    setState({ ...state, retornoRegras: null, pedido: { ...state.pedido, ...patch } });
  }

  function selectCliente(cliente: ClienteOption) {
    const mudou = Number(cliente.id) !== Number(pedido.cliente_id);
    const temItens = Object.values(itens).some((i) => parseNumero(i.quantidade) > 0);
    if (mudou && temItens && !window.confirm("Trocar o cliente limpa os itens, porque a tabela de preço pode ser outra. Continuar?")) {
      setClienteOpen(false);
      return;
    }
    // Trocou o cliente: o local do frete volta a ser a Cidade/UF dele (pode ser editado depois).
    const localDoCliente = [cliente.cidade, cliente.uf].filter(Boolean).join("/").slice(0, 28);
    setState({ ...state, retornoRegras: null, pedido: { ...pedido, cliente_id: Number(cliente.id), ...(mudou || !pedido.local_frete ? { local_frete: localDoCliente } : {}) }, itens: mudou ? {} : itens });
    if (mudou) { setGrupo(""); setNoPedido(new Set()); }
    setClienteBusca(clienteLabel(cliente));
    setClienteOpen(false);
  }

  // Data de faturamento mudou o preço de tabela: o item que estava no preço de tabela anterior acompanha o novo
  // (preço digitado pelo representante fica como está).
  const precosAnteriores = useRef<Map<number, number>>(new Map());
  useEffect(() => {
    const novos = new Map((opcoes?.produtos ?? []).map((p) => [p.id, p.preco_base]));
    const antes = precosAnteriores.current;
    precosAnteriores.current = novos;
    if (!antes.size || !novos.size) return;
    const ajustados: Record<number, LinhaItem> = {};
    for (const [id, preco] of novos) {
      const anterior = antes.get(id);
      const item = itens[id];
      if (anterior != null && anterior !== preco && item && Math.abs(parseNumero(item.preco_unitario) - anterior) < 0.005) ajustados[id] = { ...item, preco_unitario: String(preco) };
    }
    if (Object.keys(ajustados).length) setState({ ...state, retornoRegras: null, itens: { ...itens, ...ajustados } });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [opcoes?.produtos]);

  function atualizarItem(produto: ProdutoTabela, patch: Partial<LinhaItem>) {
    const atual = itens[produto.id] ?? {
      produto_id: produto.id,
      quantidade: "0",
      preco_unitario: String(produto.preco_base),
      descricao: produto.descricao,
      grupo: produto.grupo,
      codigo: produto.codigo_sap,
    };
    setState({ ...state, retornoRegras: null, itens: { ...itens, [produto.id]: { ...atual, ...patch } } });
  }

  // Itens com quantidade. Erros de formato bloqueiam; desconto acima do máximo vira regra (aprovação).
  const linhas = Object.values(itens)
    .filter((i) => parseNumero(i.quantidade) !== 0 || String(i.quantidade).trim() === "")
    .map((i) => {
      const produto = catalogo.get(i.produto_id);
      const quantidade = parseNumero(i.quantidade);
      const preco = parseNumero(i.preco_unitario);
      let erro = "";
      let alerta = "";
      if (!opcoes) erro = "";
      else if (!produto) erro = "Sem preço na tabela do cliente";
      else if (!Number.isFinite(quantidade) || quantidade < 0) erro = "Quantidade inválida";
      else if (!Number.isInteger(quantidade)) erro = "Quantidade deve ser inteira";
      else if (!Number.isFinite(preco) || preco <= 0) erro = "Preço inválido";
      else if (produto.desconto_vigente === false && preco < produto.preco_base - 0.004) alerta = `Sem desconto vigente para este produto hoje: com desconto, o pedido precisa de aprovação do gerente (tabela ${fmtMoney(produto.preco_base)}).`;
      else if (preco < produto.preco_minimo) alerta = `Abaixo do mínimo da tabela (${fmtMoney(produto.preco_minimo)}): confira o preço. Fica como aviso, não impede a venda.`;
      else if (preco > produto.preco_base * 1.5) alerta = `Preço ${Math.round((preco / produto.preco_base - 1) * 100)}% acima da tabela: confira se foi digitado certo.`;
      return { ...i, produto, quantidadeNum: quantidade, precoNum: preco, subtotal: (quantidade > 0 && preco > 0) ? quantidade * preco : 0, erro, alerta };
    })
    .filter((l) => l.quantidadeNum > 0 || l.erro);
  const total = linhas.reduce((s, l) => s + l.subtotal, 0);
  const problemas = opcoes?.problemas ?? [];
  const errosItens = linhas.filter((l) => l.erro);
  const itensValidos = linhas.filter((l) => l.quantidadeNum > 0 && !l.erro);

  // Dados de um produto no grid (tabela no computador/tablet, cartão no celular).
  const dataBrCurta = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
  function dadosItem(produto: ProdutoTabela) {
    const item = itens[produto.id];
    const linha = linhas.find((l) => l.produto_id === produto.id);
    const quantidade = item?.quantidade ?? "0";
    const preco = item?.preco_unitario ?? String(produto.preco_base);
    const subtotal = parseNumero(quantidade) > 0 ? parseNumero(quantidade) * parseNumero(preco) : 0;
    // Estimativa conforme a planilha de cálculo (CBS/IBS e IPI cadastrados no Admin; ICMS 12% fixo; Manaus Fab sem CBS/IBS).
    const dataFat = pedido.data_faturamento || hojeLocal();
    const imp = calcularImpostos(subtotal, aliquotaCbsIbs(opcoes?.aliquotasCbsIbs, produto.ncm_codigo, dataFat), aliquotaIpi(opcoes?.aliquotasIpi, produto.ncm_codigo, dataFat), pedido.tipo_pedido);
    const pct = (v: number) => `${v.toLocaleString("pt-BR", { maximumFractionDigits: 4 })}%`;
    const din = (v: number | null) => (v == null ? "—" : fmtMoney(Math.round(v * 100) / 100));
    const celula = (chave: string) => {
      switch (chave) {
        case "ncm": return produto.ncm_codigo ?? "—";
        case "preco_tabela": return produto.tabela_origem
          ? <span title={`Preço da tabela ${produto.tabela_origem}${produto.preco_inicio ? `, vigente de ${dataBrCurta(produto.preco_inicio)} a ${produto.preco_fim ? dataBrCurta(produto.preco_fim) : "sem fim"}` : ""}`}>{fmtMoney(produto.preco_base)}</span>
          : fmtMoney(produto.preco_base);
        case "desc_max": return `${produto.desconto_max_pct}%`;
        case "bc_cbs": return imp.aliqCbs == null ? "—" : fmtMoney(subtotal);
        case "aliq_cbs": return imp.aliqCbs == null ? "—" : pct(imp.aliqCbs);
        case "valor_cbs": return din(imp.valorCbs);
        case "bc_icms": return din(imp.bcIcms);
        case "aliq_icms": return pct(imp.aliqIcms);
        case "valor_icms": return din(imp.valorIcms);
        case "bc_ipi": return din(imp.bcIpi);
        case "aliq_ipi": return pct(imp.aliqIpi);
        case "valor_ipi": return din(imp.valorIpi);
        case "total_impostos": return din(imp.totalComImpostos);
        default: return "—";
      }
    };
    return { linha, quantidade, preco, subtotal, celula };
  }
  type DadosItem = ReturnType<typeof dadosItem>;

  // o 0 some ao tocar e fica só o que for digitado; saindo vazio, volta o 0
  const campoQuantidade = (produto: ProdutoTabela, d: DadosItem, largura: string) => (
    <input type="text" inputMode="numeric" pattern="[0-9]*" autoComplete="off" aria-label={`Quantidade de ${produto.descricao}`} value={d.quantidade}
      onFocus={() => { if (parseNumero(d.quantidade) === 0) atualizarItem(produto, { quantidade: "" }); }}
      onBlur={(e) => { if (e.target.value.trim() === "") atualizarItem(produto, { quantidade: "0" }); }}
      onChange={(e) => atualizarItem(produto, { quantidade: e.target.value.replace(/\D/g, "") })}
      className={`${largura} px-3 py-2 rounded-md border border-slate-200 bg-white text-sm text-right shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/60`} />
  );
  // Data de entrega do item: sugere a do cabeçalho; igual à do cabeçalho = segue o cabeçalho se ele mudar.
  const campoEntrega = (produto: ProdutoTabela, largura: string) => (
    <input type="date" max="9999-12-31" aria-label={`Data de entrega de ${produto.descricao}`} value={itens[produto.id]?.data_entrega || pedido.data_entrega}
      onChange={(e) => atualizarItem(produto, { data_entrega: e.target.value === pedido.data_entrega ? "" : e.target.value })}
      className={`${largura} px-2 py-2 rounded-md border bg-white text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 ${itens[produto.id]?.data_entrega ? "border-sky-400" : "border-slate-200 focus:border-primary/60"}`} />
  );
  // ao tocar, o preço inteiro fica selecionado: digitar substitui; sem mexer, fica o da tabela
  const campoPreco = (produto: ProdutoTabela, d: DadosItem, largura: string) => (
    <input type="text" inputMode="decimal" autoComplete="off" aria-label={`Preço unitário de ${produto.descricao}`} value={precoComVirgula(d.preco)}
      onFocus={(e) => { const el = e.currentTarget; setTimeout(() => el.select(), 0); }}
      onBlur={(e) => {
        const v = parseNumero(e.target.value);
        atualizarItem(produto, { preco_unitario: e.target.value.trim() === "" ? String(produto.preco_base) : Number.isFinite(v) ? v.toFixed(2) : e.target.value });
      }}
      onChange={(e) => atualizarItem(produto, { preco_unitario: digitarPreco(e.target.value) })}
      className={`${largura} px-3 py-2 rounded-md border bg-white text-sm text-right shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 ${d.linha?.erro ? "border-rose-400" : d.linha?.alerta ? "border-amber-400" : "border-slate-200 focus:border-primary/60"}`} />
  );

  // Avaliação das regras no servidor enquanto edita (sem gravar), com pequena espera.
  const corpoAvaliacao = useMemo(() => JSON.stringify({
    cliente_id: pedido.cliente_id, condicao_pagamento: pedido.condicao_pagamento, tipo_pedido: pedido.tipo_pedido, tipo_frete: pedido.tipo_frete,
    itens: itensValidos.map((l) => ({ produto_id: l.produto_id, quantidade: l.quantidadeNum, preco_unitario: l.precoNum })),
  }), [pedido.cliente_id, pedido.condicao_pagamento, pedido.tipo_pedido, pedido.tipo_frete, itensValidos.map((l) => `${l.produto_id}:${l.quantidadeNum}:${l.precoNum}`).join(",")]); // eslint-disable-line react-hooks/exhaustive-deps
  const [corpoAtrasado, setCorpoAtrasado] = useState(corpoAvaliacao);
  useEffect(() => { const t = window.setTimeout(() => setCorpoAtrasado(corpoAvaliacao), 500); return () => window.clearTimeout(t); }, [corpoAvaliacao]);
  const { data: avaliacao, isFetching: avaliando } = useQuery({
    queryKey: ["avaliar-pedido", corpoAtrasado],
    queryFn: () => pedidosApi.avaliar(JSON.parse(corpoAtrasado)),
    enabled: Boolean(!offline && opcoes && pedido.cliente_id && itensValidos.length && !problemas.length),
    staleTime: 15_000,
  });
  const regrasAtuais: Avaliacao | null = avaliacao?.avaliacao ?? null;

  // ── Revisão (Etapa 4): o que ainda falta o Representante decidir ──
  const difsPreco = (revisao?.diferencas ?? []).filter((d) => d.tipo === "PRECO_TABELA" && d.produto_id != null && itens[d.produto_id!]);
  const difsIndisponivel = (revisao?.diferencas ?? []).filter((d) => d.tipo === "PRODUTO_INDISPONIVEL" && d.produto_id != null && itens[d.produto_id!] && parseNumero(itens[d.produto_id!].quantidade) > 0);
  const numerosDuplicados = (revisao?.diferencas ?? []).filter((d) => d.tipo === "NUMERO_DUPLICADO").map((d) => String(d.numero_interno ?? ""));
  const pendenciasRevisao: string[] = [];
  if (revisao && opcoes) {
    const semEscolha = difsPreco.filter((d) => !revisao.escolhas[d.produto_id!]);
    if (semEscolha.length) pendenciasRevisao.push(`Escolha o preço de ${semEscolha.length} item(ns) com preço de tabela alterado.`);
    if (difsIndisponivel.length) pendenciasRevisao.push(`Remova ${difsIndisponivel.length} produto(s) indisponível(is).`);
    if (!opcoes.condicoesPagamento.some((c) => c.descricao === pedido.condicao_pagamento)) pendenciasRevisao.push("Escolha uma condição de pagamento ativa.");
    if (!opcoes.tiposPedido.some((t) => t.descricao === pedido.tipo_pedido)) pendenciasRevisao.push("Escolha um tipo de pedido ativo.");
    if (numerosDuplicados.includes(pedido.numero_interno.trim())) pendenciasRevisao.push("Troque o número do pedido (já usado para este cliente).");
  }

  function setRevisao(patch: Partial<RevisaoLocal>) {
    if (revisao) setState({ ...state, revisao: { ...revisao, ...patch } });
  }
  function escolherPreco(d: Diferenca, escolha: "digitado" | "tabela") {
    if (!revisao || d.produto_id == null) return;
    const atual = itens[d.produto_id];
    const novoPreco = catalogo.get(d.produto_id)?.preco_base ?? d.preco_tabela_atual;
    const precoDigitado = d.preco_unitario ?? parseNumero(atual?.preco_unitario ?? "");
    const item = atual ? { ...atual, preco_unitario: String(escolha === "tabela" ? novoPreco : precoDigitado) } : atual;
    setState({
      ...state, retornoRegras: null,
      itens: item ? { ...itens, [d.produto_id]: item } : itens,
      revisao: { ...revisao, escolhas: { ...revisao.escolhas, [d.produto_id]: escolha } },
    });
  }
  function removerItem(produtoId: number) {
    const resto = { ...itens };
    delete resto[produtoId];
    setState({ ...state, retornoRegras: null, itens: resto });
  }

  const bloqueios: string[] = [];
  if (!pedido.cliente_id) bloqueios.push("Selecione um cliente.");
  if (pedido.cliente_id && !opcoes) bloqueios.push(erroOpcoes ? (erroOpcoes as Error).message : "Carregando dados comerciais do cliente...");
  bloqueios.push(...problemas);
  if (opcoes && !pedido.condicao_pagamento) bloqueios.push("Escolha a condição de pagamento.");
  if (opcoes && !pedido.tipo_pedido) bloqueios.push("Escolha o tipo do pedido.");
  if (opcoes && itensValidos.length === 0) bloqueios.push("Selecione ao menos um produto com quantidade maior que zero.");
  if (errosItens.length) bloqueios.push("Corrija os itens destacados.");
  bloqueios.push(...pendenciasRevisao);
  const semNumero = !pedido.numero_interno.trim();
  // Representante logado já aparece ao abrir (só exibição: quem define o representante do pedido é o servidor, pela carteira do cliente).
  const eu = usuarioDaSessaoLocal();

  function enviar(acao: Acao, solicitar = false) {
    if (saving || enviando.current) return; // clique duplo
    if (bloqueios.length) {
      toast.error(bloqueios[0]);
      return;
    }
    if (acao === "confirmar" && semNumero) {
      toast.error("Informe o número do pedido para confirmar.");
      return;
    }
    if (acao === "confirmar" && !pedido.data_entrega) {
      toast.error("Informe a data de entrega para confirmar.");
      return;
    }
    if ((offline || revisao) && acao === "rascunho") return; // rascunho não existe offline
    enviando.current = true;
    onSave(state, acao, solicitar, opcoes);
    window.setTimeout(() => { enviando.current = false; }, 800);
  }

  const titulo = revisao
    ? `Revisar ${orcamento ? "orçamento" : "pedido"} do aparelho`
    : state.id
    ? `${orcamento ? "Editar orçamento" : state.status === "RASCUNHO" ? "Revisar rascunho" : "Editar pedido"} #${pedido.numero_interno || state.id}`
    : `${orcamento ? "Novo orçamento" : "Novo pedido"}${offline ? " (offline)" : ""}`;
  const subtitulo = offline
    ? `Sem conexão: dados do aparelho${pacoteBaixadoEm ? ` (atualizados em ${new Date(pacoteBaixadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })})` : ""}. ${orcamento ? "O orçamento" : "O pedido"} fica guardado no aparelho até sincronizar.`
    : revisao
    ? "O CRM mudou desde o lançamento no aparelho. Confira as diferenças abaixo; nada é alterado sem a sua escolha."
    : orcamento ? "Orçamento não vai ao SAP. Depois de aceito pelo cliente, converta em pedido." : "Cabeçalho, dados comerciais e itens. Totais e regras são conferidos no servidor.";
  const retorno = state.retornoRegras;

  return (
    <div className="orders-overlay fixed inset-0 bg-slate-950/35 backdrop-blur-[2px] z-50 flex items-start justify-center p-4 overflow-y-auto">
      <div className="orders-modal bg-card rounded-lg w-full max-w-6xl border border-slate-200/80 my-4 shadow-lg">
        <div className="flex items-center justify-between px-6 py-4 border-b border-slate-100">
          <div>
            <h3 className="font-semibold">{titulo}</h3>
            <p className="text-xs text-muted-foreground">{subtitulo}</p>
          </div>
          <button type="button" aria-label="Fechar" onClick={() => setState(null)} className="h-9 w-9 rounded-md text-slate-500 hover:bg-slate-100 hover:text-slate-800"><i className="ri-close-line text-xl" /></button>
        </div>

        <form onSubmit={(e) => { e.preventDefault(); enviar(orcamento ? "orcamento" : "confirmar"); }} className="p-6 space-y-6">
          {state.revalidacao && <RevalidacaoPainel revalidacao={state.revalidacao} />}
          {revisao && (
            <RevisaoPainel
              revisao={revisao}
              itens={itens}
              pedido={pedido}
              opcoes={opcoes}
              onEscolherPreco={escolherPreco}
              onRemover={removerItem}
              onSolicitarAprovacao={(v) => setRevisao({ solicitarAprovacao: v })}
            />
          )}
          <div className="flex flex-wrap items-end justify-between gap-2">
            {visao === "abas" ? (
              <div role="tablist" aria-label="Partes do pedido" className="flex gap-1 border-b border-slate-200">
                {([["cabecalho", "Cabeçalho"], ["itens", `Itens (${itensValidos.length})`]] as const).map(([v, rotulo]) => (
                  <button key={v} type="button" role="tab" aria-selected={aba === v} onClick={() => setAba(v)}
                    className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${aba === v ? "border-primary text-foreground" : "border-transparent text-muted-foreground hover:text-foreground"}`}>{rotulo}</button>
                ))}
              </div>
            ) : <span />}
            <div role="group" aria-label="Forma de visualização" className="inline-flex rounded-md border border-border p-0.5 text-xs">
              {([["geral", "Geral", "ri-list-check-2"], ["abas", "Abas", "ri-layout-top-2-line"]] as const).map(([v, rotulo, icone]) => (
                <button key={v} type="button" onClick={() => mudarVisao(v)} aria-pressed={visao === v}
                  className={`inline-flex items-center gap-1 rounded px-3 py-1.5 font-medium ${visao === v ? "bg-primary text-white" : "text-muted-foreground hover:bg-muted"}`}>
                  <i className={icone} /> {rotulo}
                </button>
              ))}
            </div>
          </div>
          <div className={escondido("cabecalho") ? "hidden" : "space-y-6"}>
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-5 gap-4">
            {!clienteFixo && grupos.length > 0 && (
              <label><span className="text-sm font-medium text-muted-foreground">Grupo de clientes</span>
                <select value={grupoCliente} onChange={(e) => { setGrupoCliente(e.target.value); setClienteOpen(true); }} className={inputCls}>
                  <option value="">Todos os grupos</option><option value="sem">Sem grupo</option>
                  {grupos.map((g) => <option key={g.id} value={String(g.id)}>{g.nome}</option>)}
                </select>
              </label>
            )}
            <label className="relative xl:col-span-2"><span className="text-sm font-medium text-muted-foreground">Cliente</span>
              <input
                value={clienteBusca}
                disabled={clienteFixo}
                onChange={(e) => { setClienteBusca(e.target.value); setClienteOpen(true); }}
                onFocus={() => setClienteOpen(true)}
                onBlur={() => window.setTimeout(() => setClienteOpen(false), 150)}
                placeholder="Pesquisar por nome, CNPJ, telefone..."
                autoComplete="off"
                className={clienteFixo ? readOnlyCls : inputCls}
              />
              {clienteOpen && !clienteFixo && (
                <div className="absolute left-0 right-0 top-full z-50 mt-1 max-h-64 overflow-y-auto rounded-md border border-slate-200 bg-white shadow-lg">
                  {clientesFiltrados.length === 0 ? (
                    <div className="px-4 py-3 text-sm text-muted-foreground">{buscandoClientes ? "Buscando..." : "Nenhum cliente encontrado na sua carteira."}</div>
                  ) : (
                    clientesFiltrados.map((cliente) => (
                      <button key={cliente.id} type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => selectCliente(cliente)} className="block w-full px-4 py-3 text-left text-sm hover:bg-slate-50 focus:bg-slate-50 focus:outline-none">
                        <span className="block font-medium text-slate-900">{cliente.razao_social ?? cliente.nome_fantasia ?? cliente.nome}</span>
                        <span className="block text-xs text-muted-foreground">
                          {[cliente.nome_fantasia && cliente.nome_fantasia !== cliente.razao_social ? `Fantasia: ${cliente.nome_fantasia}` : null, cliente.cnpj ?? cliente.documento, nomeGrupo(cliente.grupo_id) ? `Grupo ${nomeGrupo(cliente.grupo_id)}` : null].filter(Boolean).join(" · ") || "Sem dados adicionais"}
                        </span>
                      </button>
                    ))
                  )}
                </div>
              )}
            </label>
            <label><span className="text-sm font-medium text-muted-foreground">{orcamento ? "Nº do orçamento (opcional)" : "Nº do pedido do cliente"}</span>
              <input value={pedido.numero_interno} maxLength={35} onChange={(e) => setPedido({ numero_interno: e.target.value })} placeholder={orcamento ? "Opcional" : "Obrigatório para confirmar"} className={inputCls} />
            </label>
            {!orcamento && (
              <label><span className="block truncate text-sm font-medium text-muted-foreground" title="Data do pedido do cliente (opcional)">Data do pedido do cliente</span>
                <input type="date" max="9999-12-31" value={pedido.data_pedido_cliente} onChange={(e) => setPedido({ data_pedido_cliente: e.target.value })} className={inputCls} />
              </label>
            )}
            <label><span className="text-sm font-medium text-muted-foreground">Representante</span>
              <input value={opcoes?.vendedor?.rotulo ?? (eu?.perfil === "VENDEDOR" ? [eu.codigoRepresentanteSap, eu.nome].filter(Boolean).join(" - ") : pedido.cliente_id ? "—" : "Definido pelo cliente")} readOnly tabIndex={-1} className={readOnlyCls} />
            </label>
            <label><span className="text-sm font-medium text-muted-foreground">Tabela de Preço</span>
              <input value={opcoes?.tabela?.nome ?? (pedido.cliente_id ? "—" : "Selecione o cliente")} readOnly tabIndex={-1} className={readOnlyCls} />
            </label>
            <label><span className="text-sm font-medium text-muted-foreground">Condição de pagamento</span>
              <select value={pedido.condicao_pagamento} disabled={!opcoes} onChange={(e) => setPedido({ condicao_pagamento: e.target.value })} className={inputCls}>
                {!opcoes && <option value="">—</option>}
                {revisao && opcoes && !opcoes.condicoesPagamento.some((c) => c.descricao === pedido.condicao_pagamento) && (
                  <option value={pedido.condicao_pagamento} disabled>{pedido.condicao_pagamento || "—"} (inativa: escolha outra)</option>
                )}
                {opcoes?.condicoesPagamento.map((c) => <option key={c.id} value={c.descricao}>{c.descricao}{c.prazo_medio_dias != null ? ` · ${c.prazo_medio_dias} dias` : ""}</option>)}
              </select>
              {(() => {
                const prazo = opcoes?.condicoesPagamento.find((c) => c.descricao === pedido.condicao_pagamento)?.prazo_medio_dias;
                return prazo != null ? <span className="mt-1 block text-xs text-muted-foreground">Prazo médio: {prazo} {prazo === 1 ? "dia" : "dias"}</span> : null;
              })()}
            </label>
            <label><span className="text-sm font-medium text-muted-foreground">Tipo do Pedido</span>
              <select value={pedido.tipo_pedido} disabled={!opcoes} onChange={(e) => setPedido({ tipo_pedido: e.target.value })} className={inputCls}>
                {!opcoes && <option value="">—</option>}
                {revisao && opcoes && !opcoes.tiposPedido.some((t) => t.descricao === pedido.tipo_pedido) && (
                  <option value={pedido.tipo_pedido} disabled>{pedido.tipo_pedido || "—"} (inativo: escolha outro)</option>
                )}
                {opcoes?.tiposPedido.map((t) => <option key={t.id} value={t.descricao}>{t.descricao}</option>)}
              </select>
            </label>
            <label><span className="text-sm font-medium text-muted-foreground">Tipo de Frete</span>
              <select value={pedido.tipo_frete} disabled={!opcoes} onChange={(e) => setPedido({ tipo_frete: e.target.value })} className={inputCls}>
                {(opcoes?.tiposFrete ?? [pedido.tipo_frete]).map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label><span className="block truncate text-sm font-medium text-muted-foreground" title="Local do frete (Cidade/UF; vai ao SAP)">Local do frete</span>
              <input value={pedido.local_frete} maxLength={28} onChange={(e) => setPedido({ local_frete: e.target.value })} placeholder="Cidade/UF" className={inputCls} />
            </label>
            <label><span className="text-sm font-medium text-muted-foreground">Data de Faturamento</span>
              <input type="date" max="9999-12-31" value={pedido.data_faturamento} onChange={(e) => setPedido({ data_faturamento: e.target.value })} className={inputCls} />
            </label>
            <label><span className="text-sm font-medium text-muted-foreground">Data de Entrega{!orcamento && <b className="text-destructive"> *</b>}</span>
              <input type="date" max="9999-12-31" value={pedido.data_entrega} onChange={(e) => setPedido({ data_entrega: e.target.value })} className={inputCls} />
            </label>
            {orcamento && (
              <label><span className="text-sm font-medium text-muted-foreground">Situação (opcional)</span>
                <select value={pedido.etapa_orcamento} onChange={(e) => setPedido({ etapa_orcamento: e.target.value })} className={inputCls}>
                  <option value="">—</option>
                  {ETAPAS_ORCAMENTO.filter((e) => e.key).map((e) => <option key={e.key} value={e.key}>{e.label}</option>)}
                </select>
              </label>
            )}
            {orcamento && (
              <label><span className="text-sm font-medium text-muted-foreground">Validade do orçamento</span>
                <input type="date" max="9999-12-31" value={pedido.validade_orcamento} onChange={(e) => setPedido({ validade_orcamento: e.target.value })} className={inputCls} />
              </label>
            )}
          </div>

          {(problemas.length > 0 || erroOpcoes) && (
            <div role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
              <p className="font-semibold">Não é possível gravar até corrigir o cadastro:</p>
              <ul className="mt-1 list-disc pl-5">
                {erroOpcoes && <li>{(erroOpcoes as Error).message}</li>}
                {problemas.map((p) => <li key={p}>{p}</li>)}
              </ul>
            </div>
          )}

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            <label className="block">
              <span className="text-sm font-medium text-muted-foreground"><i className="ri-lock-line mr-1" />Observação interna</span>
              <textarea rows={3} maxLength={2000} value={pedido.observacao_interna} onChange={(e) => setPedido({ observacao_interna: e.target.value })} placeholder="Ex.: cliente pediu para ligar antes da entrega..." className="w-full mt-1 px-4 py-3 rounded-md border border-slate-200 bg-white text-sm shadow-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/60" />
              <span className="mt-1 block text-xs text-muted-foreground">Vai para o SAP como texto interno da ordem. Não sai no PDF nem no e-mail.</span>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-muted-foreground"><i className="ri-file-text-line mr-1" />Observações para NF-e</span>
              <textarea rows={3} value={pedido.observacao} onChange={(e) => setPedido({ observacao: e.target.value })} placeholder="Ex.: pedido de compra nº 4521..." className="w-full mt-1 px-4 py-3 rounded-md border border-slate-200 bg-white text-sm shadow-sm resize-none focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/60" />
              <span className="mt-1 block text-xs text-muted-foreground">Sai no PDF e vai para a NF-e no SAP.</span>
            </label>
          </div>

          </div>

          <section className={escondido("itens") ? "hidden" : "space-y-4"}>
            <h4 className="text-lg font-semibold">Itens</h4>
            <div className="border border-slate-200/80 rounded-lg p-4 bg-slate-50/50">
              <div className="grid grid-cols-1 md:grid-cols-[minmax(220px,450px)_minmax(220px,380px)] gap-3 items-end">
                <label><span className="text-sm font-medium text-muted-foreground">Grupo</span>
                  <select value={grupo} disabled={!opcoes} onChange={(e) => setGrupo(e.target.value)} className={inputCls}>
                    {!opcoes?.grupos.length && <option value="">{pedido.cliente_id ? (carregandoOpcoes ? "Carregando..." : "Nenhum grupo") : "Selecione o cliente"}</option>}
                    {!!opcoes?.grupos.length && <option value="">{noPedido.size ? `Itens do pedido (${qtdNoPedido})` : "Selecione um grupo"}</option>}
                    {opcoes?.grupos.map((g) => <option key={g} value={g}>{g}</option>)}
                  </select>
                </label>
                <label><span className="text-sm font-medium text-muted-foreground">Código ou descrição</span>
                  <input value={codigoBusca} disabled={!opcoes} onChange={(e) => setCodigoBusca(e.target.value)} placeholder="Buscar em todos os grupos..." className="w-full mt-1 px-4 py-3 rounded-md border border-slate-200 bg-white text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20 focus:border-primary/60" />
                </label>
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <BotaoColunas visiveis={colunasItens.visiveis} alternar={colunasItens.alternar} restaurar={colunasItens.restaurar} />
              <BotaoInfoImpostos />
            </div>
            <div className="hidden border border-slate-200/80 rounded-lg overflow-x-auto md:block">
              <table className="w-full min-w-[860px] text-sm">
                <thead className="bg-slate-50/80 text-slate-500">
                  <tr className="text-xs">
                    {grid.faixas.map((f, i) => (
                      <th key={`${f.faixa}${i}`} colSpan={f.colunas} className={`whitespace-nowrap border-b border-l border-slate-200/80 px-4 py-1.5 text-center font-semibold first:border-l-0 ${FAIXAS[f.faixa].cor}`}>
                        {FAIXAS[f.faixa].rotulo}
                      </th>
                    ))}
                  </tr>
                  <tr>
                    {grid.colunas.map((c) => (
                      <th key={c.chave} className={`whitespace-nowrap px-4 py-3 ${c.chave === "produto" ? "min-w-[220px] text-left" : "text-right"} ${c.chave === "qtd" ? "w-28" : c.chave === "entrega" ? "w-40" : c.chave === "preco_unit" || c.chave === "total" ? "w-36" : ""}`}>{c.rotulo}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {!opcoes && <tr><td colSpan={totalColunas} className="px-4 py-6 text-muted-foreground">{pedido.cliente_id ? "Carregando produtos da tabela do cliente..." : "Selecione o cliente para listar os produtos da tabela de preço dele."}</td></tr>}
                  {opcoes && produtosVisiveis.length === 0 && <tr><td colSpan={totalColunas} className="px-4 py-6 text-muted-foreground">{!grupo && !codigoBusca.trim() ? "Escolha um grupo ou busque pelo código ou descrição." : "Nenhum produto encontrado para esse filtro."}</td></tr>}
                  {produtosVisiveis.map((produto) => {
                    const d = dadosItem(produto);
                    const td = (chave: string) => <td key={chave} className={`whitespace-nowrap px-4 py-3 text-right ${["desc_max", "ncm"].includes(chave) ? "text-muted-foreground" : ""}`}>{d.celula(chave)}</td>;
                    const fixas: Record<string, React.ReactNode> = {
                      produto: (
                        <td key="produto" className="px-4 py-3">
                          <div className="font-semibold">{produto.descricao}</div>
                          <div className="text-xs text-muted-foreground">SAP: {produto.codigo_sap ?? "—"} · {produto.unidade}</div>
                          {d.linha?.erro && <div className="text-xs font-medium text-rose-700">{d.linha.erro}</div>}
                          {d.linha?.alerta && <div className="text-xs font-medium text-amber-800">{d.linha.alerta}</div>}
                        </td>
                      ),
                      qtd: <td key="qtd" className="px-4 py-3 text-right">{campoQuantidade(produto, d, "w-24")}</td>,
                      entrega: <td key="entrega" className="px-4 py-3 text-right">{campoEntrega(produto, "w-36")}</td>,
                      preco_unit: <td key="preco_unit" className="px-4 py-3 text-right">{campoPreco(produto, d, "w-28")}</td>,
                      total: <td key="total" className="px-4 py-3 text-right font-semibold">{fmtMoney(d.subtotal)}</td>,
                    };
                    return (
                      <tr key={produto.id} className={`border-t border-slate-100 transition-colors ${d.linha?.erro ? "bg-rose-50/70" : d.linha?.alerta ? "bg-amber-50/70" : "hover:bg-slate-50/60"}`}>
                        {grid.colunas.map((c) => fixas[c.chave] ?? td(c.chave))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Celular: um cartão por produto (sem rolagem lateral); impostos abrem ao tocar. */}
            <div className="space-y-2 md:hidden">
              {!opcoes && <p className="rounded-lg border border-slate-200/80 px-4 py-6 text-sm text-muted-foreground">{pedido.cliente_id ? "Carregando produtos da tabela do cliente..." : "Selecione o cliente para listar os produtos da tabela de preço dele."}</p>}
              {opcoes && produtosVisiveis.length === 0 && <p className="rounded-lg border border-slate-200/80 px-4 py-6 text-sm text-muted-foreground">{!grupo && !codigoBusca.trim() ? "Escolha um grupo ou busque pelo código ou descrição." : "Nenhum produto encontrado para esse filtro."}</p>}
              {produtosVisiveis.map((produto) => {
                const d = dadosItem(produto);
                const visivel = (chave: string) => grid.colunas.some((c) => c.chave === chave);
                const resumo = [
                  visivel("ncm") ? `NCM ${produto.ncm_codigo ?? "—"}` : null,
                  visivel("preco_tabela") ? `Tabela ${fmtMoney(produto.preco_base)}` : null,
                  visivel("desc_max") ? `Desc. máx. ${produto.desconto_max_pct}%` : null,
                ].filter(Boolean).join(" · ");
                const impostos = grid.faixas.filter((f) => ["cbs", "icms", "ipi", "total"].includes(f.faixa))
                  .map((f) => ({ faixa: f.faixa, colunas: grid.colunas.filter((c) => c.faixa === f.faixa) }));
                const aberto = impostosAbertos.has(produto.id);
                return (
                  <div key={produto.id} className={`rounded-xl border p-3 ${d.linha?.erro ? "border-rose-300 bg-rose-50/70" : d.linha?.alerta ? "border-amber-300 bg-amber-50/70" : "border-slate-200/80"}`}>
                    <div className="font-semibold leading-snug">{produto.descricao}</div>
                    <div className="text-xs text-muted-foreground">SAP: {produto.codigo_sap ?? "—"} · {produto.unidade}</div>
                    {d.linha?.erro && <div className="mt-1 text-xs font-medium text-rose-700">{d.linha.erro}</div>}
                    {d.linha?.alerta && <div className="mt-1 text-xs font-medium text-amber-800">{d.linha.alerta}</div>}
                    <div className="mt-2 grid grid-cols-[3fr_4fr_5fr] gap-2">
                      <label className="block min-w-0"><span className="mb-1 block text-xs text-muted-foreground">Qtd</span>{campoQuantidade(produto, d, "w-full")}</label>
                      <label className="block min-w-0"><span className="mb-1 block text-xs text-muted-foreground">Preço unit.</span>{campoPreco(produto, d, "w-full")}</label>
                      <div className="min-w-0"><span className="mb-1 block text-xs text-muted-foreground">Valor total</span>
                        <div className={`flex min-h-[38px] items-center justify-end rounded-md border border-slate-200 bg-slate-50 px-1.5 py-1 text-right font-semibold leading-tight tabular-nums ${fmtMoney(d.subtotal).length > 11 ? "text-xs" : "text-sm"}`}>{fmtMoney(d.subtotal)}</div>
                      </div>
                    </div>
                    <label className="mt-2 flex items-center justify-between gap-2"><span className="text-xs text-muted-foreground">Entrega</span>{campoEntrega(produto, "w-40")}</label>
                    {resumo && <div className="mt-2 text-xs text-muted-foreground">{resumo}</div>}
                    {impostos.length > 0 && (
                      <div className="mt-2 border-t border-slate-200/80 pt-2">
                        <button type="button" aria-expanded={aberto} className="flex min-h-8 items-center gap-1 text-xs font-medium text-primary-700"
                          onClick={() => setImpostosAbertos((s) => { const n = new Set(s); if (n.has(produto.id)) n.delete(produto.id); else n.add(produto.id); return n; })}>
                          <i className={aberto ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} />{aberto ? "Ocultar impostos" : "Ver impostos"}
                        </button>
                        {aberto && (
                          <div className="mt-1 space-y-2 text-xs">
                            {impostos.map((g) => (
                              <div key={g.faixa}>
                                <p className={`mb-0.5 inline-block rounded px-1.5 py-0.5 font-semibold ${FAIXAS[g.faixa].cor}`}>{FAIXAS[g.faixa].rotulo}</p>
                                {g.colunas.map((c) => (
                                  <div key={c.chave} className="flex justify-between gap-2 py-0.5">
                                    <span className="text-muted-foreground">{c.chave === "total_impostos" ? "Valor bruto" : c.rotulo.replace(/ (CBS\/IBS|ICMS|IPI)$/, "")}</span>
                                    <span className="tabular-nums">{d.celula(c.chave)}</span>
                                  </div>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {linhas.length > 0 && (
              <div className="rounded-lg border border-slate-200/80 bg-slate-50/50 p-4">
                <p className="mb-2 text-sm font-semibold">Resumo antes de confirmar ({linhas.filter((l) => l.quantidadeNum > 0).length} item(ns))</p>
                <ul className="space-y-1 text-sm">
                  {linhas.map((l) => (
                    <li key={l.produto_id} className={`flex justify-between gap-3 ${l.erro ? "text-rose-700" : l.alerta ? "text-amber-800" : ""}`}>
                      <span>{l.quantidadeNum} × {l.descricao} a {Number.isFinite(l.precoNum) ? fmtMoney(l.precoNum) : "—"}{l.erro ? ` — ${l.erro}` : ""}</span>
                      <span className="font-medium">{fmtMoney(l.subtotal)}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 flex justify-between border-t border-slate-200 pt-2 text-sm font-semibold"><span>Total{pedido.condicao_pagamento ? ` · ${pedido.condicao_pagamento}` : ""}</span><span>{fmtMoney(total)}</span></p>
                {bloqueios.length > 0 && (
                  <div role="alert" className="mt-2 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    <p className="font-semibold">Para gravar, corrija:</p>
                    <ul className="list-disc pl-4">{bloqueios.map((b) => <li key={b}>{b}</li>)}</ul>
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Regras: avaliação ao vivo; resposta do servidor ao confirmar tem prioridade */}
          {retorno ? (
            <div className="space-y-3 rounded-lg border-2 border-amber-300 p-4">
              <p className="text-sm font-semibold">{retorno.mensagem}</p>
              <RegrasPainel ocorrencias={retorno.ocorrencias} titulo="Regras acionadas" />
              {retorno.codigo === "REQUER_APROVACAO" && (
                <>
                  <label className="block text-sm">
                    <span className="font-medium text-muted-foreground">Justificativa para quem aprova</span>
                    <textarea rows={2} value={state.justificativa} onChange={(e) => setState({ ...state, justificativa: e.target.value })} className="mt-1 w-full rounded-md border border-slate-200 p-2 text-sm" placeholder="Ex.: cliente estratégico, condição negociada..." />
                  </label>
                  <div className="flex flex-wrap gap-2">
                    <button type="button" disabled={saving} onClick={() => enviar("confirmar", true)} className="rounded-md bg-amber-600 px-4 py-2 text-sm font-semibold text-white hover:bg-amber-700 disabled:opacity-60"><i className="ri-shield-user-line mr-1" />Solicitar aprovação e gravar</button>
                    <span className="self-center text-xs text-muted-foreground">ou corrija os itens acima e confirme de novo.</span>
                  </div>
                </>
              )}
            </div>
          ) : offline ? (
            <p className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 text-sm text-sky-900">
              <i className="ri-information-line mr-1" />Regras comerciais serão conferidas pelo CRM na sincronização.
            </p>
          ) : (
            pedido.cliente_id && itensValidos.length > 0 && (
              <div>
                {avaliando && !regrasAtuais && <p className="text-xs text-muted-foreground">Conferindo regras comerciais...</p>}
                {regrasAtuais && (
                  <RegrasPainel recolhivel ocorrencias={regrasAtuais.ocorrencias}
                    titulo={orcamento ? "Regras comerciais (informativo: serão conferidas ao converter em pedido)" : "Regras comerciais"}
                    vazio="Nenhum aviso: o pedido pode seguir direto para envio." />
                )}
              </div>
            )
          )}

          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setState(null)} className="px-4 py-3 rounded-md border border-slate-200 bg-white text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">Fechar sem salvar</button>
              {podeCancelar && (
                <button type="button" onClick={() => setCancelando("")} className="px-4 py-3 rounded-md border border-rose-200 bg-white text-sm font-medium text-rose-700 shadow-sm hover:bg-rose-50"><i className="ri-close-circle-line mr-1" />Cancelar pedido</button>
              )}
            </div>
            <div className="flex flex-col sm:flex-row sm:items-center gap-3 sm:gap-4">
              {bloqueios.length > 0 && <span className="text-xs text-muted-foreground">{bloqueios[0]}</span>}
              <div className="text-xl font-semibold">Total: {fmtMoney(total)}</div>
              {revisao ? (
                <button type="submit" disabled={saving || bloqueios.length > 0} className="px-5 py-3 rounded-md bg-orange-600 text-white text-sm font-semibold shadow-sm hover:bg-orange-700 disabled:opacity-60">{saving ? "Sincronizando..." : "Confirmar revisão e sincronizar"}</button>
              ) : orcamento ? (
                <button type="submit" disabled={saving || bloqueios.length > 0} className="px-5 py-3 rounded-md bg-violet-700 text-white text-sm font-semibold shadow-sm hover:bg-violet-800 disabled:opacity-60">{saving ? "Salvando..." : "Salvar orçamento"}</button>
              ) : (
                <>
                  {!offline && (!state.id || state.status === "RASCUNHO") && (
                    <button type="button" onClick={() => enviar("rascunho")} disabled={saving || bloqueios.length > 0} className="px-4 py-3 rounded-md border border-slate-300 bg-white text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50 disabled:opacity-60">Salvar rascunho</button>
                  )}
                  <button type="submit" disabled={saving || bloqueios.length > 0} title={semNumero ? "Informe o número do pedido" : undefined} className="px-5 py-3 rounded-md bg-primary text-white text-sm font-semibold shadow-sm hover:bg-primary-600 disabled:opacity-60">{saving ? "Salvando..." : "Confirmar pedido"}</button>
                </>
              )}
            </div>
          </div>
        </form>
      </div>
      {cancelando != null && (
        <MiniModal titulo="Cancelar pedido" perigo rotuloConfirmar={cancelar.isPending ? "Cancelando..." : "Cancelar pedido"} onClose={() => setCancelando(null)}
          onConfirmar={() => cancelar.mutate()} desabilitado={cancelando.trim().length < 3 || cancelar.isPending}
          aviso={cancelando.trim().length < 3 ? "Informe o motivo (mínimo 3 caracteres)." : "Alterações não salvas no editor são descartadas."}>
          <textarea autoFocus rows={3} value={cancelando} onChange={(e) => setCancelando(e.target.value)} className="w-full rounded-md border border-slate-200 p-2 text-sm" placeholder="Motivo do cancelamento" />
        </MiniModal>
      )}
    </div>
  );
}

// ─── Revisão de pedido do aparelho (Etapa 4) ───────────────────────────────

function RevisaoPainel({ revisao, itens, pedido, opcoes, onEscolherPreco, onRemover, onSolicitarAprovacao }: {
  revisao: RevisaoLocal;
  itens: Record<number, LinhaItem>;
  pedido: EditorState["pedido"];
  opcoes: OpcoesPedido | undefined;
  onEscolherPreco: (d: Diferenca, escolha: "digitado" | "tabela") => void;
  onRemover: (produtoId: number) => void;
  onSolicitarAprovacao: (v: boolean) => void;
}) {
  const fmt = (n: number | null | undefined) => (n == null ? "—" : fmtMoney(n));
  const resolvido = (ok: boolean) => (ok
    ? <span className="ml-2 rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-medium text-emerald-800">resolvido</span>
    : <span className="ml-2 rounded-full bg-orange-100 px-2 py-0.5 text-xs font-medium text-orange-800">pendente</span>);
  return (
    <div className="space-y-2 rounded-lg border-2 border-orange-300 bg-orange-50/50 p-4" role="region" aria-label="Diferenças encontradas pelo CRM">
      <p className="text-sm font-semibold"><i className="ri-error-warning-line mr-1 text-orange-600" />Diferenças encontradas pelo CRM na sincronização</p>
      <ul className="space-y-2 text-sm">
        {revisao.diferencas.map((d, i) => {
          const chave = `${d.tipo}-${d.produto_id ?? i}`;
          if (d.tipo === "PRECO_TABELA" && d.produto_id != null) {
            const noPedido = Boolean(itens[d.produto_id]);
            const escolha = revisao.escolhas[d.produto_id];
            return (
              <li key={chave} className="rounded-md border border-orange-200 bg-white px-3 py-2">
                <p>
                  <span className="font-medium">{d.descricao ?? `Produto ${d.produto_id}`}</span>: tabela era {fmt(d.preco_tabela_capturado)}, agora {fmt(d.preco_tabela_atual)}; você digitou {fmt(d.preco_unitario)}.
                  {noPedido ? resolvido(Boolean(escolha)) : <span className="ml-2 text-xs text-muted-foreground">(item retirado do pedido)</span>}
                </p>
                {noPedido && (
                  <div className="mt-1.5 flex flex-wrap gap-3 text-xs">
                    <label className="flex items-center gap-1.5"><input type="radio" name={`preco-${d.produto_id}`} checked={escolha === "digitado"} onChange={() => onEscolherPreco(d, "digitado")} />Manter preço digitado ({fmt(d.preco_unitario)})</label>
                    <label className="flex items-center gap-1.5"><input type="radio" name={`preco-${d.produto_id}`} checked={escolha === "tabela"} onChange={() => onEscolherPreco(d, "tabela")} />Usar novo preço da tabela ({fmt(d.preco_tabela_atual)})</label>
                  </div>
                )}
              </li>
            );
          }
          if (d.tipo === "PRODUTO_INDISPONIVEL" && d.produto_id != null) {
            const noPedido = Boolean(itens[d.produto_id]) && parseNumero(itens[d.produto_id].quantidade) > 0;
            return (
              <li key={chave} className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-orange-200 bg-white px-3 py-2">
                <span><span className="font-medium">{d.descricao ?? `Produto ${d.produto_id}`}</span>{d.codigo ? ` (${d.codigo})` : ""}: saiu da tabela do cliente ou foi inativado. Precisa ser removido.{resolvido(!noPedido)}</span>
                {noPedido && <button type="button" onClick={() => onRemover(d.produto_id!)} className="rounded-md border border-rose-200 px-2.5 py-1 text-xs font-medium text-rose-700 hover:bg-rose-50"><i className="ri-delete-bin-line mr-1" />Remover item</button>}
              </li>
            );
          }
          if (d.tipo === "CONDICAO_INATIVA") {
            const ok = Boolean(opcoes?.condicoesPagamento.some((c) => c.descricao === pedido.condicao_pagamento));
            return <li key={chave} className="rounded-md border border-orange-200 bg-white px-3 py-2">{d.mensagem} Use o campo "Condição de pagamento".{resolvido(ok)}</li>;
          }
          if (d.tipo === "TIPO_PEDIDO_INATIVO") {
            const ok = Boolean(opcoes?.tiposPedido.some((t) => t.descricao === pedido.tipo_pedido));
            return <li key={chave} className="rounded-md border border-orange-200 bg-white px-3 py-2">{d.mensagem} Use o campo "Tipo do Pedido".{resolvido(ok)}</li>;
          }
          if (d.tipo === "NUMERO_DUPLICADO") {
            const ok = pedido.numero_interno.trim() !== "" && pedido.numero_interno.trim() !== String(d.numero_interno ?? "");
            return <li key={chave} className="rounded-md border border-orange-200 bg-white px-3 py-2">{d.mensagem}{resolvido(ok)}</li>;
          }
          if (d.tipo === "REGRA") {
            return (
              <li key={chave} className="space-y-2 rounded-md border border-orange-200 bg-white px-3 py-2">
                <p>{d.mensagem}</p>
                <RegrasPainel ocorrencias={(d.ocorrencias ?? []) as Ocorrencia[]} titulo="Regras acionadas" />
                {d.situacao === "REQUER_APROVACAO" && (
                  <label className="flex items-center gap-2 text-xs font-medium">
                    <input type="checkbox" checked={revisao.solicitarAprovacao} onChange={(e) => onSolicitarAprovacao(e.target.checked)} />
                    Solicitar aprovação do Comercial ao sincronizar (ou corrija os itens)
                  </label>
                )}
              </li>
            );
          }
          return <li key={chave} className="rounded-md border border-orange-200 bg-white px-3 py-2">{d.mensagem}</li>;
        })}
      </ul>
      <p className="text-xs text-muted-foreground">Os preços de tabela usados ao confirmar são os atuais do CRM. O pedido original fica guardado no aparelho até a sincronização.</p>
    </div>
  );
}

const VISAO_PEDIDO_KEY = "crm.pedido.formulario.visao";
