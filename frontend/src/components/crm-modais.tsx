// Modais do CRM usados na carteira e na ficha do cliente (registrar atendimento).
// Etapa 1: Agenda e Roteiro saíram do fluxo; o atendimento não agenda mais o próximo contato.
// Os modais de retorno (novo, reagendar, concluir, cancelar) estão em arquivados/etapa1-agenda-roteiro-integracao.
// Funcionam em tela de celular (abrem de baixo, rolagem própria).
import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { crmApi } from "@/lib/crm";

const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";
const rotulo = "mb-1 block text-xs font-medium text-slate-600";

function agoraLocal() {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function Modal({ titulo, subtitulo, onClose, children, rodape, aviso, largo }: {
  titulo: string; subtitulo?: string; onClose: () => void; children: React.ReactNode; rodape: React.ReactNode; aviso?: React.ReactNode;
  largo?: boolean; // grade de vários itens (ex.: metas em lote)
}) {
  useEffect(() => {
    const esc = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", esc);
    return () => window.removeEventListener("keydown", esc);
  }, [onClose]);
  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/45 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={titulo}>
      <div className={`flex max-h-[92dvh] w-full flex-col rounded-t-2xl bg-card shadow-2xl ${largo ? "sm:max-w-3xl" : "sm:max-w-lg"} sm:rounded-xl`}>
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
}

function novaChave() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const ICONES: Record<string, string> = { LIGACAO: "ri-phone-line", WHATSAPP: "ri-whatsapp-line", VISITA: "ri-map-pin-user-line", EMAIL: "ri-mail-line" };

// ─── Registrar atendimento ───────────────────────────────────────────────────────

export function RegistrarContatoModal({ cliente, contatos = [], onClose }: {
  cliente: { id: number; nome: string };
  contatos?: { id: number; nome: string }[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const { data: listas, isLoading } = useListas();
  const enviando = useRef(false);
  // Uma chave por formulário aberto: clique repetido ou nova tentativa não duplica o contato.
  const chave = useRef(novaChave());
  const [form, setForm] = useState({
    canal: "LIGACAO",
    resultado: "",
    motivo_nao_venda_id: "",
    data_hora: agoraLocal(),
    contato_id: "",
    observacao: "",
  });
  const set = (patch: Partial<typeof form>) => setForm((f) => ({ ...f, ...patch }));
  const exigeMotivo = listas?.resultados.find((r) => r.codigo === form.resultado)?.exigeMotivo ?? false;

  const pendencias = useMemo(() => {
    const p: string[] = [];
    if (!form.canal) p.push("Escolha o canal.");
    if (!form.resultado) p.push("Escolha o resultado do contato.");
    if (exigeMotivo && !form.motivo_nao_venda_id) p.push("Informe o motivo da não venda.");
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
      proxima_acao: null,
      chave_idempotencia: chave.current,
    }),
    onSuccess: () => {
      toast.success("Atendimento registrado.");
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
    <Modal titulo="Registrar atendimento" subtitulo={cliente.nome} onClose={onClose}
      aviso={!isLoading && pendencias.length > 0 ? pendencias.join(" ") : null}
      rodape={<>
        <Botao onClick={onClose}>Cancelar</Botao>
        <Botao primario onClick={confirmar} disabled={salvar.isPending || isLoading || pendencias.length > 0}>
          {salvar.isPending ? "Salvando..." : "Salvar atendimento"}
        </Botao>
      </>}>
      {isLoading ? <p className="text-sm text-muted-foreground">Carregando...</p> : (
        <>
          <div><span className={rotulo}>Canal</span><Escolhas opcoes={canais} valor={form.canal} onChange={(v) => set({ canal: v })} /></div>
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
              <span className={rotulo}>Data e hora do atendimento</span>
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
        </>
      )}
    </Modal>
  );
}
