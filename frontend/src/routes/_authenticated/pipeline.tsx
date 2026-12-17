import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppLayout } from "@/components/app-layout";
import { STAGES, type StageKey, fmtMoney } from "@/lib/format";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/pipeline")({
  head: () => ({ meta: [{ title: "Pipeline — CRM" }] }),
  component: PipelinePage,
});

type Negocio = {
  id: string;
  titulo: string;
  valor: number;
  estagio: StageKey;
  probabilidade: number;
  cliente_id: string | null;
  proxima_acao: string | null;
  data_fechamento: string | null;
};

function PipelinePage() {
  const qc = useQueryClient();
  const [modal, setModal] = useState<Partial<Negocio> | null>(null);

  const { data } = useQuery({
    queryKey: ["pipeline"],
    queryFn: async () => {
      const [n, cl] = await Promise.all([
        supabase.from("negocios").select("*").order("created_at", { ascending: false }),
        supabase.from("clientes").select("id, nome"),
      ]);
      return { negocios: (n.data ?? []) as Negocio[], clientes: cl.data ?? [] };
    },
  });

  const save = useMutation({
    mutationFn: async (n: Partial<Negocio>) => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Sem sessão");
      if (!n.titulo) throw new Error("Título obrigatório");
      const payload: any = { ...n, titulo: n.titulo, user_id: u.user.id };
      const op = n.id
        ? supabase.from("negocios").update(payload).eq("id", n.id)
        : supabase.from("negocios").insert(payload);
      const { error } = await op;
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Negócio salvo");
      qc.invalidateQueries({ queryKey: ["pipeline"] });
      setModal(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const moveStage = useMutation({
    mutationFn: async ({ id, estagio }: { id: string; estagio: StageKey }) => {
      const { error } = await supabase.from("negocios").update({ estagio }).eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pipeline"] }),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("negocios").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["pipeline"] }),
  });

  const totalAtivos = (data?.negocios ?? [])
    .filter((n) => !["ganho", "perdido"].includes(n.estagio))
    .reduce((s, n) => s + Number(n.valor ?? 0), 0);

  function onDrop(e: React.DragEvent<HTMLDivElement>, est: StageKey) {
    e.preventDefault();
    const id = e.dataTransfer.getData("id");
    if (id) moveStage.mutate({ id, estagio: est });
  }

  const clienteName = (id: string | null) => data?.clientes.find((c) => c.id === id)?.nome ?? "";

  return (
    <AppLayout title="Pipeline">
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Pipeline de vendas</h1>
            <p className="text-sm text-muted-foreground">{fmtMoney(totalAtivos)} em negócios ativos</p>
          </div>
          <button onClick={() => setModal({ estagio: "prospeccao", probabilidade: 20 })} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 flex items-center gap-2">
            <i className="ri-add-line" /> Novo negócio
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-4">
          {STAGES.map((s) => {
            const items = (data?.negocios ?? []).filter((n) => n.estagio === s.key);
            const total = items.reduce((sum, n) => sum + Number(n.valor ?? 0), 0);
            return (
              <div
                key={s.key}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => onDrop(e, s.key)}
                className="bg-muted/40 rounded-xl p-3 min-h-[200px]"
              >
                <div className="flex items-center justify-between mb-3">
                  <span className={`px-2 py-0.5 text-xs font-medium rounded-full ${s.color}`}>{s.label}</span>
                  <span className="text-xs text-muted-foreground">{items.length}</span>
                </div>
                <p className="text-xs text-muted-foreground mb-3">{fmtMoney(total)}</p>
                <div className="space-y-2">
                  {items.map((n) => (
                    <div
                      key={n.id}
                      draggable
                      onDragStart={(e) => e.dataTransfer.setData("id", n.id)}
                      onClick={() => setModal(n)}
                      className="bg-card border border-border rounded-lg p-3 cursor-pointer hover:border-primary transition-colors"
                    >
                      <p className="font-medium text-sm">{n.titulo}</p>
                      {clienteName(n.cliente_id) && <p className="text-xs text-muted-foreground mt-0.5">{clienteName(n.cliente_id)}</p>}
                      <div className="flex items-center justify-between mt-2">
                        <span className="text-xs font-semibold text-primary-700">{fmtMoney(n.valor)}</span>
                        <span className="text-xs text-muted-foreground">{n.probabilidade}%</span>
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      {modal && (
        <NegocioModal
          initial={modal}
          clientes={data?.clientes ?? []}
          onClose={() => setModal(null)}
          onSave={(n) => save.mutate(n)}
          onDelete={(id) => { if (confirm("Remover negócio?")) { del.mutate(id); setModal(null); } }}
          saving={save.isPending}
        />
      )}
    </AppLayout>
  );
}

const inputCls = "w-full px-3 py-2 rounded-md border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

function NegocioModal({ initial, clientes, onClose, onSave, onDelete, saving }: {
  initial: Partial<Negocio>; clientes: { id: string; nome: string }[];
  onClose: () => void; onSave: (n: Partial<Negocio>) => void; onDelete: (id: string) => void; saving: boolean;
}) {
  const [form, setForm] = useState<Partial<Negocio>>(initial);
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-xl w-full max-w-lg border border-border">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <h3 className="font-semibold">{initial.id ? "Editar negócio" : "Novo negócio"}</h3>
          <button onClick={onClose}><i className="ri-close-line text-xl" /></button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); onSave(form); }} className="p-6 space-y-3">
          <label><span className="text-xs font-medium text-muted-foreground">Título *</span><input required value={form.titulo ?? ""} onChange={(e) => setForm({ ...form, titulo: e.target.value })} className={`${inputCls} mt-1`} /></label>
          <label className="block"><span className="text-xs font-medium text-muted-foreground">Cliente</span>
            <select value={form.cliente_id ?? ""} onChange={(e) => setForm({ ...form, cliente_id: e.target.value || null })} className={`${inputCls} mt-1`}>
              <option value="">— sem cliente —</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-3 gap-3">
            <label><span className="text-xs font-medium text-muted-foreground">Valor</span><input type="number" step="0.01" value={form.valor ?? 0} onChange={(e) => setForm({ ...form, valor: Number(e.target.value) })} className={`${inputCls} mt-1`} /></label>
            <label><span className="text-xs font-medium text-muted-foreground">Estágio</span>
              <select value={form.estagio ?? "prospeccao"} onChange={(e) => setForm({ ...form, estagio: e.target.value as StageKey })} className={`${inputCls} mt-1`}>
                {STAGES.map((s) => <option key={s.key} value={s.key}>{s.label}</option>)}
              </select>
            </label>
            <label><span className="text-xs font-medium text-muted-foreground">Prob. %</span><input type="number" min={0} max={100} value={form.probabilidade ?? 20} onChange={(e) => setForm({ ...form, probabilidade: Number(e.target.value) })} className={`${inputCls} mt-1`} /></label>
          </div>
          <label className="block"><span className="text-xs font-medium text-muted-foreground">Próxima ação</span><input value={form.proxima_acao ?? ""} onChange={(e) => setForm({ ...form, proxima_acao: e.target.value })} className={`${inputCls} mt-1`} /></label>
          <label className="block"><span className="text-xs font-medium text-muted-foreground">Data prevista</span><input type="date" max="9999-12-31" value={form.data_fechamento ?? ""} onChange={(e) => setForm({ ...form, data_fechamento: e.target.value })} className={`${inputCls} mt-1`} /></label>
          <div className="flex justify-between gap-2 pt-2">
            {initial.id ? <button type="button" onClick={() => onDelete(initial.id!)} className="px-4 py-2 rounded-md text-sm text-destructive hover:bg-destructive/10">Excluir</button> : <div />}
            <div className="flex gap-2">
              <button type="button" onClick={onClose} className="px-4 py-2 rounded-md border border-border text-sm hover:bg-muted">Cancelar</button>
              <button disabled={saving} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 disabled:opacity-60">{saving ? "Salvando..." : "Salvar"}</button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}