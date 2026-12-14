// Fase 3 — Ficha da visita: dados do cliente, navegação, registro do atendimento e próximo contato.
// Pensada para o celular: o representante abre, atende e conclui com poucos toques.
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { AppLayout } from "@/components/app-layout";
import { FecharRetornoModal, RetornoModal } from "@/components/crm-modais";
import { CANAL_ICONE, crmApi, dataCurta, dataHora, somarDias, somenteDigitos, type Retorno } from "@/lib/crm";
import {
  apagarRascunho, lerRascunho, linkMapa, novaChave, RESULTADOS_VISITA, roteiroApi, rotuloResultado, salvarRascunho,
  SITUACAO_VISITA, type VisitaDetalhe,
} from "@/lib/roteiro";
import { hojeLocal } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/visita/$visitaId")({
  component: VisitaPage,
});

const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-3 text-base shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20 sm:py-2.5 sm:text-sm";
const rotulo = "mb-1 block text-xs font-medium text-slate-600";
const botaoSec = "flex min-h-11 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium text-slate-700 hover:bg-slate-50";

function agoraLocal() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

type FormAtendimento = {
  chave: string;
  resultado: string;
  motivo_nao_venda_id: string;
  observacao: string;
  data_hora: string;
  // Sem alteração do usuário, vale o momento da gravação (definido pelo servidor).
  data_hora_editada: boolean;
  contato_id: string;
  agendar: boolean;
  prox_data: string;
  prox_hora: string;
  prox_canal: string;
  prox_descricao: string;
};

function formNovo(): FormAtendimento {
  return {
    chave: novaChave(), resultado: "", motivo_nao_venda_id: "", observacao: "", data_hora: agoraLocal(), data_hora_editada: false, contato_id: "",
    agendar: true, prox_data: somarDias(hojeLocal(), 7), prox_hora: "", prox_canal: "VISITA", prox_descricao: "",
  };
}

function comoRetorno(v: VisitaDetalhe): Retorno {
  return {
    id: v.id, cliente_id: v.cliente_id, cliente_nome: v.cliente_fantasia || v.cliente_nome, responsavel_id: v.responsavel_id,
    responsavel_nome: "", data: v.data, hora: v.hora, canal: "VISITA", canal_descricao: "Visita", descricao: v.objetivo,
    status: v.status, situacao: v.situacao, reagendamentos: v.reagendamentos, motivo_cancelamento: v.motivo_cancelamento,
  };
}

function VisitaPage() {
  const { visitaId } = Route.useParams();
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ["visita", visitaId], queryFn: () => roteiroApi.visita(visitaId) });
  const [reagendar, setReagendar] = useState(false);
  const [cancelar, setCancelar] = useState(false);
  const v = data?.visita;

  return (
    <AppLayout title="Visita">
      <div className="mx-auto max-w-2xl space-y-4 pb-10">
        <Link to="/roteiro" search={{ data: v?.data } as never} className="inline-flex min-h-10 items-center gap-1 text-sm text-primary-700">
          <i className="ri-arrow-left-line" /> Roteiro{v ? ` de ${dataCurta(v.data, true)}` : ""}
        </Link>
        {isLoading && <p className="py-10 text-center text-muted-foreground">Carregando...</p>}
        {error && (
          <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700">
            {(error as Error).message} <button type="button" className="underline" onClick={() => refetch()}>Tentar de novo</button>
          </div>
        )}
        {v && (
          <>
            <Cabecalho visita={v} />
            <AcoesComerciais visita={v} />
            {v.status === "PENDENTE" && (
              <>
                <Atendimento key={v.id} visita={v} />
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => setReagendar(true)} className={botaoSec}><i className="ri-calendar-2-line" /> Reagendar</button>
                  <button type="button" onClick={() => setCancelar(true)} className={`${botaoSec} text-rose-700`}><i className="ri-close-line" /> Cancelar visita</button>
                </div>
              </>
            )}
            {v.status === "CONCLUIDO" && <Concluida visita={v} />}
            {v.status === "CANCELADO" && (
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 text-sm">
                <p className="font-medium">Visita cancelada</p>
                {v.motivo_cancelamento && <p className="text-muted-foreground">Motivo: {v.motivo_cancelamento}</p>}
                {v.proxima_visita && <ProximaVisitaLink proxima={v.proxima_visita} />}
              </div>
            )}
            <Historico visita={v} />
          </>
        )}
      </div>
      {reagendar && v && <RetornoModal modo="reagendar" retorno={comoRetorno(v)} onClose={() => { setReagendar(false); refetch(); }} />}
      {cancelar && v && <FecharRetornoModal acao="cancelar" retorno={comoRetorno(v)} onClose={() => { setCancelar(false); refetch(); }} />}
    </AppLayout>
  );
}

