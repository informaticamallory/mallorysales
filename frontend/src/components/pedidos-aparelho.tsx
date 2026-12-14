// Etapa 4 — "Pedidos no aparelho": pedidos/orçamentos lançados offline pela conta conectada.
import { useState } from "react";
import { toast } from "sonner";
import { fmtMoney } from "@/lib/format";
import { useOnline } from "@/lib/offline/conexao";
import { atualizarPedidoDaConta, excluirPedidoDaConta, type PedidoLocal } from "@/lib/offline/db";
import { ROTULO_SITUACAO, sincronizarPendentes, usePedidosLocais } from "@/lib/offline/sync";
import { avisarResultado } from "@/lib/offline/automatico";

const dataHora = (iso: string) => new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });

export function PedidosNoAparelho({ onRevisar, onAbrir }: { onRevisar: (p: PedidoLocal) => void; onAbrir: (pedidoId: number) => void }) {
  const online = useOnline();
  const { pedidos, carregado } = usePedidosLocais();
  const [sincronizando, setSincronizando] = useState(false);
  if (!carregado || (pedidos.length === 0 && online)) return null;

  const pendentes = pedidos.filter((p) => p.situacao === "PENDENTE").length;

  async function sincronizar() {
    setSincronizando(true);
    try {
      const r = await sincronizarPendentes();
      if (r?.ocupado) toast.info("A sincronização já está em andamento.");
      avisarResultado(r);
    } finally {
      setSincronizando(false);
    }
  }

  async function excluir(p: PedidoLocal) {
    const tipo = p.modo === "orcamento" ? "orçamento" : "pedido";
    if (!window.confirm(`Excluir do aparelho o ${tipo} de ${p.exibicao.cliente} (${fmtMoney(p.exibicao.total)})?\n\nEle ainda não foi gravado no CRM e será perdido. Esta ação não pode ser desfeita.`)) return;
    await excluirPedidoDaConta(p.id_local);
    toast.success(`${tipo[0].toUpperCase()}${tipo.slice(1)} excluído do aparelho.`);
  }

  async function removerDaLista(p: PedidoLocal) {
    await excluirPedidoDaConta(p.id_local);
  }

  return (
    <section className="rounded-lg border border-amber-200 bg-amber-50/40 p-4 shadow-sm" aria-label="Pedidos no aparelho">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-semibold"><i className="ri-smartphone-line mr-1" />Pedidos no aparelho</h2>
          <p className="text-xs text-muted-foreground">
            Lançados sem conexão por esta conta. Ficam guardados aqui até o CRM confirmar a gravação.
          </p>
        </div>
        <button type="button" onClick={sincronizar} disabled={!online || sincronizando || pendentes === 0}
          title={!online ? "Sem conexão" : pendentes === 0 ? "Nenhum pedido pendente" : undefined}
          className="flex items-center gap-1.5 rounded-md bg-primary px-3 py-2 text-sm font-medium text-white hover:bg-primary-600 disabled:opacity-50">
          <i className={sincronizando ? "ri-loader-4-line animate-spin" : "ri-refresh-line"} />{sincronizando ? "Sincronizando..." : `Sincronizar agora${pendentes ? ` (${pendentes})` : ""}`}
        </button>
      </div>

      {pedidos.length === 0 ? (
        <p className="rounded-md border border-dashed border-slate-300 bg-white px-3 py-4 text-center text-sm text-muted-foreground">
          Nenhum pedido guardado no aparelho. Use "Novo pedido" ou "Novo orçamento" para lançar sem conexão.
        </p>
      ) : (
        <ul className="space-y-2">
          {[...pedidos].reverse().map((p) => {
            const sit = ROTULO_SITUACAO[p.situacao];
            const nItens = p.exibicao.itens.length;
            return (
              <li key={p.id_local} className="flex flex-col gap-2 rounded-md border border-slate-200 bg-white px-3 py-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">
                    {p.exibicao.cliente}
                    {p.exibicao.polo && p.exibicao.polo !== p.exibicao.cliente ? <span className="font-normal text-muted-foreground"> — {p.exibicao.polo}</span> : null}
                    {p.modo === "orcamento" && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-700">Orçamento</span>}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {dataHora(p.criado_em)} · {nItens} item(ns) · {fmtMoney(p.exibicao.total)}
                    {p.payload.numero_interno ? ` · nº ${p.payload.numero_interno}` : ""}
                    {p.exibicao.grupo ? ` · Grupo ${p.exibicao.grupo}` : ""}
                  </p>
                  <p className="mt-1 text-xs">
                    <span className={`rounded-full px-2 py-0.5 font-medium ${sit.cor}`}>{sit.label}</span>
                    {p.situacao === "SINCRONIZADO" && <span className="ml-2 text-emerald-800">Gravado no CRM{p.numero ? ` como nº ${p.numero}` : p.pedido_id ? ` (id ${p.pedido_id})` : ""}</span>}
                    {p.situacao === "BLOQUEADO" && p.motivo && <span className="ml-2 text-rose-700">{p.motivo}</span>}
                    {p.situacao === "REVISAO" && <span className="ml-2 text-orange-800">{(p.diferencas ?? []).length} diferença(s) em relação ao CRM</span>}
                    {p.situacao === "PENDENTE" && p.ultimo_erro && <span className="ml-2 text-muted-foreground">{p.ultimo_erro}</span>}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap gap-1.5">
                  {p.situacao === "REVISAO" && (
                    <button type="button" onClick={() => onRevisar(p)} disabled={!online} title={online ? undefined : "A revisão precisa de conexão (compara com os dados atuais do CRM)"}
                      className="rounded-md bg-orange-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-orange-700 disabled:opacity-50">
                      <i className="ri-edit-line mr-1" />Revisar
                    </button>
                  )}
                  {p.situacao === "BLOQUEADO" && (
                    <button type="button" onClick={() => void atualizarPedidoDaConta(p.id_local, { situacao: "PENDENTE", motivo: null }).then(() => sincronizar())} disabled={!online}
                      title="Tentar sincronizar de novo (ex.: depois que o Admin corrigir o cadastro)"
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50">
                      <i className="ri-restart-line mr-1" />Tentar de novo
                    </button>
                  )}
                  {p.situacao === "SINCRONIZADO" && p.pedido_id != null && (
                    <button type="button" onClick={() => onAbrir(p.pedido_id!)} disabled={!online}
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium hover:bg-slate-50 disabled:opacity-50">
                      <i className="ri-eye-line mr-1" />Abrir
                    </button>
                  )}
                  {(p.situacao === "PENDENTE" || p.situacao === "REVISAO" || p.situacao === "BLOQUEADO") && (
                    <button type="button" onClick={() => void excluir(p)}
                      className="rounded-md border border-rose-200 px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50">
                      <i className="ri-delete-bin-line mr-1" />Excluir do aparelho
                    </button>
                  )}
                  {p.situacao === "SINCRONIZADO" && (
                    <button type="button" onClick={() => void removerDaLista(p)}
                      className="rounded-md border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50">
                      Remover da lista
                    </button>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
