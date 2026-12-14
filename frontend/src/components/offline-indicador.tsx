// Etapa 4 — indicador de conexão/prontidão offline no cabeçalho, com painel de detalhes.
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useOnline } from "@/lib/offline/conexao";
import { baixarPacote, statusOffline, usePacoteOffline } from "@/lib/offline/pacote";
import { instalarApp, usePwa } from "@/lib/offline/pwa";
import { sincronizarPendentes, usePedidosLocais } from "@/lib/offline/sync";
import { avisarResultado } from "@/lib/offline/automatico";

const dataHora = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—");

export function OfflineIndicador() {
  const online = useOnline();
  const { guardado } = usePacoteOffline();
  const pwa = usePwa();
  const { pedidos } = usePedidosLocais();
  const [aberto, setAberto] = useState(false);
  const [baixando, setBaixando] = useState(false);
  const [sincronizando, setSincronizando] = useState(false);
  const painel = useRef<HTMLDivElement>(null);

  const status = statusOffline(guardado, pwa.controlando);
  const pendentes = pedidos.filter((p) => p.situacao === "PENDENTE" || p.situacao === "SINCRONIZANDO").length;
  const atencao = pedidos.filter((p) => p.situacao === "REVISAO" || p.situacao === "BLOQUEADO").length;

  useEffect(() => {
    if (!aberto) return;
    const fechar = (e: MouseEvent) => { if (painel.current && !painel.current.contains(e.target as Node)) setAberto(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === "Escape") setAberto(false); };
    document.addEventListener("mousedown", fechar);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", fechar); document.removeEventListener("keydown", esc); };
  }, [aberto]);

  async function atualizarDados() {
    setBaixando(true);
    try {
      const g = await baixarPacote();
      if (g) toast.success(`Dados para uso offline atualizados: ${g.pacote.resumo.clientes} cliente(s), ${g.pacote.resumo.produtos} produto(s).`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBaixando(false);
    }
  }

  async function sincronizar() {
    setSincronizando(true);
    try {
      const r = await sincronizarPendentes();
      if (r?.ocupado) toast.info("A sincronização já está em andamento.");
      else if (r && !r.enviados && !r.revisao && !r.bloqueados && !r.semConexao) toast.info("Nenhum pedido pendente para sincronizar.");
      avisarResultado(r);
    } finally {
      setSincronizando(false);
    }
  }

  return (
    <div className="relative" ref={painel}>
      <button
        type="button"
        onClick={() => setAberto((v) => !v)}
        aria-expanded={aberto}
        aria-label="Situação do uso offline"
        className={`flex h-9 items-center gap-1.5 rounded-full border px-2.5 text-xs font-medium ${online ? "border-emerald-200 bg-emerald-50 text-emerald-800" : "border-slate-300 bg-slate-800 text-white"}`}
      >
        <i className={online ? "ri-wifi-line" : "ri-wifi-off-line"} />
        <span className="hidden sm:inline">{online ? "Online" : "Offline"}</span>
        <span className={`hidden rounded-full px-1.5 py-0.5 md:inline ${status.pronto ? "bg-emerald-600/15" : "bg-amber-500/25"}`}>
          {status.pronto ? "Pronto para offline" : "Incompleto"}
        </span>
        {!status.pronto && <i className="ri-error-warning-line text-amber-500 md:hidden" />}
        {pendentes + atencao > 0 && (
          <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold ${atencao ? "bg-rose-600 text-white" : "bg-amber-500 text-white"}`} title="Pedidos no aparelho aguardando sincronização ou revisão">
            {pendentes + atencao}
          </span>
        )}
      </button>

      {aberto && (
        <div role="dialog" aria-label="Uso offline" className="fixed inset-x-2 top-16 z-50 max-h-[calc(100dvh-5rem)] overflow-y-auto sm:absolute sm:inset-x-auto sm:right-0 sm:top-11 sm:w-96 rounded-lg border border-border bg-card p-4 text-sm shadow-xl">
          <div className="mb-3 flex items-center justify-between">
            <p className="font-semibold">Uso offline</p>
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${online ? "bg-emerald-100 text-emerald-800" : "bg-slate-800 text-white"}`}>{online ? "Online" : "Sem conexão"}</span>
          </div>

          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
            <dt className="text-muted-foreground">Última atualização</dt><dd className="text-right font-medium">{dataHora(guardado?.baixado_em)}</dd>
            <dt className="text-muted-foreground">Clientes</dt><dd className="text-right font-medium">{guardado ? `${guardado.pacote.resumo.clientes} (${guardado.pacote.resumo.clientes_aptos} aptos)` : "—"}</dd>
            <dt className="text-muted-foreground">Produtos</dt><dd className="text-right font-medium">{guardado?.pacote.resumo.produtos ?? "—"}</dd>
            <dt className="text-muted-foreground">Tabelas de preço</dt><dd className="text-right font-medium">{guardado?.pacote.resumo.tabelas ?? "—"}</dd>
            <dt className="text-muted-foreground">Condições de pagamento</dt><dd className="text-right font-medium">{guardado?.pacote.resumo.condicoes ?? "—"}</dd>
            <dt className="text-muted-foreground">Pedidos pendentes</dt><dd className="text-right font-medium">{pendentes}{atencao ? ` + ${atencao} para revisar` : ""}</dd>
          </dl>

          {status.desatualizado && (
            <p className="mt-3 rounded-md border border-amber-200 bg-amber-50 px-2 py-1.5 text-xs text-amber-900">
              Os dados offline têm mais de 24 h ({status.idadeHoras} h). Atualize com conexão antes de sair a campo.
            </p>
          )}

          <div className={`mt-3 rounded-md border px-2 py-1.5 text-xs ${status.pronto ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-amber-200 bg-amber-50 text-amber-900"}`}>
            <p className="font-semibold">{status.pronto ? "Pronto para lançar pedidos sem conexão." : "Ainda não está pronto para uso offline:"}</p>
            {status.faltando.length > 0 && (
              <ul className="mt-1 list-disc space-y-0.5 pl-4">{status.faltando.map((f) => <li key={f}>{f}</li>)}</ul>
            )}
          </div>

          <div className="mt-3 flex flex-wrap gap-2">
            <button type="button" onClick={atualizarDados} disabled={!online || baixando}
              className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium hover:bg-slate-50 disabled:opacity-50">
              <i className={baixando ? "ri-loader-4-line animate-spin" : "ri-download-cloud-2-line"} />{baixando ? "Baixando..." : "Atualizar dados agora"}
            </button>
            <button type="button" onClick={sincronizar} disabled={!online || sincronizando || pendentes === 0}
              className="flex items-center gap-1 rounded-md bg-primary px-3 py-2 text-xs font-medium text-white hover:bg-primary-600 disabled:opacity-50">
              <i className={sincronizando ? "ri-loader-4-line animate-spin" : "ri-refresh-line"} />{sincronizando ? "Sincronizando..." : "Sincronizar agora"}
            </button>
            {pwa.instalavel && (
              <button type="button" onClick={() => void instalarApp()}
                className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-2 text-xs font-medium hover:bg-slate-50">
                <i className="ri-install-line" />Instalar aplicativo
              </button>
            )}
          </div>
          {!online && <p className="mt-2 text-xs text-muted-foreground">Sem conexão: lance pedidos e orçamentos em Pedidos; eles ficam no aparelho até sincronizar.</p>}
        </div>
      )}
    </div>
  );
}
