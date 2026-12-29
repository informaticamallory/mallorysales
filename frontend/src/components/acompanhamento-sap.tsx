// Acompanhamento do pedido no SAP (integração JSON, layout 1.0): alerta de análise, linha do tempo,
// quantidades por item, notas fiscais e mensagens técnicas do SAP. Os dados vêm de pedido.acompanhamento_sap.
import { toast } from "sonner";
import { usuarioDaSessaoLocal } from "@/integrations/supabase/client";
import { fmtDate, fmtMoney } from "@/lib/format";
import { dataHoraBr, type AcompanhamentoSap, type PedidoCompleto } from "@/lib/pedidos";

const EVENTO_SAP: Record<string, { label: string; icone: string }> = {
  CRIACAO: { label: "Criado no SAP", icone: "ri-checkbox-circle-line" },
  LIBERACAO: { label: "Liberado", icone: "ri-lock-unlock-line" },
  REMESSA: { label: "Remessa criada", icone: "ri-truck-line" },
  REMESSA_ELIMINADA: { label: "Remessa eliminada", icone: "ri-delete-back-2-line" },
  SAIDA_MERCADORIA: { label: "SM - Em faturamento", icone: "ri-truck-line" },
  SAIDA_MERCADORIA_ESTORNO: { label: "Saída da mercadoria estornada", icone: "ri-arrow-go-back-line" },
  FATURAMENTO: { label: "Faturado", icone: "ri-receipt-line" },
  FATURAMENTO_ESTORNO: { label: "Faturamento estornado", icone: "ri-arrow-go-back-line" },
  CANCELAMENTO: { label: "Cancelado no SAP", icone: "ri-close-circle-line" },
};

const num = (v: number | null | undefined) => (v == null ? "—" : Number(v).toLocaleString("pt-BR"));

function rotuloEvento(e: AcompanhamentoSap["eventos"][number]) {
  if (e.evento === "CRIACAO" && e.status === "ERRO") return "Recusado pelo SAP";
  if (e.evento === "CRIACAO" && e.status === "DUPLICADO") return "Já estava no SAP";
  if (e.evento === "CRIACAO" && (e.bloqueio_credito || e.bloqueio_remessa || e.bloqueio_faturamento || e.incompleto)) return "Criado no SAP · em análise";
  return EVENTO_SAP[e.evento]?.label ?? e.evento;
}

// Aviso discreto (opção A aprovada): faixa neutra, só o ícone em âmbar; o motivo do bloqueio fica em "Ver detalhes" (só o Admin vê).
export function AlertaAnaliseSap({ a }: { a: AcompanhamentoSap }) {
  if (!a.em_analise) return null;
  return (
    <div className="rounded-md border border-slate-200/80 bg-slate-50/60 px-4 py-2.5 text-sm text-muted-foreground">
      <i className="ri-time-line mr-1 text-amber-600" aria-hidden />Pedido criado no SAP, em análise. Avisamos quando for liberado.
    </div>
  );
}

