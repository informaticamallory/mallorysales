// Etapa 5 (ajuste): o relatório de cada aba do Dashboard — tabela paginada no servidor (50 por página) com os totais
// do resultado completo, e "Exportar Excel"/"Exportar PDF", que baixam do backend o resultado COMPLETO autorizado dos
// filtros (mesma consulta da tela). Usa os filtros compartilhados do Dashboard (URL).
// `soExportar`: mostra só a barra de exportação (aba Metas, que já tem a lista das metas).
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { fmtMoney } from "@/lib/format";
import { dataBr, fmtNum, fmtPct, relatoriosApi, useFiltrosNaUrl, type ColunaRelatorio, type TipoRelatorio } from "@/lib/indicadores";

const POR_PAGINA = 50;
const campo = "mt-1 block w-full rounded-md border border-slate-200 bg-white px-2 py-2 text-sm text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20";
const TITULO: Record<TipoRelatorio, string> = {
  pedidos: "Relatório de pedidos", clientes: "Relatório de clientes (por polo)", produtos: "Relatório de produtos", metas: "Relatório de metas",
};
const SITUACOES = [
  { valor: "", label: "Todas" },
  { valor: "PENDENTE_TXT,TXT_GERADO,ENVIADO_SAP,IMPORTADO", label: "Só as que contam" },
  { valor: "RASCUNHO", label: "Rascunho" }, { valor: "AGUARDANDO_APROVACAO", label: "Aguardando aprovação" },
  { valor: "REPROVADO", label: "Reprovado" }, { valor: "PENDENTE_TXT", label: "Aguardando envio" },
  { valor: "TXT_GERADO,ENVIADO_SAP", label: "Enviado ao SAP" }, { valor: "IMPORTADO", label: "Confirmado no SAP" },
  { valor: "ERRO_SAP", label: "Rejeitado pelo SAP" }, { valor: "CANCELADO", label: "Cancelado" },
  { valor: "ORCAMENTO", label: "Orçamento em aberto" }, { valor: "ORCAMENTO_CONVERTIDO", label: "Orçamento convertido" },
  { valor: "ORCAMENTO_PERDIDO", label: "Orçamento perdido" },
];

// Parâmetros só do relatório (saem da URL ao trocar de aba).
export const PARAMS_RELATORIO = { pagina: undefined, status: undefined, tipo_doc: undefined, ordem: undefined, situacao: undefined };

function celula(c: ColunaRelatorio, v: unknown) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v !== "number") return c.tipo === "data" ? dataBr(String(v)) : String(v);
  if (c.tipo === "moeda") return fmtMoney(v);
  if (c.tipo === "percentual") return fmtPct(v);
  return fmtNum(v);
}
const numerica = (c: ColunaRelatorio) => ["inteiro", "numero", "moeda", "percentual"].includes(c.tipo);

