import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { AppLayout } from "@/components/app-layout";
import { FecharRetornoModal, RegistrarContatoModal, RetornoModal } from "@/components/crm-modais";
import { CANAL_ICONE, crmApi, dataCurta, SITUACAO_RETORNO, somenteDigitos, type Retorno } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/agenda")({
  component: AgendaPage,
});

const ABAS = [
  { chave: "atrasados", label: "Atrasados" },
  { chave: "hoje", label: "Hoje" },
  { chave: "proximos", label: "Próximos" },
  { chave: "concluidos", label: "Concluídos" },
  { chave: "cancelados", label: "Cancelados" },
] as const;
type Aba = (typeof ABAS)[number]["chave"];

function AgendaPage() {
  const [aba, setAba] = useState<Aba>("hoje");
  const params = useMemo(() => new URLSearchParams({ situacao: aba }), [aba]);
  const { data, isLoading, error } = useQuery({ queryKey: ["agenda", aba], queryFn: () => crmApi.agenda(params) });
  const { data: carteira } = useQuery({ queryKey: ["carteira", "lista-simples"], queryFn: () => crmApi.carteira(new URLSearchParams({ filtro: "todos" })) });
  const [novo, setNovo] = useState(false);
  const [contato, setContato] = useState<Retorno | null>(null);
  const [reagendar, setReagendar] = useState<Retorno | null>(null);
  const [fechar, setFechar] = useState<{ acao: "concluir" | "cancelar"; retorno: Retorno } | null>(null);

  // Agrupa os próximos por dia.
  const grupos = useMemo(() => {
    const mapa = new Map<string, Retorno[]>();
    for (const r of data?.retornos ?? []) {
      const chave = aba === "proximos" ? r.data : "todos";
      mapa.set(chave, [...(mapa.get(chave) ?? []), r]);
    }
    return [...mapa.entries()];
  }, [data, aba]);

  return (
    <AppLayout title="Agenda">
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Agenda de retornos</h1>
            <p className="text-sm text-muted-foreground">{data ? `Hoje é ${dataCurta(data.hoje, true)}` : " "}</p>
          </div>
          <div className="flex gap-2">
            <Link to="/roteiro" className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-md border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
              <i className="ri-route-line" /> Roteiro do dia
            </Link>
            <button type="button" onClick={() => setNovo(true)} className="flex min-h-10 flex-1 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-600">
              <i className="ri-add-line" /> Novo retorno
            </button>
          </div>
        </div>

        <div className="-mx-4 flex gap-2 overflow-x-auto px-4 sm:mx-0 sm:px-0">
          {ABAS.map((a) => {
            const n = a.chave === "atrasados" || a.chave === "hoje" || a.chave === "proximos" ? data?.contadores[a.chave] : undefined;
            const ativo = aba === a.chave;
            return (
              <button key={a.chave} type="button" onClick={() => setAba(a.chave)} aria-pressed={ativo}
                className={`flex shrink-0 items-center gap-1.5 rounded-full border px-4 py-2 text-sm ${ativo ? "border-primary bg-primary-100 font-medium text-primary-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                {a.label}
                {n !== undefined && <span className={`rounded-full px-1.5 text-xs ${a.chave === "atrasados" && n > 0 ? "bg-rose-600 text-white" : "bg-slate-100 text-slate-600"}`}>{n}</span>}
              </button>
            );
          })}
        </div>

        {isLoading && <p className="py-10 text-center text-muted-foreground">Carregando...</p>}
        {error && <p className="py-10 text-center text-rose-600">{(error as Error).message}</p>}
        {data && data.retornos.length === 0 && (
          <p className="rounded-lg border border-dashed border-slate-200 py-10 text-center text-muted-foreground">Nenhum retorno {ABAS.find((a) => a.chave === aba)?.label.toLowerCase()}.</p>
        )}

        {grupos.map(([dia, lista]) => (
          <section key={dia} className="space-y-2">
            {aba === "proximos" && <h2 className="text-sm font-semibold text-slate-600">{dataCurta(dia, true)}</h2>}
            <ul className="space-y-2">
              {lista.map((r) => {
                const s = SITUACAO_RETORNO[r.situacao];
                const fone = somenteDigitos(r.cliente_telefone);
                return (
                  <li key={r.id} className={`rounded-lg border border-slate-200 bg-card p-3 shadow-sm ${r.situacao === "ATRASADO" ? "border-l-4 border-l-rose-500" : ""}`}>
                    <div className="flex items-start justify-between gap-2">
                      <Link to={`/cliente/${r.cliente_id}`} className="min-w-0">
                        <p className="truncate font-semibold hover:underline">{r.cliente_fantasia || r.cliente_nome}</p>
                        <p className="truncate text-xs text-muted-foreground">{[r.cliente_codigo, r.cliente_cidade, r.responsavel_nome].filter(Boolean).join(" · ")}</p>
                      </Link>
                      <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${s.cor}`}>{s.label}</span>
                    </div>
                    <p className="mt-2 flex items-center gap-2 text-sm">
                      <i className={CANAL_ICONE[r.canal] ?? "ri-calendar-line"} />
                      <span className="font-medium">{dataCurta(r.data, true)}{r.hora ? ` ${r.hora}` : ""}</span>
                      <span className="truncate text-muted-foreground">{r.descricao || r.canal_descricao}</span>
                    </p>
                    {r.reagendamentos > 0 && <p className="text-xs text-muted-foreground">Reagendado {r.reagendamentos}x</p>}
                    {r.motivo_cancelamento && <p className="text-xs text-muted-foreground">Motivo: {r.motivo_cancelamento}</p>}
                    {r.status !== "PENDENTE" && r.canal === "VISITA" && (
                      <Link to="/visita/$visitaId" params={{ visitaId: String(r.id) }} className="mt-2 inline-block text-xs text-primary-700 underline">Ver visita</Link>
                    )}
                    {r.status === "PENDENTE" && (
                      <div className="mt-3 grid grid-cols-2 gap-2 sm:flex">
                        {r.canal === "VISITA" ? (
                          <Link to="/visita/$visitaId" params={{ visitaId: String(r.id) }} className="col-span-2 flex min-h-10 items-center justify-center gap-1 rounded-md bg-primary px-3 text-sm font-medium text-white hover:bg-primary-600">
                            <i className="ri-map-pin-user-line" /> Abrir visita
                          </Link>
                        ) : (
                          <button type="button" onClick={() => setContato(r)} className="col-span-2 flex min-h-10 items-center justify-center gap-1 rounded-md bg-primary px-3 text-sm font-medium text-white hover:bg-primary-600">
                            <i className="ri-chat-check-line" /> Registrar contato
                          </button>
                        )}
                        <Acao onClick={() => setReagendar(r)} icone="ri-calendar-2-line">Reagendar</Acao>
                        {r.canal !== "VISITA" && <Acao onClick={() => setFechar({ acao: "concluir", retorno: r })} icone="ri-check-line">Concluir</Acao>}
                        <Acao onClick={() => setFechar({ acao: "cancelar", retorno: r })} icone="ri-close-line">Cancelar</Acao>
                        {fone && <a href={`tel:${fone}`} className="flex min-h-10 items-center justify-center gap-1 rounded-md border border-slate-200 px-3 text-sm hover:bg-slate-50"><i className="ri-phone-line" /> Ligar</a>}
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </section>
        ))}
      </div>

      {novo && (
        <RetornoModal modo="novo"
          clientes={(carteira?.clientes ?? []).map((c) => ({ id: c.id, nome: `${c.nome_fantasia || c.razao_social}${c.codigo_sap ? ` (${c.codigo_sap})` : ""}` }))}
          onClose={() => setNovo(false)} />
      )}
      {contato && <RegistrarContatoModal cliente={{ id: contato.cliente_id, nome: contato.cliente_fantasia || contato.cliente_nome }} retornoPendente={contato} onClose={() => setContato(null)} />}
      {reagendar && <RetornoModal modo="reagendar" retorno={reagendar} onClose={() => setReagendar(null)} />}
      {fechar && <FecharRetornoModal acao={fechar.acao} retorno={fechar.retorno} onClose={() => setFechar(null)} />}
    </AppLayout>
  );
}

function Acao({ children, onClick, icone }: { children: React.ReactNode; onClick: () => void; icone: string }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-10 items-center justify-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-sm text-slate-700 hover:bg-slate-50">
      <i className={icone} />{children}
    </button>
  );
}
