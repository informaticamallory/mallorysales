// Panorama dos painéis "Visualizar cliente" e "Visualizar pedido": dados principais compactos + gráficos.
//   - Cliente: aproveita a Visão 360° (/api/polos/:id/visao, últimos 12 meses, ranking por valor). Sem rota nova.
//   - Pedido: itens do próprio pedido; impostos estimados como no editor (CBS/IBS e IPI do cadastro, ICMS 12% fixo),
//     com as alíquotas de /api/comercial/opcoes-pedido. Se não der para carregar as alíquotas, a composição não aparece.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis } from "recharts";
import { apiFetch } from "@/integrations/supabase/client";
import { fmtDate, fmtMoney, getPedidoStatus, hojeLocal } from "@/lib/format";
import { gruposApi, periodoMeses } from "@/lib/grupos";
import type { PedidoCompleto } from "@/lib/pedidos";
import type { OpcoesPedido } from "@/lib/offline/tipos";
import { aliquotaCbsIbs, aliquotaIpi, calcularImpostos } from "@/components/pedido-itens-colunas";

const MESES = ["jan", "fev", "mar", "abr", "mai", "jun", "jul", "ago", "set", "out", "nov", "dez"];
const moedaCurta = (v: number) =>
  v >= 1_000_000 ? `R$ ${(v / 1_000_000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mi`
    : v >= 1000 ? `R$ ${(v / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} mil`
      : fmtMoney(v);

// ── Dados principais (parte de cima) ───────────────────────────────────────
export type Dado = [string, ReactNode];

export function DadosPrincipais({ principais, demais }: { principais: Dado[]; demais: Dado[] }) {
  const [aberto, setAberto] = useState(false);
  const lista = aberto ? [...principais, ...demais] : principais;
  return (
    <section className="rounded-lg border border-border bg-muted/10 p-3">
      <dl className="grid grid-cols-2 gap-x-4 gap-y-3">
        {lista.map(([rotulo, valor], i) => (
          <div key={rotulo} className={`min-w-0 ${i === 0 ? "col-span-2" : ""}`}>
            <dt className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{rotulo}</dt>
            <dd className="mt-0.5 break-words text-sm font-medium text-foreground">{valor}</dd>
          </div>
        ))}
      </dl>
      {demais.length > 0 && (
        <button type="button" onClick={() => setAberto((a) => !a)} aria-expanded={aberto}
          className="mt-3 flex items-center gap-1 text-xs font-medium text-primary-700">
          <i className={aberto ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} />{aberto ? "Ver menos" : "Ver todos os dados"}
        </button>
      )}
    </section>
  );
}

// ── Blocos comuns (estilo: cartões 2×2, comparativo em barras, lista e etiquetas) ──
type Tom = "verde" | "ambar" | "vermelho" | null;
const COR_TOM: Record<string, string> = { verde: "text-emerald-600 dark:text-emerald-400", ambar: "text-amber-600 dark:text-amber-400", vermelho: "text-rose-600 dark:text-rose-400" };

function Panorama({ titulo, nome, sub, children }: { titulo: string; nome?: string; sub?: string; children: ReactNode }) {
  return (
    <section className="space-y-3 rounded-xl border border-border p-3 sm:p-4">
      <div>
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground"><i className="ri-bar-chart-2-line text-primary-700" />{titulo}</p>
        {nome && <p className="mt-1 text-sm font-semibold uppercase leading-snug">{nome}</p>}
        {sub && <p className="text-xs text-muted-foreground">{sub}</p>}
      </div>
      {children}
    </section>
  );
}

function Cartoes({ itens }: { itens: { valor: string; rotulo: string; tom?: Tom; dica?: string }[] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {itens.map((c) => (
        <div key={c.rotulo} className="min-w-0 rounded-lg bg-muted/40 px-2 py-2.5 text-center" title={c.dica}>
          <p className={`truncate text-lg font-semibold tabular-nums ${c.tom ? COR_TOM[c.tom] : ""}`}>{c.valor}</p>
          <p className="truncate text-[11px] text-muted-foreground">{c.rotulo}</p>
        </div>
      ))}
    </div>
  );
}