export function RelatorioDetalhe({ tipo, soExportar = false }: { tipo: TipoRelatorio; soExportar?: boolean }) {
  const navigate = useNavigate();
  const { search, filtros, txt, atualizar } = useFiltrosNaUrl("/dashboard");
  const pagina = Math.max(1, Number(search.pagina) || 1);
  const extra: Record<string, string | number | undefined> = {
    pagina: soExportar ? 1 : pagina, por_pagina: POR_PAGINA,
    status: tipo === "pedidos" ? txt(search.status) : undefined,
    tipo: tipo === "pedidos" ? txt(search.tipo_doc) : undefined,
    ordem: tipo === "produtos" ? txt(search.ordem) : undefined,
    situacao: tipo === "metas" ? txt(search.situacao) : undefined,
  };
  const [exportando, setExportando] = useState<"xlsx" | "pdf" | null>(null);
  const { data, isLoading, isFetching, error } = useQuery({
    queryKey: ["relatorio", tipo, filtros, extra],
    queryFn: () => relatoriosApi.consultar(tipo, filtros, extra),
    placeholderData: (a) => a,
  });
  const atual = data?.relatorio === tipo ? data : undefined;
  const mudar = (patch: Record<string, string | number | undefined>) => atualizar({ ...patch, pagina: undefined });
  const vazio = atual?.total_registros === 0;
  const acimaDoLimite = Boolean(atual && atual.total_registros > atual.limite_exportacao);

  async function exportar(formato: "xlsx" | "pdf") {
    setExportando(formato);
    try {
      await relatoriosApi.exportar(tipo, formato, filtros, extra);
      toast.success(`Arquivo ${formato === "xlsx" ? "Excel" : "PDF"} gerado com ${atual?.total_registros ?? ""} registro(s).`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setExportando(null);
    }
  }

  const abrirLinha = (linha: Record<string, unknown>) => {
    if (tipo === "pedidos" && linha.id) navigate({ to: "/pedidos" as never, search: { ver: Number(linha.id) } as never });
    if (tipo === "clientes" && linha.polo_id) navigate({ to: "/cliente/$clienteId" as never, params: { clienteId: String(linha.polo_id) } as never, search: { aba: "compras" } as never });
  };

  const bloqueado = !atual || vazio || acimaDoLimite || exportando !== null;
  const dica = vazio ? "Nenhum registro para exportar" : acimaDoLimite ? "Acima do limite de exportação: refine os filtros" : undefined;

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h2 className="font-semibold">{TITULO[tipo]}</h2>
          <p className="text-xs text-muted-foreground">
            {atual ? `${atual.total_registros.toLocaleString("pt-BR")} registro(s) com os filtros acima` : "Carregando..."}
            {soExportar ? "" : " · a exportação traz todas as linhas, não só a página"}
          </p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          {tipo === "pedidos" && !soExportar && (
            <>
              <label className="text-xs font-medium text-muted-foreground">Situação
                <select value={txt(search.status) ?? ""} onChange={(e) => mudar({ status: e.target.value || undefined })} className={campo}>
                  {SITUACOES.map((s) => <option key={s.valor} value={s.valor}>{s.label}</option>)}
                </select>
              </label>
              <label className="text-xs font-medium text-muted-foreground">Tipo
                <select value={txt(search.tipo_doc) ?? ""} onChange={(e) => mudar({ tipo_doc: e.target.value || undefined })} className={campo}>
                  <option value="">Pedidos e orçamentos</option><option value="pedido">Só pedidos</option><option value="orcamento">Só orçamentos</option>
                </select>
              </label>
            </>
          )}
          {tipo === "produtos" && !soExportar && (
            <label className="text-xs font-medium text-muted-foreground">Ordenar por
              <select value={txt(search.ordem) ?? "quantidade"} onChange={(e) => mudar({ ordem: e.target.value })} className={campo}>
                <option value="quantidade">Quantidade</option><option value="valor">Valor</option>
              </select>
            </label>
          )}
          {tipo === "metas" && (
            <label className="text-xs font-medium text-muted-foreground">Metas
              <select value={txt(search.situacao) ?? "ativas"} onChange={(e) => mudar({ situacao: e.target.value })} className={campo}>
                <option value="ativas">Ativas</option><option value="inativas">Desativadas</option><option value="todas">Todas</option>
              </select>
            </label>
          )}
          <button type="button" onClick={() => exportar("xlsx")} disabled={bloqueado} title={dica}
            className="flex min-h-10 items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-3 text-sm font-medium text-emerald-800 hover:bg-emerald-100 disabled:cursor-not-allowed disabled:opacity-50">
            <i className="ri-file-excel-2-line" />{exportando === "xlsx" ? "Gerando..." : "Exportar Excel"}
          </button>
          <button type="button" onClick={() => exportar("pdf")} disabled={bloqueado} title={dica}
            className="flex min-h-10 items-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-3 text-sm font-medium text-rose-800 hover:bg-rose-100 disabled:cursor-not-allowed disabled:opacity-50">
            <i className="ri-file-pdf-2-line" />{exportando === "pdf" ? "Gerando..." : "Exportar PDF"}
          </button>
        </div>
      </div>

      {error && <p className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{(error as Error).message}</p>}
      {vazio && <p className="text-sm text-muted-foreground">Nenhum registro para os filtros selecionados.</p>}
      {acimaDoLimite && atual && (
        <p className="text-xs text-rose-700">O resultado tem {atual.total_registros.toLocaleString("pt-BR")} linhas; a exportação aceita até {atual.limite_exportacao.toLocaleString("pt-BR")}. Refine os filtros para exportar.</p>
      )}

      {!soExportar && (
        <>
          <div className="overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[760px] text-sm">
              <thead className="bg-slate-50/80 text-xs uppercase text-slate-500">
                <tr>{atual?.colunas.map((c) => <th key={c.chave} className={`px-3 py-2 ${numerica(c) ? "text-right" : "text-left"}`}>{c.titulo}</th>)}</tr>
              </thead>
              <tbody>
                {(isLoading || (!atual && isFetching)) && <tr><td className="py-10 text-center text-muted-foreground" colSpan={14}>Carregando...</td></tr>}
                {atual?.linhas.map((l, i) => {
                  const clicavel = (tipo === "pedidos" && l.id) || (tipo === "clientes" && l.polo_id);
                  return (
                    <tr key={String(l.id ?? l.polo_id ?? l.produto_id ?? i)} onClick={clicavel ? () => abrirLinha(l) : undefined}
                      className={`border-t border-slate-100 ${clicavel ? "cursor-pointer hover:bg-slate-50/70" : ""} ${l.conta === "N" || l.ativo === false ? "text-muted-foreground" : ""}`}>
                      {atual.colunas.map((c) => (
                        <td key={c.chave} className={`px-3 py-2 ${numerica(c) ? "text-right whitespace-nowrap" : ""} ${c.chave === "margem" ? "text-amber-700" : ""}`}>
                          {c.chave === "conta" ? <span className={`rounded-full px-2 py-0.5 text-xs ${l.conta === "S" ? "bg-emerald-100 text-emerald-800" : "bg-slate-100 text-slate-600"}`}>{l.conta === "S" ? "S" : "N"}</span> : celula(c, l[c.chave])}
                        </td>
                      ))}
                    </tr>
                  );
                })}
              </tbody>
              {atual && !vazio && (
                <tfoot className="border-t-2 border-slate-200 bg-slate-50/60 font-semibold">
                  <tr>{atual.colunas.map((c) => <td key={c.chave} className={`px-3 py-2 ${numerica(c) ? "text-right whitespace-nowrap" : ""}`}>{atual.linha_total[c.chave] == null ? "" : celula(c, atual.linha_total[c.chave])}</td>)}</tr>
                </tfoot>
              )}
            </table>
          </div>

          {atual && !vazio && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <span className="text-muted-foreground">página {atual.pagina} de {atual.paginas}{isFetching ? " · atualizando..." : ""}</span>
              <div className="flex gap-2">
                <button type="button" disabled={atual.pagina <= 1} onClick={() => atualizar({ pagina: atual.pagina - 1 })} className="rounded-md border border-slate-200 px-3 py-1.5 disabled:opacity-50">
                  <i className="ri-arrow-left-s-line" />Anterior
                </button>
                <button type="button" disabled={atual.pagina >= atual.paginas} onClick={() => atualizar({ pagina: atual.pagina + 1 })} className="rounded-md border border-slate-200 px-3 py-1.5 disabled:opacity-50">
                  Próxima<i className="ri-arrow-right-s-line" />
                </button>
              </div>
            </div>
          )}
        </>
      )}

      {atual && (atual.notas_totais.length > 0 || atual.avisos.length > 0) && (
        <div className="space-y-1 rounded-md border border-slate-200 bg-slate-50 p-3 text-xs text-slate-600">
          {atual.notas_totais.map((n) => <p key={n}><i className="ri-calculator-line mr-1" />{n}</p>)}
          {atual.avisos.map((a) => <p key={a}><i className="ri-information-line mr-1" />{a}</p>)}
        </div>
      )}
    </section>
  );
}
