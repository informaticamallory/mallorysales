// Etapa 2: Visão 360° do polo — ranking dos produtos mais comprados e histórico comercial da unidade.
// O mesmo período vale para o ranking e para o histórico. Ao escolher um produto do ranking, o histórico mostra só
// os documentos do polo em que ele apareceu.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { CLASSE, fmtQtd, gruposApi, periodoMeses, type Classe, type Documento } from "@/lib/grupos";
import { fmtDate, fmtMoney, getPedidoStatus, hojeLocal } from "@/lib/format";

const campoData = "rounded-md border border-slate-200 bg-white px-2 py-2 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";
const PRESETS = [{ meses: 3, label: "3 meses" }, { meses: 6, label: "6 meses" }, { meses: 12, label: "12 meses" }, { meses: 24, label: "24 meses" }];

export function FiltroPeriodo({ de, ate, onChange }: { de: string; ate: string; onChange: (p: { de: string; ate: string }) => void }) {
  const hoje = hojeLocal();
  return (
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs text-muted-foreground">De
        <input type="date" value={de} max={ate} onChange={(e) => e.target.value && onChange({ de: e.target.value, ate })} className={`${campoData} mt-0.5 block`} />
      </label>
      <label className="text-xs text-muted-foreground">Até
        <input type="date" max="9999-12-31" value={ate} min={de} onChange={(e) => e.target.value && onChange({ de, ate: e.target.value })} className={`${campoData} mt-0.5 block`} />
      </label>
      <div className="flex flex-wrap gap-1">
        {PRESETS.map((p) => {
          const alvo = periodoMeses(p.meses, hoje);
          const ativo = alvo.de === de && alvo.ate === ate;
          return (
            <button key={p.meses} type="button" onClick={() => onChange(alvo)}
              className={`min-h-9 rounded-md border px-2.5 text-xs ${ativo ? "border-primary bg-primary/10 font-medium text-primary-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
              {p.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function SeloClasse({ classe }: { classe: Classe }) {
  const c = CLASSE[classe];
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${c.cor}`}>{c.label}</span>;
}

export function PoloCompras({ poloId, onAbrirPedido }: { poloId: number; onAbrirPedido?: (id: number) => void }) {
  const [periodo, setPeriodo] = useState(() => periodoMeses(12, hojeLocal()));
  const [ordem, setOrdem] = useState<"quantidade" | "valor">("quantidade");
  const [produtoId, setProdutoId] = useState<number | null>(null);
  const [classes, setClasses] = useState<Record<Classe, boolean>>({ COMPRA: true, PENDENTE: true, ORCAMENTO: true });

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ["polo-visao", poloId, periodo.de, periodo.ate, ordem, produtoId],
    queryFn: () => gruposApi.visaoPolo(poloId, { ...periodo, ordem, produto_id: produtoId }),
    placeholderData: (anterior) => anterior,
  });

  const historico = (data?.historico ?? []).filter((d) => classes[d.classe]);
  const produtoNome = data?.produto ? [data.produto.codigo, data.produto.descricao].filter(Boolean).join(" - ") : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 rounded-lg border border-slate-200 bg-card p-3 shadow-sm lg:flex-row lg:items-end lg:justify-between">
        <FiltroPeriodo de={periodo.de} ate={periodo.ate} onChange={(p) => setPeriodo(p)} />
        <p className="text-xs text-muted-foreground">O período vale para o ranking e para o histórico.{isFetching && " Atualizando..."}</p>
      </div>

      {error && <p className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{(error as Error).message}</p>}
      {isLoading && <p className="py-8 text-center text-sm text-muted-foreground">Carregando compras do cliente...</p>}

      {data && (
        <>
          <p className="rounded-md border border-slate-200 bg-slate-50 p-2.5 text-xs text-slate-600">
            <i className="ri-information-line" /> {data.fontes.mensagem}
            {data.fontes.ultima_compra_sap && ` O SAP informou a última compra em ${fmtDate(data.fontes.ultima_compra_sap)}.`}
          </p>

          <div className="grid gap-2 sm:grid-cols-3">
            {(["COMPRA", "PENDENTE", "ORCAMENTO"] as Classe[]).map((k) => (
              <div key={k} className="rounded-lg border border-slate-200 bg-card p-3 shadow-sm">
                <SeloClasse classe={k} />
                <p className="mt-1.5 text-lg font-semibold">{fmtMoney(data.totais[k].valor)}</p>
                <p className="text-xs text-muted-foreground">{data.totais[k].documentos} documento{data.totais[k].documentos === 1 ? "" : "s"} no período</p>
              </div>
            ))}
          </div>

          <section className="rounded-lg border border-slate-200 bg-card shadow-sm">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 p-3">
              <div>
                <h3 className="text-sm font-semibold">Produtos mais comprados</h3>
                <p className="text-xs text-muted-foreground">Só compras (pedidos liberados). Toque num produto para ver as compras em que ele apareceu.</p>
              </div>
              <div className="flex rounded-md border border-slate-200 p-0.5" role="group" aria-label="Ordenar ranking">
                {(["quantidade", "valor"] as const).map((o) => (
                  <button key={o} type="button" aria-pressed={ordem === o} onClick={() => setOrdem(o)}
                    className={`min-h-8 rounded px-3 text-xs ${ordem === o ? "bg-primary text-white" : "text-slate-600 hover:bg-slate-50"}`}>
                    Por {o}
                  </button>
                ))}
              </div>
            </div>
            {data.ranking.length === 0 ? (
              <p className="p-6 text-center text-sm text-muted-foreground">Nenhuma compra deste cliente no período.</p>
            ) : (
              <ol className="divide-y divide-slate-100">
                {data.ranking.map((r) => {
                  const ativo = produtoId === r.produto_id;
                  return (
                    <li key={r.produto_id}>
                      <button type="button" onClick={() => setProdutoId(ativo ? null : r.produto_id)} aria-pressed={ativo}
                        className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-slate-50 ${ativo ? "bg-primary/5" : ""}`}>
                        <span className="w-6 shrink-0 text-center text-xs font-semibold text-muted-foreground">{r.posicao}º</span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate font-medium">{r.descricao ?? `Produto ${r.produto_id}`}</span>
                          <span className="block text-xs text-muted-foreground">
                            {r.codigo ?? "sem código"} · {r.compras} compra{r.compras === 1 ? "" : "s"} · última em {r.ultima_compra ? fmtDate(r.ultima_compra) : "—"}
                          </span>
                        </span>
                        <span className="shrink-0 text-right">
                          <span className={`block ${ordem === "quantidade" ? "font-semibold" : ""}`}>{fmtQtd(r.quantidade)} un.</span>
                          <span className={`block text-xs ${ordem === "valor" ? "font-semibold text-foreground" : "text-muted-foreground"}`}>{fmtMoney(r.valor)}</span>
                        </span>
                        <i className={`shrink-0 ${ativo ? "ri-filter-fill text-primary-700" : "ri-arrow-right-s-line text-muted-foreground"}`} />
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}
          </section>

          <section className="space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-semibold">Histórico comercial do cliente</h3>
              <div className="flex flex-wrap gap-1">
                {(["COMPRA", "PENDENTE", "ORCAMENTO"] as Classe[]).map((k) => (
                  <label key={k} className="flex min-h-8 cursor-pointer items-center gap-1 rounded-md border border-slate-200 bg-white px-2 text-xs">
                    <input type="checkbox" checked={classes[k]} onChange={(e) => setClasses((c) => ({ ...c, [k]: e.target.checked }))} />
                    {CLASSE[k].label}
                  </label>
                ))}
              </div>
            </div>
            {produtoId && (
              <div className="flex flex-wrap items-center gap-2 rounded-md bg-primary/5 p-2 text-sm">
                <i className="ri-filter-line" />
                <span>Documentos com <b>{produtoNome ?? `produto ${produtoId}`}</b></span>
                <button type="button" onClick={() => setProdutoId(null)} className="ml-auto min-h-8 rounded-md border border-slate-200 bg-white px-2 text-xs hover:bg-slate-50">Ver todos</button>
              </div>
            )}
            {historico.length === 0 ? (
              <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-muted-foreground">
                {produtoId ? "Este produto não aparece em nenhum documento deste cliente no período." : "Nenhum documento deste cliente no período."}
                <span className="mt-1 block text-xs">Compras feitas fora do CRM não aparecem: a origem desse histórico ainda não foi definida.</span>
              </p>
            ) : (
              <ul className="space-y-2">{historico.map((d) => <LinhaDocumento key={d.id} doc={d} onAbrir={onAbrirPedido} />)}</ul>
            )}
            {data.historico_truncado && <p className="text-xs text-muted-foreground">Mostrando os 300 documentos mais recentes. Reduza o período para ver os demais.</p>}
          </section>
        </>
      )}
    </div>
  );
}

function LinhaDocumento({ doc, onAbrir }: { doc: Documento; onAbrir?: (id: number) => void }) {
  const [aberto, setAberto] = useState(doc.itens.some((i) => i.destaque));
  const st = getPedidoStatus(doc.status);
  return (
    <li className="rounded-lg border border-slate-200 bg-card text-sm shadow-sm">
      <button type="button" onClick={() => setAberto((a) => !a)} aria-expanded={aberto} className="flex w-full items-start gap-3 p-3 text-left hover:bg-slate-50">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="font-medium">{doc.orcamento ? "Orçamento" : "Pedido"} #{doc.numero ?? doc.id}</span>
            <SeloClasse classe={doc.classe} />
            <span className={`rounded-full px-2 py-0.5 text-xs ${st.color}`}>{st.label}</span>
          </div>
          <p className="mt-0.5 text-xs text-muted-foreground">
            {fmtDate(doc.data)} · {doc.itens.length} ite{doc.itens.length === 1 ? "m" : "ns"}{doc.representante ? ` · ${doc.representante}` : ""}{doc.numero_sap ? ` · SAP ${doc.numero_sap}` : ""}
          </p>
        </div>
        <span className="shrink-0 font-semibold">{fmtMoney(doc.total)}</span>
        <i className={`shrink-0 ${aberto ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} text-muted-foreground`} />
      </button>
      {aberto && (
        <div className="border-t border-slate-100 px-3 pb-3">
          <ul className="divide-y divide-slate-100">
            {doc.itens.map((i, n) => (
              <li key={`${i.produto_id}-${n}`} className={`flex items-center gap-2 py-1.5 text-xs ${i.destaque ? "font-medium text-primary-700" : ""}`}>
                <span className="min-w-0 flex-1 truncate">{i.codigo ? `${i.codigo} - ` : ""}{i.descricao}</span>
                <span className="shrink-0">{fmtQtd(i.quantidade)} × {fmtMoney(i.preco_unitario)}</span>
                <span className="w-24 shrink-0 text-right">{fmtMoney(i.valor)}</span>
              </li>
            ))}
          </ul>
          {onAbrir && (
            <button type="button" onClick={() => onAbrir(doc.id)} className="mt-2 min-h-8 rounded-md border border-slate-200 px-3 text-xs hover:bg-slate-50">
              Abrir {doc.orcamento ? "orçamento" : "pedido"}
            </button>
          )}
        </div>
      )}
    </li>
  );
}
