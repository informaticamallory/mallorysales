// Etapa 5: Dashboard com abas (Resumo, Pedidos, Clientes, Produtos, Metas). Filtros compartilhados no topo, guardados na
// URL (?aba=&de=&ate=&grupo_id=&cliente_id=&produto_id=&vendedor_id=). Até 4 indicadores por aba e um gráfico principal.
// Todos os números vêm do backend (/api/indicadores/*, /api/metas), que aplica o escopo da carteira e valida os filtros.
// Pedidos ainda só no aparelho (offline) aparecem à parte e nunca entram nos totais.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import {
  Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from "recharts";
import { AppLayout } from "@/components/app-layout";
import { GruposArvore } from "@/components/grupos-arvore";
import { MetasPainel } from "@/components/metas-painel";
import { NoAparelhoResumo } from "@/components/no-aparelho-resumo";
import { PainelFiltros } from "@/components/painel-filtros";
import { PARAMS_RELATORIO, RelatorioDetalhe } from "@/components/relatorio-detalhe";
import { fmtMoney } from "@/lib/format";
import {
  dataBr, fmtCompacto, fmtNum, indicadoresApi, useFiltrosNaUrl,
  type ChaveFiltro, type FiltrosPainel, type LinhaGrupo, type LinhaPolo,
} from "@/lib/indicadores";

// Valor escrito na barra (como no gráfico de metas). Zero não é escrito, para não poluir.
const ROTULO_BARRA = { fontSize: 11, fill: "hsl(var(--foreground))" } as const;
const semZero = (f: (n: number) => string) => (v: unknown) => {
  const n = Number(v);
  // Espaço fixo: o recharts quebra o rótulo nos espaços quando a barra é estreita ("R$" ficava em cima).
  return v == null || !Number.isFinite(n) || n === 0 ? "" : f(n).replace(/ /g, " ");
};
// Barras em pé: com poucas barras o valor completo; com muitas, abreviado (ex.: R$ 3,1 mil / 3,1 mil).
const rotuloEvolucao = (qtd: number) => semZero((n) => (qtd <= 6 ? fmtMoney(n) : qtd <= 14 ? `R$ ${fmtCompacto(n)}` : fmtCompacto(n)));

export const Route = createFileRoute("/_authenticated/dashboard")({
  head: () => ({ meta: [{ title: "Dashboard — CRM Vendas" }] }),
  component: DashboardPage,
});

const ABAS = [
  { chave: "resumo", label: "Resumo", icone: "ri-dashboard-line" },
  { chave: "pedidos", label: "Pedidos", icone: "ri-shopping-bag-line" },
  { chave: "clientes", label: "Clientes", icone: "ri-building-2-line" },
  { chave: "produtos", label: "Produtos", icone: "ri-box-3-line" },
  { chave: "metas", label: "Metas", icone: "ri-flag-line" },
] as const;
type Aba = (typeof ABAS)[number]["chave"];
// Filtros que cada aba não usa (a tela avisa quando um deles está preenchido).
const IGNORADOS: Record<Aba, ChaveFiltro[]> = { resumo: [], pedidos: ["produto_id"], clientes: [], produtos: [], metas: [] };

const VALOR_FATURADO = "Valor faturado: notas fiscais informadas pelo SAP, sem as estornadas";