function Caixa({ titulo, children }: { titulo: string; children: ReactNode }) {
  return (
    <div className="rounded-lg bg-muted/30 p-3">
      <p className="mb-2 text-xs font-semibold">{titulo}</p>
      {children}
    </div>
  );
}

function Comparativo({ linhas }: { linhas: { rotulo: string; valor: number; cor: string }[] }) {
  const max = Math.max(...linhas.map((l) => l.valor), 0);
  return (
    <ul className="space-y-2">
      {linhas.map((l) => (
        <li key={l.rotulo} className="grid grid-cols-[4.5rem_1fr_auto] items-center gap-2 text-xs">
          <span className="truncate text-muted-foreground">{l.rotulo}</span>
          <span className="h-2 rounded-full bg-muted/60"><span className="block h-full rounded-full" style={{ width: max > 0 ? `${Math.max(l.valor > 0 ? 3 : 0, (l.valor / max) * 100)}%` : 0, background: l.cor }} /></span>
          <span className="tabular-nums">{fmtMoney(l.valor)}</span>
        </li>
      ))}
    </ul>
  );
}

function Lista({ itens }: { itens: { rotulo: string; valor: string }[] }) {
  return (
    <ul className="space-y-1 text-xs">
      {itens.map((i) => (
        <li key={i.rotulo} className="flex justify-between gap-3">
          <span className="min-w-0 truncate text-muted-foreground" title={i.rotulo}>{i.rotulo}</span>
          <span className="shrink-0 tabular-nums">{i.valor}</span>
        </li>
      ))}
    </ul>
  );
}

function Etiquetas({ itens }: { itens: [string, string][] }) {
  return (
    <div className="grid grid-cols-2 gap-2">
      {itens.map(([r, v]) => (
        <div key={r} className="min-w-0 rounded-lg border border-border px-2.5 py-1.5">
          <p className="text-[10px] text-muted-foreground">{r}</p>
          <p className="truncate text-xs font-semibold" title={v}>{v}</p>
        </div>
      ))}
    </div>
  );
}

const VERDE = "rgb(16 185 129)";
const CINZA = "hsl(var(--muted-foreground) / 0.45)";
const mesRotulo = (d: Date) => `${MESES[d.getUTCMonth()]}/${String(d.getUTCFullYear()).slice(2)}`;

// Visão 360° dos últimos 12 meses (mesma chave nos dois painéis: o pedido reaproveita a do cliente).
function useVisao12m(clienteId: number | null | undefined) {
  const hoje = hojeLocal();
  const p = periodoMeses(12, hoje);
  return useQuery({
    queryKey: ["panorama-cliente", clienteId, p.de, p.ate],
    queryFn: () => gruposApi.visaoPolo(clienteId!, { de: p.de, ate: p.ate, ordem: "valor" }),
    enabled: Boolean(clienteId),
    staleTime: 60_000,
    retry: false,
  });
}

