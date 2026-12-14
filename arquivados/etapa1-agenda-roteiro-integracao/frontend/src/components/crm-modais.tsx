// Modais do CRM usados na ficha do cliente e na agenda: registrar contato, novo retorno,
// reagendar, concluir e cancelar. Funcionam em tela de celular (abrem de baixo, rolagem própria).
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { crmApi, dataCurta, somarDias, type Retorno } from "@/lib/crm";
import { hojeLocal } from "@/lib/format";

const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";
const rotulo = "mb-1 block text-xs font-medium text-slate-600";

function agoraLocal() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function Modal({ titulo, subtitulo, onClose, children, rodape, aviso }: {
  titulo: string; subtitulo?: string; onClose: () => void; children: React.ReactNode; rodape: React.ReactNode; aviso?: React.ReactNode;
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={titulo}>
      <div className="flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-card shadow-2xl sm:max-w-lg sm:rounded-xl">
        <div className="flex items-start justify-between gap-3 border-b border-border px-5 py-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold">{titulo}</h3>
            {subtitulo && <p className="truncate text-xs text-muted-foreground">{subtitulo}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Fechar" className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-muted">
            <i className="ri-close-line text-lg" />
          </button>
        </div>
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">{children}</div>
        {aviso && <div className="border-t border-rose-100 bg-rose-50 px-5 py-2 text-xs text-rose-700">{aviso}</div>}
        <div className="flex gap-2 border-t border-border px-5 py-3 [&>*]:flex-1 sm:[&>*]:flex-none sm:justify-end">{rodape}</div>
      </div>
    </div>
  );
}

export function Botao({ children, onClick, primario, perigo, disabled, type = "button" }: {
  children: React.ReactNode; onClick?: () => void; primario?: boolean; perigo?: boolean; disabled?: boolean; type?: "button" | "submit";
}) {
  const cor = primario ? "bg-primary text-white hover:bg-primary-600" : perigo ? "bg-rose-600 text-white hover:bg-rose-700" : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-50";
  return (
    <button type={type} onClick={onClick} disabled={disabled} className={`min-h-10 rounded-md px-4 py-2 text-sm font-medium shadow-sm disabled:cursor-not-allowed disabled:opacity-60 ${cor}`}>
      {children}
    </button>
  );
}

function Escolhas<T extends string>({ opcoes, valor, onChange }: { opcoes: { valor: T; label: string; icone?: string }[]; valor: T | ""; onChange: (v: T) => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      {opcoes.map((o) => (
        <button key={o.valor} type="button" onClick={() => onChange(o.valor)} aria-pressed={valor === o.valor}
          className={`flex min-h-10 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${valor === o.valor ? "border-primary bg-primary-100 font-medium text-primary-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
          {o.icone && <i className={o.icone} />}{o.label}
        </button>
      ))}
    </div>
  );
}

function useListas() {
  return useQuery({ queryKey: ["crm-listas"], queryFn: crmApi.listas, staleTime: 5 * 60 * 1000 });
}

function invalidarCrm(qc: ReturnType<typeof useQueryClient>) {
  qc.invalidateQueries({ queryKey: ["carteira"] });
  qc.invalidateQueries({ queryKey: ["ficha"] });
  qc.invalidateQueries({ queryKey: ["agenda"] });
  qc.invalidateQueries({ queryKey: ["roteiro"] });
  qc.invalidateQueries({ queryKey: ["visita"] });
}

function novaChave() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const ICONES: Record<string, string> = { LIGACAO: "ri-phone-line", WHATSAPP: "ri-whatsapp-line", VISITA: "ri-map-pin-user-line", EMAIL: "ri-mail-line" };

// ─── Registrar contato ───────────────────────────────────────────────────────

export function RegistrarContatoModal({ cliente, contatos = [], retornoPendente, onClose }: {
  cliente: { id: number; nome: string };
  contatos?: { id: number; nome: string }[];
  retornoPendente?: Pick<Retorno, "id" | "data" | "canal" | "descricao"> | null;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: listas, isLoading } = useListas();
  const enviando = useRef(false);
  // Uma chave por formulário aberto: clique repetido ou nova tentativa não duplica o contato.
  const chave = useRef(novaChave());
  const [form, setForm] = useState({
    canal: retornoPendente?.canal ?? "LIGACAO",
    resultado: "",
    motivo_nao_venda_id: "",
    data_hora: agoraLocal(),
    contato_id: "",
    observacao: "",
    concluir: Boolean(retornoPendente),
    agendar: true,
    prox_data: somarDias(hojeLocal(), 1),
    prox_hora: "",
    prox_canal: retornoPendente?.canal ?? "LIGACAO",
    prox_descricao: "",
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const exigeMotivo = listas?.resultados.find((r) => r.codigo === form.resultado)?.exigeMotivo ?? false;

  const pendencias = useMemo(() => {
    const p: string[] = [];
    if (!form.canal) p.push("Escolha o canal.");
    if (!form.resultado) p.push("Escolha o resultado do contato.");
    if (exigeMotivo && !form.motivo_nao_venda_id) p.push("Informe o motivo da não venda.");
    if (form.agendar && !form.prox_data) p.push("Informe a data da próxima ação.");
    if (form.agendar && form.prox_data && form.prox_data < hojeLocal()) p.push("A próxima ação não pode ser antes de hoje.");
    return p;
  }, [form, exigeMotivo]);

  const salvar = useMutation({
    mutationFn: () => crmApi.registrarContato(cliente.id, {
      canal: form.canal,
      resultado: form.resultado,
      motivo_nao_venda_id: exigeMotivo ? Number(form.motivo_nao_venda_id) : null,
      data_hora: form.data_hora,
      contato_id: form.contato_id ? Number(form.contato_id) : null,
      observacao: form.observacao,
      concluir_retorno_id: form.concluir && retornoPendente ? retornoPendente.id : null,
      proxima_acao: form.agendar ? { data: form.prox_data, hora: form.prox_hora || null, canal: form.prox_canal, descricao: form.prox_descricao } : null,
      chave_idempotencia: chave.current,
    }),
    onSuccess: (r) => {
      toast.success(r.retorno ? `Contato registrado e retorno agendado para ${dataCurta(r.retorno.data)}.` : "Contato registrado.");
      invalidarCrm(qc);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
    onSettled: () => { enviando.current = false; },
  });
  const confirmar = () => {
    if (enviando.current || pendencias.length) return;
    enviando.current = true;
    salvar.mutate();
  };

  const canais = (listas?.canais ?? []).map((c) => ({ valor: c.codigo, label: c.descricao, icone: ICONES[c.codigo] }));
  return (
    <Modal titulo="Registrar contato" subtitulo={cliente.nome} onClose={onClose}
      aviso={!isLoading && pendencias.length > 0 ? pendencias.join(" ") : null}
      rodape={<>
        <Botao onClick={onClose}>Cancelar</Botao>
        <Botao primario onClick={confirmar} disabled={salvar.isPending || isLoading || pendencias.length > 0}>
          {salvar.isPending ? "Salvando..." : "Salvar contato"}
        </Botao>
      </>}>
      {isLoading ? <p className="text-sm text-muted-foreground">Carregando...</p> : (
        <>
          <div><span className={rotulo}>Canal</span><Escolhas opcoes={canais} valor={form.canal} onChange={(v) => set({ canal: v, prox_canal: v })} /></div>
          <div>
            <span className={rotulo}>Resultado</span>
            <Escolhas opcoes={(listas?.resultados ?? []).map((r) => ({ valor: r.codigo, label: r.descricao }))} valor={form.resultado} onChange={(v) => set({ resultado: v })} />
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
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block">
              <span className={rotulo}>Data e hora do contato</span>
              <input type="datetime-local" className={campo} value={form.data_hora} max={agoraLocal()} onChange={(e) => set({ data_hora: e.target.value })} />
            </label>
            {contatos.length > 0 && (
              <label className="block">
                <span className={rotulo}>Falou com</span>
                <select className={campo} value={form.contato_id} onChange={(e) => set({ contato_id: e.target.value })}>
                  <option value="">—</option>
                  {contatos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </label>
            )}
          </div>
          <label className="block">
            <span className={rotulo}>Observações</span>
            <textarea className={`${campo} min-h-20`} value={form.observacao} maxLength={4000} onChange={(e) => set({ observacao: e.target.value })} placeholder="O que foi conversado" />
          </label>
          {retornoPendente && (
            <label className="flex items-start gap-2 rounded-md bg-amber-50 p-3 text-sm">
              <input type="checkbox" className="mt-0.5 h-4 w-4" checked={form.concluir} onChange={(e) => set({ concluir: e.target.checked })} />
              <span>Concluir o retorno agendado para {dataCurta(retornoPendente.data)}{retornoPendente.descricao ? ` — ${retornoPendente.descricao}` : ""}</span>
            </label>
          )}
          <div className="rounded-lg border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium">
              <input type="checkbox" className="h-4 w-4" checked={form.agendar} onChange={(e) => set({ agendar: e.target.checked })} />
              Agendar próxima ação
            </label>
            {form.agendar && (
              <div className="mt-3 space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <label className="block"><span className={rotulo}>Data</span>
                    <input type="date" className={campo} min={hojeLocal()} value={form.prox_data} onChange={(e) => set({ prox_data: e.target.value })} /></label>
                  <label className="block"><span className={rotulo}>Horário (opcional)</span>
                    <input type="time" className={campo} value={form.prox_hora} onChange={(e) => set({ prox_hora: e.target.value })} /></label>
                </div>
                <div><span className={rotulo}>Tipo de ação</span><Escolhas opcoes={canais} valor={form.prox_canal} onChange={(v) => set({ prox_canal: v })} /></div>
                <label className="block"><span className={rotulo}>O que fazer</span>
                  <input className={campo} maxLength={255} value={form.prox_descricao} onChange={(e) => set({ prox_descricao: e.target.value })} placeholder="Ex.: apresentar a nova tabela" /></label>
              </div>
            )}
          </div>
        </>
      )}
    </Modal>
  );
}

// ─── Novo retorno / reagendar ────────────────────────────────────────────────

export function RetornoModal({ modo, retorno, clientes, clienteFixo, onClose }: {
  modo: "novo" | "reagendar";
  retorno?: Retorno;
  clientes?: { id: number; nome: string }[];
  clienteFixo?: { id: number; nome: string };
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: listas } = useListas();
  const [form, setForm] = useState({
    cliente_id: clienteFixo ? String(clienteFixo.id) : "",
    data: retorno?.data && retorno.data >= hojeLocal() ? retorno.data : hojeLocal(),
    hora: retorno?.hora ?? "",
    canal: retorno?.canal ?? "LIGACAO",
    descricao: "",
    observacao: "",
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const chave = useRef(novaChave());
  const salvar = useMutation({
    mutationFn: () => modo === "novo"
      ? crmApi.criarRetorno({ cliente_id: Number(form.cliente_id), data: form.data, hora: form.hora || null, canal: form.canal, descricao: form.descricao, chave_idempotencia: chave.current })
      : crmApi.reagendar(retorno!.id, { data: form.data, hora: form.hora || null, observacao: form.observacao }),
    onSuccess: (r) => {
      const oQue = r.retorno.canal === "VISITA" ? "Visita" : "Retorno";
      toast.success(`${modo === "novo" ? `${oQue} agendado` : `${oQue} reagendad${oQue === "Visita" ? "a" : "o"}`} para ${dataCurta(r.retorno.data, true)}.`);
      invalidarCrm(qc);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const motivoInvalido = modo === "novo" && !form.cliente_id ? "Selecione o cliente."
    : !form.data || form.data < hojeLocal() ? "Escolha uma data a partir de hoje." : null;
  const invalido = motivoInvalido != null;
  const nome = retorno?.canal === "VISITA" ? "visita" : "retorno";
  return (
    <Modal titulo={modo === "novo" ? "Novo retorno" : `Reagendar ${nome}`} subtitulo={clienteFixo?.nome ?? retorno?.cliente_nome} onClose={onClose}
      rodape={<>
        <Botao onClick={onClose}>Cancelar</Botao>
        <Botao primario disabled={invalido || salvar.isPending} onClick={() => !salvar.isPending && salvar.mutate()}>{salvar.isPending ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      {modo === "novo" && !clienteFixo && (
        <label className="block"><span className={rotulo}>Cliente</span>
          <select className={campo} value={form.cliente_id} onChange={(e) => set({ cliente_id: e.target.value })}>
            <option value="">Selecione...</option>
            {(clientes ?? []).map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>
      )}
      {modo === "reagendar" && retorno && <p className="text-sm text-muted-foreground">Agendado para {dataCurta(retorno.data, true)}{retorno.hora ? ` às ${retorno.hora}` : ""}.</p>}
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={rotulo}>Nova data</span>
          <input type="date" className={campo} min={hojeLocal()} value={form.data} onChange={(e) => set({ data: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Horário (opcional)</span>
          <input type="time" className={campo} value={form.hora} onChange={(e) => set({ hora: e.target.value })} /></label>
      </div>
      <div className="flex flex-wrap gap-2">
        {[["Hoje", 0], ["Amanhã", 1], ["+7 dias", 7], ["+15 dias", 15]].map(([l, d]) => (
          <button key={l} type="button" onClick={() => set({ data: somarDias(hojeLocal(), Number(d)) })} className="rounded-full border border-slate-200 px-3 py-1 text-xs hover:bg-slate-50">{l}</button>
        ))}
      </div>
      {modo === "novo" ? (
        <>
          <div><span className={rotulo}>Tipo de ação</span>
            <Escolhas opcoes={(listas?.canais ?? []).map((c) => ({ valor: c.codigo, label: c.descricao, icone: ICONES[c.codigo] }))} valor={form.canal} onChange={(v) => set({ canal: v })} /></div>
          <label className="block"><span className={rotulo}>O que fazer</span>
            <input className={campo} maxLength={255} value={form.descricao} onChange={(e) => set({ descricao: e.target.value })} /></label>
        </>
      ) : (
        <label className="block"><span className={rotulo}>Motivo do reagendamento (opcional)</span>
          <input className={campo} maxLength={255} value={form.observacao} onChange={(e) => set({ observacao: e.target.value })} /></label>
      )}
      {motivoInvalido && <p className="rounded-md bg-rose-50 p-2 text-xs text-rose-700">{motivoInvalido}</p>}
    </Modal>
  );
}

// ─── Concluir / cancelar ─────────────────────────────────────────────────────

export function FecharRetornoModal({ acao, retorno, onClose }: { acao: "concluir" | "cancelar"; retorno: Retorno; onClose: () => void }) {
  const qc = useQueryClient();
  const [texto, setTexto] = useState("");
  const salvar = useMutation({
    mutationFn: () => acao === "concluir" ? crmApi.concluir(retorno.id, { observacao: texto }) : crmApi.cancelar(retorno.id, { motivo: texto }),
    onSuccess: () => {
      toast.success(acao === "concluir" ? "Retorno concluído." : visita ? "Visita cancelada." : "Retorno cancelado.");
      invalidarCrm(qc);
      onClose();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const visita = retorno.canal === "VISITA";
  const invalido = acao === "cancelar" && texto.trim().length < 3;
  return (
    <Modal titulo={acao === "concluir" ? "Concluir retorno" : visita ? "Cancelar visita" : "Cancelar retorno"} subtitulo={`${retorno.cliente_nome} · ${dataCurta(retorno.data, true)}`} onClose={onClose}
      rodape={<>
        <Botao onClick={onClose}>Voltar</Botao>
        <Botao primario={acao === "concluir"} perigo={acao === "cancelar"} disabled={invalido || salvar.isPending} onClick={() => !salvar.isPending && salvar.mutate()}>
          {acao === "concluir" ? "Concluir" : visita ? "Cancelar visita" : "Cancelar retorno"}
        </Botao>
      </>}>
      {acao === "concluir" && <p className="text-sm text-muted-foreground">Para registrar o que foi conversado, use "Registrar contato" — ele conclui o retorno junto.</p>}
      <label className="block">
        <span className={rotulo}>{acao === "concluir" ? "Observação (opcional)" : "Motivo do cancelamento"}</span>
        <input className={campo} maxLength={255} value={texto} onChange={(e) => setTexto(e.target.value)} autoFocus />
      </label>
      {invalido && <p className="text-xs text-muted-foreground">Informe o motivo (mínimo de 3 caracteres).</p>}
    </Modal>
  );
}