function DashboardPage() {
  const { search, filtros, atualizar } = useFiltrosNaUrl("/dashboard");
  const aba: Aba = (ABAS.find((a) => a.chave === search.aba)?.chave ?? "resumo") as Aba;
  const { data: opcoes, error: erroOpcoes } = useQuery({ queryKey: ["indicadores-filtros"], queryFn: indicadoresApi.filtros, staleTime: 5 * 60_000 });

  return (
    <AppLayout title="Dashboard">
      <div className="space-y-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">Indicadores e relatórios</p>
          <h1 className="mt-1 text-2xl font-semibold">Dashboard</h1>
          <p className="text-sm text-muted-foreground">Cada aba tem o relatório detalhado logo abaixo do gráfico, com exportação em Excel e PDF.</p>
        </div>

        <nav className="grid grid-cols-3 gap-1.5 sm:flex sm:flex-wrap sm:gap-1" aria-label="Abas do Dashboard" role="tablist">
          {ABAS.map((a) => (
            <button key={a.chave} type="button" role="tab" aria-selected={aba === a.chave} onClick={() => atualizar({ aba: a.chave, ...PARAMS_RELATORIO })}
              className={`flex min-w-0 items-center justify-center gap-1.5 rounded-full border px-3 py-2 text-sm font-medium sm:px-4 ${aba === a.chave ? "border-primary bg-primary text-white" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
              <i className={a.icone} />{a.label}
            </button>
          ))}
        </nav>

        <PainelFiltros filtros={filtros} opcoes={opcoes} onChange={(p) => atualizar({ ...p, pagina: undefined })} ignorados={IGNORADOS[aba]} />
        {erroOpcoes && <p className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{(erroOpcoes as Error).message}</p>}

        {aba === "resumo" && <><AbaResumo filtros={filtros} /><RelatorioDetalhe tipo="pedidos" soExportar /></>}
        {aba === "pedidos" && <><AbaPedidos filtros={filtros} /><RelatorioDetalhe tipo="pedidos" /></>}
        {aba === "clientes" && <><AbaClientes filtros={filtros} /><RelatorioDetalhe tipo="clientes" /></>}
        {aba === "produtos" && <><AbaProdutos filtros={filtros} /><RelatorioDetalhe tipo="produtos" /></>}
        {aba === "metas" && <><MetasPainel filtros={filtros} opcoes={opcoes} /><RelatorioDetalhe tipo="metas" soExportar /></>}
      </div>
    </AppLayout>
  );
}

// ─── Peças comuns ───────────────────────────────────────────────────────────

function Cards({ children }: { children: React.ReactNode }) {
  return <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">{children}</div>;
}

function Card({ rotulo, valor, detalhe, destaque }: { rotulo: string; valor: string; detalhe?: string; destaque?: boolean }) {
  return (
    <div className={`min-w-0 rounded-xl border bg-card p-4 ${destaque ? "border-t-2 border-accent-600" : "border-border"}`}>
      <p className="text-xs text-muted-foreground">{rotulo}</p>
      <p className="mt-1 truncate text-lg font-bold sm:text-xl" title={valor}>{valor}</p>
      {detalhe && <p className="mt-0.5 text-[11px] text-muted-foreground">{detalhe}</p>}
    </div>
  );
}

function Grafico({ titulo, subtitulo, children, vazio, carregando, altura = "h-72" }: {
  titulo: string; subtitulo?: string; children: React.ReactNode; vazio?: boolean; carregando?: boolean; altura?: string;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5">
      <h3 className="font-semibold">{titulo}</h3>
      {subtitulo && <p className="text-xs text-muted-foreground">{subtitulo}</p>}
      <div className={`${altura} mt-3`}>
        {carregando ? <Centro texto="Carregando..." /> : vazio ? <Centro texto="Nenhum registro para os filtros selecionados." /> : (
          <ResponsiveContainer width="100%" height="100%">{children as React.ReactElement}</ResponsiveContainer>
        )}
      </div>
    </section>
  );
}

const Centro = ({ texto }: { texto: string }) => <div className="flex h-full items-center justify-center text-sm text-muted-foreground">{texto}</div>;
const Erro = ({ erro }: { erro: unknown }) => (erro ? <p className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{(erro as Error).message}</p> : null);
const curto = (s: string, n = 24) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

// ─── Resumo ─────────────────────────────────────────────────────────────────

function AbaResumo({ filtros }: { filtros: FiltrosPainel }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["ind-resumo", filtros], queryFn: () => indicadoresApi.resumo(filtros), placeholderData: (a) => a });
  const c = data?.cards;
  const gran = data?.evolucao.granularidade;
  return (
    <div className="space-y-4">
      <Erro erro={error} />
      <Cards>
        <Card rotulo="Valor em pedidos" valor={c ? fmtMoney(c.valor) : "—"} destaque detalhe="Itens dos pedidos que contam" />
        <Card rotulo="Nº de pedidos" valor={c ? String(c.pedidos) : "—"} detalhe={data?.pedidos_fora_do_realizado ? `+${data.pedidos_fora_do_realizado} ainda não contam` : undefined} />
        <Card rotulo="Ticket médio" valor={c ? fmtMoney(c.ticket_medio) : "—"} />
        <Card rotulo="Clientes compradores" valor={c ? String(c.clientes_compradores) : "—"} detalhe={c ? `${fmtNum(c.quantidade)} unidades` : undefined} />
      </Cards>
      <p className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-xs text-slate-600"><i className="ri-receipt-line mr-1" />
        Valor faturado: <b>{c ? fmtMoney(c.valor_faturado ?? 0) : "—"}</b>{c?.pedidos_com_faturamento ? ` em ${c.pedidos_com_faturamento} pedido(s)` : ""} ({VALOR_FATURADO.replace("Valor faturado: ", "")}).</p>
      <NoAparelhoResumo de={filtros.de} ate={filtros.ate} clienteId={filtros.cliente_id} compacto />
      <Grafico titulo="Evolução do valor em pedidos" subtitulo={`Por ${gran === "dia" ? "dia" : gran === "semana" ? "semana" : "mês"} — ${dataBr(filtros.de)} a ${dataBr(filtros.ate)}`}
        carregando={isLoading && !data} vazio={!c?.pedidos}>
        <BarChart data={data?.evolucao.pontos ?? []} margin={{ top: 22, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
          <XAxis dataKey="rotulo" fontSize={11} stroke="hsl(var(--muted-foreground))" minTickGap={8} />
          <YAxis fontSize={11} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => fmtCompacto(Number(v))} width={48} />
          <Tooltip formatter={(v: number) => [fmtMoney(v), "Valor em pedidos"]}
            labelFormatter={(l, p) => `${l} — ${p?.[0]?.payload?.pedidos ?? 0} pedido(s)`} />
          <Bar dataKey="valor" fill="hsl(var(--chart-1))" radius={[6, 6, 0, 0]} maxBarSize={36}>
            <LabelList dataKey="valor" position="top" {...ROTULO_BARRA} fontSize={(data?.evolucao.pontos.length ?? 0) > 14 ? 10 : 11}
              formatter={rotuloEvolucao(data?.evolucao.pontos.length ?? 0)} />
          </Bar>
        </BarChart>
      </Grafico>
      {data && <p className="text-xs text-muted-foreground">{data.regra}</p>}
    </div>
  );
}

// ─── Pedidos ────────────────────────────────────────────────────────────────

function AbaPedidos({ filtros }: { filtros: FiltrosPainel }) {
  const navigate = useNavigate();
  const { data, isLoading, error } = useQuery({ queryKey: ["ind-pedidos", filtros], queryFn: () => indicadoresApi.pedidos(filtros), placeholderData: (a) => a });
  const t = data?.totais;
  const abrir = (status: string[]) => {
    const busca: Record<string, string | number> = { status: status.join(","), de: filtros.de, ate: filtros.ate };
    for (const k of ["grupo_id", "cliente_id", "vendedor_id"] as const) {
      const v = filtros[k];
      if (v) busca[k] = /^\d+$/.test(v) ? Number(v) : v;
    }
    navigate({ to: "/pedidos" as never, search: busca as never });
  };
  const grafico = (data?.situacoes ?? []).filter((s) => s.documentos > 0);
  return (
    <div className="space-y-4">
      <Erro erro={error} />
      <Cards>
        <Card rotulo="Documentos no período" valor={t ? String(t.documentos) : "—"} detalhe="Pedidos e orçamentos, todas as situações" />
        <Card rotulo="Entram no realizado" valor={t ? String(t.documentos_que_contam) : "—"} destaque detalhe="Aguardando envio, enviado ou confirmado" />
        <Card rotulo="Não entram" valor={t ? String(t.documentos - t.documentos_que_contam) : "—"} detalhe="Rascunho, aprovação, rejeitado, cancelado, orçamento" />
        <Card rotulo="Valor em pedidos" valor={t ? fmtMoney(t.valor_que_conta) : "—"} detalhe="Itens dos pedidos que contam" />
      </Cards>
      <Grafico titulo="Documentos por situação" subtitulo="Verde = entra no realizado. Clique numa barra para abrir a Carteira de Pedidos com este filtro."
        carregando={isLoading && !data} vazio={grafico.length === 0} altura={grafico.length > 6 ? "h-80" : "h-64"}>
        <BarChart data={grafico} layout="vertical" margin={{ top: 0, right: 40, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
          <XAxis type="number" allowDecimals={false} fontSize={11} stroke="hsl(var(--muted-foreground))" />
          <YAxis type="category" dataKey="rotulo" width={150} fontSize={11} stroke="hsl(var(--muted-foreground))" />
          <Tooltip formatter={(v: number, _n, p) => [`${v} documento(s) — ${fmtMoney(p?.payload?.valor ?? 0)}`, p?.payload?.conta_no_realizado ? "Entra no realizado" : "Não entra no realizado"]} />
          <Bar dataKey="documentos" radius={[0, 4, 4, 0]} maxBarSize={26} cursor="pointer" onClick={(d: { status?: string[] }) => d?.status && abrir(d.status)}>
            {grafico.map((s) => <Cell key={s.chave} fill={s.conta_no_realizado ? "#10b981" : "#94a3b8"} />)}
            <LabelList dataKey="documentos" position="right" {...ROTULO_BARRA} formatter={semZero((n) => fmtNum(n))} />
          </Bar>
        </BarChart>
      </Grafico>
      <section className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[560px] text-sm">
          <thead className="bg-slate-50/80 text-xs uppercase text-slate-500">
            <tr><th className="px-3 py-2 text-left">Situação</th><th className="px-3 py-2 text-left">Entra no realizado?</th><th className="px-3 py-2 text-right">Documentos</th><th className="px-3 py-2 text-right">Valor</th><th className="px-3 py-2" /></tr>
          </thead>
          <tbody>
            {data?.situacoes.map((s) => (
              <tr key={s.chave} className={`border-t border-slate-100 ${s.documentos ? "" : "text-muted-foreground"}`}>
                <td className="px-3 py-2 font-medium">{s.rotulo}</td>
                <td className="px-3 py-2">{s.conta_no_realizado ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs text-emerald-800">Sim</span> : <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs text-slate-600">Não</span>}</td>
                <td className="px-3 py-2 text-right">{s.documentos}</td>
                <td className="px-3 py-2 text-right">{fmtMoney(s.valor)}</td>
                <td className="px-3 py-2 text-right">
                  {s.documentos > 0 && s.chave !== "OUTROS" && (
                    <button type="button" onClick={() => abrir(s.status)} className="text-xs font-medium text-primary-700 underline">Abrir na Carteira</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
          {t && (
            <tfoot className="border-t border-slate-200 font-semibold">
              <tr><td className="px-3 py-2">Total</td><td className="px-3 py-2 text-xs font-normal text-muted-foreground">{t.documentos_que_contam} entram ({fmtMoney(t.valor_que_conta)})</td><td className="px-3 py-2 text-right">{t.documentos}</td><td className="px-3 py-2 text-right">{fmtMoney(t.valor)}</td><td /></tr>
            </tfoot>
          )}
        </table>
      </section>
      {data && <p className="text-xs text-muted-foreground">{data.regra} O valor de cada documento é a soma dos itens.</p>}
      <NoAparelhoResumo de={filtros.de} ate={filtros.ate} clienteId={filtros.cliente_id} />
    </div>
  );
}

// ─── Clientes ───────────────────────────────────────────────────────────────

function AbaClientes({ filtros }: { filtros: FiltrosPainel }) {
  const navigate = useNavigate();
  const [visao, setVisao] = useState<"polo" | "grupo">("polo");
  const { data, isLoading, error } = useQuery({ queryKey: ["ind-clientes", filtros], queryFn: () => indicadoresApi.clientes(filtros), placeholderData: (a) => a });
  const t = data?.totais;
  const abrirPolo = (id: number) => navigate({ to: "/cliente/$clienteId" as never, params: { clienteId: String(id) } as never, search: { aba: "compras" } as never });
  const linhas: (LinhaPolo | LinhaGrupo)[] = visao === "polo" ? data?.polos ?? [] : data?.grupos ?? [];
  const grafico = linhas.slice(0, 10).map((l) => ({ nome: curto("polo_id" in l ? l.polo : l.grupo), completo: "polo_id" in l ? l.polo : l.grupo, valor: l.valor, id: "polo_id" in l ? l.polo_id : null }));
  return (
    <div className="space-y-4">
      <Erro erro={error} />
      <Cards>
        <Card rotulo="Clientes compradores" valor={t ? String(t.polos) : "—"} destaque />
        <Card rotulo="Grupos" valor={data ? String(data.grupos.length) : "—"} detalhe="Inclui “Sem grupo” quando houver" />
        <Card rotulo="Pedidos que contam" valor={t ? String(t.pedidos) : "—"} />
        <Card rotulo="Valor em pedidos" valor={t ? fmtMoney(t.valor) : "—"} />
      </Cards>
      <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" role="group" aria-label="Agrupar por">
        {(["polo", "grupo"] as const).map((v) => (
          <button key={v} type="button" onClick={() => setVisao(v)} aria-pressed={visao === v}
            className={`rounded px-3 py-1.5 text-sm ${visao === v ? "bg-primary text-white" : "text-slate-600 hover:bg-slate-50"}`}>Por {v === "polo" ? "cliente" : "grupo"}</button>
        ))}
      </div>
      <Grafico titulo={`Valor em pedidos por ${visao === "polo" ? "cliente" : "grupo"} (top 10)`} subtitulo={visao === "polo" ? "Clique num cliente para abrir a Visão 360°." : undefined}
        carregando={isLoading && !data} vazio={grafico.length === 0}>
        <BarChart data={grafico} layout="vertical" margin={{ top: 0, right: 96, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
          <XAxis type="number" fontSize={11} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => fmtCompacto(Number(v))} />
          <YAxis type="category" dataKey="nome" width={150} fontSize={11} stroke="hsl(var(--muted-foreground))" />
          <Tooltip formatter={(v: number) => [fmtMoney(v), "Valor em pedidos"]} labelFormatter={(_l, p) => p?.[0]?.payload?.completo ?? ""} />
          <Bar dataKey="valor" fill="hsl(var(--chart-4))" radius={[0, 4, 4, 0]} maxBarSize={26} cursor={visao === "polo" ? "pointer" : undefined}
            onClick={(d: { id?: number | null }) => d?.id && abrirPolo(d.id)}>
            <LabelList dataKey="valor" position="right" {...ROTULO_BARRA} formatter={semZero(fmtMoney)} />
          </Bar>
        </BarChart>
      </Grafico>
      <section className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[640px] text-sm">
          <thead className="bg-slate-50/80 text-xs uppercase text-slate-500">
            <tr>
              <th className="px-3 py-2 text-left">{visao === "polo" ? "Cliente" : "Grupo"}</th>
              <th className="px-3 py-2 text-left">{visao === "polo" ? "Grupo / representante" : "Clientes"}</th>
              <th className="px-3 py-2 text-right">Pedidos</th><th className="px-3 py-2 text-right">Quantidade</th><th className="px-3 py-2 text-right">Valor</th>
            </tr>
          </thead>
          <tbody>
            {linhas.length === 0 && <tr><td colSpan={5} className="py-8 text-center text-muted-foreground">Nenhum registro para os filtros selecionados.</td></tr>}
            {linhas.map((l) => "polo_id" in l ? (
              <tr key={`p${l.polo_id}`} className="border-t border-slate-100 hover:bg-slate-50/70">
                <td className="px-3 py-2"><button type="button" onClick={() => abrirPolo(l.polo_id)} className="text-left font-medium text-primary-700 underline-offset-2 hover:underline">{l.polo}</button>
                  <span className="block text-xs text-muted-foreground">{[l.cnpj, [l.cidade, l.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ")}</span></td>
                <td className="px-3 py-2 text-xs">{l.grupo}<span className="block text-muted-foreground">{l.representante ?? "—"}</span></td>
                <td className="px-3 py-2 text-right">{l.pedidos}</td><td className="px-3 py-2 text-right">{fmtNum(l.quantidade)}</td><td className="px-3 py-2 text-right">{fmtMoney(l.valor)}</td>
              </tr>
            ) : (
              <tr key={`g${l.grupo_id ?? 0}`} className="border-t border-slate-100">
                <td className="px-3 py-2 font-medium">{l.grupo}</td><td className="px-3 py-2">{l.polos}</td>
                <td className="px-3 py-2 text-right">{l.pedidos}</td><td className="px-3 py-2 text-right">{fmtNum(l.quantidade)}</td><td className="px-3 py-2 text-right">{fmtMoney(l.valor)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
      <div className="space-y-1">
        <p className="text-xs text-muted-foreground"><i className="ri-information-line mr-1" />Árvore Grupo → Cliente → produtos (Etapa 2): usa só o período do filtro; grupo, cliente, produto e representante não se aplicam a ela.</p>
        <GruposArvore periodo={{ de: filtros.de, ate: filtros.ate }} />
      </div>
    </div>
  );
}

// ─── Produtos ───────────────────────────────────────────────────────────────

function AbaProdutos({ filtros }: { filtros: FiltrosPainel }) {
  const [ordem, setOrdem] = useState<"quantidade" | "valor">("quantidade");
  const { data, isLoading, error } = useQuery({ queryKey: ["ind-produtos", filtros, ordem], queryFn: () => indicadoresApi.produtos(filtros, ordem), placeholderData: (a) => a });
  const t = data?.totais;
  const grafico = (data?.ranking ?? []).slice(0, 10).map((p) => ({ ...p, nome: curto(p.descricao ?? p.codigo ?? `Produto ${p.produto_id}`), completo: `${p.codigo ? `${p.codigo} — ` : ""}${p.descricao ?? ""}` }));
  return (
    <div className="space-y-4">
      <Erro erro={error} />
      <Cards>
        <Card rotulo="Produtos vendidos" valor={t ? String(t.produtos) : "—"} />
        <Card rotulo="Quantidade" valor={t ? fmtNum(t.quantidade) : "—"} destaque={ordem === "quantidade"} />
        <Card rotulo="Valor em pedidos" valor={t ? fmtMoney(t.valor) : "—"} destaque={ordem === "valor"} />
        <Card rotulo="Pedidos que contam" valor={t ? String(t.pedidos) : "—"} />
      </Cards>
      <div className="inline-flex rounded-md border border-slate-200 bg-white p-0.5" role="group" aria-label="Ordenar ranking por">
        {(["quantidade", "valor"] as const).map((o) => (
          <button key={o} type="button" onClick={() => setOrdem(o)} aria-pressed={ordem === o}
            className={`rounded px-3 py-1.5 text-sm ${ordem === o ? "bg-primary text-white" : "text-slate-600 hover:bg-slate-50"}`}>Por {o}</button>
        ))}
      </div>
      <Grafico titulo={`Ranking por ${ordem} (top 10)`} carregando={isLoading && !data} vazio={grafico.length === 0} altura="h-80">
        <BarChart data={grafico} layout="vertical" margin={{ top: 0, right: ordem === "valor" ? 96 : 64, left: 8, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" horizontal={false} stroke="hsl(var(--border))" />
          <XAxis type="number" fontSize={11} stroke="hsl(var(--muted-foreground))" tickFormatter={(v) => fmtCompacto(Number(v))} />
          <YAxis type="category" dataKey="nome" width={150} fontSize={11} stroke="hsl(var(--muted-foreground))" />
          <Tooltip formatter={(v: number) => [ordem === "valor" ? fmtMoney(v) : `${fmtNum(v)} un.`, ordem === "valor" ? "Valor" : "Quantidade"]} labelFormatter={(_l, p) => p?.[0]?.payload?.completo ?? ""} />
          <Bar dataKey={ordem} fill="hsl(var(--chart-3))" radius={[0, 4, 4, 0]} maxBarSize={26}>
            <LabelList dataKey={ordem} position="right" {...ROTULO_BARRA} formatter={semZero((n) => (ordem === "valor" ? fmtMoney(n) : `${fmtNum(n)} un.`))} />
          </Bar>
        </BarChart>
      </Grafico>
      <section className="overflow-x-auto rounded-xl border border-border bg-card shadow-sm">
        <table className="w-full min-w-[600px] text-sm">
          <thead className="bg-slate-50/80 text-xs uppercase text-slate-500">
            <tr><th className="px-3 py-2 text-left">#</th><th className="px-3 py-2 text-left">Produto</th><th className="px-3 py-2 text-right">Quantidade</th><th className="px-3 py-2 text-right">Valor</th><th className="px-3 py-2 text-right">Pedidos</th><th className="px-3 py-2 text-right">Clientes</th></tr>
          </thead>
          <tbody>
            {(data?.ranking.length ?? 0) === 0 && <tr><td colSpan={6} className="py-8 text-center text-muted-foreground">Nenhum registro para os filtros selecionados.</td></tr>}
            {data?.ranking.map((p) => (
              <tr key={p.produto_id} className="border-t border-slate-100">
                <td className="px-3 py-2 text-muted-foreground">{p.posicao}</td>
                <td className="px-3 py-2"><span className="font-medium">{p.descricao ?? "—"}</span>{p.codigo && <span className="block text-xs text-muted-foreground">{p.codigo}</span>}</td>
                <td className="px-3 py-2 text-right">{fmtNum(p.quantidade)}</td><td className="px-3 py-2 text-right">{fmtMoney(p.valor)}</td>
                <td className="px-3 py-2 text-right">{p.pedidos}</td><td className="px-3 py-2 text-right">{p.clientes}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {data?.truncado && <p className="px-3 py-2 text-xs text-muted-foreground">Mostrando os 100 primeiros. A lista completa está em Relatórios → Produtos.</p>}
      </section>
    </div>
  );
}