// ── Cliente ────────────────────────────────────────────────────────────────
export function PanoramaCliente({ clienteId, codigo, representante }: { clienteId: number; codigo?: string | null; representante?: string | null }) {
  const { data, isLoading, error } = useVisao12m(clienteId);
  if (isLoading) return <Panorama titulo="Panorama do cliente"><p className="text-sm text-muted-foreground">Carregando...</p></Panorama>;
  if (error || !data) return <Panorama titulo="Panorama do cliente"><p className="text-sm text-muted-foreground">Não foi possível carregar o panorama deste cliente.</p></Panorama>;

  const compras = data.totais.COMPRA;
  const ticket = compras.documentos ? compras.valor / compras.documentos : 0;
  const ultima = data.fontes.ultima_compra_crm;
  const dias = ultima ? Math.max(0, Math.round((Date.parse(`${hojeLocal()}T12:00:00Z`) - Date.parse(`${String(ultima).slice(0, 10)}T12:00:00Z`)) / 86_400_000)) : null;

  // Compras por mês: os 12 meses até o atual, com zero onde não houve compra.
  const porMes = new Map<string, number>();
  for (const d of data.historico) if (d.classe === "COMPRA") porMes.set(d.data.slice(0, 7), (porMes.get(d.data.slice(0, 7)) ?? 0) + d.total);
  const base = new Date(`${hojeLocal()}T12:00:00Z`);
  const meses = Array.from({ length: 12 }, (_, i) => {
    const d = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() - 11 + i, 1));
    return { d, mes: mesRotulo(d), valor: Math.round((porMes.get(d.toISOString().slice(0, 7)) ?? 0) * 100) / 100 };
  });
  const [anterior, atual] = meses.slice(-2);
  const pendentes = data.historico.filter((d) => d.classe === "PENDENTE").length;
  const orcamentos = data.historico.filter((d) => d.classe === "ORCAMENTO" && d.status === "ORCAMENTO").length;
  const emAberto = [pendentes ? `${pendentes} pedido${pendentes === 1 ? "" : "s"}` : null, orcamentos ? `${orcamentos} orçamento${orcamentos === 1 ? "" : "s"}` : null].filter(Boolean).join(" · ") || "Nada";

  return (
    <Panorama titulo="Panorama do cliente" nome={data.polo.razao_social}
      sub={[codigo ? `Código SAP ${codigo}` : null, [data.polo.cidade, data.polo.uf].filter(Boolean).join("/") || null].filter(Boolean).join(" · ")}>
      <Cartoes itens={[
        { valor: moedaCurta(compras.valor), rotulo: "compras em 12 meses", dica: fmtMoney(compras.valor) },
        { valor: String(compras.documentos), rotulo: compras.documentos === 1 ? "pedido comprado" : "pedidos comprados", tom: compras.documentos ? "verde" : null },
        { valor: compras.documentos ? moedaCurta(ticket) : "—", rotulo: "ticket médio", dica: compras.documentos ? fmtMoney(ticket) : undefined },
        { valor: dias == null ? "—" : dias === 0 ? "hoje" : `${dias} dia${dias === 1 ? "" : "s"}`, rotulo: "desde a última compra",
          tom: dias == null ? null : dias <= 30 ? "verde" : dias <= 90 ? "ambar" : "vermelho", dica: ultima ? fmtDate(ultima) : undefined },
      ]} />
      {compras.documentos === 0 ? (
        <p className="rounded-lg bg-muted/30 px-3 py-2 text-xs text-muted-foreground">Nenhuma compra no CRM nos últimos 12 meses. Compras feitas fora do CRM ainda não aparecem aqui.</p>
      ) : (
        <>
          <Caixa titulo="Mês atual × mês anterior">
            <Comparativo linhas={[{ rotulo: anterior.mes, valor: anterior.valor, cor: CINZA }, { rotulo: atual.mes, valor: atual.valor, cor: VERDE }]} />
          </Caixa>
          <Caixa titulo="Compras nos últimos 12 meses">
            <div className="h-24" role="img" aria-label="Gráfico de compras por mês nos últimos 12 meses">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={meses} margin={{ top: 4, right: 0, bottom: 0, left: 0 }}>
                  <XAxis dataKey="mes" tick={{ fontSize: 9 }} tickLine={false} axisLine={false} interval={1} />
                  <Tooltip formatter={(v: number) => [fmtMoney(v), "Compras"]} cursor={{ fill: "hsl(var(--muted))", opacity: 0.4 }} />
                  <Bar dataKey="valor" fill="hsl(var(--chart-1))" radius={[3, 3, 0, 0]} maxBarSize={20} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Caixa>
          <Caixa titulo="Produtos mais comprados">
            <Lista itens={data.ranking.slice(0, 5).map((r) => ({ rotulo: r.descricao ?? r.codigo ?? "—", valor: fmtMoney(r.valor) }))} />
          </Caixa>
        </>
      )}
      <Etiquetas itens={[["Representante", representante || "—"], ["Em aberto", emAberto]]} />
      <div className="text-right text-xs">
        <Link to="/cliente/$clienteId" params={{ clienteId: String(clienteId) }} search={{ aba: "compras" } as never} className="font-medium text-primary-700 hover:underline">
          Abrir Visão 360° <i className="ri-arrow-right-line" />
        </Link>
      </div>
    </Panorama>
  );
}

