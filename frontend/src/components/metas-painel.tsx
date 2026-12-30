// Etapa 5: aba "Metas" do Dashboard — meta, realizado e saldo (Quantidade / Valor / Margem), lista com % atingido e,
// para Comercial/Admin, o cadastro em lote (Nova meta / Editar lote / Duplicar / Desativar em modal). Sem página própria no menu.
// Margem: o realizado é indisponível (sem custo de produto) — a tela nunca mostra 0.
import { useMemo, useState } from "react";
import { CampoBusca } from "@/components/campo-busca";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Bar, BarChart, CartesianGrid, LabelList, Legend, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Botao, Modal } from "@/components/crm-modais";
import { fmtMoney } from "@/lib/format";
import {
  dataBr, fmtCompacto, fmtNum, fmtPct, metasApi,
  type Dimensao, type FiltrosPainel, type LoteEntrada, type LoteResultado, type Meta, type OpcoesFiltros, type TipoMeta,
} from "@/lib/indicadores";

const DIMENSOES: { chave: Dimensao; label: string }[] = [
  { chave: "quantidade", label: "Quantidade" },
  { chave: "valor", label: "Valor" },
  { chave: "margem", label: "Margem" },
];

// Tipos de meta: rótulo do botão no cadastro e da etiqueta na lista.
const TIPOS_META: { chave: TipoMeta; botao: string; etiqueta: string; cor: string }[] = [
  { chave: "CLIENTE", botao: "Cliente", etiqueta: "Cliente", cor: "bg-sky-100 text-sky-800" },
  { chave: "CLIENTE_PRODUTO", botao: "Cliente / produto", etiqueta: "Cliente/produto", cor: "bg-amber-100 text-amber-800" },
  { chave: "PRODUTO", botao: "Produto / representante", etiqueta: "Produto", cor: "bg-violet-100 text-violet-800" },
];
const tipoMeta = (t: TipoMeta) => TIPOS_META.find((x) => x.chave === t) ?? TIPOS_META[0];

const fmtDim = (d: Dimensao, v: number | null | undefined) => (v == null ? "—" : d === "valor" ? fmtMoney(v) : fmtNum(v));