function Cabecalho({ visita: v }: { visita: VisitaDetalhe }) {
  const s = SITUACAO_VISITA[v.situacao];
  const fone = somenteDigitos(v.cliente_telefone);
  return (
    <section className="rounded-xl border border-slate-200 bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-xs text-muted-foreground">
            {v.posicao ? `Parada ${v.posicao} de ${v.total_do_dia} · ` : ""}{dataCurta(v.data, true)}{v.hora ? ` às ${v.hora}` : " · sem horário"}
          </p>
          <h1 className="text-xl font-semibold leading-tight">{v.cliente_fantasia || v.cliente_nome}</h1>
          <p className="truncate text-xs text-muted-foreground">{[v.cliente_codigo, v.cliente_fantasia ? v.cliente_nome : null].filter(Boolean).join(" · ")}</p>
        </div>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-medium ${s.cor}`}>{s.label}</span>
      </div>
      {v.objetivo && <p className="mt-3 rounded-md bg-slate-50 p-2 text-sm"><span className="text-muted-foreground">Objetivo: </span>{v.objetivo}</p>}
      {v.endereco
        ? <p className="mt-3 text-sm"><i className="ri-map-pin-line text-muted-foreground" /> {v.endereco}</p>
        : <p className="mt-3 rounded-md bg-amber-50 p-2 text-sm text-amber-800"><i className="ri-error-warning-line" /> Sem endereço cadastrado{v.cliente_cidade ? ` (${v.cliente_cidade}${v.cliente_uf ? `/${v.cliente_uf}` : ""})` : ""}.{v.status === "PENDENTE" ? " Você ainda pode registrar, reagendar ou cancelar a visita." : ""}</p>}
      {(v.cliente_bloqueado || !v.cliente_ativo) && (
        <p className="mt-2 rounded-md bg-rose-50 p-2 text-xs text-rose-700">{!v.cliente_ativo ? "Cliente inativo no cadastro." : "Cliente bloqueado no cadastro: pedidos passam pela aprovação."}</p>
      )}
      <div className="mt-3 grid grid-cols-3 gap-2">
        {v.endereco
          ? <a href={linkMapa(v.endereco)} target="_blank" rel="noopener noreferrer" className={botaoSec}><i className="ri-direction-line" /> Mapa</a>
          : <span className={`${botaoSec} cursor-not-allowed opacity-40`} aria-disabled="true"><i className="ri-direction-line" /> Mapa</span>}
        {fone
          ? <a href={`tel:${fone}`} className={botaoSec}><i className="ri-phone-line" /> Ligar</a>
          : <span className={`${botaoSec} cursor-not-allowed opacity-40`} aria-disabled="true"><i className="ri-phone-line" /> Ligar</span>}
        <Link to="/cliente/$clienteId" params={{ clienteId: String(v.cliente_id) }} className={botaoSec}><i className="ri-user-3-line" /> Ficha</Link>
      </div>
    </section>
  );
}

// Orçamento e pedido pelo fluxo da Fase 2 (mesmas regras comerciais e aprovação).
function AcoesComerciais({ visita: v }: { visita: VisitaDetalhe }) {
  const navigate = useNavigate();
  const abrir = (novo: "pedido" | "orcamento") => navigate({ to: "/pedidos", search: { novo, cliente: v.cliente_id } as never });
  return (
    <div className="grid grid-cols-2 gap-2">
      <button type="button" onClick={() => abrir("orcamento")} className={`${botaoSec} border-violet-200 bg-violet-50 text-violet-800`}>
        <i className="ri-file-list-3-line" /> Novo orçamento
      </button>
      <button type="button" onClick={() => abrir("pedido")} className={`${botaoSec} border-primary/40 bg-primary-100 text-primary-700`}>
        <i className="ri-shopping-bag-line" /> Novo pedido
      </button>
    </div>
  );
}

function Atendimento({ visita: v }: { visita: VisitaDetalhe }) {
  const qc = useQueryClient();
  const { data: listas } = useQuery({ queryKey: ["crm-listas"], queryFn: crmApi.listas, staleTime: 5 * 60 * 1000 });
  // Rascunho salvo no aparelho: sobrevive a falha de gravação e a recarregar a página.
  // A chave de idempotência vai junto, então uma nova tentativa nunca duplica o registro.
  const [form, setForm] = useState<FormAtendimento>(() => ({ ...formNovo(), ...(lerRascunho<FormAtendimento>(v.id) ?? {}) }));
  const [recuperado] = useState(() => lerRascunho<FormAtendimento>(v.id) != null);
  const [falha, setFalha] = useState<string | null>(null);
  const set = (patch: Partial<FormAtendimento>) => setForm((f) => ({ ...f, ...patch }));
  useEffect(() => {
    const preenchido = form.resultado || form.observacao || form.motivo_nao_venda_id || form.prox_descricao;
    if (preenchido) salvarRascunho(v.id, form);
  }, [form, v.id]);

  const exigeMotivo = listas?.resultados.find((r) => r.codigo === form.resultado)?.exigeMotivo ?? form.resultado === "SEM_VENDA";
  const pendencias = useMemo(() => {
    const p: string[] = [];
    if (!form.resultado) p.push("Escolha o resultado.");
    if (exigeMotivo && !form.motivo_nao_venda_id) p.push("Informe o motivo da não venda.");
    if (form.agendar && (!form.prox_data || form.prox_data < hojeLocal())) p.push("Escolha a data do próximo contato (a partir de hoje).");
    return p;
  }, [form, exigeMotivo]);

  const salvar = useMutation({
    mutationFn: () => roteiroApi.registrarAtendimento(v.id, {
      resultado: form.resultado,
      motivo_nao_venda_id: exigeMotivo ? Number(form.motivo_nao_venda_id) : null,
      observacao: form.observacao,
      data_hora: form.data_hora_editada ? form.data_hora : null,
      contato_id: form.contato_id ? Number(form.contato_id) : null,
      proxima_acao: form.agendar ? { data: form.prox_data, hora: form.prox_hora || null, canal: form.prox_canal, descricao: form.prox_descricao } : null,
      chave_idempotencia: form.chave,
    }),
    onSuccess: (r) => {
      apagarRascunho(v.id);
      setFalha(null);
      toast.success(r.retorno ? `Visita concluída. Próximo contato em ${dataCurta(r.retorno.data, true)}.` : "Visita concluída.");
      qc.setQueryData(["visita", String(v.id)], { visita: r.visita });
      qc.invalidateQueries({ queryKey: ["roteiro"] });
      qc.invalidateQueries({ queryKey: ["agenda"] });
      qc.invalidateQueries({ queryKey: ["carteira"] });
      qc.invalidateQueries({ queryKey: ["ficha"] });
    },
    onError: (e: Error & { status?: number }) => {
      // Erro de validação (400): o usuário corrige. Demais: dados ficam guardados para nova tentativa.
      const msg = e.status && e.status < 500 ? e.message : `${e.message} Seus dados continuam aqui; toque em "Concluir visita" para tentar de novo.`;
      setFalha(msg);
      toast.error(e.message);
      if (e.status === 409) qc.invalidateQueries({ queryKey: ["visita", String(v.id)] });
    },
  });
  // Um toque só conta uma vez (o backend já não duplica; isto evita avisos repetidos).
  const enviando = useRef(false);
  const concluir = () => {
    if (enviando.current || salvar.isPending || pendencias.length) return;
    enviando.current = true;
    salvar.mutate(undefined, { onSettled: () => { enviando.current = false; } });
  };
  // Enquanto o representante não altera o horário, o campo acompanha o relógio (é o que será gravado).
  const [, setTique] = useState(0);
  useEffect(() => {
    if (form.data_hora_editada) return;
    const t = window.setInterval(() => setTique((n) => n + 1), 30_000);
    return () => window.clearInterval(t);
  }, [form.data_hora_editada]);
  const canais = listas?.canais ?? [];

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-card p-4 shadow-sm">
      <h2 className="text-base font-semibold">Registrar atendimento</h2>
      {recuperado && !falha && <p className="rounded-md bg-sky-50 p-2 text-xs text-sky-800">Recuperamos o que você tinha digitado e ainda não foi gravado.</p>}
      <div>
        <span className={rotulo}>Resultado</span>
        <div className="grid grid-cols-2 gap-2">
          {RESULTADOS_VISITA.map((r) => (
            <button key={r.codigo} type="button" aria-pressed={form.resultado === r.codigo} onClick={() => set({ resultado: r.codigo })}
              className={`flex min-h-12 items-center gap-2 rounded-lg border px-3 text-left text-sm ${form.resultado === r.codigo ? "border-primary bg-primary-100 font-medium text-primary-700" : "border-slate-200 bg-white text-slate-700"}`}>
              <i className={`${r.icone} shrink-0 text-lg`} /><span className="min-w-0 break-words leading-tight">{r.label}</span>
            </button>
          ))}
        </div>
      </div>
      {exigeMotivo && (
        <label className="block">
          <span className={rotulo}>Motivo da não venda</span>
          <select className={campo} value={form.motivo_nao_venda_id} onChange={(e) => set({ motivo_nao_venda_id: e.target.value })}>
            <option value="">Selecione...</option>
            {(listas?.motivos ?? []).map((m) => <option key={m.id} value={m.id}>{m.descricao}</option>)}
          </select>
        </label>
      )}
      <label className="block">
        <span className={rotulo}>Observações</span>
        <textarea className={`${campo} min-h-24`} maxLength={4000} value={form.observacao} onChange={(e) => set({ observacao: e.target.value })} placeholder="O que foi conversado" />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className={rotulo}>Horário do atendimento{form.data_hora_editada ? "" : " (agora, se não alterar)"}</span>
          <input type="datetime-local" className={campo} value={form.data_hora_editada ? form.data_hora : agoraLocal()} max={agoraLocal()}
            onChange={(e) => set({ data_hora: e.target.value, data_hora_editada: Boolean(e.target.value) })} />
        </label>
        {v.contatos.length > 0 && (
          <label className="block">
            <span className={rotulo}>Falou com</span>
            <select className={campo} value={form.contato_id} onChange={(e) => set({ contato_id: e.target.value })}>
              <option value="">—</option>
              {v.contatos.map((c) => <option key={c.id} value={c.id}>{c.nome}{c.cargo ? ` (${c.cargo})` : ""}</option>)}
            </select>
          </label>
        )}
      </div>
      <div className="rounded-lg border border-slate-200 p-3">
        <label className="flex min-h-10 items-center gap-2 text-sm font-medium">
          <input type="checkbox" className="h-5 w-5" checked={form.agendar} onChange={(e) => set({ agendar: e.target.checked })} />
          Agendar próximo contato
        </label>
        {form.agendar && (
          <div className="mt-3 space-y-3">
            <div className="flex flex-wrap gap-2">
              {[["Amanhã", 1], ["+7 dias", 7], ["+15 dias", 15], ["+30 dias", 30]].map(([l, d]) => (
                <button key={l} type="button" onClick={() => set({ prox_data: somarDias(hojeLocal(), Number(d)) })}
                  className={`min-h-9 rounded-full border px-3 text-xs ${form.prox_data === somarDias(hojeLocal(), Number(d)) ? "border-primary bg-primary-100 text-primary-700" : "border-slate-200"}`}>{l}</button>
              ))}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block"><span className={rotulo}>Data</span>
                <input type="date" className={campo} min={hojeLocal()} value={form.prox_data} onChange={(e) => set({ prox_data: e.target.value })} /></label>
              <label className="block"><span className={rotulo}>Horário (opcional)</span>
                <input type="time" className={campo} value={form.prox_hora} onChange={(e) => set({ prox_hora: e.target.value })} /></label>
            </div>
            <div className="flex flex-wrap gap-2">
              {canais.map((c) => (
                <button key={c.codigo} type="button" aria-pressed={form.prox_canal === c.codigo} onClick={() => set({ prox_canal: c.codigo })}
                  className={`flex min-h-9 items-center gap-1 rounded-full border px-3 text-sm ${form.prox_canal === c.codigo ? "border-primary bg-primary-100 font-medium text-primary-700" : "border-slate-200 text-slate-600"}`}>
                  <i className={CANAL_ICONE[c.codigo] ?? "ri-calendar-line"} />{c.descricao}
                </button>
              ))}
            </div>
            <label className="block"><span className={rotulo}>O que fazer</span>
              <input className={campo} maxLength={255} value={form.prox_descricao} onChange={(e) => set({ prox_descricao: e.target.value })} placeholder="Ex.: levar amostras" /></label>
          </div>
        )}
      </div>
      {falha && <p className="rounded-md border border-rose-200 bg-rose-50 p-3 text-sm text-rose-700" role="alert">{falha}</p>}
      {pendencias.length > 0 && form.resultado && <p className="text-xs text-amber-800">{pendencias.join(" ")}</p>}
      <button type="button" onClick={concluir} disabled={salvar.isPending || pendencias.length > 0}
        className="flex min-h-12 w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 text-base font-semibold text-white shadow-sm hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-60">
        <i className="ri-check-double-line" /> {salvar.isPending ? "Gravando..." : "Concluir visita"}
      </button>
    </section>
  );
}

function ProximaVisitaLink({ proxima }: { proxima: NonNullable<VisitaDetalhe["proxima_visita"]> }) {
  return (
    <Link to="/visita/$visitaId" params={{ visitaId: String(proxima.id) }}
      className="mt-3 flex min-h-12 items-center justify-between gap-2 rounded-lg bg-primary px-4 text-white hover:bg-primary-600">
      <span className="min-w-0 break-words leading-snug"><span className="text-xs text-white/80">Próxima visita{proxima.hora ? ` · ${proxima.hora}` : ""}</span><br /><span className="font-semibold">{proxima.cliente_nome}</span></span>
      <i className="ri-arrow-right-line text-lg" />
    </Link>
  );
}

function Concluida({ visita: v }: { visita: VisitaDetalhe }) {
  const a = v.atendimento;
  return (
    <section className="rounded-xl border border-emerald-200 bg-emerald-50 p-4">
      <p className="flex items-center gap-2 font-semibold text-emerald-800"><i className="ri-checkbox-circle-line text-lg" /> Visita concluída</p>
      {a && (
        <div className="mt-2 space-y-1 text-sm">
          <p><span className="text-muted-foreground">Resultado:</span> {rotuloResultado(a.resultado)}{a.motivo_nao_venda ? ` · ${a.motivo_nao_venda}` : ""}</p>
          <p><span className="text-muted-foreground">Atendimento:</span> {dataHora(a.data_hora)}</p>
          {a.observacao && <p className="whitespace-pre-line">{a.observacao}</p>}
        </div>
      )}
      {v.proximo_contato && (
        <p className="mt-2 text-sm"><span className="text-muted-foreground">Próximo contato:</span> {v.proximo_contato.canal_descricao} em {dataCurta(v.proximo_contato.data, true)}{v.proximo_contato.hora ? ` às ${v.proximo_contato.hora}` : ""}{v.proximo_contato.descricao ? ` · ${v.proximo_contato.descricao}` : ""}</p>
      )}
      {v.proxima_visita
        ? <ProximaVisitaLink proxima={v.proxima_visita} />
        : <Link to="/roteiro" search={{ data: v.data } as never} className="mt-3 flex min-h-11 items-center justify-center rounded-lg border border-emerald-300 bg-white text-sm font-medium text-emerald-800">Roteiro concluído — voltar ao roteiro</Link>}
    </section>
  );
}

const ACOES: Record<string, string> = { CRIADO: "Agendada", REAGENDADO: "Reagendada", CONCLUIDO: "Concluída", CANCELADO: "Cancelada" };

function Historico({ visita: v }: { visita: VisitaDetalhe }) {
  if (!v.eventos.length) return null;
  return (
    <section className="rounded-xl border border-slate-200 bg-card p-4">
      <h2 className="mb-2 text-sm font-semibold text-slate-600">Histórico da visita</h2>
      <ul className="space-y-1.5 text-sm">
        {v.eventos.map((e) => (
          <li key={e.id} className="flex gap-2">
            <span className="w-28 shrink-0 text-xs text-muted-foreground">{dataHora(e.criado_em)}</span>
            <span className="min-w-0">
              <span className="font-medium">{ACOES[e.acao] ?? e.acao}</span>
              {e.acao === "REAGENDADO" && e.data_nova ? ` de ${dataCurta(e.data_anterior)} para ${dataCurta(e.data_nova)}` : ""}
              {e.observacao ? ` — ${e.observacao}` : ""}
              <span className="text-xs text-muted-foreground"> · {e.usuario_nome}</span>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
