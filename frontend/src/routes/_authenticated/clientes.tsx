import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, useEffect, useRef } from "react";
import { supabase, apiFetch } from "@/integrations/supabase/client";
import { AppLayout } from "@/components/app-layout";
import { toast } from "sonner";
import { hojeLocal } from "@/lib/format";
import { gruposApi, SITUACAO_CADASTRO, type GrupoArvore, type SituacaoCadastro } from "@/lib/grupos";
import { GruposGestaoModal } from "@/components/grupos-gestao";
import { arquivoParaBase64, novaChave, pedidosApi, TAMANHO_MAX_ANEXO } from "@/lib/pedidos";
import { SeloCadastro } from "@/components/cadastro-situacao";
import { ImportarPlanilha } from "@/components/admin/importar-representantes";
import { adminApi } from "@/lib/admin";

export const Route = createFileRoute("/_authenticated/clientes")({
  head: () => ({ meta: [{ title: "Clientes — CRM" }] }),
  component: ClientesPage,
});

type Cliente = {
  id: string;
  user_id?: string | number | null;
  nome: string;
  documento: string | null;
  email: string | null;
  telefone: string | null;
  cidade: string | null;
  uf: string | null;
  status: string;
  observacoes?: string | null;
  razao_social?: string | null;
  nome_fantasia?: string | null;
  cnpj?: string | null;
  inscricao_estadual?: string | null;
  inscricao_suframa?: string | null;
  contribuinte_icms?: string | null;
  tipo_tributacao?: string | null;
  data_fundacao?: string | null;
  cep?: string | null;
  rua?: string | null;
  numero?: string | null;
  complemento?: string | null;
  bairro?: string | null;
  capital_interior?: string | null;
  regime_especial?: string | null;
  substituicao_tributaria?: string | null;
  atividade_cliente?: string | null;
  cnae_primario?: string | null;
  cnae_secundario?: string | null;
  contato_nome?: string | null;
  email_xml?: string | null;
  responsavel_financeiro?: string | null;
  email_financeiro?: string | null;
  condicao_pagamento?: string | null;
  observacoes_financeiro?: string | null;
  forma_pagamento?: string | null;
  limite_credito?: string | number | null;
  linha_credito?: string | null;
  telefone_financeiro?: string | null;
  responsavel_agendamento?: string | null;
  email_agendamento?: string | null;
  telefone_agendamento?: string | null;
  tipo_agendamento?: string | null;
  paletizado?: string | null;
  mesmo_endereco_entrega?: string | null;
  entrega_cep?: string | null;
  entrega_rua?: string | null;
  entrega_numero?: string | null;
  entrega_complemento?: string | null;
  entrega_bairro?: string | null;
  entrega_cidade?: string | null;
  entrega_uf?: string | null;
  entrega_capital_interior?: string | null;
  data_cadastro?: string | null;
  vpc?: string | number | null;
  referencia_empresa?: string | null;
  referencia_contato?: string | null;
  copiar_destinatarios_email?: string | null;
  cadastro_situacao?: string | null;
  cadastro_observacao?: string | null;
  grupo_id?: number | null;
};

// Etapa 2: arquivos escolhidos por tipo de documento (enviados depois que o cliente é gravado).
type Arquivos = Record<string, File>;

type ClienteForm = Partial<Cliente>;

const today = hojeLocal;

const initialForm: ClienteForm = {
  status: "ativo",
  inscricao_suframa: "nao",
  contribuinte_icms: "sim",
  regime_especial: "nao",
  substituicao_tributaria: "nao",
  paletizado: "nao",
  mesmo_endereco_entrega: "sim",
  copiar_destinatarios_email: "nao",
  data_cadastro: today(),
};

const estados = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];
// Capital de cada UF (para marcar "Capital ou interior" pelo CEP).
const CAPITAIS: Record<string, string> = {
  AC: "Rio Branco", AL: "Maceió", AP: "Macapá", AM: "Manaus", BA: "Salvador", CE: "Fortaleza", DF: "Brasília", ES: "Vitória", GO: "Goiânia",
  MA: "São Luís", MT: "Cuiabá", MS: "Campo Grande", MG: "Belo Horizonte", PA: "Belém", PB: "João Pessoa", PR: "Curitiba", PE: "Recife",
  PI: "Teresina", RJ: "Rio de Janeiro", RN: "Natal", RS: "Porto Alegre", RO: "Porto Velho", RR: "Boa Vista", SC: "Florianópolis",
  SP: "São Paulo", SE: "Aracaju", TO: "Palmas",
};
const semAcento = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toLowerCase();
// Campos do endereço de faturamento; os da entrega têm o mesmo nome com "entrega_" na frente.
const CAMPOS_ENDERECO = ["cep", "rua", "numero", "complemento", "bairro", "cidade", "uf", "capital_interior"] as const;
const tributacoes = ["ARBITRADO", "MEI", "NORMAL", "LUCRO PRESUMIDO", "LUCRO REAL", "REGIME ESPECIAL", "SIMPLES NACIONAL"];
const atividades = ["ATACADO", "VAREJO", "DISTRIBUIDOR"];
const formasPagamento = ["BOLETO", "PIX", "TRANSFERÊNCIA", "CARTÃO", "DINHEIRO"];
const linhasCredito = ["PADRÃO", "RESTRITA", "PREMIUM"];
const tiposAgendamento = ["EMAIL", "TELEFONE", "PORTAL", "WHATSAPP"];
const anexos = [
  "Contrato Social e/ou Certificado de MEI",
  "Balanço Patrimonial",
  "Balancete Patrimonial do Ano Corrente",
  "Relação de Faturamento do Período Anterior",
  "Defis",
  "PGDAS",
  "PGMEI",
  "Extrato do Simples Nacional",
  "Notas Fiscais de Outros Fornecedores",
  "Cartas de Anuências para SERASA",
];

function formatDate(value?: string | null) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);
  return date.toLocaleDateString("pt-BR");
}

function getRepresentativeCode(cliente: Cliente) {
  // representante_sap: código do representante no SAP (Eqp. Vendas da importação), mesmo sem usuário no CRM
  return cliente.codigo_representante ?? cliente.codigo_representante_sap ?? (cliente as { representante_sap?: string | null }).representante_sap ?? (cliente.vendedor_id ? `REP ${cliente.vendedor_id}` : "—");
}

function getCustomerStatus(cliente: Cliente) {
  return cliente.status === "ativo" ? "IMPLANTADO" : "NÃO IMPLANTADO";
}
// Paginação da lista: "1–50 de 10.935" · Anterior 1 … 4 5 6 … 219 Próxima · Por página.
function Paginacao({ pagina, porPagina, total, carregando, onPagina, onPorPagina }: {
  pagina: number; porPagina: number; total: number; carregando: boolean; onPagina: (p: number) => void; onPorPagina: (n: number) => void;
}) {
  const paginas = Math.max(1, Math.ceil(total / porPagina));
  const inicio = (pagina - 1) * porPagina + 1;
  const fim = Math.min(pagina * porPagina, total);
  const numeros: (number | "…")[] = [];
  for (let p = 1; p <= paginas; p++) {
    if (p === 1 || p === paginas || Math.abs(p - pagina) <= 1) numeros.push(p);
    else if (numeros[numeros.length - 1] !== "…") numeros.push("…");
  }
  const fmt = (n: number) => n.toLocaleString("pt-BR");
  const botao = "min-h-8 rounded-full px-3 text-xs font-medium disabled:opacity-40";
  return (
    <div className="flex flex-col items-center gap-3 text-sm text-muted-foreground sm:grid sm:grid-cols-[1fr_auto_1fr]">
      <span className="sm:justify-self-start">{fmt(inicio)}–{fmt(fim)} de {fmt(total)}{carregando ? " · carregando..." : ""}</span>
      <nav className="flex flex-wrap items-center justify-center gap-1" aria-label="Páginas">
        <button type="button" disabled={pagina <= 1} onClick={() => onPagina(pagina - 1)} className={`${botao} border border-border bg-card hover:bg-muted`}>Anterior</button>
        {numeros.map((n, i) => n === "…"
          ? <span key={`r${i}`} className="px-1">…</span>
          : <button key={n} type="button" onClick={() => onPagina(n)} aria-current={n === pagina ? "page" : undefined}
              className={`${botao} min-w-8 ${n === pagina ? "bg-primary text-white" : "hover:bg-muted"}`}>{fmt(n)}</button>)}
        <button type="button" disabled={pagina >= paginas} onClick={() => onPagina(pagina + 1)} className={`${botao} border border-border bg-card hover:bg-muted`}>Próxima</button>
      </nav>
      <label className="flex items-center gap-2 sm:justify-self-end">Por página
        <select value={porPagina} onChange={(e) => onPorPagina(Number(e.target.value))} className="min-h-8 rounded-md border border-border bg-card px-2 text-sm text-foreground">
          {[20, 50, 100].map((n) => <option key={n} value={n}>{n}</option>)}
        </select>
      </label>
    </div>
  );
}

