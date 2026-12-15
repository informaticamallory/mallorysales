// Etapa 5: pedidos/orçamentos lançados offline que ainda estão só neste aparelho (conta conectada).
// Ficam FORA dos totais do CRM (o servidor nem os conhece); depois de sincronizados entram pelas regras normais.
import { Link } from "@tanstack/react-router";
import { fmtMoney } from "@/lib/format";
import { usePedidosLocais } from "@/lib/offline/sync";

const diaLocal = (isoData: string) => {
  const d = new Date(isoData);
  if (Number.isNaN(d.getTime())) return isoData.slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

export function useNoAparelho({ de, ate, clienteId }: { de: string; ate: string; clienteId?: string }) {
  const { pedidos, carregado } = usePedidosLocais();
  const lista = pedidos.filter((p) => {
    if (p.situacao === "SINCRONIZADO") return false;
    const dia = diaLocal(p.criado_em);
    if (dia < de || dia > ate) return false;
    return !clienteId || String(p.payload?.cliente_id) === clienteId;
  });
  const total = lista.reduce((s, p) => s + Number(p.exibicao?.total ?? 0), 0);
  return { carregado, lista, total, orcamentos: lista.filter((p) => p.modo === "orcamento").length };
}

export function NoAparelhoResumo({ de, ate, clienteId, compacto = false }: { de: string; ate: string; clienteId?: string; compacto?: boolean }) {
  const { carregado, lista, total, orcamentos } = useNoAparelho({ de, ate, clienteId });
  if (!carregado || (compacto && lista.length === 0)) return null;
  const texto = `No aparelho (ainda não sincronizados): ${lista.length} pedido(s), ${fmtMoney(total)} — fora dos totais do CRM`;
  if (compacto) {
    return (
      <p role="status" className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
        <i className="ri-smartphone-line mr-1" />{texto}. <Link to={"/pedidos" as never} className="font-medium underline">Ver em Pedidos</Link>
      </p>
    );
  }
  return (
    <section className="rounded-lg border border-amber-200 bg-amber-50/60 p-4 shadow-sm" aria-label="Pedidos no aparelho">
      <h3 className="font-semibold"><i className="ri-smartphone-line mr-1" />No aparelho</h3>
      <p className="mt-1 text-sm">{texto}.</p>
      <p className="mt-1 text-xs text-muted-foreground">
        Lançados sem conexão por esta conta no período{clienteId ? " para o cliente filtrado" : ""}{orcamentos ? ` (${orcamentos} orçamento(s) incluído(s))` : ""}.
        Só entram nos indicadores depois de sincronizados e gravados no CRM. Os demais filtros não se aplicam a este bloco.
      </p>
      {lista.length > 0 && <Link to={"/pedidos" as never} className="mt-2 inline-block text-xs font-medium text-primary-700 underline">Sincronizar ou revisar em Pedidos</Link>}
    </section>
  );
}
