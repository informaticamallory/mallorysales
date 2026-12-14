import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { AppLayout } from "@/components/app-layout";
import { RegrasPainel } from "@/components/pedido-paineis";
import { supabase } from "@/integrations/supabase/client";
import { fmtMoney, getPedidoStatus } from "@/lib/format";
import { dataHoraBr, pedidosApi, type ItemFila } from "@/lib/pedidos";

export const Route = createFileRoute("/_authenticated/aprovacoes")({
  head: () => ({ meta: [{ title: "Aprovações — CRM" }] }),
  component: AprovacoesPage,
});

// Fila do gerente: pedidos da equipe que pedem aprovação. O backend só devolve o que o usuário pode decidir
// (gerente: representantes vinculados a ele; admin: todos).
function AprovacoesPage() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [perfil, setPerfil] = useState<string | null>(null);
  const [situacao, setSituacao] = useState<"pendentes" | "decididas">("pendentes");
  const [decisao, setDecisao] = useState<{ item: ItemFila; tipo: "aprovar" | "reprovar"; motivo: string } | null>(null);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => setPerfil(String(data.user?.perfil ?? "").toUpperCase()));
  }, []);
  const podeVer = perfil === "GERENTE" || perfil === "ADMIN";

  const { data, isLoading, error } = useQuery({
    queryKey: ["aprovacoes", situacao],
    queryFn: () => pedidosApi.fila(situacao),
    enabled: podeVer,
    refetchInterval: 60_000,
  });

  const decidir = useMutation({
    mutationFn: (d: NonNullable<typeof decisao>) => pedidosApi.decidir(d.item.id, d.tipo, d.item.versao, d.motivo),
    onSuccess: (_r, d) => {
      toast.success(d.tipo === "aprovar" ? `Pedido #${d.item.numero_interno ?? d.item.id} aprovado` : `Pedido #${d.item.numero_interno ?? d.item.id} reprovado`);
      setDecisao(null);
      qc.invalidateQueries({ queryKey: ["aprovacoes"] });
      qc.invalidateQueries({ queryKey: ["pedidos-all"] });
    },
    onError: (e: Error) => {
      toast.error(e.message, { duration: 10000 });
      qc.invalidateQueries({ queryKey: ["aprovacoes"] });
    },
  });

  if (perfil !== null && !podeVer) {
    return <AppLayout title="Aprovações"><p className="py-10 text-center text-muted-foreground">Acesso restrito aos perfis Comercial e Admin.</p></AppLayout>;
  }

  const lista = data?.aprovacoes ?? [];
  return (
    <AppLayout title="Aprovações">
      <div className="space-y-4">
        <div>
          <h1 className="text-2xl font-semibold">Aprovações de pedidos</h1>
          <p className="text-sm text-muted-foreground">{perfil === "ADMIN" ? "Todas as equipes." : "Pedidos dos representantes da sua equipe."} Cada decisão fica registrada com responsável, data, motivo e versão avaliada.</p>
        </div>
        <div className="flex gap-1.5">
          {(["pendentes", "decididas"] as const).map((s) => (
            <button key={s} type="button" onClick={() => setSituacao(s)}
              className={`rounded-full border px-3 py-1.5 text-xs font-medium ${situacao === s ? "border-primary bg-primary text-white" : "border-slate-200 bg-white text-slate-700"}`}>
              {s === "pendentes" ? "Aguardando decisão" : "Decididas"}
            </button>
          ))}
        </div>
        {isLoading && <p className="py-8 text-center text-muted-foreground">Carregando...</p>}
        {error && <p className="py-8 text-center text-rose-600">{(error as Error).message}</p>}
        {!isLoading && !error && lista.length === 0 && <p className="py-8 text-center text-muted-foreground">{situacao === "pendentes" ? "Nenhum pedido aguardando aprovação." : "Nenhuma decisão registrada."}</p>}
        <ul className="space-y-3">
          {lista.map((a) => {
            const st = getPedidoStatus(a.status);
            return (
              <li key={a.aprovacao_id} className="rounded-lg border border-slate-200 bg-card p-4 shadow-sm">
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <p className="font-semibold">Pedido #{a.numero_interno ?? a.id} · {a.cliente_nome}{a.cliente_codigo ? ` (SAP ${a.cliente_codigo})` : ""}</p>
                    <p className="text-xs text-muted-foreground">
                      {a.vendedor} · {a.qtd_itens} item(ns) · {a.condicao_pagamento ?? "—"} · versão {a.versao}
                      {situacao === "pendentes" && a.versao !== a.versao_atual ? " (o pedido mudou depois da solicitação)" : ""}
                    </p>
                    <p className="text-xs text-muted-foreground">Solicitado por {a.solicitado_por_nome} em {dataHoraBr(a.solicitado_em)}</p>
                    {a.justificativa && <p className="mt-1 text-sm">Justificativa: “{a.justificativa}”</p>}
                  </div>
                  <div className="text-right">
                    <p className="text-lg font-semibold">{fmtMoney(a.valor_total)}</p>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${st.color}`}>{st.label}</span>
                  </div>
                </div>
                <div className="mt-3"><RegrasPainel ocorrencias={a.regras} titulo="Regras que pedem aprovação" /></div>
                {situacao === "decididas" && (
                  <p className="mt-2 text-sm">
                    <b>{a.aprovacao_status === "APROVADO" ? "Aprovado" : "Reprovado"}</b> por {a.decidido_por_nome} em {dataHoraBr(a.decidido_em)}{a.motivo ? ` — “${a.motivo}”` : ""}
                  </p>
                )}
                <div className="mt-3 flex flex-wrap justify-end gap-2">
                  <button type="button" onClick={() => navigate({ to: "/pedidos", search: { ver: a.id } as never })} className="min-h-10 rounded-md border border-slate-200 bg-white px-3 text-sm hover:bg-slate-50"><i className="ri-eye-line mr-1" />Ver pedido completo</button>
                  {situacao === "pendentes" && (
                    a.pode_decidir ? (
                      <>
                        <button type="button" onClick={() => setDecisao({ item: a, tipo: "reprovar", motivo: "" })} className="min-h-10 rounded-md border border-rose-200 bg-rose-50 px-3 text-sm font-medium text-rose-700 hover:bg-rose-100"><i className="ri-close-line mr-1" />Reprovar</button>
                        <button type="button" onClick={() => setDecisao({ item: a, tipo: "aprovar", motivo: "" })} className="min-h-10 rounded-md bg-emerald-600 px-3 text-sm font-medium text-white hover:bg-emerald-700"><i className="ri-check-line mr-1" />Aprovar</button>
                      </>
                    ) : (
                      <span className="self-center text-xs text-muted-foreground">Você não pode decidir este pedido (você solicitou, é da sua carteira ou o pedido mudou).</span>
                    )
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      </div>

      {decisao && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/40 p-4" role="dialog" aria-modal="true">
          <div className="w-full max-w-md rounded-lg bg-card p-5 shadow-xl">
            <h4 className="font-semibold">{decisao.tipo === "aprovar" ? "Aprovar" : "Reprovar"} pedido #{decisao.item.numero_interno ?? decisao.item.id}</h4>
            <p className="mt-1 text-xs text-muted-foreground">Decisão sobre a versão {decisao.item.versao}. Se o pedido mudar depois, ele volta a ser avaliado.</p>
            <textarea autoFocus rows={3} value={decisao.motivo} onChange={(e) => setDecisao({ ...decisao, motivo: e.target.value })}
              className="mt-3 w-full rounded-md border border-slate-200 p-2 text-sm" placeholder={decisao.tipo === "aprovar" ? "Observação (opcional)" : "Motivo da reprovação (obrigatório)"} />
            {decisao.tipo === "reprovar" && decisao.motivo.trim().length < 3 && <p className="text-xs text-muted-foreground">Informe o motivo para o representante corrigir.</p>}
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" onClick={() => setDecisao(null)} className="rounded-md border border-slate-200 px-4 py-2 text-sm">Voltar</button>
              <button type="button" disabled={decidir.isPending || (decisao.tipo === "reprovar" && decisao.motivo.trim().length < 3)} onClick={() => decidir.mutate(decisao)}
                className={`rounded-md px-4 py-2 text-sm font-medium text-white disabled:opacity-50 ${decisao.tipo === "aprovar" ? "bg-emerald-600" : "bg-rose-600"}`}>
                {decidir.isPending ? "Gravando..." : decisao.tipo === "aprovar" ? "Aprovar" : "Reprovar"}
              </button>
            </div>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
