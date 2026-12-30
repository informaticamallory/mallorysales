// Etapa 5: aba "Metas" do Dashboard — meta, realizado e saldo (Quantidade / Valor / Margem), lista com % atingido e,
// para Comercial/Admin, o cadastro (Nova meta / Editar / Desativar em modal). Sem página própria no menu.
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
  type Dimensao, type FiltrosPainel, type Meta, type MetaEntrada, type OpcoesFiltros, type TipoMeta,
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
  const [editando, setEditando] = useState<Meta | "nova" | null>(null);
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
          <button type="button" onClick={() => setEditando("nova")} className="ml-auto flex min-h-9 items-center gap-1 rounded-md bg-primary px-3 text-sm font-medium text-white hover:bg-primary-600">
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
                      <button type="button" onClick={() => setEditando(m)} className="rounded px-2 py-1 text-xs text-primary-700 hover:bg-primary-100"><i className="ri-edit-line mr-0.5" />Editar</button>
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

      {editando && opcoes && (
        <MetaModal meta={editando === "nova" ? null : editando} opcoes={opcoes} padrao={filtros} onClose={() => setEditando(null)}
          onSalvo={() => { setEditando(null); qc.invalidateQueries({ queryKey: ["metas"] }); qc.invalidateQueries({ queryKey: ["relatorio", "metas"] }); }} />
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
const rotuloCls = "mb-1 block text-xs font-medium text-slate-600";
const numeroOuNulo = (s: string) => (s.trim() === "" ? null : Number(s.replace(",", ".")));

function MetaModal({ meta, opcoes, padrao, onClose, onSalvo }: {
  meta: Meta | null; opcoes: OpcoesFiltros; padrao: FiltrosPainel; onClose: () => void; onSalvo: () => void;
}) {
  const [tipo, setTipo] = useState<TipoMeta>(meta?.tipo ?? "CLIENTE");
  const [nome, setNome] = useState(meta?.nome ?? "");
  const [clienteId, setClienteId] = useState(meta?.cliente_id ? String(meta.cliente_id) : padrao.cliente_id ?? "");
  const [produtoId, setProdutoId] = useState(meta?.produto_id ? String(meta.produto_id) : padrao.produto_id ?? "");
  const [vendedorId, setVendedorId] = useState(meta?.tipo === "PRODUTO" && meta.vendedor_id ? String(meta.vendedor_id) : padrao.vendedor_id ?? "");
  const [inicio, setInicio] = useState(meta?.data_inicio ?? padrao.de);
  const [fim, setFim] = useState(meta?.data_fim ?? padrao.ate);
  const [qtd, setQtd] = useState(meta?.meta.quantidade != null ? String(meta.meta.quantidade) : "");
  const [valor, setValor] = useState(meta?.meta.valor != null ? String(meta.meta.valor) : "");
  const [margem, setMargem] = useState(meta?.meta.margem_pct != null ? String(meta.meta.margem_pct) : "");
  const [obs, setObs] = useState(meta?.observacao ?? "");
  const [erro, setErro] = useState<string | null>(null);

  const salvar = useMutation({
    mutationFn: async () => {
      const body: MetaEntrada = {
        tipo, nome: nome.trim() || null, data_inicio: inicio, data_fim: fim,
        cliente_id: tipo !== "PRODUTO" ? Number(clienteId) || null : null,
        produto_id: tipo !== "CLIENTE" ? Number(produtoId) || null : null,
        vendedor_id: tipo === "PRODUTO" ? Number(vendedorId) || null : null,
        meta_quantidade: numeroOuNulo(qtd), meta_valor: numeroOuNulo(valor), meta_margem_pct: numeroOuNulo(margem), observacao: obs.trim() || null,
      };
      return meta ? metasApi.alterar(meta.id, body) : metasApi.criar(body);
    },
    onSuccess: () => { toast.success(meta ? "Meta alterada." : "Meta cadastrada."); onSalvo(); },
    onError: (e: Error) => setErro(e.message),
  });

  const opcoesClientes = useMemo(() => opcoes.polos.map((p) => ({
    // Código SAP na frente do nome: a busca também acha o cliente pelo código.
    valor: String(p.id), rotulo: p.codigo_sap ? `${p.codigo_sap} · ${p.nome}` : p.nome,
    detalhe: [p.razao_social !== p.nome ? p.razao_social : "", p.cnpj ?? "", p.cidade ? `${p.cidade}${p.uf ? `/${p.uf}` : ""}` : ""].filter(Boolean).join(" · ") || undefined,
  })), [opcoes.polos]);
  const opcoesProdutos = useMemo(() => opcoes.produtos.filter((p) => p.ativo || String(p.id) === produtoId)
    .map((p) => ({ valor: String(p.id), rotulo: p.codigo ? `${p.codigo} — ${p.descricao}` : p.descricao })), [opcoes.produtos, produtoId]);

  const problemas: string[] = [];
  if (tipo !== "PRODUTO" && !clienteId) problemas.push("Escolha o cliente.");
  if (tipo !== "CLIENTE" && !produtoId) problemas.push("Escolha o produto.");
  if (tipo === "PRODUTO" && !vendedorId) problemas.push("Escolha o representante.");
  if (!inicio || !fim || fim < inicio) problemas.push("Período inválido.");
  const objetivos = [qtd, valor, margem].map(numeroOuNulo);
  if (objetivos.some((n) => n != null && (!Number.isFinite(n) || n < 0))) problemas.push("Objetivos devem ser números maiores ou iguais a zero.");
  if (!objetivos.some((n) => n != null && n > 0)) problemas.push("Informe pelo menos um objetivo: quantidade, valor ou margem.");

  return (
    <Modal titulo={meta ? "Editar meta" : "Nova meta"} subtitulo={meta ? `${meta.nome ? `${meta.nome} · ` : ""}${meta.alvo}` : "Por cliente, cliente/produto ou produto do representante"} onClose={onClose}
      aviso={erro}
      rodape={<>
        <Botao onClick={onClose}>Cancelar</Botao>
        <Botao primario disabled={salvar.isPending || problemas.length > 0} onClick={() => { setErro(null); salvar.mutate(); }}>{salvar.isPending ? "Salvando..." : "Salvar meta"}</Botao>
      </>}>
      <label className="block"><span className={rotuloCls}>Nome da meta (opcional)</span>
        <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={80} placeholder="ex.: Meta anual, Mês das mães, Black Friday" className={campo} />
        <span className="mt-1 block text-xs text-muted-foreground">Metas podem coexistir no ano; uma venda conta em todas as metas cujo período a inclui.</span>
      </label>
      <div>
        <span className={rotuloCls}>Tipo</span>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          {TIPOS_META.map((t) => (
            <button key={t.chave} type="button" disabled={Boolean(meta)} onClick={() => setTipo(t.chave)} aria-pressed={tipo === t.chave}
              className={`min-h-10 rounded-md border px-3 text-sm disabled:cursor-not-allowed ${tipo === t.chave ? "border-primary bg-primary-100 font-medium text-primary-700" : "border-slate-200 text-slate-600"}`}>
              {t.botao}
            </button>
          ))}
        </div>
        {meta && <p className="mt-1 text-xs text-muted-foreground">O tipo não muda. Para trocar, desative esta meta e crie outra.</p>}
      </div>
      {tipo === "CLIENTE" ? (
        <div className="block"><span className={rotuloCls}>Cliente</span>
          <CampoBusca classe={campo} rotuloAcessivel="cliente" valor={clienteId} onChange={setClienteId} placeholder="Digite código SAP, nome, razão social, CNPJ ou cidade"
            opcoes={opcoesClientes} />
          <span className="mt-1 block text-xs text-muted-foreground">Conta as vendas do cliente no período (pedidos que entram no realizado).</span>
        </div>
      ) : tipo === "CLIENTE_PRODUTO" ? (
        <>
          <div className="block"><span className={rotuloCls}>Cliente</span>
            <CampoBusca classe={campo} rotuloAcessivel="cliente" valor={clienteId} onChange={setClienteId} placeholder="Digite código SAP, nome, razão social, CNPJ ou cidade"
              opcoes={opcoesClientes} />
          </div>
          <div className="block"><span className={rotuloCls}>Produto</span>
            <CampoBusca classe={campo} rotuloAcessivel="produto" valor={produtoId} onChange={setProdutoId} placeholder="Digite código ou descrição"
              opcoes={opcoesProdutos} />
            <span className="mt-1 block text-xs text-muted-foreground">Conta as vendas desse produto para esse cliente no período.</span>
          </div>
        </>
      ) : (
        <>
          <div className="block"><span className={rotuloCls}>Produto</span>
            <CampoBusca classe={campo} rotuloAcessivel="produto" valor={produtoId} onChange={setProdutoId} placeholder="Digite código ou descrição"
              opcoes={opcoesProdutos} />
          </div>
          <label className="block"><span className={rotuloCls}>Representante</span>
            <select value={vendedorId} onChange={(e) => setVendedorId(e.target.value)} className={campo}>
              <option value="">Selecione</option>
              {opcoes.representantes.filter((r) => r.ativo || String(r.id) === vendedorId).map((r) => <option key={r.id} value={String(r.id)}>{r.nome}</option>)}
            </select>
            <span className="mt-1 block text-xs text-muted-foreground">Conta as vendas do produto nos pedidos da carteira deste representante.</span>
          </label>
        </>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={rotuloCls}>Início</span><input type="date" max="9999-12-31" value={inicio} onChange={(e) => setInicio(e.target.value)} className={campo} /></label>
        <label className="block"><span className={rotuloCls}>Fim</span><input type="date" max="9999-12-31" value={fim} min={inicio} onChange={(e) => setFim(e.target.value)} className={campo} /></label>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <label className="block"><span className={rotuloCls}>Meta de quantidade</span><input inputMode="decimal" value={qtd} onChange={(e) => setQtd(e.target.value)} placeholder="ex.: 100" className={campo} /></label>
        <label className="block"><span className={rotuloCls}>Meta de valor (R$)</span><input inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="ex.: 50000" className={campo} /></label>
        <label className="block"><span className={rotuloCls}>Meta de margem (%)</span><input inputMode="decimal" value={margem} onChange={(e) => setMargem(e.target.value)} placeholder="opcional" className={campo} /></label>
      </div>
      <p className="text-xs text-amber-800"><i className="ri-information-line mr-1" />Margem: a meta pode ser cadastrada, mas o realizado fica indisponível ({opcoes.margem.motivo})</p>
      <label className="block"><span className={rotuloCls}>Observação</span><textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} maxLength={500} className={campo} /></label>
      {problemas.length > 0 && <ul className="list-disc pl-5 text-xs text-rose-700">{problemas.map((p) => <li key={p}>{p}</li>)}</ul>}
    </Modal>
  );
}