function ClientesPage() {
  const qc = useQueryClient();
  const [search, setSearch] = useState("");
  // ?novo=1 na URL abre o formulário de inclusão.
  const [modal, setModal] = useState<Partial<Cliente> | null>(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("novo") ? {} : null);
  // Mesma chave enquanto o formulário de inclusão estiver aberto: salvar de novo depois de uma falha
  // devolve o cliente já criado (sem duplicar nem reenviar o aviso) e só envia os anexos que faltaram.
  const chaveInclusao = useRef(novaChave());
  const anexosEnviados = useRef(new Set<string>());
  const abrirModal = (c: Partial<Cliente> | null) => {
    chaveInclusao.current = novaChave();
    anexosEnviados.current = new Set();
    setModal(c);
  };
  const [viewing, setViewing] = useState<Cliente | null>(null);
  // Etapa 2: situação do cadastro de cliente novo e grupo de clientes (antes em páginas próprias).
  const [filtroCadastro, setFiltroCadastro] = useState<SituacaoCadastro | "">("");
  const [filtroGrupo, setFiltroGrupo] = useState<string>("");
  const [gerindoGrupos, setGerindoGrupos] = useState(false);
  const [importando, setImportando] = useState(false);
  const [isAdmin, setIsAdmin] = useState(false);
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setIsAdmin(String(data.user?.perfil ?? "").toUpperCase() === "ADMIN"));
  }, []);
  const { data: arvore } = useQuery({ queryKey: ["grupos-arvore", "clientes"], queryFn: () => gruposApi.arvore({}) });
  const grupos = arvore?.grupos ?? [];
  const nomeGrupo = (id?: number | null) => (id ? grupos.find((g) => g.id === Number(id))?.nome ?? null : null);
  const podeGerirGrupos = arvore?.permissoes.gerir_grupos ?? false;
  const podeVincular = arvore?.permissoes.vincular_polos ?? false;

  // A carteira pode ter milhares de clientes: a busca e os filtros são feitos no servidor, que devolve
  // só uma página (100, com "Mostrar mais"), o total e os contadores da situação do cadastro.
  const [termo, setTermo] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setTermo(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  const [porPagina, setPorPagina] = useState(50);
  const [pagina, setPagina] = useState(1);
  useEffect(() => setPagina(1), [termo, filtroCadastro, filtroGrupo, porPagina]);
  const { data: pesquisa, isFetching: buscando } = useQuery({
    queryKey: ["clientes", "pesquisa", termo, filtroCadastro, filtroGrupo, porPagina, pagina],
    queryFn: () => apiFetch<{ clientes: Cliente[]; total: number; total_carteira: number; contadores: Partial<Record<SituacaoCadastro, number>> }>(
      `/api/clientes/pesquisa?${new URLSearchParams({ q: termo, situacao: filtroCadastro, grupo: filtroGrupo, limite: String(porPagina), offset: String((pagina - 1) * porPagina) })}`),
    placeholderData: (anterior) => anterior,
  });
  const clientes = pesquisa?.clientes ?? [];

  // ?editar=ID (vindo da Minha carteira) abre o formulário de edição daquele cliente.
  const editarPendente = useRef(typeof window !== "undefined" ? Number(new URLSearchParams(window.location.search).get("editar")) || null : null);
  useEffect(() => {
    const id = editarPendente.current;
    if (!id) return;
    editarPendente.current = null;
    window.history.replaceState(null, "", window.location.pathname);
    apiFetch<{ clientes: Cliente[] }>(`/api/clientes?id=${id}`)
      .then(({ clientes: [alvo] }) => (alvo ? abrirModal(alvo) : toast.error("Cliente não encontrado na sua carteira.")))
      .catch(() => toast.error("Cliente não encontrado na sua carteira."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const save = useMutation({
    mutationFn: async ({ c: comGrupo, arquivos, grupoId }: { c: ClienteForm; arquivos: Arquivos; grupoId: number | null | undefined }) => {
      // O grupo não faz parte do cadastro genérico: é gravado pela rota do polo (com permissão e trilha próprias).
      const { grupo_id: grupoAnterior, ...c } = comGrupo;
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Sem sessão");
      const razaoSocial = String(c.razao_social ?? c.nome ?? "").trim();
      if (!razaoSocial) throw new Error("Razão social é obrigatória");
      if (!String(c.nome_fantasia ?? "").trim()) throw new Error("Nome fantasia é obrigatório");
      if (!String(c.cnpj ?? c.documento ?? "").trim()) throw new Error("CNPJ é obrigatório");

      const payload = {
        ...c,
        user_id: u.user.id,
        nome: razaoSocial,
        documento: c.cnpj ?? c.documento ?? null,
        email: c.email_xml ?? c.email ?? null,
        telefone: c.telefone ?? null,
        cidade: c.cidade ?? null,
        uf: c.uf ?? null,
        observacoes: c.observacoes ?? c.observacoes_financeiro ?? null,
      } as any;

      let clienteId: number;
      let novo = false;
      if (c.id) {
        const { error } = await supabase.from("clientes").update(payload).eq("id", c.id);
        if (error) throw error;
        clienteId = Number(c.id);
      } else {
        // Inclusão: grava o cliente (situação "Em análise") e gera um único aviso por e-mail às áreas.
        const r = await gruposApi.novoCliente({ chave_idempotencia: chaveInclusao.current, dados: { ...payload, ...(podeVincular && grupoId ? { grupo_id: grupoId } : {}) } });
        clienteId = r.cliente.id;
        novo = true;
      }
      if (c.id && podeVincular && grupoId !== undefined && (grupoId ?? null) !== (grupoAnterior ?? null)) {
        await gruposApi.vincularPolo(clienteId, grupoId);
      }
      const falhas: string[] = [];
      for (const [tipo, arquivo] of Object.entries(arquivos)) {
        if (anexosEnviados.current.has(tipo)) continue;
        try {
          await pedidosApi.anexar(clienteId, { nome: `${tipo.replace(/\s*e\/ou\s*/gi, " ou ").replace(/[\\/]/g, "-")} - ${arquivo.name}`, conteudo_base64: await arquivoParaBase64(arquivo) });
          anexosEnviados.current.add(tipo);
        } catch (e) {
          falhas.push(`${tipo}: ${(e as Error).message}`);
        }
      }
      if (falhas.length) {
        qc.invalidateQueries({ queryKey: ["clientes"] });
        throw new Error(`Cliente ${novo ? "incluído" : "salvo"}, mas ${falhas.length === 1 ? "um anexo não foi enviado" : "alguns anexos não foram enviados"}: ${falhas.join("; ")}. Corrija e clique em salvar de novo: o cliente não será duplicado.`);
      }
      return { novo, clienteId };
    },
    onSuccess: ({ novo }) => {
      toast.success(novo ? "Cliente incluído e enviado para análise. A Administração de Vendas e o Financeiro serão avisados por e-mail." : "Cliente salvo");
      qc.invalidateQueries({ queryKey: ["clientes"] });
      qc.invalidateQueries({ queryKey: ["cadastros"] });
      qc.invalidateQueries({ queryKey: ["grupos-arvore"] });
      setModal(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const vincular = useMutation({
    mutationFn: ({ polo, grupo }: { polo: number; grupo: number | null }) => gruposApi.vincularPolo(polo, grupo),
    onSuccess: (r) => {
      toast.success(r.grupo_id ? "Cliente vinculado ao grupo." : "Cliente retirado do grupo.");
      qc.invalidateQueries({ queryKey: ["clientes"] });
      qc.invalidateQueries({ queryKey: ["grupos-arvore"] });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("clientes").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Cliente removido");
      qc.invalidateQueries({ queryKey: ["clientes"] });
    },
  });

  const contadores = { EM_ANALISE: 0, PENDENCIA: 0, CONCLUIDO: 0, ...pesquisa?.contadores } as Record<SituacaoCadastro, number>;
  const filtered = clientes; // já filtrados no servidor (texto, situação e grupo)
  const total = pesquisa?.total ?? 0;
  const totalCarteira = pesquisa?.total_carteira ?? 0;

  return (
    <AppLayout title="Clientes">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h1 className="text-2xl font-semibold">Clientes</h1>
              <p className="text-sm text-muted-foreground">{totalCarteira} cadastrado{totalCarteira !== 1 ? "s" : ""}{(termo || filtroCadastro || filtroGrupo) ? ` · ${total} na busca` : ""}</p>
            </div>
            <button onClick={() => abrirModal({})} className="flex shrink-0 items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-600 sm:hidden">
              <i className="ri-add-line" /> Novo
            </button>
          </div>
          <div className="flex w-full gap-2 sm:w-auto">
            <div className="relative min-w-0 flex-1 sm:flex-none">
              <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input
                placeholder="Buscar..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-3 py-2 rounded-md border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 sm:w-64"
              />
            </div>
            {podeGerirGrupos && (
              <button type="button" onClick={() => setGerindoGrupos(true)} className="flex shrink-0 items-center gap-2 rounded-md border border-border px-3 py-2 text-sm hover:bg-muted sm:px-4">
                <i className="ri-node-tree" /> Grupos
              </button>
            )}
            {isAdmin && (
              <button type="button" onClick={() => setImportando(true)} className="hidden shrink-0 items-center gap-2 rounded-md border border-border px-4 py-2 text-sm hover:bg-muted sm:flex">
                <i className="ri-file-excel-2-line" /> Importar clientes
              </button>
            )}
            <button
              onClick={() => abrirModal({})}
              className="hidden items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-white hover:bg-primary-600 sm:flex"
            >
              <i className="ri-add-line" /> Novo cliente
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <span className="w-full text-xs font-medium text-muted-foreground sm:w-auto">Cadastro de cliente novo:</span>
          {([["", "Todos"], ...(Object.keys(SITUACAO_CADASTRO) as SituacaoCadastro[]).map((s) => [s, `${SITUACAO_CADASTRO[s].label} (${contadores[s]})`])] as [string, string][]).map(([v, l]) => (
            <button key={v || "todos"} type="button" aria-pressed={filtroCadastro === v} onClick={() => setFiltroCadastro(v as SituacaoCadastro | "")}
              className={`min-h-8 rounded-full border px-3 text-xs ${filtroCadastro === v ? "border-primary bg-primary/10 font-medium text-primary-700" : "border-border bg-card text-muted-foreground hover:bg-muted"} ${v === "PENDENCIA" && contadores.PENDENCIA ? "text-amber-800" : ""}`}>
              {l}
            </button>
          ))}
          {grupos.length > 0 && <label className="flex items-center gap-2 text-xs text-muted-foreground sm:ml-auto">Grupo
            <select value={filtroGrupo} onChange={(e) => setFiltroGrupo(e.target.value)} className="min-h-8 rounded-md border border-border bg-card px-2 text-xs text-foreground">
              <option value="">Todos</option>
              {grupos.map((g) => <option key={g.id} value={String(g.id)}>{g.nome}</option>)}
              <option value="sem">Sem grupo</option>
            </select>
          </label>}
        </div>

        <div className="space-y-2 sm:hidden">
          {filtered.length === 0 && <p className="rounded-xl border border-border bg-card py-10 text-center text-sm text-muted-foreground">Nenhum cliente encontrado.</p>}
          {filtered.map((c) => {
            const statusLabel = getCustomerStatus(c);
            return (
              <div key={c.id} className="rounded-xl border border-border bg-card p-3 shadow-sm">
                <div className="flex items-start justify-between gap-2">
                  <button type="button" onClick={() => setViewing(c)} className="min-w-0 text-left">
                    <div className="truncate text-sm font-medium text-foreground">{c.nome_fantasia ?? c.razao_social ?? c.nome ?? "—"}</div>
                    {c.nome_fantasia && <div className="truncate text-xs text-muted-foreground">{c.razao_social ?? c.nome}</div>}
                  </button>
                  <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold text-white ${statusLabel === "IMPLANTADO" ? "bg-emerald-600" : "bg-red-600"}`}>{statusLabel}</span>
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {[c.cnpj ?? c.documento, c.codigo_sap && `SAP ${c.codigo_sap}`, nomeGrupo(c.grupo_id)].filter(Boolean).join(" · ") || "—"}
                </div>
                {c.cadastro_situacao && <div className="mt-1"><SeloCadastro situacao={c.cadastro_situacao} /></div>}
                {c.cadastro_situacao === "PENDENCIA" && c.cadastro_observacao && <p className="mt-1 text-[11px] text-amber-800">{c.cadastro_observacao}</p>}
                <div className="mt-2 flex gap-1 border-t border-border pt-2">
                  <button onClick={() => setViewing(c)} className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-md border border-border text-xs text-muted-foreground"><i className="ri-eye-line" /> Ver</button>
                  <Link to="/cliente/$clienteId" params={{ clienteId: String(c.id) }} search={{ aba: "compras" } as never} className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-md border border-border text-xs text-muted-foreground"><i className="ri-pie-chart-line" /> 360°</Link>
                  <button onClick={() => abrirModal(c)} className="inline-flex h-9 flex-1 items-center justify-center gap-1 rounded-md border border-border text-xs text-muted-foreground"><i className="ri-edit-line" /> Editar</button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="hidden bg-card border border-border rounded-xl overflow-hidden shadow-sm sm:block">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[1180px] text-xs">
              <thead className="bg-muted text-muted-foreground uppercase">
                <tr>
                  <th className="text-center px-4 py-3 w-32">Ações</th>
                  <th className="text-left px-4 py-3">Razão Social do Cliente</th>
                  <th className="text-left px-4 py-3">Nome Fantasia do Cliente</th>
                  <th className="text-left px-4 py-3">Grupo</th>
                  <th className="text-left px-4 py-3">Código do Representante</th>
                  <th className="text-left px-4 py-3">Código SAP</th>
                  <th className="text-center px-4 py-3">CNPJ</th>
                  <th className="text-left px-4 py-3">Inscrição Estadual</th>
                  <th className="text-left px-4 py-3">Data de Cadastro</th>
                  <th className="text-center px-4 py-3">Status</th>
                </tr>
              </thead>
              <tbody>
                {filtered.length === 0 && (
                  <tr><td colSpan={10} className="text-center py-12 text-muted-foreground">Nenhum cliente encontrado.</td></tr>
                )}
                {filtered.map((c) => {
                  const statusLabel = getCustomerStatus(c);
                  return (
                    <tr key={c.id} className="border-t border-border hover:bg-muted/40">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          <button onClick={() => setViewing(c)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-primary" title="Visualizar">
                            <i className="ri-eye-line" />
                          </button>
                          <Link to="/cliente/$clienteId" params={{ clienteId: String(c.id) }} search={{ aba: "compras" } as never} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-primary" title="Visão 360° do cliente">
                            <i className="ri-pie-chart-line" />
                          </Link>
                          <button onClick={() => abrirModal(c)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-primary" title="Editar">
                            <i className="ri-edit-line" />
                          </button>
                          <button onClick={() => confirm("Remover este cliente?") && del.mutate(c.id)} className="inline-flex h-8 w-8 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-destructive/10 hover:text-destructive" title="Deletar">
                            <i className="ri-delete-bin-line" />
                          </button>
                        </div>
                      </td>
                      <td className="px-4 py-3 font-medium text-foreground">{c.razao_social ?? c.nome ?? "—"}</td>
                      <td className="px-4 py-3 text-muted-foreground">{c.nome_fantasia ?? "—"}</td>
                      <td className="px-4 py-3 text-muted-foreground">
                        {podeVincular ? (
                          // Troca rápida do grupo do polo, sem exigir o cadastro completo do cliente.
                          <select value={c.grupo_id ? String(c.grupo_id) : ""} disabled={vincular.isPending} aria-label={`Grupo de ${c.nome_fantasia ?? c.razao_social ?? "cliente"}`}
                            onChange={(e) => vincular.mutate({ polo: Number(c.id), grupo: e.target.value ? Number(e.target.value) : null })}
                            className="max-w-[11rem] rounded-md border border-border bg-card px-1.5 py-1 text-xs text-foreground">
                            <option value="">Sem grupo</option>
                            {grupos.filter((g) => g.ativo || g.id === Number(c.grupo_id)).map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}
                          </select>
                        ) : (nomeGrupo(c.grupo_id) ?? "—")}
                      </td>
                      <td className="px-4 py-3 text-muted-foreground">{getRepresentativeCode(c)}</td>
                      <td className="px-4 py-3 text-muted-foreground">{c.codigo_sap ?? "—"}</td>
                      <td className="px-4 py-3 text-muted-foreground">{c.cnpj ?? c.documento ?? "—"}</td>
                      <td className="px-4 py-3 text-muted-foreground">{c.inscricao_estadual ?? "—"}</td>
                      <td className="px-4 py-3 text-muted-foreground">{formatDate(c.data_cadastro ?? c.created_at)}</td>
                      <td className="px-4 py-3">
                        <span className={`inline-flex min-w-[118px] justify-center px-3 py-2 text-[11px] font-bold text-white ${statusLabel === "IMPLANTADO" ? "bg-emerald-600" : "bg-red-600"}`}>
                          {statusLabel}
                        </span>
                        {c.cadastro_situacao && (
                          <div className="mt-1 text-center" title={c.cadastro_observacao ?? undefined}><SeloCadastro situacao={c.cadastro_situacao} /></div>
                        )}
                        {c.cadastro_situacao === "PENDENCIA" && c.cadastro_observacao && (
                          <p className="mt-1 max-w-[12rem] text-[11px] text-amber-800">{c.cadastro_observacao}</p>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
        {total > 0 && (
          <Paginacao pagina={pagina} porPagina={porPagina} total={total} carregando={buscando}
            onPagina={(p) => { setPagina(p); window.scrollTo({ top: 0, behavior: "smooth" }); }} onPorPagina={setPorPagina} />
        )}
      </div>

      {modal && <ClienteModal initial={modal} onClose={() => setModal(null)} onSave={(c, arquivos, grupoId) => save.mutate({ c, arquivos, grupoId })} saving={save.isPending}
        grupos={grupos} podeVincular={podeVincular} nomeGrupo={nomeGrupo(modal.grupo_id)} />}
      {gerindoGrupos && <GruposGestaoModal grupos={grupos} podeDefinirCarteira={arvore?.permissoes.definir_carteira_grupo ?? false} onClose={() => setGerindoGrupos(false)} />}
      {importando && (
        <ImportarPlanilha titulo="Importar clientes" subtitulo="Cadastro de clientes do portal (SAP): uma linha por cliente" onClose={() => setImportando(false)}
          importar={adminApi.importarClientes} invalidar={["clientes"]} rotuloNome="Cliente"
          coluna={{ titulo: "Endereço · representante · busca do preço", valor: (l) => <div className="whitespace-normal">
            <div title={l.endereco_original ? `No SAP: ${l.endereco_original}` : undefined}>{l.endereco ?? "—"}</div>
            <div className="text-muted-foreground">{l.representante ?? "—"}</div>
            <div className="text-muted-foreground">{l.tabela ?? "—"}</div>
          </div> }}
          ajuda={<>
            <p><b>Colunas usadas:</b> Cliente (código SAP, a chave), Desc. Cliente, Nome 2, CNPJ, Insc. Estadual, Endereço, Local, UF, CEP, Telefone, Email,
              Cond. Pgto, Forma de Pgto, Dt Criação, Eqp. Vendas (representante), Plataforma (PL), Grp Sup. (GS) e Area Dist.</p>
            <p className="mt-1">Cliente que já existe é atualizado (célula vazia não apaga nada); o novo é criado. O endereço vem numa linha só e é separado
              em rua, número, complemento e bairro. A busca do preço fica: cliente → PL → GS → área, com as tabelas que já existem (importe os preços antes).</p>
          </>} />
      )}
      {viewing && <ClienteViewModal cliente={viewing} onClose={() => setViewing(null)} onEdit={() => { abrirModal(viewing); setViewing(null); }} />}
    </AppLayout>
  );
}

function ClienteViewModal({ cliente, onClose, onEdit }: { cliente: Cliente; onClose: () => void; onEdit: () => void }) {
  const [active, setActive] = useState(false);

  useEffect(() => {
    // Trigger transition after mounting
    const frame = requestAnimationFrame(() => setActive(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const handleClose = () => {
    setActive(false);
    setTimeout(onClose, 300); // Matches the 300ms transition duration
  };

  const rows = [
    ["Razão Social", cliente.razao_social ?? cliente.nome ?? "—"],
    ["Nome Fantasia", cliente.nome_fantasia ?? "—"],
    ["Código do Representante", getRepresentativeCode(cliente)],
    ["Código SAP", cliente.codigo_sap ?? "—"],
    ["CNPJ", cliente.cnpj ?? cliente.documento ?? "—"],
    ["Inscrição Estadual", cliente.inscricao_estadual ?? "—"],
    ["Cidade/UF", [cliente.cidade, cliente.uf].filter(Boolean).join(" - ") || "—"],
    ["Telefone", cliente.telefone ?? "—"],
    ["Email XML", cliente.email_xml ?? cliente.email ?? "—"],
    ["Data de Cadastro", formatDate(cliente.data_cadastro ?? cliente.created_at)],
    ["Status", getCustomerStatus(cliente)],
  ];

  return (
    <div className="fixed inset-0 z-50 flex justify-end overflow-hidden">
      {/* Backdrop */}
      <div 
        className={`absolute inset-0 bg-black/40 transition-opacity duration-300 ease-in-out ${
          active ? "opacity-100" : "opacity-0"
        }`} 
        onClick={handleClose} 
      />
      
      {/* Sidebar Panel */}
      <div 
        className={`relative bg-card w-full max-w-md md:max-w-lg h-full border-l border-border shadow-2xl flex flex-col z-10 transition-transform duration-300 ease-out transform ${
          active ? "translate-x-0" : "translate-x-full"
        }`}
      >
        <div className="flex items-center justify-between px-6 py-5 border-b border-border">
          <div>
            <h3 className="font-semibold text-lg text-foreground">Visualizar cliente</h3>
            <p className="text-sm text-muted-foreground">{cliente.razao_social ?? cliente.nome}</p>
          </div>
          <button onClick={handleClose} className="text-muted-foreground hover:text-foreground p-1.5 rounded-md hover:bg-muted transition-colors">
            <i className="ri-close-line text-xl" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-6 space-y-3">
          <div className="grid gap-3">
            {rows.map(([label, value]) => (
              <div key={label} className="rounded-lg border border-border bg-muted/10 p-3 hover:bg-muted/20 transition-colors">
                <p className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{label}</p>
                <p className="mt-1 text-sm font-medium text-foreground">{value}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="p-4 border-t border-border bg-muted/20 flex justify-end gap-2">
          <button type="button" onClick={handleClose} className="px-4 py-2 rounded-md border border-border text-sm hover:bg-muted transition-colors">
            Fechar
          </button>
          <button type="button" onClick={onEdit} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 transition-colors">
            Editar
          </button>
        </div>
      </div>
    </div>
  );
}

function ClienteModal({
  initial, onClose, onSave, saving, grupos, podeVincular, nomeGrupo,
}: {
  initial: ClienteForm; onClose: () => void; onSave: (c: ClienteForm, arquivos: Arquivos, grupoId: number | null | undefined) => void; saving: boolean;
  grupos: GrupoArvore[]; podeVincular: boolean; nomeGrupo: string | null;
}) {
  const [form, setForm] = useState<ClienteForm>({ ...initialForm, ...initial });
  const [grupoId, setGrupoId] = useState<number | null>(initial.grupo_id ? Number(initial.grupo_id) : null);
  const [arquivos, setArquivos] = useState<Arquivos>({});
  const escolher = (tipo: string, arquivo: File | null | undefined) => {
    if (!arquivo) return;
    if (arquivo.size > TAMANHO_MAX_ANEXO) { toast.error(`${arquivo.name}: arquivo acima de 10 MB.`); return; }
    if (!/\.(pdf|jpe?g|png)$/i.test(arquivo.name)) { toast.error(`${arquivo.name}: envie PDF, JPG ou PNG.`); return; }
    setArquivos((a) => ({ ...a, [tipo]: arquivo }));
  };
  const [openSections, setOpenSections] = useState<string[]>(["faturamento"]);
  // Duas formas de preencher (escolha do usuário, guardada no navegador): seções empilhadas ou abas.
  const [visao, setVisao] = useState<VisaoFormulario>(() =>
    (typeof window !== "undefined" && window.localStorage.getItem(VISAO_FORMULARIO_KEY) === "abas") ? "abas" : "secoes");
  const [aba, setAba] = useState<SecaoId>("faturamento");
  const corpoRef = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(false);
  // Condições de pagamento do cadastro (tabela condicoes_pagamento); mantém o valor já gravado no cliente.
  const { data: listas } = useQuery({
    queryKey: ["comercial-listas"],
    queryFn: () => apiFetch<{ condicoesPagamento: { descricao: string }[] }>("/api/comercial/listas"),
  });
  const condicoes = Array.from(new Set([
    ...(listas?.condicoesPagamento ?? []).map((c) => c.descricao),
    ...(form.condicao_pagamento ? [form.condicao_pagamento] : []),
  ]));

  useEffect(() => {
    const frame = requestAnimationFrame(() => setActive(true));
    return () => cancelAnimationFrame(frame);
  }, []);

  const handleClose = () => {
    setActive(false);
    setTimeout(onClose, 300); // Matches the 300ms transition
  };

  const set = (k: keyof Cliente, v: string) => setForm((f) => ({ ...f, [k]: v }));

  // Entrega "mesmo endereço de faturamento": os campos da entrega copiam o faturamento (travados) e acompanham as mudanças.
  const mesmoEndereco = (form.mesmo_endereco_entrega ?? "sim") === "sim";
  useEffect(() => {
    if (!mesmoEndereco) return;
    const copia = Object.fromEntries(CAMPOS_ENDERECO.map((c) => [`entrega_${c}`, String(form[c] ?? "")]));
    if (Object.entries(copia).some(([k, v]) => String(form[k as keyof Cliente] ?? "") !== v)) setForm((f) => ({ ...f, ...copia }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mesmoEndereco, ...CAMPOS_ENDERECO.map((c) => form[c])]);
  function mudarMesmoEndereco(v: string) {
    if (v === "nao") setForm((f) => ({ ...f, mesmo_endereco_entrega: "nao", ...Object.fromEntries(CAMPOS_ENDERECO.map((c) => [`entrega_${c}`, ""])) }));
    else set("mesmo_endereco_entrega", "sim");
  }

  // CEP com 8 dígitos: busca no ViaCEP (só o CEP é enviado) e preenche o que estiver vazio; depois vai para o Número.
  const ultimoCep = useRef<Record<string, string>>({});
  async function mudarCep(prefixo: "" | "entrega_", valor: string) {
    set(`${prefixo}cep` as keyof Cliente, valor);
    const cep = valor.replace(/\D/g, "");
    if (cep.length !== 8 || ultimoCep.current[prefixo] === cep) return;
    ultimoCep.current[prefixo] = cep;
    try {
      const r = await fetch(`https://viacep.com.br/ws/${cep}/json/`);
      const d = r.ok ? await r.json() as { erro?: unknown; logradouro?: string; bairro?: string; localidade?: string; uf?: string } : { erro: true };
      if (d.erro || !d.uf) throw new Error();
      const achado: Record<string, string> = {
        rua: d.logradouro ?? "", bairro: d.bairro ?? "", cidade: d.localidade ?? "", uf: d.uf,
        capital_interior: semAcento(d.localidade ?? "") === semAcento(CAPITAIS[d.uf] ?? "") ? "CAPITAL" : "INTERIOR",
      };
      setForm((f) => {
        const novo = { ...f };
        for (const [campo, v] of Object.entries(achado)) {
          const k = `${prefixo}${campo}` as keyof Cliente;
          if (v && String(f[k] ?? "").trim() === "") (novo as Record<string, unknown>)[k] = v;
        }
        return novo;
      });
      requestAnimationFrame(() => corpoRef.current?.querySelector<HTMLInputElement>(`[data-nome="${prefixo}numero"]`)?.focus());
    } catch {
      toast.error("CEP não encontrado: preencha o endereço.");
    }
  }

  // Campos obrigatórios de cada seção (os mesmos marcados com *), para o progresso e o avanço automático.
  const obrigatorios: Record<SecaoId, [string, unknown][]> = {
    faturamento: [["Razão social", form.razao_social ?? form.nome], ["Nome fantasia", form.nome_fantasia], ["CNPJ", form.cnpj ?? form.documento],
      ["Inscrição estadual", form.inscricao_estadual], ["Tipo de tributação", form.tipo_tributacao], ["CEP", form.cep], ["Rua", form.rua],
      ["Número", form.numero], ["Bairro", form.bairro], ["Estado", form.uf], ["Cidade", form.cidade], ["Capital ou interior", form.capital_interior],
      ["Telefone", form.telefone]],
    contato: [["Contato", form.contato_nome], ["E-mail para XML", form.email_xml ?? form.email], ["Telefone", form.telefone]],
    financeiro: [["Responsável", form.responsavel_financeiro], ["E-mail", form.email_financeiro], ["Condição de pagamento", form.condicao_pagamento],
      ["Forma de pagamento", form.forma_pagamento], ["Telefone", form.telefone_financeiro]],
    agendamento: [["Responsável", form.responsavel_agendamento], ["E-mail", form.email_agendamento], ["Telefone", form.telefone_agendamento]],
    entrega: [["CEP", form.entrega_cep], ["Rua", form.entrega_rua], ["Número", form.entrega_numero], ["Bairro", form.entrega_bairro],
      ["Cidade", form.entrega_cidade], ["Estado", form.entrega_uf], ["Capital ou interior", form.entrega_capital_interior]],
    demais: [["Data do cadastro", form.data_cadastro ?? today()], ["VPC%", form.vpc]],
    referencias: [["Empresas", form.referencia_empresa], ["Contato", form.referencia_contato]],
    anexos: [],
  };
  const pendentes = (id: SecaoId) => obrigatorios[id].filter(([, v]) => String(v ?? "").trim() === "").map(([rotulo]) => rotulo);
  const completa = (id: SecaoId) => obrigatorios[id].length > 0 && pendentes(id).length === 0;

  // Avanço automático: quando os obrigatórios da seção em que a pessoa está ficam completos, vai para a próxima.
  // Campo de texto: avança ao sair da seção (Tab ou clique fora), para não pular no meio da digitação nem antes dos
  // campos opcionais. Lista/opção no último campo da seção: avança na hora.
  const completasAntes = useRef<Record<string, boolean> | null>(null);
  // telefoneFinal: o telefone (último campo da seção) acabou de chegar a 11 dígitos.
  const mudanca = useRef<{ secao: SecaoId | null; escolhaFinal: boolean; telefoneFinal?: boolean }>({ secao: null, escolhaFinal: false });
  const aguardandoSaida = useRef<SecaoId | null>(null);
  const abertaAutomatica = useRef<{ id: string; em: number } | null>(null);

  function focarSecao(id: SecaoId) {
    requestAnimationFrame(() => requestAnimationFrame(() => {
      const caixa = corpoRef.current?.querySelector<HTMLElement>(`[data-secao="${id}"]`);
      if (!caixa) return;
      caixa.closest("section, [data-painel]")?.scrollIntoView({ behavior: "smooth", block: "start" });
      const campos = Array.from(caixa.querySelectorAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>("input:not([type=radio]):not([type=file]), select, textarea"));
      (campos.find((c) => c.required && !c.value) ?? campos[0])?.focus({ preventScroll: true });
    }));
  }

  function avancar(id: SecaoId) {
    aguardandoSaida.current = null;
    const proxima = SECOES[SECOES.findIndex((s) => s.id === id) + 1]?.id;
    if (!proxima) return;
    if (visao === "abas") setAba(proxima);
    else {
      abertaAutomatica.current = { id: proxima, em: Date.now() };
      setOpenSections((atual) => [...atual.filter((s) => s !== id && s !== proxima), proxima]);
    }
    focarSecao(proxima);
  }

  useEffect(() => {
    const agora = Object.fromEntries(SECOES.map((s) => [s.id, completa(s.id)]));
    const antes = completasAntes.current;
    completasAntes.current = agora;
    if (!antes) return; // na abertura (edição de cliente já completo) não pula nada
    const id = mudanca.current.secao;
    if (!id) return;
    // A seção já fica "completa" no 1º dígito do telefone; com 11 dígitos avança mesmo assim.
    if (agora[id] && mudanca.current.telefoneFinal) avancar(id);
    else if (!antes[id] && agora[id]) {
      if (mudanca.current.escolhaFinal) avancar(id);
      else aguardandoSaida.current = id;
    } else if (!agora[id] && aguardandoSaida.current === id) aguardandoSaida.current = null;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [form]);

  const eventosSecao = (id: SecaoId) => ({
    "data-secao": id,
    onChangeCapture: (e: React.FormEvent<HTMLDivElement>) => {
      const alvo = e.target as HTMLInputElement | HTMLSelectElement;
      const telefoneCompleto = alvo.hasAttribute("data-telefone") && alvo.value.replace(/\D/g, "").length === 11;
      const escolha = telefoneCompleto || alvo.tagName === "SELECT" || (alvo as HTMLInputElement).type === "radio" || (alvo as HTMLInputElement).type === "date";
      const campos = Array.from(e.currentTarget.querySelectorAll("input, select, textarea"));
      const doCampo = alvo.closest("[data-campo]");
      const depois = campos.slice(campos.indexOf(alvo) + 1).filter((c) => c.closest("[data-campo]") !== doCampo);
      mudanca.current = { secao: id, escolhaFinal: escolha && depois.length === 0, telefoneFinal: telefoneCompleto && depois.length === 0 };
    },
    onBlur: (e: React.FocusEvent<HTMLDivElement>) => {
      const caixa = e.currentTarget;
      if (aguardandoSaida.current !== id) return;
      window.setTimeout(() => {
        if (aguardandoSaida.current !== id || caixa.contains(document.activeElement)) return;
        if (completa(id)) avancar(id);
      }, 0);
    },
  });

  const toggleSection = (section: string) => {
    const auto = abertaAutomatica.current;
    // Clique no cabeçalho da seção que acabou de abrir sozinha: não fecha de novo.
    if (auto && auto.id === section && Date.now() - auto.em < 600) { abertaAutomatica.current = null; return; }
    setOpenSections((current) => current.includes(section) ? current.filter((item) => item !== section) : [...current, section]);
  };

  function mudarVisao(nova: VisaoFormulario) {
    if (nova === visao) return;
    setVisao(nova);
    window.localStorage.setItem(VISAO_FORMULARIO_KEY, nova);
    if (nova === "abas") setAba((SECOES.find((s) => openSections.includes(s.id))?.id) ?? "faturamento");
    else setOpenSections([aba]);
  }

  const statusSecao = (id: SecaoId) => {
    if (!obrigatorios[id].length) return <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium normal-case text-slate-500">opcional</span>;
    const faltam = pendentes(id);
    return faltam.length === 0
      ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-medium normal-case text-emerald-700"><i className="ri-check-line" /> completo</span>
      : <span title={`Falta: ${faltam.join(", ")}`} className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-medium normal-case text-amber-800">{faltam.length} obrigatório(s) pendente(s)</span>;
  };

  const conteudos: Record<SecaoId, React.ReactNode> = {
    faturamento: (
      <>
            <TextField label="Razão Social" required value={form.razao_social ?? form.nome ?? ""} onChange={(v) => set("razao_social", v)} wide />
            <TextField label="Nome Fantasia" required value={form.nome_fantasia ?? ""} onChange={(v) => set("nome_fantasia", v)} wide />
            <TextField label="CNPJ" required value={form.cnpj ?? form.documento ?? ""} onChange={(v) => set("cnpj", v)} />
            <TextField label="Inscrição Estadual" required value={form.inscricao_estadual ?? ""} onChange={(v) => set("inscricao_estadual", v)} />
            <RadioField label="Possui Inscrição SUFRAMA?" required value={form.inscricao_suframa ?? "nao"} onChange={(v) => set("inscricao_suframa", v)} />
            <RadioField label="Contribuinte do ICMS?" required value={form.contribuinte_icms ?? "sim"} onChange={(v) => set("contribuinte_icms", v)} />
            <SelectField label="Tipo de Tributação" required value={form.tipo_tributacao ?? ""} onChange={(v) => set("tipo_tributacao", v)} options={tributacoes} />
            <TextField label="Data da Fundação" type="date" value={form.data_fundacao ?? ""} onChange={(v) => set("data_fundacao", v)} />
            <TextField label="CEP" required inputMode="numeric" value={form.cep ?? ""} onChange={(v) => mudarCep("", v)} />
            <TextField label="Rua" required value={form.rua ?? ""} onChange={(v) => set("rua", v)} wide />
            <TextField label="Número" required nome="numero" value={form.numero ?? ""} onChange={(v) => set("numero", v)} />
            <TextField label="Complemento" value={form.complemento ?? ""} onChange={(v) => set("complemento", v)} />
            <TextField label="Bairro" required value={form.bairro ?? ""} onChange={(v) => set("bairro", v)} />
            <SelectField label="Estado" required value={form.uf ?? ""} onChange={(v) => set("uf", v)} options={estados} />
            <TextField label="Cidade" required value={form.cidade ?? ""} onChange={(v) => set("cidade", v)} />
            <SelectField label="Capital ou Interior?" required value={form.capital_interior ?? ""} onChange={(v) => set("capital_interior", v)} options={["CAPITAL", "INTERIOR"]} />
            <RadioField label="Regime Especial?" value={form.regime_especial ?? "nao"} onChange={(v) => set("regime_especial", v)} />
            <RadioField label="Possui Substituição Tributária?" required value={form.substituicao_tributaria ?? "nao"} onChange={(v) => set("substituicao_tributaria", v)} />
            <SelectField label="Atividade do Cliente" value={form.atividade_cliente ?? ""} onChange={(v) => set("atividade_cliente", v)} options={atividades} />
            <TextField label="CNAE Primário" value={form.cnae_primario ?? ""} onChange={(v) => set("cnae_primario", v)} />
            <TextField label="CNAE Secundário" value={form.cnae_secundario ?? ""} onChange={(v) => set("cnae_secundario", v)} />
            <TextField label="Telefone" required telefone value={form.telefone ?? ""} onChange={(v) => set("telefone", v)} />
      </>
    ),

    contato: (
      <>
            <TextField label="Contato" required value={form.contato_nome ?? ""} onChange={(v) => set("contato_nome", v)} wide />
            <TextField label="Email para XML" required value={form.email_xml ?? form.email ?? ""} onChange={(v) => set("email_xml", v)} wide />
            <TextField label="Telefone" required telefone value={form.telefone ?? ""} onChange={(v) => set("telefone", v)} />
      </>
    ),

    financeiro: (
      <>
            <TextField label="Responsável" required value={form.responsavel_financeiro ?? ""} onChange={(v) => set("responsavel_financeiro", v)} />
            <TextField label="Email" required value={form.email_financeiro ?? ""} onChange={(v) => set("email_financeiro", v)} wide />
            <SelectField label="Condição de Pagamento" required value={form.condicao_pagamento ?? ""} onChange={(v) => set("condicao_pagamento", v)} options={condicoes} />
            <TextareaField label="Observações" value={form.observacoes_financeiro ?? ""} onChange={(v) => set("observacoes_financeiro", v)} wide />
            <SelectField label="Forma de Pagamento" required value={form.forma_pagamento ?? ""} onChange={(v) => set("forma_pagamento", v)} options={formasPagamento} />
            <TextField label="Sugestão de Limite de Crédito" value={String(form.limite_credito ?? "")} onChange={(v) => set("limite_credito", v)} />
            <SelectField label="Linha de Crédito" value={form.linha_credito ?? ""} onChange={(v) => set("linha_credito", v)} options={linhasCredito} />
            <TextField label="Telefone" required telefone value={form.telefone_financeiro ?? ""} onChange={(v) => set("telefone_financeiro", v)} />
      </>
    ),

    agendamento: (
      <>
            <TextField label="Responsável" required value={form.responsavel_agendamento ?? ""} onChange={(v) => set("responsavel_agendamento", v)} />
            <TextField label="Email" required value={form.email_agendamento ?? ""} onChange={(v) => set("email_agendamento", v)} wide />
            <TextField label="Telefone" required telefone value={form.telefone_agendamento ?? ""} onChange={(v) => set("telefone_agendamento", v)} />
            <SelectField label="Tipo de Agendamento" value={form.tipo_agendamento ?? ""} onChange={(v) => set("tipo_agendamento", v)} options={tiposAgendamento} />
            <RadioField label="Paletizado?" value={form.paletizado ?? "nao"} onChange={(v) => set("paletizado", v)} />
      </>
    ),

    entrega: (
      <>
            <RadioField label="Mesmo endereço de faturamento?" required value={form.mesmo_endereco_entrega ?? "sim"} onChange={mudarMesmoEndereco} />
            <TextField label="CEP" required inputMode="numeric" disabled={mesmoEndereco} value={form.entrega_cep ?? ""} onChange={(v) => mudarCep("entrega_", v)} />
            <TextField label="Rua" required disabled={mesmoEndereco} value={form.entrega_rua ?? ""} onChange={(v) => set("entrega_rua", v)} wide />
            <TextField label="Número" required nome="entrega_numero" disabled={mesmoEndereco} value={form.entrega_numero ?? ""} onChange={(v) => set("entrega_numero", v)} />
            <TextField label="Complemento" disabled={mesmoEndereco} value={form.entrega_complemento ?? ""} onChange={(v) => set("entrega_complemento", v)} />
            <TextField label="Bairro" required disabled={mesmoEndereco} value={form.entrega_bairro ?? ""} onChange={(v) => set("entrega_bairro", v)} />
            <TextField label="Cidade" required disabled={mesmoEndereco} value={form.entrega_cidade ?? ""} onChange={(v) => set("entrega_cidade", v)} />
            <SelectField label="Estado" required disabled={mesmoEndereco} value={form.entrega_uf ?? ""} onChange={(v) => set("entrega_uf", v)} options={estados} />
            <SelectField label="Capital ou Interior?" required disabled={mesmoEndereco} value={form.entrega_capital_interior ?? ""} onChange={(v) => set("entrega_capital_interior", v)} options={["CAPITAL", "INTERIOR"]} />
      </>
    ),

    demais: (
      <>
            <TextField label="Data do Cadastro" required type="date" value={form.data_cadastro ?? today()} onChange={(v) => set("data_cadastro", v)} />
            <TextField label="VPC%" required value={String(form.vpc ?? "")} onChange={(v) => set("vpc", v)} />
            <TextareaField label="Observações" value={form.observacoes ?? ""} onChange={(v) => set("observacoes", v)} wide />
      </>
    ),

    referencias: (
      <>
            <TextField label="Empresas" required value={form.referencia_empresa ?? ""} onChange={(v) => set("referencia_empresa", v)} />
            <TextField label="Contato" required value={form.referencia_contato ?? ""} onChange={(v) => set("referencia_contato", v)} />
      </>
    ),

    anexos: (
      <>
            <div className="md:col-span-2 space-y-4">
              <p className="text-xs text-muted-foreground">PDF, JPG ou PNG, até 10 MB cada. Os arquivos são enviados ao salvar e ficam na aba Anexos do cliente.</p>
              {anexos.map((anexo) => (
                <div key={anexo} className="grid gap-2 md:grid-cols-[240px_160px_1fr] md:items-center">
                  <span className="text-xs text-muted-foreground">{anexo}</span>
                  <label className="inline-flex h-9 w-fit items-center rounded-md bg-muted px-3 text-xs font-medium text-foreground cursor-pointer hover:bg-muted/80">
                    Selecionar arquivo...
                    <input type="file" accept=".pdf,.jpg,.jpeg,.png,application/pdf,image/jpeg,image/png" className="hidden"
                      onChange={(e) => { escolher(anexo, e.target.files?.[0]); e.target.value = ""; }} />
                  </label>
                  <div onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); escolher(anexo, e.dataTransfer.files?.[0]); }}
                    className="flex min-h-14 items-center justify-center gap-2 rounded border border-dashed border-border px-2 text-xs text-muted-foreground">
                    {arquivos[anexo] ? (
                      <>
                        <i className="ri-file-check-line text-emerald-600" />
                        <span className="truncate text-foreground">{arquivos[anexo].name}</span>
                        <button type="button" aria-label={`Remover ${arquivos[anexo].name}`} onClick={() => setArquivos((a) => { const n = { ...a }; delete n[anexo]; return n; })}
                          className="text-rose-600 hover:underline">remover</button>
                      </>
                    ) : "Arraste um arquivo e solte-o aqui"}
                  </div>
                </div>
              ))}
              <RadioField label="Deseja copiar destinatários de email?" value={form.copiar_destinatarios_email ?? "nao"} onChange={(v) => set("copiar_destinatarios_email", v)} />
            </div>
      </>
    ),

  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center p-4 overflow-y-auto">
      {/* Backdrop */}
      <div 
        className={`fixed inset-0 bg-black/50 transition-opacity duration-300 ease-in-out ${
          active ? "opacity-100" : "opacity-0"
        }`}
        onClick={handleClose}
      />
      
      {/* Modal Container */}
      <div 
        className={`relative bg-card rounded-xl w-full max-w-5xl border border-border shadow-xl my-6 z-10 transition-all duration-300 ease-out transform ${
          active ? "opacity-100 scale-100 translate-y-0" : "opacity-0 scale-95 translate-y-4"
        }`}
      >
        <div className="flex items-center justify-between px-6 py-4 border-b border-border sticky top-0 bg-card rounded-t-xl z-10">
          <h3 className="font-semibold">{initial.id ? "Editar cliente" : "Novo cliente"}</h3>
          <button onClick={handleClose} className="text-muted-foreground hover:text-foreground p-1 rounded-md hover:bg-muted transition-colors">
            <i className="ri-close-line text-xl" />
          </button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); onSave(form, arquivos, podeVincular ? grupoId : undefined); }} className="p-5 space-y-5">
          {!initial.id && (
            <p className="rounded-md bg-sky-50 p-3 text-sm text-sky-900">
              <i className="ri-information-line" /> Ao incluir, o cliente fica na sua carteira com o cadastro <b>em análise</b>, e a Administração de Vendas e o Financeiro recebem um aviso por e-mail.
              Acompanhe a situação nesta tela (filtro "Cadastro de cliente novo") e na ficha do cliente.
            </p>
          )}
          {/* Sem grupo cadastrado não há o que escolher: o campo só aparece quando existe grupo (ou o cliente já tem um). */}
          {(grupos.some((g) => g.ativo) || grupoId != null || nomeGrupo) && (
          <div className="rounded-lg border border-border p-3">
            <label className="block text-xs font-medium text-muted-foreground">Grupo de clientes (filial ou unidade do grupo)
              {podeVincular ? (
                <select value={grupoId ?? ""} onChange={(e) => setGrupoId(e.target.value ? Number(e.target.value) : null)}
                  className="mt-1 block w-full rounded-md border border-border bg-card px-3 py-2 text-sm text-foreground md:w-96">
                  <option value="">Sem grupo</option>
                  {grupos.filter((g) => g.ativo || g.id === grupoId).map((g) => <option key={g.id} value={g.id}>{g.nome}</option>)}
                </select>
              ) : (
                <span className="mt-1 block text-sm text-foreground">{nomeGrupo ?? "Sem grupo"} <span className="text-xs text-muted-foreground">(o Comercial ou o Admin define o grupo)</span></span>
              )}
            </label>
          </div>
          )}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs text-muted-foreground">Ao completar os campos obrigatórios (<b className="text-destructive">*</b>) de uma parte, o formulário passa para a próxima.</p>
            <div role="group" aria-label="Forma de visualização" className="inline-flex rounded-md border border-border p-0.5 text-xs">
              {([["secoes", "Seções", "ri-list-check-2"], ["abas", "Abas", "ri-layout-top-2-line"]] as const).map(([v, rotulo, icone]) => (
                <button key={v} type="button" onClick={() => mudarVisao(v)} aria-pressed={visao === v}
                  className={`inline-flex items-center gap-1 rounded px-3 py-1.5 font-medium ${visao === v ? "bg-primary text-white" : "text-muted-foreground hover:bg-muted"}`}>
                  <i className={icone} /> {rotulo}
                </button>
              ))}
            </div>
          </div>

          <div ref={corpoRef} className="space-y-5">
            {visao === "secoes" ? SECOES.map((s, n) => (
              <FormSection key={s.id} title={s.titulo} status={statusSecao(s.id)} open={openSections.includes(s.id)} onToggle={() => toggleSection(s.id)}
                eventos={eventosSecao(s.id)}
                rodape={SECOES[n + 1] ? (
                  <button type="button" onClick={() => avancar(s.id)} className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted">
                    Próxima: {SECOES[n + 1].curto} <i className="ri-arrow-right-line" />
                  </button>
                ) : null}>
                {conteudos[s.id]}
              </FormSection>
            )) : (
              <div data-painel className="scroll-mt-20 rounded-lg border border-border">
                <div role="tablist" aria-label="Partes do cadastro" className="flex gap-1 overflow-x-auto border-b border-border bg-muted/60 p-1">
                  {SECOES.map((s) => {
                    const faltam = pendentes(s.id).length;
                    const ok = completa(s.id);
                    return (
                      <button key={s.id} type="button" role="tab" aria-selected={aba === s.id} onClick={() => { aguardandoSaida.current = null; setAba(s.id); }}
                        className={`flex shrink-0 items-center gap-1.5 rounded-md px-3 py-2 text-xs font-semibold uppercase ${aba === s.id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:bg-card/60"}`}>
                        {s.curto}
                        {ok ? <i className="ri-checkbox-circle-fill text-emerald-600" aria-label="completo" />
                          : faltam > 0 ? <span className="rounded-full bg-amber-100 px-1.5 text-[10px] text-amber-800" aria-label={`${faltam} pendente(s)`}>{faltam}</span> : null}
                      </button>
                    );
                  })}
                </div>
                <div className="flex items-center justify-between gap-2 px-4 pt-3">
                  <p className="text-xs font-semibold uppercase text-muted-foreground">{SECOES.find((s) => s.id === aba)?.titulo}</p>
                  {statusSecao(aba)}
                </div>
                <div key={aba} role="tabpanel" className="grid gap-3 p-4 md:grid-cols-2" {...eventosSecao(aba)}>
                  {conteudos[aba]}
                </div>
                <div className="flex justify-between gap-2 border-t border-border px-4 py-3">
                  {(() => {
                    const n = SECOES.findIndex((s) => s.id === aba);
                    return (<>
                      <button type="button" disabled={n === 0} onClick={() => { aguardandoSaida.current = null; setAba(SECOES[n - 1].id); focarSecao(SECOES[n - 1].id); }}
                        className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-40"><i className="ri-arrow-left-line" /> Anterior</button>
                      <button type="button" disabled={n === SECOES.length - 1} onClick={() => avancar(aba)}
                        className="inline-flex items-center gap-1 rounded-md border border-border px-3 py-1.5 text-xs font-medium hover:bg-muted disabled:opacity-40">Próxima <i className="ri-arrow-right-line" /></button>
                    </>);
                  })()}
                </div>
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={handleClose} className="px-4 py-2 rounded-md border border-border text-sm hover:bg-muted transition-colors">
              Cancelar
            </button>
            <button disabled={saving} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 transition-colors disabled:opacity-60">
              {saving ? "Salvando..." : initial.id ? "Salvar alterações" : "Incluir"}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

const inputCls = "w-full px-3 py-2 rounded-md border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

type SecaoId = "faturamento" | "contato" | "financeiro" | "agendamento" | "entrega" | "demais" | "referencias" | "anexos";
type VisaoFormulario = "secoes" | "abas";
const VISAO_FORMULARIO_KEY = "crm.cliente.formulario.visao";
const SECOES: { id: SecaoId; titulo: string; curto: string }[] = [
  { id: "faturamento", titulo: "Endereço de Faturamento", curto: "Faturamento" },
  { id: "contato", titulo: "Contato", curto: "Contato" },
  { id: "financeiro", titulo: "Financeiro", curto: "Financeiro" },
  { id: "agendamento", titulo: "Agendamento", curto: "Agendamento" },
  { id: "entrega", titulo: "Endereço de Entrega", curto: "Entrega" },
  { id: "demais", titulo: "Demais Informações", curto: "Demais" },
  { id: "referencias", titulo: "Referências Comerciais - Preenchimento Obrigatório", curto: "Referências" },
  { id: "anexos", titulo: "Anexos", curto: "Anexos" },
];

function FormSection({ title, open, onToggle, children, status, rodape, eventos }: {
  title: string; open: boolean; onToggle: () => void; children: React.ReactNode; status?: React.ReactNode; rodape?: React.ReactNode;
  eventos?: Record<string, unknown>;
}) {
  return (
    <section className="scroll-mt-20 border border-border rounded-lg overflow-hidden bg-card">
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full items-center gap-2 bg-muted px-4 py-3 text-left text-xs font-semibold uppercase text-muted-foreground transition-colors hover:bg-muted/80"
        aria-expanded={open}
      >
        <i className={`${open ? "ri-arrow-down-s-fill" : "ri-arrow-right-s-fill"} text-sm text-muted-foreground`} />
        <span className="flex-1">{title}</span>
        {status}
      </button>
      {open && (
        <>
          <div className="p-4 grid gap-3 md:grid-cols-2" {...eventos}>{children}</div>
          {rodape && <div className="flex justify-end border-t border-border px-4 py-2">{rodape}</div>}
        </>
      )}
    </section>
  );
}

// nome: identifica o campo (ex.: foco em "numero" depois do CEP). telefone: com 11 dígitos conta como
// preenchido na hora (avança a seção se for o último campo). Data: ano com no máximo 4 dígitos.
function TextField({ label, required, value, onChange, type = "text", wide = false, nome, disabled, telefone, inputMode }: {
  label: string; required?: boolean; value: string; onChange: (v: string) => void; type?: string; wide?: boolean;
  nome?: string; disabled?: boolean; telefone?: boolean; inputMode?: "numeric" | "tel";
}) {
  return (
    <label data-campo className={wide ? "block md:col-span-2" : "block"}>
      <span className="text-xs font-medium uppercase text-muted-foreground">{label}{required && <b className="text-destructive"> *</b>}</span>
      <input required={required} type={type} value={value} onChange={(e) => onChange(e.target.value)} data-nome={nome} data-telefone={telefone ? "" : undefined}
        disabled={disabled} inputMode={telefone ? "tel" : inputMode} max={type === "date" ? "9999-12-31" : undefined}
        className={`${inputCls} mt-1 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 dark:disabled:bg-slate-800/60`} />
    </label>
  );
}

function SelectField({ label, required, value, onChange, options, disabled }: { label: string; required?: boolean; value: string; onChange: (v: string) => void; options: string[]; disabled?: boolean }) {
  return (
    <label data-campo className="block">
      <span className="text-xs font-medium uppercase text-muted-foreground">{label}{required && <b className="text-destructive"> *</b>}</span>
      <select required={required} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={`${inputCls} mt-1 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 dark:disabled:bg-slate-800/60`}>
        <option value="">- Selecione -</option>
        {options.map((option) => <option key={option} value={option}>{option}</option>)}
      </select>
    </label>
  );
}

function RadioField({ label, required, value, onChange }: { label: string; required?: boolean; value: string; onChange: (v: string) => void }) {
  return (
    <div data-campo className="grid content-center gap-2 min-h-[58px]">
      <span className="text-xs font-medium uppercase text-muted-foreground">{label}{required && <b className="text-destructive"> *</b>}</span>
      <div className="flex gap-4 text-xs text-foreground">
        <label className="inline-flex items-center gap-1"><input type="radio" checked={value === "sim"} onChange={() => onChange("sim")} /> SIM</label>
        <label className="inline-flex items-center gap-1"><input type="radio" checked={value === "nao"} onChange={() => onChange("nao")} /> NÃO</label>
      </div>
    </div>
  );
}

function TextareaField({ label, value, onChange, wide = false }: { label: string; value: string; onChange: (v: string) => void; wide?: boolean }) {
  return (
    <label data-campo className={wide ? "block md:col-span-2" : "block"}>
      <span className="text-xs font-medium uppercase text-muted-foreground">{label}</span>
      <textarea value={value} onChange={(e) => onChange(e.target.value)} className={`${inputCls} mt-1 min-h-20 resize-y py-2`} />
    </label>
  );
}