export function MetasPainel({ filtros, opcoes }: { filtros: FiltrosPainel; opcoes: OpcoesFiltros | undefined }) {
  const qc = useQueryClient();
  const [dim, setDim] = useState<Dimensao>("valor");
  const [situacao, setSituacao] = useState("ativas");
  const [nomeMeta, setNomeMeta] = useState("");
  const [editando, setEditando] = useState<{ lote: Lote | null; duplicar?: boolean; varios?: boolean } | null>(null);
  const [visao, setVisao] = useState<"lotes" | "produtos">("lotes");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());
  const { data, isLoading, error } = useQuery({
    queryKey: ["metas", filtros, situacao, nomeMeta],
    queryFn: () => metasApi.listar(filtros, situacao, nomeMeta),
    placeholderData: (anterior) => anterior,
  });
  const desativar = useMutation({
    mutationFn: (m: Meta) => metasApi.desativar(m.id),
    onSuccess: () => { toast.success("Meta desativada."); qc.invalidateQueries({ queryKey: ["metas"] }); qc.invalidateQueries({ queryKey: ["relatorio", "metas"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const desativarLote = useMutation({
    // Uma a uma (a mesma rota do Desativar da meta): o histórico de cada meta registra a desativação.
    mutationFn: async (l: Lote) => { for (const m of metasDoLote(l)) if (m.ativo) await metasApi.desativar(m.id); },
    onSuccess: () => { toast.success("Lote desativado."); qc.invalidateQueries({ queryKey: ["metas"] }); qc.invalidateQueries({ queryKey: ["relatorio", "metas"] }); },
    onError: (e: Error) => { toast.error(e.message); qc.invalidateQueries({ queryKey: ["metas"] }); },
  });
  const lotes = useMemo(() => agruparLotes(data?.metas ?? []), [data?.metas]);
  const loteDe = (m: Meta) => lotes.find((l) => metasDoLote(l).includes(m)) ?? null;
  const alternar = (chave: string) => setAbertos((a) => { const n = new Set(a); if (n.has(chave)) n.delete(chave); else n.add(chave); return n; });
  const gestor = Boolean(data?.pode_gerir ?? opcoes?.pode_gerir_metas);
  const total = dim === "margem" ? null : data?.totais[dim];
  const metasDim = (data?.metas ?? []).filter((m) => (dim === "margem" ? m.meta.margem_pct != null : m.meta[dim] != null));
  const grafico = dim === "margem" ? [] : metasDim.slice(0, 12).map((m) => ({
    nome: m.alvo.length > 26 ? `${m.alvo.slice(0, 25)}…` : m.alvo,
    alvo: m.alvo,
    meta: m.meta[dim] ?? 0,
    realizado: m.realizado[dim],
  }));
  // Valor em cima da barra: completo com poucas metas; abreviado (ex.: 1,7 mil) quando as barras ficam estreitas.
  const rotuloBarra = (v: unknown) => {
    const n = Number(v);
    if (v == null || !Number.isFinite(n)) return "";
    // Espaço fixo: o recharts quebra o rótulo nos espaços quando a barra é estreita.
    const texto = grafico.length > 4 ? (dim === "valor" ? `R$ ${fmtCompacto(n)}` : fmtCompacto(n)) : fmtDim(dim, n);
    return texto.replace(/ /g, " ");
  };
  const margemMotivo = data?.margem.motivo ?? opcoes?.margem.motivo ?? "Sem custo de produto cadastrado e sem definição de margem aprovada pela empresa.";

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" role="group" aria-label="Dimensão">
          {DIMENSOES.map((d) => (
            <button key={d.chave} type="button" onClick={() => setDim(d.chave)} aria-pressed={dim === d.chave}
              className={`rounded px-3 py-1.5 text-sm ${dim === d.chave ? "bg-primary text-white" : "text-slate-600 hover:bg-slate-50"}`}>{d.label}</button>
          ))}
        </div>
        <select value={situacao} onChange={(e) => setSituacao(e.target.value)} aria-label="Situação das metas"
          className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm">
          <option value="ativas">Metas ativas</option><option value="inativas">Desativadas</option><option value="todas">Todas</option>
        </select>
        <select value={nomeMeta} onChange={(e) => setNomeMeta(e.target.value)} aria-label="Nome da meta"
          className="max-w-[220px] rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm">
          <option value="">Todos os nomes</option>
          {(data?.nomes_metas ?? []).concat(nomeMeta && nomeMeta !== "-" && !data?.nomes_metas.includes(nomeMeta) ? [nomeMeta] : []).map((n) => <option key={n} value={n}>{n}</option>)}
          <option value="-">Sem nome</option>
        </select>
        {gestor && (
          <button type="button" onClick={() => setEditando({ lote: null })} className="ml-auto flex min-h-9 items-center gap-1 rounded-md bg-primary px-3 text-sm font-medium text-white hover:bg-primary-600">
            <i className="ri-add-line" />Nova meta
          </button>
        )}
      </div>

      <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <i className="ri-error-warning-line mr-1" /><strong>Pendência — margem indisponível:</strong> {margemMotivo} A meta de margem (%) pode ser cadastrada, mas o realizado não é calculado.
      </p>

      {dim === "margem" ? (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card rotulo="Metas com margem" valor={String(data?.totais.margem.metas ?? 0)} />
          <Card rotulo="Realizado de margem" valor="Margem indisponível" aviso />
          <Card rotulo="Saldo de margem" valor="Margem indisponível" aviso />
          <Card rotulo="% atingido" valor="Margem indisponível" aviso />
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Card rotulo={`Meta (${total?.metas ?? 0} meta${total?.metas === 1 ? "" : "s"})`} valor={fmtDim(dim, total?.meta)} />
          <Card rotulo="Realizado" valor={fmtDim(dim, total?.realizado)} destaque />
          <Card rotulo="Saldo (meta − realizado)" valor={fmtDim(dim, total?.saldo)} />
          <Card rotulo="% atingido" valor={fmtPct(total?.atingido_pct)} />
        </div>
      )}

      <section className="rounded-xl border border-border bg-card p-4 shadow-sm">
        <h3 className="font-semibold">Meta × realizado {dim === "margem" ? "(margem)" : dim === "valor" ? "(valor)" : "(quantidade)"}</h3>
        <p className="mb-3 text-xs text-muted-foreground">{data?.regra}</p>
        {dim === "margem" ? (
          <p className="py-8 text-center text-sm text-muted-foreground">Margem indisponível — {margemMotivo}</p>
        ) : grafico.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{isLoading ? "Carregando..." : `Nenhuma meta de ${dim} no período e filtros escolhidos.`}</p>
        ) : (
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={grafico} margin={{ top: 22, right: 8, left: 0, bottom: 4 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="nome" fontSize={10} stroke="hsl(var(--muted-foreground))" interval={0} angle={grafico.length > 4 ? -20 : 0} textAnchor={grafico.length > 4 ? "end" : "middle"} height={grafico.length > 4 ? 60 : 30} />
                <YAxis fontSize={11} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => fmtCompacto(Number(v))} width={48} />
                <Tooltip formatter={(v: number, nome: string): [string, string] => [fmtDim(dim, v), nome === "meta" ? "Meta" : "Realizado"]} labelFormatter={(_l, p) => p?.[0]?.payload?.alvo ?? ""}
                  itemStyle={{ color: "hsl(var(--foreground))" }} />
                <Legend formatter={(v) => <span className="text-foreground">{v === "meta" ? "Meta" : "Realizado"}</span>} />
                <Bar dataKey="meta" fill="hsl(var(--chart-meta))" radius={[4, 4, 0, 0]} maxBarSize={90}>
                  <LabelList dataKey="meta" position="top" fontSize={11} fill="hsl(var(--muted-foreground))" formatter={rotuloBarra} />
                </Bar>
                <Bar dataKey="realizado" fill="hsl(var(--chart-1))" radius={[4, 4, 0, 0]} maxBarSize={90}>
                  <LabelList dataKey="realizado" position="top" fontSize={11} fontWeight={600} fill="hsl(var(--foreground))" formatter={rotuloBarra} />
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        )}
      </section>

      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" role="group" aria-label="Forma da lista">
          {([["lotes", "Agrupado por lote"], ["produtos", "Lista por produto"]] as const).map(([v, r]) => (
            <button key={v} type="button" onClick={() => setVisao(v)} aria-pressed={visao === v}
              className={`rounded px-3 py-1.5 text-sm ${visao === v ? "bg-primary text-white" : "text-slate-600 hover:bg-slate-50"}`}>{r}</button>
          ))}
        </div>
        {visao === "lotes" && lotes.length > 0 && (
          <button type="button" onClick={() => setAbertos(abertos.size ? new Set() : new Set(lotes.map((l) => l.chave)))} className="text-xs text-primary-700 hover:underline">
            {abertos.size ? "Recolher todos" : "Expandir todos"}
          </button>
        )}
      </div>

      {visao === "lotes" ? (
        <div className="space-y-2">
          {error && <p className="p-4 text-sm text-rose-700">{(error as Error).message}</p>}
          {!isLoading && lotes.length === 0 && <p className="rounded-xl border border-border bg-card py-10 text-center text-sm text-muted-foreground">Nenhuma meta para os filtros selecionados.</p>}
          {lotes.map((l) => (
            <LoteCard key={l.chave} l={l} dim={dim} aberto={abertos.has(l.chave)} gestor={gestor} ocupado={desativarLote.isPending}
              onAlternar={() => alternar(l.chave)} onEditar={() => setEditando({ lote: l })} onDuplicar={() => setEditando({ lote: l, duplicar: true })}
              onProduto={() => setEditando({ lote: l, varios: true })}
              onDesativar={() => window.confirm(`Desativar o lote "${l.nome ? `${l.nome} · ` : ""}${tituloLote(l)}" (${dataBr(l.data_inicio)} a ${dataBr(l.data_fim)}), com ${metasDoLote(l).length} meta(s)? Elas deixam de aparecer nas metas ativas; o histórico fica guardado.`) && desativarLote.mutate(l)} />
          ))}
        </div>
      ) : (
      <section className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        {error && <p className="p-4 text-sm text-rose-700">{(error as Error).message}</p>}
        <table className="w-full min-w-[860px] text-sm">
          <thead className="bg-slate-50/80 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left">Alvo</th>
              <th className="px-3 py-2 text-left">Representante</th>
              <th className="px-3 py-2 text-left">Vigência</th>
              <th className="px-3 py-2 text-right">Meta</th>
              <th className="px-3 py-2 text-right">Realizado</th>
              <th className="px-3 py-2 text-right">Saldo</th>
              <th className="px-3 py-2 text-right">% atingido</th>
              {gestor && <th className="px-3 py-2 text-center">Ações</th>}
            </tr>
          </thead>
          <tbody>
            {!isLoading && (data?.metas.length ?? 0) === 0 && (
              <tr><td colSpan={gestor ? 8 : 7} className="py-10 text-center text-muted-foreground">Nenhuma meta para os filtros selecionados.</td></tr>
            )}
            {data?.metas.map((m) => {
              const semObjetivo = dim === "margem" ? m.meta.margem_pct == null : m.meta[dim] == null;
              const pct = dim === "margem" ? null : m.atingido_pct[dim];
              return (
                <tr key={m.id} className={`border-t border-slate-100 ${m.ativo ? "" : "bg-slate-50 text-muted-foreground"}`}>
                  <td className="px-3 py-2">
                    {m.nome && <span className="mb-0.5 block text-xs font-semibold text-slate-500">{m.nome}</span>}
                    <span className={`mr-1.5 rounded-full px-2 py-0.5 text-[11px] ${tipoMeta(m.tipo).cor}`}>{tipoMeta(m.tipo).etiqueta}</span>
                    <span className="font-medium">{m.tipo === "PRODUTO" ? m.produto : m.cliente}</span>
                    {m.tipo === "CLIENTE_PRODUTO" && <span className="block text-xs text-slate-600">{m.produto}</span>}
                    {m.tipo !== "PRODUTO" && m.grupo && <span className="block text-xs text-muted-foreground">{m.grupo}</span>}
                    {!m.ativo && <span className="ml-1 text-xs">(desativada)</span>}
                  </td>
                  <td className="px-3 py-2">{m.representante ?? "—"}</td>
                  <td className="px-3 py-2 whitespace-nowrap">{dataBr(m.data_inicio)} a {dataBr(m.data_fim)}</td>
                  {dim === "margem" ? (
                    <>
                      <td className="px-3 py-2 text-right">{m.meta.margem_pct == null ? "—" : fmtPct(m.meta.margem_pct)}</td>
                      <td className="px-3 py-2 text-right text-amber-700" colSpan={3}>{semObjetivo ? "Sem meta de margem" : "Margem indisponível"}</td>
                    </>
                  ) : (
                    <>
                      <td className="px-3 py-2 text-right">{semObjetivo ? "—" : fmtDim(dim, m.meta[dim])}</td>
                      <td className="px-3 py-2 text-right font-medium">{fmtDim(dim, m.realizado[dim])}</td>
                      <td className="px-3 py-2 text-right">{semObjetivo ? "—" : fmtDim(dim, m.saldo[dim])}</td>
                      <td className="px-3 py-2 text-right">
                        {pct == null ? "—" : (
                          <span className="inline-flex items-center gap-2">
                            <span className="hidden h-1.5 w-16 overflow-hidden rounded bg-slate-100 sm:inline-block"><span className={`block h-full ${pct >= 100 ? "bg-emerald-500" : "bg-sky-500"}`} style={{ width: `${Math.min(100, pct)}%` }} /></span>
                            {fmtPct(pct)}
                          </span>
                        )}
                      </td>
                    </>
                  )}
                  {gestor && (
                    <td className="px-3 py-2 text-center whitespace-nowrap">
                      {m.ativo && <button type="button" onClick={() => setEditando({ lote: loteDe(m) })} className="rounded px-2 py-1 text-xs text-primary-700 hover:bg-primary-100"><i className="ri-edit-line mr-0.5" />Editar lote</button>}
                      {m.ativo && (
                        <button type="button" disabled={desativar.isPending}
                          onClick={() => window.confirm(`Desativar a meta "${m.nome ? `${m.nome} · ` : ""}${m.alvo}" (${dataBr(m.data_inicio)} a ${dataBr(m.data_fim)})? Ela deixa de aparecer nas metas ativas; o histórico fica guardado.`) && desativar.mutate(m)}
                          className="rounded px-2 py-1 text-xs text-rose-700 hover:bg-rose-50"><i className="ri-close-circle-line mr-0.5" />Desativar</button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>
      )}

      {editando && opcoes && (
        <LoteModal lote={editando.lote} duplicar={editando.duplicar} varios={editando.varios} opcoes={opcoes} padrao={filtros} onClose={() => setEditando(null)}
          onSalvo={(fechar) => { if (fechar) setEditando(null); qc.invalidateQueries({ queryKey: ["metas"] }); qc.invalidateQueries({ queryKey: ["relatorio", "metas"] }); }} />
      )}
    </div>
  );
}

function Card({ rotulo, valor, destaque, aviso }: { rotulo: string; valor: string; destaque?: boolean; aviso?: boolean }) {
  return (
    <div className={`rounded-xl border bg-card p-4 ${destaque ? "border-t-2 border-sky-500" : "border-border"}`}>
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className={`mt-1 font-bold ${aviso ? "text-sm text-amber-700" : "text-xl"}`}>{valor}</p>
    </div>
  );
}

const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";
const celula = "w-full min-w-[84px] rounded-md border border-slate-200 bg-white px-2 py-1.5 text-right text-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";
const rotuloCls = "mb-1 block text-xs font-medium text-slate-600";
const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

// ─── Lote: metas do mesmo cliente (ou representante, nas de produto), período e nome ─────────────────────────
// Não há coluna de lote no banco: a tela agrupa por essa chave. A meta de cliente do mesmo período e nome é a
// "meta do cliente" do lote (conta todas as compras do cliente, não só os produtos da grade).
type Lote = {
  chave: string; tipo: TipoMeta; nome: string | null; cliente_id: number | null; cliente: string | null;
  vendedor_id: number | null; representante: string | null; data_inicio: string; data_fim: string; ativo: boolean; observacao: string | null;
  itens: Meta[]; metaCliente: Meta | null;
};

function agruparLotes(metas: Meta[]): Lote[] {
  const mapa = new Map<string, Lote>();
  for (const m of metas) {
    const doCliente = m.tipo !== "PRODUTO";
    const chave = [doCliente ? `C${m.cliente_id}` : `P${m.vendedor_id}`, m.data_inicio, m.data_fim, (m.nome ?? "").toLowerCase(), m.ativo ? 1 : 0].join("|");
    let l = mapa.get(chave);
    if (!l) {
      l = { chave, tipo: m.tipo, nome: m.nome, cliente_id: doCliente ? m.cliente_id : null, cliente: m.cliente, vendedor_id: m.vendedor_id, representante: m.representante,
        data_inicio: m.data_inicio, data_fim: m.data_fim, ativo: m.ativo, observacao: m.observacao, itens: [], metaCliente: null };
      mapa.set(chave, l);
    }
    if (m.tipo === "CLIENTE" && !l.metaCliente) l.metaCliente = m; else l.itens.push(m);
    l.itens.sort((a, b) => (a.produto ?? "").localeCompare(b.produto ?? "", "pt-BR"));
    if (m.tipo === "CLIENTE_PRODUTO") l.tipo = "CLIENTE_PRODUTO";
    if (!l.observacao && m.observacao) l.observacao = m.observacao;
  }
  return [...mapa.values()];
}
const metasDoLote = (l: Lote) => [...l.itens, ...(l.metaCliente ? [l.metaCliente] : [])];
const tituloLote = (l: Lote) => (l.tipo === "PRODUTO" ? l.representante ?? "Representante" : l.cliente ?? "Cliente");

function somaLote(l: Lote, dim: Exclude<Dimensao, "margem">) {
  const base = (l.tipo === "CLIENTE" ? metasDoLote(l) : l.itens).filter((m) => m.meta[dim] != null);
  const meta = base.reduce((s, m) => s + (m.meta[dim] ?? 0), 0);
  const real = base.reduce((s, m) => s + m.realizado[dim], 0);
  return { tem: base.length > 0, meta, real, pct: meta > 0 ? (real / meta) * 100 : null };
}

function Progresso({ pct }: { pct: number | null }) {
  if (pct == null) return <span>—</span>;
  return (
    <span className="inline-flex items-center gap-2">
      <span className="hidden h-1.5 w-16 overflow-hidden rounded bg-slate-100 sm:inline-block"><span className={`block h-full ${pct >= 100 ? "bg-emerald-500" : "bg-sky-500"}`} style={{ width: `${Math.min(100, pct)}%` }} /></span>
      {fmtPct(pct)}
    </span>
  );
}

const objetivoTxt = (m: Meta) => [m.meta.quantidade != null ? `${fmtNum(m.meta.quantidade)} un.` : "", m.meta.valor != null ? fmtMoney(m.meta.valor) : "",
  m.meta.margem_pct != null ? `margem ${fmtPct(m.meta.margem_pct)}` : ""].filter(Boolean).join(" · ") || "—";

function LoteCard({ l, dim, aberto, gestor, ocupado, onAlternar, onEditar, onDuplicar, onProduto, onDesativar }: {
  l: Lote; dim: Dimensao; aberto: boolean; gestor: boolean; ocupado: boolean;
  onAlternar: () => void; onEditar: () => void; onDuplicar: () => void; onProduto: () => void; onDesativar: () => void;
}) {
  const t = tipoMeta(l.tipo);
  const s = dim === "margem" ? null : somaLote(l, dim);
  const linhas = l.tipo === "CLIENTE" ? metasDoLote(l) : l.itens;
  const mc = l.tipo !== "CLIENTE" ? l.metaCliente : null;
  const botao = "rounded-md border border-slate-200 px-2.5 py-1 text-xs hover:bg-slate-50 disabled:opacity-50";
  return (
    <article className={`rounded-xl border border-border bg-card shadow-sm ${l.ativo ? "" : "opacity-75"}`}>
      <div className="flex flex-wrap items-center gap-3 px-4 py-3">
        <button type="button" onClick={onAlternar} aria-expanded={aberto} className="flex min-w-[220px] flex-1 items-start gap-2 text-left">
          <i className={`ri-arrow-right-s-line mt-0.5 text-lg text-muted-foreground transition-transform ${aberto ? "rotate-90" : ""}`} aria-hidden />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="font-semibold">{tituloLote(l)}</span>
              <span className={`rounded-full px-2 py-0.5 text-[11px] ${t.cor}`}>{t.etiqueta}</span>
              {mc && <span className="rounded-full bg-sky-100 px-2 py-0.5 text-[11px] text-sky-800">Meta do cliente: {mc.meta.valor != null ? fmtMoney(mc.meta.valor) : objetivoTxt(mc)}</span>}
              {!l.ativo && <span className="text-xs text-muted-foreground">(desativado)</span>}
            </span>
            <span className="block text-xs text-muted-foreground">
              {l.nome && <strong className="text-slate-600">{l.nome} · </strong>}
              {dataBr(l.data_inicio)} a {dataBr(l.data_fim)} · {l.tipo === "CLIENTE" ? "meta do cliente" : `${l.itens.length} ${l.itens.length === 1 ? "produto" : "produtos"}`}
              {l.tipo !== "PRODUTO" && l.representante ? ` · Rep. ${l.representante}` : ""}
            </span>
          </span>
        </button>
        <div className="w-full text-xs sm:w-56">
          {s == null ? <span className="text-amber-700">Margem indisponível</span> : !s.tem ? <span className="text-muted-foreground">Sem meta de {dim}</span> : (
            <>
              <div className="flex justify-between"><span>Meta {fmtDim(dim, s.meta)}</span><span className="font-medium">{fmtPct(s.pct)}</span></div>
              <div className="mt-1 h-1.5 overflow-hidden rounded bg-slate-100"><div className={`h-full ${(s.pct ?? 0) >= 100 ? "bg-emerald-500" : "bg-sky-500"}`} style={{ width: `${Math.min(100, s.pct ?? 0)}%` }} /></div>
              <div className="mt-0.5 text-muted-foreground">Realizado {fmtDim(dim, s.real)}</div>
            </>
          )}
        </div>
        {gestor && (
          <div className="flex flex-wrap gap-1">
            {l.ativo && l.tipo !== "CLIENTE" && <button type="button" onClick={onProduto} className={`${botao} text-primary-700`}><i className="ri-add-line" /> Produto</button>}
            {l.ativo && <button type="button" onClick={onEditar} className={botao}>Editar lote</button>}
            <button type="button" onClick={onDuplicar} className={botao}>Duplicar</button>
            {l.ativo && <button type="button" disabled={ocupado} onClick={onDesativar} className={`${botao} text-rose-700`}>Desativar lote</button>}
          </div>
        )}
      </div>
      {aberto && (
        <div className="overflow-x-auto border-t border-border">
          {mc && (
            <p className="border-b border-border bg-muted/60 px-4 py-2 text-xs">
              <strong>Meta do cliente no período:</strong> {objetivoTxt(mc)} · realizado {fmtMoney(mc.realizado.valor)}
              {mc.atingido_pct.valor != null && <> ({fmtPct(mc.atingido_pct.valor)})</>} — conta todas as compras do cliente, não só os produtos abaixo.
            </p>
          )}
          <table className="w-full min-w-[720px] text-sm">
            <thead className="text-xs uppercase text-slate-500">
              <tr>
                <th className="px-4 py-2 text-left">{l.tipo === "CLIENTE" ? "Meta" : "Produto"}</th>
                <th className="px-3 py-2 text-right">Meta</th>
                <th className="px-3 py-2 text-right">Realizado</th>
                <th className="px-3 py-2 text-right">% atingido</th>
              </tr>
            </thead>
            <tbody>
              {linhas.map((m) => (
                <tr key={m.id} className="border-t border-slate-100">
                  <td className="px-4 py-2">{m.tipo === "CLIENTE" ? "Meta do cliente (todas as compras)" : m.produto}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{objetivoTxt(m)}</td>
                  <td className="px-3 py-2 text-right whitespace-nowrap">{fmtNum(m.realizado.quantidade)} un. · {fmtMoney(m.realizado.valor)}</td>
                  <td className="px-3 py-2 text-right">{dim === "margem" ? <span className="text-amber-700">Indisponível</span> : <Progresso pct={m.atingido_pct[dim]} />}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {l.observacao && <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">Observação: {l.observacao}</p>}
        </div>
      )}
    </article>
  );
}

// ─── Cadastro em lote ───────────────────────────────────────────────────────
type LinhaLote = { id?: number; produto_id: number; qtd: string; valor: string; margem: string };
// Número → texto pt-BR para a grade (valor com 2 casas: 18.000,00).
const txt = (v: number | null | undefined, dinheiro = false) => (v == null ? "" : v.toLocaleString("pt-BR", dinheiro ? { minimumFractionDigits: 2, maximumFractionDigits: 2 } : { maximumFractionDigits: 3 }));
// "1.234,56", "18.000", "1234.56", "R$ 1.234,56", "30%" → número; vazio → null; inválido → NaN.
// Ponto sem vírgula só é decimal se não estiver no formato de milhar (18.000 = dezoito mil).
const numBr = (s: string) => {
  const t = s.replace(/R\$|%|\s/g, "");
  if (!t) return null;
  if (t.includes(",") || /^\d{1,3}(\.\d{3})+$/.test(t)) return Number(t.replace(/\./g, "").replace(",", "."));
  return Number(t);
};
const isoLocal = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
function periodoRapido(tipo: "mes" | "proximo" | "trimestre" | "ano"): [string, string] {
  const h = new Date();
  const y = h.getFullYear(); const m = h.getMonth();
  if (tipo === "mes") return [isoLocal(new Date(y, m, 1)), isoLocal(new Date(y, m + 1, 0))];
  if (tipo === "proximo") return [isoLocal(new Date(y, m + 1, 1)), isoLocal(new Date(y, m + 2, 0))];
  if (tipo === "trimestre") { const q = Math.floor(m / 3) * 3; return [isoLocal(new Date(y, q, 1)), isoLocal(new Date(y, q + 3, 0))]; }
  return [`${y}-01-01`, `${y}-12-31`];
}
const resumoLote = (r: LoteResultado) => {
  const partes = [[r.criadas, "criada"], [r.alteradas, "alterada"], [r.desativadas, "desativada"]].filter(([n]) => Number(n) > 0)
    .map(([n, p]) => `${n} ${Number(n) === 1 ? `meta ${p}` : `metas ${p}s`}`);
  return partes.length ? `${partes.join(", ")}.` : "Nada mudou.";
};

type Produto = OpcoesFiltros["produtos"][number];

function LoteModal({ lote, duplicar, varios, opcoes, padrao, onClose, onSalvo }: {
  lote: Lote | null; duplicar?: boolean; varios?: boolean; opcoes: OpcoesFiltros; padrao: FiltrosPainel; onClose: () => void; onSalvo: (fechar: boolean) => void;
}) {
  const editar = Boolean(lote && !duplicar);
  const sem = (id: number) => (editar ? id : undefined);
  const [tipo, setTipo] = useState<TipoMeta>(lote?.tipo ?? "CLIENTE_PRODUTO");
  const [nome, setNome] = useState(lote?.nome ?? "");
  const [clienteId, setClienteId] = useState(lote?.cliente_id ? String(lote.cliente_id) : padrao.cliente_id ?? "");
  const [vendedorId, setVendedorId] = useState(lote?.tipo === "PRODUTO" && lote.vendedor_id ? String(lote.vendedor_id) : padrao.vendedor_id ?? "");
  const [inicio, setInicio] = useState(lote?.data_inicio ?? padrao.de);
  const [fim, setFim] = useState(lote?.data_fim ?? padrao.ate);
  const [obs, setObs] = useState(lote?.observacao ?? "");
  const [linhas, setLinhas] = useState<LinhaLote[]>(() => (lote?.itens ?? []).filter((m) => m.produto_id && m.tipo !== "CLIENTE")
    .map((m) => ({ id: sem(m.id), produto_id: m.produto_id as number, qtd: txt(m.meta.quantidade), valor: txt(m.meta.valor, true), margem: txt(m.meta.margem_pct) })));
  const mcOrig = lote?.metaCliente ?? null;
  const [mcOn, setMcOn] = useState(Boolean(mcOrig));
  const [mc, setMc] = useState({ qtd: txt(mcOrig?.meta.quantidade), valor: txt(mcOrig?.meta.valor, true), margem: txt(mcOrig?.meta.margem_pct) });
  const [painel, setPainel] = useState<"" | "varios" | "colar">(varios ? "varios" : "");
  const [erro, setErro] = useState<string | null>(null);

  const porId = useMemo(() => new Map(opcoes.produtos.map((p) => [p.id, p])), [opcoes.produtos]);
  const naGrade = useMemo(() => new Set(linhas.map((l) => l.produto_id)), [linhas]);
  const opcoesProdutos = useMemo(() => opcoes.produtos.filter((p) => p.ativo && !naGrade.has(p.id))
    .map((p) => ({ valor: String(p.id), rotulo: p.codigo ? `${p.codigo} — ${p.descricao}` : p.descricao })), [opcoes.produtos, naGrade]);
  const opcoesClientes = useMemo(() => opcoes.polos.map((p) => ({
    // Código SAP na frente do nome: a busca também acha o cliente pelo código.
    valor: String(p.id), rotulo: p.codigo_sap ? `${p.codigo_sap} · ${p.nome}` : p.nome,
    detalhe: [p.razao_social !== p.nome ? p.razao_social : "", p.cnpj ?? "", p.cidade ? `${p.cidade}${p.uf ? `/${p.uf}` : ""}` : ""].filter(Boolean).join(" · ") || undefined,
  })), [opcoes.polos]);

  const incluir = (novas: LinhaLote[]) => setLinhas((ls) => {
    const r = [...ls];
    for (const n of novas) {
      const k = r.findIndex((l) => l.produto_id === n.produto_id);
      if (k >= 0) r[k] = { ...r[k], qtd: n.qtd || r[k].qtd, valor: n.valor || r[k].valor, margem: n.margem || r[k].margem };
      else r.push(n);
    }
    return r;
  });
  const mudar = (k: number, p: Partial<LinhaLote>) => setLinhas((ls) => ls.map((l, i) => (i === k ? { ...l, ...p } : l)));
  const comProdutos = tipo !== "CLIENTE";
  const mcAtiva = tipo === "CLIENTE" || (tipo === "CLIENTE_PRODUTO" && mcOn);

  const problemas: string[] = [];
  if (tipo !== "PRODUTO" && !clienteId) problemas.push("Escolha o cliente.");
  if (tipo === "PRODUTO" && !vendedorId) problemas.push("Escolha o representante.");
  if (!inicio || !fim || fim < inicio) problemas.push("Período inválido.");
  const ruim = (vals: string[]) => { const n = vals.map(numBr); return n.some((x) => x != null && (!Number.isFinite(x) || x < 0)) ? "invalido" : n.some((x) => x != null && x > 0) ? null : "vazio"; };
  if (tipo === "CLIENTE") {
    const r = ruim([mc.qtd, mc.valor, mc.margem]);
    if (r) problemas.push(r === "vazio" ? "Informe pelo menos um objetivo: quantidade, valor ou margem." : "Objetivos devem ser números maiores ou iguais a zero.");
  } else {
    if (!linhas.length) problemas.push("Adicione pelo menos um produto à grade.");
    const k = linhas.findIndex((l) => ruim([l.qtd, l.valor, l.margem]));
    if (k >= 0) {
      const p = porId.get(linhas[k].produto_id);
      problemas.push(`${p?.codigo ?? "Produto"}: ${ruim([linhas[k].qtd, linhas[k].valor, linhas[k].margem]) === "vazio" ? "informe pelo menos um objetivo." : "número inválido."}`);
    }
    if (mcAtiva) { const v = numBr(mc.valor); if (!(v != null && Number.isFinite(v) && v > 0)) problemas.push("Informe o valor da meta do cliente (ou desmarque a opção)."); }
  }
  const somaQtd = linhas.reduce((s, l) => s + (Number(numBr(l.qtd)) || 0), 0);
  const somaValor = linhas.reduce((s, l) => s + (Number(numBr(l.valor)) || 0), 0);
  const valorCliente = Number(numBr(mc.valor)) || 0;

  const salvar = useMutation({
    mutationFn: async (repetir: boolean) => {
      const originais = editar && lote ? metasDoLote(lote).map((m) => m.id) : [];
      const ficam = new Set<number>([...(comProdutos ? linhas.map((l) => l.id ?? 0) : []), ...(mcAtiva && editar && mcOrig ? [mcOrig.id] : [])]);
      const body: LoteEntrada = {
        tipo, nome: nome.trim() || null, data_inicio: inicio, data_fim: fim, observacao: obs.trim() || null,
        cliente_id: tipo !== "PRODUTO" ? Number(clienteId) : null, vendedor_id: tipo === "PRODUTO" ? Number(vendedorId) : null,
        itens: comProdutos ? linhas.map((l) => ({ id: l.id, produto_id: l.produto_id, meta_quantidade: numBr(l.qtd), meta_valor: numBr(l.valor), meta_margem_pct: numBr(l.margem) })) : [],
        // Na de cliente/produto a tela só edita o valor da meta do cliente; quantidade e margem que ela já tenha ficam.
        meta_cliente: tipo === "CLIENTE" ? { id: editar ? mcOrig?.id : undefined, meta_quantidade: numBr(mc.qtd), meta_valor: numBr(mc.valor), meta_margem_pct: numBr(mc.margem) }
          : mcAtiva ? { id: editar ? mcOrig?.id : undefined, meta_valor: numBr(mc.valor) } : null,
        remover_ids: originais.filter((id) => !ficam.has(id)),
      };
      return { r: await metasApi.salvarLote(body), repetir };
    },
    onSuccess: ({ r, repetir }) => {
      toast.success(resumoLote(r));
      if (repetir) { setClienteId(""); setErro(null); onSalvo(false); } else onSalvo(true);
    },
    onError: (e: Error) => setErro(e.message),
  });

  const n = linhas.length;
  const rodapeTexto = tipo === "CLIENTE" ? (editar ? "A meta do cliente será atualizada." : "1 meta do cliente será criada no período.")
    : editar ? `O lote fica com ${n} ${n === 1 ? "meta de produto" : "metas de produto"}${mcAtiva ? " + 1 meta do cliente" : ""}.`
    : `${n} ${n === 1 ? "meta de produto" : "metas de produto"}${mcAtiva ? " + 1 meta do cliente" : ""} ${n + (mcAtiva ? 1 : 0) === 1 ? "será criada" : "serão criadas"} no mesmo período${tipo === "CLIENTE_PRODUTO" ? " e cliente" : ""}.`;

  return (
    <Modal largo titulo={editar ? "Editar lote de metas" : duplicar ? "Duplicar lote de metas" : "Nova meta"}
      subtitulo={editar && lote ? `${lote.nome ? `${lote.nome} · ` : ""}${tituloLote(lote)}` : "Por cliente, cliente/produto ou produto do representante — vários produtos de uma vez"}
      onClose={onClose} aviso={erro}
      rodape={<>
        <Botao onClick={onClose}>Cancelar</Botao>
        {!editar && tipo === "CLIENTE_PRODUTO" && (
          <Botao disabled={salvar.isPending || problemas.length > 0} onClick={() => { setErro(null); salvar.mutate(true); }}>Salvar e repetir para outro cliente</Botao>
        )}
        <Botao primario disabled={salvar.isPending || problemas.length > 0} onClick={() => { setErro(null); salvar.mutate(false); }}>
          {salvar.isPending ? "Salvando..." : editar ? "Salvar alterações" : tipo === "CLIENTE" ? "Salvar meta" : `Salvar metas (${n} ${n === 1 ? "produto" : "produtos"})`}
        </Botao>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className={rotuloCls}>Nome da meta (opcional)</span>
          <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} placeholder="ex.: Meta anual, Mês das mães, Black Friday" className={campo} />
        </label>
        <div>
          <span className={rotuloCls}>Tipo</span>
          <div className="grid grid-cols-3 gap-1.5">
            {TIPOS_META.map((t) => (
              <button key={t.chave} type="button" disabled={editar} onClick={() => setTipo(t.chave)} aria-pressed={tipo === t.chave}
                className={`min-h-10 rounded-md border px-2 text-xs disabled:cursor-not-allowed ${tipo === t.chave ? "border-primary bg-primary-100 font-medium text-primary-700" : "border-slate-200 text-slate-600"}`}>
                {t.botao}
              </button>
            ))}
          </div>
        </div>
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">Metas podem coexistir no ano; uma venda conta em todas as metas cujo período a inclui.{editar ? " O tipo do lote não muda." : ""}</p>

      {tipo === "PRODUTO" ? (
        <label className="block"><span className={rotuloCls}>Representante</span>
          <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)} className={campo} disabled={editar}>
            <option value="">Selecione</option>
            {opcoes.representantes.filter((r) => r.ativo || String(r.id) === vendedorId).map((r) => <option key={r.id} value={String(r.id)}>{r.nome}</option>)}
          </select>
          <span className="mt-1 block text-xs text-muted-foreground">Conta as vendas de cada produto nos pedidos deste representante.</span>
        </label>
      ) : (
        <div className="block"><span className={rotuloCls}>Cliente</span>
          {editar ? <p className={`${campo} bg-slate-50`}>{lote?.cliente}</p> : (
            <CampoBusca classe={campo} rotuloAcessivel="cliente" valor={clienteId} onChange={setClienteId} placeholder="Digite código SAP, nome, razão social, CNPJ ou cidade" opcoes={opcoesClientes} />
          )}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
        <label className="block"><span className={rotuloCls}>Início</span><input type="date" max="9999-12-31" value={inicio} onChange={(e) => setInicio(e.target.value)} className={campo} /></label>
        <label className="block"><span className={rotuloCls}>Fim</span><input type="date" max="9999-12-31" value={fim} min={inicio} onChange={(e) => setFim(e.target.value)} className={campo} /></label>
        <div className="col-span-2 flex flex-wrap gap-1 sm:col-span-1">
          {([["mes", "Mês atual"], ["proximo", "Próximo mês"], ["trimestre", "Trimestre"], ["ano", "Ano"]] as const).map(([k, r]) => (
            <button key={k} type="button" onClick={() => { const [a, b] = periodoRapido(k); setInicio(a); setFim(b); }} className="rounded-md border border-slate-200 px-2 py-1.5 text-xs hover:bg-slate-50">{r}</button>
          ))}
        </div>
      </div>

      {tipo === "CLIENTE" ? (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <label className="block"><span className={rotuloCls}>Meta de quantidade</span><input inputMode="decimal" value={mc.qtd} onChange={(e) => setMc({ ...mc, qtd: e.target.value })} placeholder="ex.: 100" className={campo} /></label>
          <label className="block"><span className={rotuloCls}>Meta de valor (R$)</span><input inputMode="decimal" value={mc.valor} onChange={(e) => setMc({ ...mc, valor: e.target.value })} placeholder="ex.: 50.000,00" className={campo} /></label>
          <label className="block"><span className={rotuloCls}>Meta de margem (%)</span><input inputMode="decimal" value={mc.margem} onChange={(e) => setMc({ ...mc, margem: e.target.value })} placeholder="opcional" className={campo} /></label>
          <p className="text-xs text-muted-foreground sm:col-span-3">Conta todas as compras do cliente no período.</p>
        </div>
      ) : (
        <section>
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold uppercase text-slate-500">Produtos e objetivos ({n} {n === 1 ? "item" : "itens"})</span>
            <div className="flex gap-1">
              <button type="button" onClick={() => setPainel(painel === "varios" ? "" : "varios")} aria-pressed={painel === "varios"} className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs text-primary-700 hover:bg-primary-50"><i className="ri-add-line" /> Adicionar vários</button>
              <button type="button" onClick={() => setPainel(painel === "colar" ? "" : "colar")} aria-pressed={painel === "colar"} className="rounded-md border border-slate-200 px-2.5 py-1.5 text-xs hover:bg-slate-50"><i className="ri-clipboard-line" /> Colar do Excel</button>
            </div>
          </div>
          {painel === "varios" && <PainelVarios produtos={opcoes.produtos} naGrade={naGrade} onAdicionar={(ids) => { incluir(ids.map((id) => ({ produto_id: id, qtd: "", valor: "", margem: "" }))); setPainel(""); }} onFechar={() => setPainel("")} />}
          {painel === "colar" && <PainelColar produtos={opcoes.produtos} onImportar={(novas) => { incluir(novas); setPainel(""); }} onFechar={() => setPainel("")} />}
          <CampoBusca classe={campo} rotuloAcessivel="produto para incluir na grade" valor="" onChange={(v) => v && incluir([{ produto_id: Number(v), qtd: "", valor: "", margem: "" }])}
            placeholder="Buscar produto por código ou descrição para incluir na grade" opcoes={opcoesProdutos} />
          <div className="mt-2 overflow-x-auto rounded-md border border-slate-200">
            <table className="w-full min-w-[620px] text-sm">
              <thead className="bg-slate-50/80 text-xs uppercase text-slate-500">
                <tr><th className="px-3 py-2 text-left">Produto</th><th className="px-2 py-2 text-right">Qtd (un.)</th><th className="px-2 py-2 text-right">Valor (R$)</th><th className="px-2 py-2 text-right">Margem (%)</th><th className="w-10" /></tr>
              </thead>
              <tbody>
                {n === 0 && <tr><td colSpan={5} className="px-3 py-6 text-center text-xs text-muted-foreground">Nenhum produto na grade. Use a busca acima, “Adicionar vários” ou “Colar do Excel”.</td></tr>}
                {linhas.map((l, k) => {
                  const p = porId.get(l.produto_id);
                  return (
                    <tr key={l.produto_id} className="border-t border-slate-100">
                      <td className="px-3 py-1.5"><span className="font-medium">{p?.codigo ?? "—"}</span> · {p?.descricao ?? `Produto ${l.produto_id}`}{p && !p.ativo ? <span className="text-xs text-muted-foreground"> (inativo)</span> : null}</td>
                      <td className="px-2 py-1.5"><input aria-label={`Quantidade ${p?.codigo ?? ""}`} inputMode="decimal" value={l.qtd} onChange={(e) => mudar(k, { qtd: e.target.value })} placeholder="0" className={celula} /></td>
                      <td className="px-2 py-1.5"><input aria-label={`Valor ${p?.codigo ?? ""}`} inputMode="decimal" value={l.valor} onChange={(e) => mudar(k, { valor: e.target.value })} placeholder="0,00" className={celula} /></td>
                      <td className="px-2 py-1.5"><input aria-label={`Margem ${p?.codigo ?? ""}`} inputMode="decimal" value={l.margem} onChange={(e) => mudar(k, { margem: e.target.value })} placeholder="opcional" className={celula} /></td>
                      <td className="px-1 text-center"><button type="button" onClick={() => setLinhas((ls) => ls.filter((_, i) => i !== k))} aria-label={`Tirar ${p?.codigo ?? "produto"} da grade`} className="rounded p-1.5 text-rose-600 hover:bg-rose-50"><i className="ri-delete-bin-line" /></button></td>
                    </tr>
                  );
                })}
              </tbody>
              {n > 0 && (
                <tfoot className="border-t border-slate-200 bg-slate-50/60 text-sm font-semibold">
                  <tr><td className="px-3 py-2">Total: {n} {n === 1 ? "produto" : "produtos"}</td><td className="px-2 py-2 text-right">{fmtNum(somaQtd)}</td><td className="px-2 py-2 text-right">{fmtMoney(somaValor)}</td><td colSpan={2} /></tr>
                </tfoot>
              )}
            </table>
          </div>
          {editar && lote && <p className="mt-1 text-xs text-muted-foreground">Tirar um produto da grade desativa a meta dele (o histórico fica guardado).</p>}
          {tipo === "CLIENTE_PRODUTO" && (
            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-200 px-3 py-2 text-sm">
              <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={mcOn} onChange={(e) => setMcOn(e.target.checked)} />Incluir também meta do cliente no período (total geral): R$</label>
              <input aria-label="Valor da meta do cliente" inputMode="decimal" disabled={!mcOn} value={mc.valor} onChange={(e) => setMc({ ...mc, valor: e.target.value })} placeholder="0,00" className={celula.replace("w-full ", "w-36 ")} />
              {mcOn && valorCliente > 0 && (
                <span className={`rounded-full px-2 py-0.5 text-xs ${valorCliente >= somaValor ? "bg-slate-100 text-slate-600" : "bg-amber-100 text-amber-800"}`}>
                  {valorCliente >= somaValor ? `Restante sem produto específico: ${fmtMoney(valorCliente - somaValor)}` : `Produtos passam a meta do cliente em ${fmtMoney(somaValor - valorCliente)}`}
                </span>
              )}
            </div>
          )}
        </section>
      )}

      <label className="block"><span className={rotuloCls}>Observação</span><textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} maxLength={500} className={campo} /></label>
      <p className="text-xs text-amber-800"><i className="ri-information-line mr-1" />Margem: a meta pode ser cadastrada, mas o realizado fica indisponível ({opcoes.margem.motivo})</p>
      <p className="text-xs text-slate-600">{rodapeTexto}</p>
      {problemas.length > 0 && <ul className="list-disc pl-5 text-xs text-rose-700">{problemas.map((p) => <li key={p}>{p}</li>)}</ul>}
    </Modal>
  );
}

// Marca vários produtos do catálogo (filtro por grupo e texto) e inclui na grade.
function PainelVarios({ produtos, naGrade, onAdicionar, onFechar }: { produtos: Produto[]; naGrade: Set<number>; onAdicionar: (ids: number[]) => void; onFechar: () => void }) {
  const [grupo, setGrupo] = useState("");
  const [busca, setBusca] = useState("");
  const [marcados, setMarcados] = useState<Set<number>>(new Set());
  const grupos = useMemo(() => [...new Set(produtos.filter((p) => p.ativo).map((p) => p.categoria ?? "").filter(Boolean))].sort(), [produtos]);
  const termo = normalizar(busca.trim());
  const lista = produtos.filter((p) => p.ativo && !naGrade.has(p.id) && (!grupo || p.categoria === grupo) && (!termo || normalizar(`${p.codigo ?? ""} ${p.descricao}`).includes(termo)));
  const visiveis = lista.slice(0, 200);
  const marcar = (id: number) => setMarcados((m) => { const n = new Set(m); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  return (
    <div className="mb-2 rounded-md border border-primary/30 bg-primary-50/40 p-3">
      <div className="flex flex-wrap gap-2">
        <select value={grupo} onChange={(e) => setGrupo(e.target.value)} aria-label="Grupo do produto" className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm">
          <option value="">Todos os grupos</option>{grupos.map((g) => <option key={g} value={g}>{g}</option>)}
        </select>
        <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Filtrar por código ou descrição" aria-label="Filtrar produtos" className="min-w-[180px] flex-1 rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm" />
        <button type="button" onClick={() => setMarcados(new Set([...marcados, ...visiveis.map((p) => p.id)]))} className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-xs">Marcar os {visiveis.length} da lista</button>
      </div>
      <div className="mt-2 max-h-56 overflow-y-auto rounded border border-slate-200 bg-white">
        {visiveis.length === 0 && <p className="p-3 text-center text-xs text-muted-foreground">Nenhum produto (os que já estão na grade não aparecem).</p>}
        {visiveis.map((p) => (
          <label key={p.id} className="flex cursor-pointer items-center gap-2 border-b border-slate-100 px-2 py-1.5 text-sm last:border-0 hover:bg-slate-50">
            <input type="checkbox" className="h-4 w-4 accent-primary" checked={marcados.has(p.id)} onChange={() => marcar(p.id)} />
            <span className="font-medium">{p.codigo}</span><span className="min-w-0 flex-1 truncate">{p.descricao}</span>
            {p.categoria && <span className="text-xs text-muted-foreground">{p.categoria}</span>}
          </label>
        ))}
      </div>
      {lista.length > visiveis.length && <p className="mt-1 text-xs text-muted-foreground">Mostrando 200 de {lista.length}: filtre para ver os outros.</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onFechar} className="rounded-md px-3 py-1.5 text-xs hover:bg-slate-100">Cancelar</button>
        <button type="button" disabled={!marcados.size} onClick={() => onAdicionar([...marcados])} className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">Adicionar {marcados.size} selecionado{marcados.size === 1 ? "" : "s"}</button>
      </div>
    </div>
  );
}

// Colar do Excel: Código, Qtd, Valor, Margem (colunas separadas por tabulação, ou ";" digitado à mão).
// Vírgula não separa colunas: é o decimal (1.234,56). Produto já na grade tem os objetivos atualizados.
function PainelColar({ produtos, onImportar, onFechar }: { produtos: Produto[]; onImportar: (l: LinhaLote[]) => void; onFechar: () => void }) {
  const [texto, setTexto] = useState("");
  const [aviso, setAviso] = useState<string | null>(null);
  const porCodigo = useMemo(() => new Map(produtos.filter((p) => p.codigo).map((p) => [String(p.codigo).trim().toUpperCase(), p])), [produtos]);
  function importar() {
    const novas: LinhaLote[] = [];
    const desconhecidos: string[] = [];
    for (const linha of texto.split(/\r?\n/).map((l) => l.trim()).filter(Boolean)) {
      const c = (linha.includes("\t") ? linha.split("\t") : linha.split(";")).map((x) => x.trim());
      const codigo = (c[0] ?? "").toUpperCase();
      if (!codigo || /^C[OÓ]D/.test(codigo)) continue; // cabeçalho
      const p = porCodigo.get(codigo);
      if (!p) { desconhecidos.push(c[0]); continue; }
      novas.push({ produto_id: p.id, qtd: c[1] ?? "", valor: c[2] ?? "", margem: c[3] ?? "" });
    }
    if (desconhecidos.length) { setAviso(`Código(s) não encontrado(s): ${desconhecidos.slice(0, 10).join(", ")}${desconhecidos.length > 10 ? "…" : ""}. Corrija e importe de novo.`); return; }
    if (!novas.length) { setAviso("Nenhuma linha com código de produto."); return; }
    onImportar(novas);
  }
  return (
    <div className="mb-2 rounded-md border border-slate-300 bg-slate-50 p-3">
      <p className="text-xs text-slate-600">Copie do Excel as colunas <strong>Código · Qtd · Valor · Margem</strong> (nessa ordem) e cole abaixo. À mão, separe com “;” (ex.: <code>CAF001;100;18.000,00;</code>).</p>
      <textarea value={texto} onChange={(e) => { setTexto(e.target.value); setAviso(null); }} rows={5} aria-label="Linhas coladas do Excel" className="mt-2 w-full rounded-md border border-slate-200 bg-white p-2 font-mono text-xs" />
      {aviso && <p className="text-xs text-rose-700">{aviso}</p>}
      <div className="mt-2 flex justify-end gap-2">
        <button type="button" onClick={onFechar} className="rounded-md px-3 py-1.5 text-xs hover:bg-slate-100">Cancelar</button>
        <button type="button" disabled={!texto.trim()} onClick={importar} className="rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-white disabled:opacity-50">Importar para a grade</button>
      </div>
    </div>
  );
}