// ── Pedido ─────────────────────────────────────────────────────────────────
const PARTES = [
  { chave: "produtos", rotulo: "Produtos", cor: "hsl(var(--chart-1))" },
  { chave: "cbs", rotulo: "CBS/IBS", cor: "hsl(var(--chart-2))" },
  { chave: "icms", rotulo: "ICMS", cor: "hsl(var(--chart-3))" },
  { chave: "ipi", rotulo: "IPI", cor: "hsl(var(--chart-4))" },
] as const;

export function PanoramaPedido({ p, nome, situacao }: { p: PedidoCompleto; nome: string; situacao: string }) {
  const orc = Boolean(p.pedido_orcamento);
  const titulo = orc ? "Panorama do orçamento" : "Panorama do pedido";
  const sub = [p.cliente?.razao_social ?? p.cliente_nome, situacao].filter(Boolean).join(" · ");
  const dataFat = (p.data_faturamento ?? "").slice(0, 10) || hojeLocal();
  const { data: opcoes } = useQuery({
    queryKey: ["opcoes-pedido", p.cliente_id, ""],
    queryFn: () => apiFetch<OpcoesPedido>(`/api/comercial/opcoes-pedido?cliente_id=${p.cliente_id}`),
    enabled: Boolean(p.cliente_id) && p.itens.length > 0,
    staleTime: 5 * 60_000,
    retry: false,
  });
  const { data: visao } = useVisao12m(p.cliente_id);

  const itens = p.itens.filter((i) => Number(i.quantidade) > 0);
  const unidades = itens.reduce((s, i) => s + Number(i.quantidade), 0);
  const cheio = itens.reduce((s, i) => s + Number(i.preco_tabela) * Number(i.quantidade), 0);
  const praticado = itens.reduce((s, i) => s + Number(i.valor_total), 0);
  const desconto = cheio > 0 ? (1 - praticado / cheio) * 100 : null;

  const compras = visao?.totais.COMPRA;
  const ticket = compras && compras.documentos ? compras.valor / compras.documentos : null;
  const vsMedia = ticket ? (Number(p.total) / ticket - 1) * 100 : null;

  // Impostos estimados (mesma conta do editor). Sem as alíquotas, não mostra a composição.
  let partes: Record<(typeof PARTES)[number]["chave"], number> | null = null;
  if (opcoes?.aliquotasCbsIbs) {
    const ncm = new Map(opcoes.produtos.map((x) => [x.id, x.ncm_codigo]));
    partes = { produtos: 0, cbs: 0, icms: 0, ipi: 0 };
    for (const i of itens) {
      const n = ncm.get(i.produto_id);
      const imp = calcularImpostos(Number(i.valor_total), aliquotaCbsIbs(opcoes.aliquotasCbsIbs, n, dataFat), aliquotaIpi(opcoes.aliquotasIpi, n, dataFat), p.tipo_pedido);
      if (imp.valorCbs == null) { partes = null; break; }
      partes.produtos += Number(i.valor_total); partes.cbs += imp.valorCbs; partes.icms += imp.valorIcms ?? 0; partes.ipi += imp.valorIpi ?? 0;
    }
  }
  const totalComImpostos = partes ? partes.produtos + partes.cbs + partes.icms + partes.ipi : 0;

  const grupos = new Map<string, number>();
  for (const i of itens) grupos.set(i.grupo || "Sem grupo", (grupos.get(i.grupo || "Sem grupo") ?? 0) + Number(i.valor_total));
  const porGrupo = [...grupos].map(([rotulo, valor]) => ({ rotulo, valor })).sort((a, b) => b.valor - a.valor).slice(0, 5);

  // Linha do tempo: cada mudança de situação (a primeira data de cada uma).
  const passos: { rotulo: string; data: string }[] = [];
  for (const e of [...p.eventos].sort((a, b) => a.criado_em.localeCompare(b.criado_em))) {
    const rotulo = /^CRIADO|^ORCAMENTO_CRIADO$/.test(e.evento) ? "Criado" : e.status_novo && e.status_novo !== e.status_anterior ? getPedidoStatus(e.status_novo).label : null;
    if (rotulo && !passos.some((x) => x.rotulo === rotulo)) passos.push({ rotulo, data: e.criado_em });
  }

  if (!itens.length) return <Panorama titulo={titulo} nome={nome} sub={sub}><p className="text-sm text-muted-foreground">Este documento não tem itens gravados, então não há gráficos para mostrar.</p></Panorama>;
  return (
    <Panorama titulo={titulo} nome={nome} sub={sub}>
      <Cartoes itens={[
        { valor: String(itens.length), rotulo: `${itens.length === 1 ? "item" : "itens"} (${unidades.toLocaleString("pt-BR")} un.)` },
        { valor: desconto == null ? "—" : `${desconto.toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`, rotulo: "desconto médio", dica: "Sobre o preço de tabela" },
        { valor: vsMedia == null ? "—" : `${vsMedia > 0 ? "+" : ""}${Math.round(vsMedia)}%`, rotulo: "vs. média do cliente",
          tom: vsMedia == null ? null : vsMedia >= 0 ? "verde" : "vermelho",
          dica: ticket ? `Ticket médio do cliente nos últimos 12 meses: ${fmtMoney(ticket)}` : "O cliente não tem compras no CRM nos últimos 12 meses" },
        partes ? { valor: moedaCurta(totalComImpostos), rotulo: "total c/ impostos (est.)", dica: fmtMoney(totalComImpostos) }
          : { valor: moedaCurta(Number(p.total)), rotulo: "total", dica: fmtMoney(Number(p.total)) },
      ]} />
      {ticket != null && (
        <Caixa titulo={`Este ${orc ? "orçamento" : "pedido"} × média do cliente`}>
          <Comparativo linhas={[{ rotulo: "Este", valor: Number(p.total), cor: "hsl(var(--chart-1))" }, { rotulo: "Média", valor: Math.round(ticket * 100) / 100, cor: CINZA }]} />
        </Caixa>
      )}
      {partes && totalComImpostos > 0 && (
        <Caixa titulo="Composição do valor (impostos estimados)">
          <div className="flex h-2.5 overflow-hidden rounded-full" role="img" aria-label="Composição do valor">
            {PARTES.map((x) => partes![x.chave] > 0 && <span key={x.chave} style={{ flex: partes![x.chave], background: x.cor }} title={`${x.rotulo}: ${fmtMoney(partes![x.chave])}`} />)}
          </div>
          <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {PARTES.map((x) => (
              <li key={x.chave} className="flex items-center gap-1">
                <span className="h-2 w-2 rounded-full" style={{ background: x.cor }} />{x.rotulo} {Math.round((partes![x.chave] / totalComImpostos) * 100)}%
              </li>
            ))}
          </ul>
        </Caixa>
      )}
      {porGrupo.length > 1 && (
        <Caixa titulo="Valor por grupo de produto">
          <Lista itens={porGrupo.map((g) => ({ rotulo: g.rotulo, valor: fmtMoney(g.valor) }))} />
        </Caixa>
      )}
      {passos.length > 0 && (
        <Caixa titulo="Linha do tempo">
          <ol className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-muted-foreground">
            {passos.map((x, i) => (
              <li key={x.rotulo} className="flex items-center gap-1.5">
                {i > 0 && <i className="ri-arrow-right-s-line" />}
                <span><span className="font-medium text-foreground">{x.rotulo}</span> {fmtDate(x.data)}</span>
              </li>
            ))}
          </ol>
        </Caixa>
      )}
      <Etiquetas itens={[["Condição de pagamento", p.condicao_pagamento || "—"], ["Faturamento", fmtDate(p.data_faturamento)]]} />
    </Panorama>
  );
}