export function PainelAcompanhamentoSap({ p }: { p: PedidoCompleto }) {
  const a = p.acompanhamento_sap;
  const enviado = p.envios[p.envios.length - 1];
  if (!a && !p.situacao_sap && !enviado) return null;
  const mensagens = (a?.eventos ?? []).flatMap((e) => (e.mensagens ?? []).map((m) => ({ ...m, quando: e.data_hora_evento })));
  const itensSap = a ? Object.keys(a.itens).length > 0 : false;
  const copiar = (chave: string) => navigator.clipboard?.writeText(chave).then(() => toast.success("Chave copiada"), () => toast.error("Não foi possível copiar"));

  return (
    <section className="space-y-4 rounded-lg border border-slate-200/80 p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-sm font-semibold"><i className="ri-route-line mr-1" />Acompanhamento no SAP</h3>
        <span className="text-xs text-muted-foreground">
          {a?.ordem_sap ? <>Ordem SAP <b className="text-foreground">{a.ordem_sap}</b> · </> : null}
          Pedido do cliente <b className="text-foreground">{p.numero_interno ?? "—"}</b>
          {p.data_pedido_cliente ? ` de ${fmtDate(p.data_pedido_cliente)}` : ""}
        </span>
      </div>

      <ol className="relative ml-2 space-y-3 border-l border-slate-200 pl-5 text-sm">
        {enviado && (
          <li><span className="absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full bg-blue-500" />
            <span className="font-medium">Enviado ao SAP</span> <span className="text-xs text-muted-foreground">{dataHoraBr(enviado.criado_em)}</span></li>
        )}
        {(p.situacao_sap || a) && (
          <li><span className="absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full bg-blue-500" />
            <span className="font-medium">Recebido pelo SAP</span> <span className="text-xs text-muted-foreground">o SAP pegou o arquivo</span></li>
        )}
        {(a?.eventos ?? []).map((e) => {
          const alerta = e.evento === "CRIACAO" && rotuloEvento(e).includes("análise");
          const estorno = e.evento.endsWith("ESTORNO") || e.evento === "REMESSA_ELIMINADA" || e.evento === "CANCELAMENTO" || e.status === "ERRO";
          return (
            <li key={e.id}>
              <span className={`absolute -left-[7px] mt-1.5 h-3 w-3 rounded-full ${alerta ? "bg-amber-500" : estorno ? "bg-slate-400" : "bg-emerald-500"}`} />
              <span className="font-medium"><i className={`${alerta ? "ri-alert-line text-amber-600" : EVENTO_SAP[e.evento]?.icone ?? "ri-information-line"} mr-1`} />{rotuloEvento(e)}</span>{" "}
              <span className="text-xs text-muted-foreground">
                {dataHoraBr(e.data_hora_evento)}
                {e.documento ? ` · doc. ${e.documento}` : ""}
                {e.nf_numero ? ` · NF ${e.nf_numero}${e.nf_serie ? `/${e.nf_serie}` : ""}` : ""}
                {e.valor_liquido != null && ["CRIACAO", "FATURAMENTO"].includes(e.evento) ? ` · ${fmtMoney(e.valor_liquido)}` : ""}
              </span>
            </li>
          );
        })}
        {!a && p.situacao_sap !== "RECEBIDO" && <li className="text-xs text-muted-foreground">Aguardando o SAP pegar o arquivo.</li>}
      </ol>

      {itensSap && a && (
        <div className="overflow-x-auto rounded-md border border-slate-200/80">
          <table className="w-full min-w-[560px] text-sm">
            <thead className="bg-slate-50/80 text-slate-500">
              <tr><th className="px-3 py-2 text-left">Produto</th><th className="px-3 py-2 text-right">Pedida</th><th className="px-3 py-2 text-right">Confirmada</th><th className="px-3 py-2 text-right">Entregue</th><th className="px-3 py-2 text-right">Faturada</th><th className="px-3 py-2 text-right">Preço SAP</th></tr>
            </thead>
            <tbody>
              {p.itens.map((it, i) => {
                const s = a.itens[String(i + 1).padStart(3, "0")];
                const menor = s?.qtd_confirmada != null && Number(s.qtd_confirmada) < Number(s.qtd_pedida ?? it.quantidade);
                return (
                  <tr key={it.id ?? i} className="border-t border-slate-100">
                    <td className="px-3 py-2">{it.codigo ? `${it.codigo} · ` : ""}{it.descricao}{s?.motivo_recusa ? <span className="block text-xs text-rose-700">Recusado: {s.motivo_recusa}</span> : null}</td>
                    <td className="px-3 py-2 text-right">{num(s?.qtd_pedida ?? it.quantidade)}</td>
                    <td className={`px-3 py-2 text-right ${menor ? "font-medium text-amber-700" : ""}`}>
                      {menor && <i className="ri-alert-line mr-1" title={`O SAP confirmou menos que o pedido${s?.data_confirmada ? ` (para ${fmtDate(s.data_confirmada)})` : ""}`} />}{num(s?.qtd_confirmada)}
                    </td>
                    <td className="px-3 py-2 text-right">{s ? num(s.qtd_entregue) : "—"}</td>
                    <td className="px-3 py-2 text-right">{s ? num(s.qtd_faturada) : "—"}</td>
                    <td className="px-3 py-2 text-right">{s?.preco_aplicado != null ? fmtMoney(s.preco_aplicado) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {a && a.notas.length > 0 && (
        <div>
          <p className="mb-1 text-xs font-medium uppercase text-muted-foreground"><i className="ri-receipt-line mr-1" />Notas fiscais</p>
          <div className="overflow-x-auto rounded-md border border-slate-200/80">
            <table className="w-full min-w-[560px] text-sm">
              <thead className="bg-slate-50/80 text-slate-500">
                <tr><th className="px-3 py-2 text-left">NF / série</th><th className="px-3 py-2 text-left">Data</th><th className="px-3 py-2 text-right">Valor</th><th className="px-3 py-2 text-left">Chave</th></tr>
              </thead>
              <tbody>
                {a.notas.map((n) => (
                  <tr key={n.documento} className={`border-t border-slate-100 ${n.estornada ? "text-muted-foreground line-through" : ""}`}>
                    <td className="px-3 py-2">{n.nf_numero ?? n.documento}{n.nf_serie ? ` / ${n.nf_serie}` : ""}{n.estornada ? <span className="ml-1 text-xs no-underline">(estornada)</span> : null}</td>
                    <td className="px-3 py-2">{fmtDate(n.data)}</td>
                    <td className="px-3 py-2 text-right">{fmtMoney(n.valor_nf ?? n.valor_liquido ?? 0)}</td>
                    <td className="px-3 py-2">
                      {n.nf_chave ? (
                        <button type="button" onClick={() => copiar(n.nf_chave!)} className="inline-flex items-center gap-1 font-mono text-xs text-primary-700 hover:underline" title="Copiar a chave">
                          {n.nf_chave.slice(0, 4)}…{n.nf_chave.slice(-4)} <i className="ri-file-copy-line" />
                        </button>
                      ) : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Mensagens técnicas do SAP (ex.: motivo do bloqueio): só o Admin vê (decisão de 2026-12-29). */}
      {mensagens.length > 0 && usuarioDaSessaoLocal()?.perfil === "ADMIN" && (
        <details className="text-xs">
          <summary className="cursor-pointer text-muted-foreground">Ver detalhes (mensagens do SAP)</summary>
          <ul className="mt-2 space-y-1">
            {mensagens.map((m, i) => (
              <li key={i} className={m.tipo === "E" ? "text-rose-700" : m.tipo === "W" ? "text-amber-700" : "text-slate-600"}>
                {m.tipo ?? "I"} {m.codigo ? `${m.codigo} ` : ""}{m.seq_item ? `(item ${m.seq_item}) ` : ""}— {m.texto}
              </li>
            ))}
          </ul>
        </details>
      )}
    </section>
  );
}
