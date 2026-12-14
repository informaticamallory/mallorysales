// Fase 3 — Roteiro do dia: planejar visitas, ordenar as paradas e seguir o dia pelo celular.
import { createFileRoute, Link, useNavigate, useRouterState } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AppLayout } from "@/components/app-layout";
import { Botao, Modal } from "@/components/crm-modais";
import { crmApi, dataCurta, somarDias, somenteDigitos } from "@/lib/crm";
import { linkMapa, novaChave, roteiroApi, SITUACAO_VISITA, rotuloResultado, type Roteiro, type Visita } from "@/lib/roteiro";
import type { ApiError } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/roteiro")({
  component: RoteiroPage,
});

const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";
const rotulo = "mb-1 block text-xs font-medium text-slate-600";

function RoteiroPage() {
  const busca = useRouterState({ select: (s) => s.location.search as Record<string, unknown> });
  const navigate = useNavigate();
  const [data, setData] = useState<string>(() => String(busca?.data ?? "") || "");
  const [responsavelId, setResponsavelId] = useState<number | null>(() => Number(busca?.responsavel) || null);
  const qc = useQueryClient();
  const chaveQuery = ["roteiro", data || "hoje", responsavelId ?? "eu"];
  const { data: rot, isLoading, error, refetch } = useQuery({
    queryKey: chaveQuery,
    queryFn: () => roteiroApi.dia(data, responsavelId),
  });
  const dia = rot?.data ?? data;
  // Na primeira carga sem data, assume o "hoje" do servidor (fuso da operação).
  useEffect(() => {
    if (!data && rot?.data) setData(rot.data);
  }, [data, rot?.data]);
  // Mantém a data na URL (voltar da visita cai no mesmo dia).
  useEffect(() => {
    if (!dia) return;
    navigate({ to: "/roteiro", search: { data: dia, ...(responsavelId ? { responsavel: responsavelId } : {}) } as never, replace: true });
  }, [dia, responsavelId, navigate]);

  const [ordem, setOrdem] = useState<Visita[] | null>(null);
  useEffect(() => setOrdem(null), [rot]);
  const visitas = ordem ?? rot?.visitas ?? [];
  const [adicionar, setAdicionar] = useState(false);

  const invalidar = () => {
    qc.invalidateQueries({ queryKey: ["roteiro"] });
    qc.invalidateQueries({ queryKey: ["agenda"] });
    qc.invalidateQueries({ queryKey: ["carteira"] });
  };

  const ordenar = useMutation({
    mutationFn: (ids: number[]) => roteiroApi.ordenar(dia, ids, responsavelId),
    onSuccess: () => invalidar(),
    onError: (e: ApiError) => {
      toast.error(e.message);
      setOrdem(null);
      refetch();
    },
  });
  const mover = (indice: number, delta: number) => {
    const lista = [...visitas];
    const alvo = indice + delta;
    if (alvo < 0 || alvo >= lista.length) return;
    [lista[indice], lista[alvo]] = [lista[alvo], lista[indice]];
    setOrdem(lista);
    ordenar.mutate(lista.map((v) => v.id));
  };

  const incluir = useMutation({
    mutationFn: (retornoId: number) => roteiroApi.incluir(retornoId, dia),
    onSuccess: (r) => {
      toast.success(`${r.visita.cliente_fantasia || r.visita.cliente_nome} incluído no roteiro de ${dataCurta(dia)}.`);
      invalidar();
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const proxima = visitas.find((v) => v.id === rot?.proxima_visita_id);
  const titulo = rot ? (rot.data === rot.hoje ? "Roteiro de hoje" : `Roteiro de ${dataCurta(rot.data, true)}`) : "Roteiro";

  return (
    <AppLayout title="Roteiro">
      <div className="mx-auto max-w-3xl space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">{titulo}</h1>
            {rot && (
              <p className="text-sm text-muted-foreground">
                {rot.resumo.total} visita(s) · {rot.resumo.pendentes} a fazer · {rot.resumo.concluidas} concluída(s)
                {rot.resumo.canceladas ? ` · ${rot.resumo.canceladas} cancelada(s)` : ""}
                {rot.responsavel && rot.responsaveis.length > 0 ? ` · ${rot.responsavel.nome}` : ""}
              </p>
            )}
          </div>
          <div className="flex gap-2">
            <Link to="/agenda" className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md border border-slate-200 bg-white px-4 text-sm font-medium text-slate-700 shadow-sm hover:bg-slate-50">
              <i className="ri-calendar-check-line" /> Agenda
            </Link>
            {rot?.editavel && (
              <button type="button" onClick={() => setAdicionar(true)} className="flex min-h-11 flex-1 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-600">
                <i className="ri-add-line" /> Adicionar visita
              </button>
            )}
          </div>
        </div>

        {/* Navegação entre dias */}
        <div className="flex items-center gap-2">
          <button type="button" aria-label="Dia anterior" onClick={() => setData(somarDias(dia, -1))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white hover:bg-slate-50">
            <i className="ri-arrow-left-s-line text-lg" />
          </button>
          <input type="date" aria-label="Dia do roteiro" className={`${campo} min-h-11`} value={dia} onChange={(e) => e.target.value && setData(e.target.value)} />
          <button type="button" aria-label="Próximo dia" onClick={() => setData(somarDias(dia, 1))} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md border border-slate-200 bg-white hover:bg-slate-50">
            <i className="ri-arrow-right-s-line text-lg" />
          </button>
          {rot && rot.data !== rot.hoje && (
            <button type="button" onClick={() => setData(rot.hoje)} className="min-h-11 shrink-0 rounded-md border border-slate-200 bg-white px-3 text-sm hover:bg-slate-50">Hoje</button>
          )}
        </div>
        {rot && rot.responsaveis.length > 0 && (
          <label className="block">
            <span className={rotulo}>Roteiro de</span>
            <select className={campo} value={responsavelId ?? rot.responsavel.id} onChange={(e) => setResponsavelId(Number(e.target.value) || null)}>
              {rot.responsaveis.map((u) => <option key={u.id} value={u.id}>{u.codigo ? `${u.codigo} - ` : ""}{u.nome}</option>)}
            </select>
          </label>
        )}

        {isLoading && <p className="py-10 text-center text-muted-foreground">Carregando...</p>}
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {(error as Error).message}
            <button type="button" onClick={() => refetch()} className="ml-2 underline">Tentar de novo</button>
          </div>
        )}

        {proxima && (
          <Link to="/visita/$visitaId" params={{ visitaId: String(proxima.id) }}
            className="flex items-center justify-between gap-3 rounded-xl bg-primary p-4 text-white shadow-md hover:bg-primary-600">
            <div className="min-w-0">
              <p className="text-xs uppercase tracking-wide text-white/80">Próxima visita{proxima.hora ? ` · ${proxima.hora}` : ""}</p>
              <p className="break-words text-lg font-semibold leading-snug">{proxima.cliente_fantasia || proxima.cliente_nome}</p>
              <p className="break-words text-sm text-white/85">{proxima.endereco ?? "Sem endereço cadastrado"}</p>
            </div>
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-white/20 px-3 py-2 text-sm font-medium">Abrir <i className="ri-arrow-right-line" /></span>
          </Link>
        )}

        {rot && visitas.length === 0 && (
          <div className="rounded-lg border border-dashed border-slate-200 p-8 text-center text-muted-foreground">
            <p>Nenhuma visita neste dia.</p>
            {rot.editavel && <p className="mt-1 text-sm">Use "Adicionar visita" ou traga um retorno de visita já agendado (abaixo).</p>}
          </div>
        )}

        <ol className="space-y-2">
          {visitas.map((v, i) => (
            <ParadaItem key={v.id} visita={v} numero={i + 1} total={visitas.length}
              podeOrdenar={Boolean(rot?.editavel) && visitas.length > 1 && !ordenar.isPending}
              onSubir={() => mover(i, -1)} onDescer={() => mover(i, 1)} />
          ))}
        </ol>

        {rot && rot.reagendadas.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-600">Reagendadas para outro dia</h2>
            <ul className="space-y-1">
              {rot.reagendadas.map((r) => (
                <li key={r.id} className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2 text-sm">
                  <Link to="/visita/$visitaId" params={{ visitaId: String(r.id) }} className="min-w-0 break-words hover:underline">{r.cliente_fantasia || r.cliente_nome}</Link>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {r.status === "PENDENTE" ? `agora em ${dataCurta(r.data, true)}${r.hora ? ` ${r.hora}` : ""}` : r.status === "CONCLUIDO" ? "concluída em outro dia" : "cancelada"}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}

        {rot && rot.editavel && rot.candidatos.length > 0 && (
          <section className="space-y-2">
            <h2 className="text-sm font-semibold text-slate-600">Retornos de visita de outros dias</h2>
            <p className="text-xs text-muted-foreground">Visitas já agendadas na agenda. Trazer para este dia muda a data do mesmo retorno (fica registrado no histórico).</p>
            <ul className="space-y-2">
              {rot.candidatos.map((c) => (
                <li key={c.id} className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-card p-3">
                  <div className="min-w-0">
                    <p className="break-words font-medium leading-snug">{c.cliente_fantasia || c.cliente_nome}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      <span className={c.situacao === "ATRASADO" ? "font-medium text-rose-600" : ""}>{dataCurta(c.data, true)}{c.hora ? ` ${c.hora}` : ""}{c.situacao === "ATRASADO" ? " (atrasada)" : ""}</span>
                      {c.objetivo ? ` · ${c.objetivo}` : ""}{c.cliente_cidade ? ` · ${c.cliente_cidade}` : ""}
                    </p>
                  </div>
                  <button type="button" disabled={incluir.isPending} onClick={() => incluir.mutate(c.id)}
                    className="flex min-h-10 shrink-0 items-center gap-1 rounded-md border border-primary/40 bg-primary-100 px-3 text-sm font-medium text-primary-700 hover:bg-primary-100/70 disabled:opacity-60">
                    <i className="ri-add-line" /> Trazer
                  </button>
                </li>
              ))}
            </ul>
          </section>
        )}
        {rot && !rot.editavel && <p className="text-center text-xs text-muted-foreground">Dia passado: só consulta. Visitas pendentes podem ser reagendadas pela ficha da visita.</p>}
      </div>

      {adicionar && rot && <AdicionarVisitaModal roteiro={rot} responsavelId={responsavelId} onClose={() => setAdicionar(false)} onSalvo={invalidar} />}
    </AppLayout>
  );
}

function ParadaItem({ visita: v, numero, total, podeOrdenar, onSubir, onDescer }: {
  visita: Visita; numero: number; total: number; podeOrdenar: boolean; onSubir: () => void; onDescer: () => void;
}) {
  const s = SITUACAO_VISITA[v.situacao];
  const fone = somenteDigitos(v.cliente_telefone);
  const fechada = v.status !== "PENDENTE";
  return (
    <li className={`rounded-lg border bg-card shadow-sm ${fechada ? "border-slate-200 opacity-80" : v.situacao === "ATRASADO" ? "border-rose-300" : "border-slate-200"}`}>
      <div className="flex items-stretch">
        <div className={`flex w-10 shrink-0 items-center justify-center rounded-l-lg text-sm font-semibold ${fechada ? "bg-slate-100 text-slate-500" : "bg-primary-100 text-primary-700"}`}>{numero}</div>
        <Link to="/visita/$visitaId" params={{ visitaId: String(v.id) }} className="min-w-0 flex-1 p-3 hover:bg-slate-50">
          <div className="flex items-start justify-between gap-2">
            <p className={`min-w-0 break-words font-semibold leading-snug ${v.status === "CANCELADO" ? "line-through" : ""}`}>{v.cliente_fantasia || v.cliente_nome}</p>
            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${s.cor}`}>{s.label}</span>
          </div>
          <p className="mt-0.5 text-sm">
            <span className="font-medium">{v.hora ?? "Sem horário"}</span>
            {v.objetivo && <span className="text-muted-foreground"> · {v.objetivo}</span>}
          </p>
          {v.endereco
            ? <p className="break-words text-xs text-muted-foreground"><i className="ri-map-pin-line" /> {v.endereco}</p>
            : <p className="text-xs font-medium text-amber-700"><i className="ri-error-warning-line" /> Sem endereço cadastrado{v.cliente_cidade ? ` (${v.cliente_cidade})` : ""}</p>}
          {v.atendimento && (
            <p className="mt-1 text-xs text-emerald-700">{rotuloResultado(v.atendimento.resultado)}{v.atendimento.motivo_nao_venda ? ` · ${v.atendimento.motivo_nao_venda}` : ""}</p>
          )}
          {v.status === "CANCELADO" && v.motivo_cancelamento && <p className="mt-1 text-xs text-muted-foreground">Motivo: {v.motivo_cancelamento}</p>}
        </Link>
        {podeOrdenar && (
          <div className="flex shrink-0 flex-col border-l border-slate-100">
            <button type="button" aria-label={`Subir parada ${numero}`} disabled={numero === 1} onClick={onSubir}
              className="flex flex-1 items-center justify-center px-3 text-slate-500 hover:bg-slate-50 disabled:opacity-30"><i className="ri-arrow-up-s-line text-xl" /></button>
            <button type="button" aria-label={`Descer parada ${numero}`} disabled={numero === total} onClick={onDescer}
              className="flex flex-1 items-center justify-center border-t border-slate-100 px-3 text-slate-500 hover:bg-slate-50 disabled:opacity-30"><i className="ri-arrow-down-s-line text-xl" /></button>
          </div>
        )}
      </div>
      {!fechada && (
        <div className="flex gap-2 border-t border-slate-100 px-3 py-2 pl-[3.25rem]">
          {v.endereco && (
            <a href={linkMapa(v.endereco)} target="_blank" rel="noopener noreferrer" className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 px-3 text-sm hover:bg-slate-50">
              <i className="ri-direction-line" /> Mapa
            </a>
          )}
          {fone && <a href={`tel:${fone}`} className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 px-3 text-sm hover:bg-slate-50"><i className="ri-phone-line" /> Ligar</a>}
          <Link to="/cliente/$clienteId" params={{ clienteId: String(v.cliente_id) }} className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 px-3 text-sm hover:bg-slate-50">
            <i className="ri-user-3-line" /> Ficha
          </Link>
        </div>
      )}
    </li>
  );
}

function AdicionarVisitaModal({ roteiro, responsavelId, onClose, onSalvo }: {
  roteiro: Roteiro; responsavelId: number | null; onClose: () => void; onSalvo: () => void;
}) {
  const { data: carteira, isLoading } = useQuery({
    queryKey: ["carteira", "roteiro", responsavelId ?? "eu"],
    queryFn: () => crmApi.carteira(new URLSearchParams({ filtro: "todos", ...(responsavelId ? { vendedor_id: String(responsavelId) } : {}) })),
  });
  const chave = useRef(novaChave());
  const enviando = useRef(false);
  const [filtro, setFiltro] = useState("");
  const [form, setForm] = useState({ cliente_id: 0, data: roteiro.data, hora: "", objetivo: "" });
  const noDia = useMemo(() => new Set(roteiro.visitas.filter((v) => v.status === "PENDENTE").map((v) => v.cliente_id)), [roteiro]);
  const opcoes = useMemo(() => {
    const t = filtro.trim().toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
    return (carteira?.clientes ?? []).filter((c) => {
      if (!t) return true;
      return [c.razao_social, c.nome_fantasia, c.codigo_sap, c.cidade].some((x) => String(x ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").includes(t));
    }).slice(0, 60);
  }, [carteira, filtro]);
  const escolhido = carteira?.clientes.find((c) => c.id === form.cliente_id);

  const salvar = useMutation({
    mutationFn: () => roteiroApi.criarVisita({
      cliente_id: form.cliente_id, data: form.data, hora: form.hora || null, objetivo: form.objetivo,
      responsavel_id: responsavelId, chave_idempotencia: chave.current,
    }),
    onSuccess: (r) => {
      toast.success(`Visita a ${r.visita.cliente_fantasia || r.visita.cliente_nome} incluída em ${dataCurta(r.visita.data, true)}.`);
      onSalvo();
      onClose();
    },
    onError: (e: Error) => {
      enviando.current = false;
      toast.error(e.message);
    },
  });
  // Um toque só conta uma vez (o backend também não duplica, mas evita aviso repetido).
  const adicionar = () => {
    if (enviando.current) return;
    enviando.current = true;
    salvar.mutate();
  };
  const pendencia = !form.cliente_id ? "Escolha o cliente." : !form.data || form.data < roteiro.hoje ? "Escolha uma data a partir de hoje." : null;

  return (
    <Modal titulo="Adicionar visita" subtitulo={`Roteiro de ${dataCurta(form.data, true)}`} onClose={onClose}
      rodape={<>
        <Botao onClick={onClose}>Cancelar</Botao>
        <Botao primario disabled={Boolean(pendencia) || salvar.isPending} onClick={adicionar}>
          {salvar.isPending ? "Salvando..." : "Adicionar"}
        </Botao>
      </>}>
      {escolhido ? (
        <div className="flex items-center justify-between gap-2 rounded-md border border-primary/40 bg-primary-100/50 p-3">
          <div className="min-w-0">
            <p className="break-words font-medium">{escolhido.nome_fantasia || escolhido.razao_social}</p>
            <p className="truncate text-xs text-muted-foreground">{[escolhido.codigo_sap, escolhido.cidade].filter(Boolean).join(" · ")}</p>
          </div>
          <button type="button" onClick={() => setForm((f) => ({ ...f, cliente_id: 0 }))} className="shrink-0 text-sm text-primary-700 underline">Trocar</button>
        </div>
      ) : (
        <div>
          <label className="block"><span className={rotulo}>Cliente da carteira</span>
            <input className={campo} autoFocus placeholder="Buscar por nome, código ou cidade" value={filtro} onChange={(e) => setFiltro(e.target.value)} /></label>
          <ul className="mt-2 max-h-64 divide-y divide-slate-100 overflow-y-auto rounded-md border border-slate-200">
            {isLoading && <li className="p-3 text-sm text-muted-foreground">Carregando...</li>}
            {!isLoading && opcoes.length === 0 && <li className="p-3 text-sm text-muted-foreground">Nenhum cliente encontrado.</li>}
            {opcoes.map((c) => (
              <li key={c.id}>
                <button type="button" onClick={() => setForm((f) => ({ ...f, cliente_id: c.id }))} disabled={noDia.has(c.id) && form.data === roteiro.data}
                  className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left text-sm hover:bg-slate-50 disabled:opacity-50">
                  <span className="min-w-0 break-words leading-snug">{c.nome_fantasia || c.razao_social}<span className="text-xs text-muted-foreground">{c.cidade ? ` · ${c.cidade}` : ""}</span></span>
                  {noDia.has(c.id) && form.data === roteiro.data && <span className="shrink-0 text-xs text-muted-foreground">já no roteiro</span>}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={rotulo}>Data</span>
          <input type="date" className={campo} min={roteiro.hoje} value={form.data} onChange={(e) => setForm((f) => ({ ...f, data: e.target.value }))} /></label>
        <label className="block"><span className={rotulo}>Horário (opcional)</span>
          <input type="time" className={campo} value={form.hora} onChange={(e) => setForm((f) => ({ ...f, hora: e.target.value }))} /></label>
      </div>
      <label className="block"><span className={rotulo}>Objetivo da visita</span>
        <input className={campo} maxLength={255} placeholder="Ex.: apresentar lançamentos, cobrar orçamento" value={form.objetivo} onChange={(e) => setForm((f) => ({ ...f, objetivo: e.target.value }))} /></label>
      {pendencia && <p className="rounded-md bg-amber-50 p-2 text-xs text-amber-800">{pendencia}</p>}
    </Modal>
  );
}
