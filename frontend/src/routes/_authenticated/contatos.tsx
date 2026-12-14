import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppLayout } from "@/components/app-layout";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/contatos")({
  head: () => ({ meta: [{ title: "Contatos — CRM" }] }),
  component: ContatosPage,
});

type Contato = {
  id: string;
  cliente_id: string | null;
  nome: string;
  cargo: string | null;
  email: string | null;
  telefone: string | null;
};

function ContatosPage() {
  const qc = useQueryClient();
  const [modal, setModal] = useState<Partial<Contato> | null>(null);

  const { data } = useQuery({
    queryKey: ["contatos-clientes"],
    queryFn: async () => {
      const [c, cl] = await Promise.all([
        supabase.from("contatos").select("*").order("nome"),
        supabase.from("clientes").select("id, nome").order("nome"),
      ]);
      return { contatos: (c.data ?? []) as Contato[], clientes: cl.data ?? [] };
    },
  });

  const save = useMutation({
    mutationFn: async (c: Partial<Contato>) => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Sem sessão");
      if (!c.nome) throw new Error("Nome obrigatório");
      const payload = { ...c, nome: c.nome, user_id: u.user.id } as any;
      const op = c.id
        ? supabase.from("contatos").update(payload).eq("id", c.id)
        : supabase.from("contatos").insert(payload);
      const { error } = await op;
      if (error) throw error;
    },
    onSuccess: () => {
      toast.success("Contato salvo");
      qc.invalidateQueries({ queryKey: ["contatos-clientes"] });
      setModal(null);
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("contatos").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["contatos-clientes"] }),
  });

  const clienteName = (id: string | null) => data?.clientes.find((c) => c.id === id)?.nome ?? "—";

  return (
    <AppLayout title="Contatos">
      <div className="space-y-5">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Contatos</h1>
            <p className="text-sm text-muted-foreground">{data?.contatos.length ?? 0} contato(s)</p>
          </div>
          <button onClick={() => setModal({})} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 flex items-center gap-2">
            <i className="ri-add-line" /> Novo contato
          </button>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {(data?.contatos ?? []).length === 0 && (
            <div className="col-span-full bg-card border border-border rounded-xl p-12 text-center text-muted-foreground">
              Nenhum contato cadastrado.
            </div>
          )}
          {(data?.contatos ?? []).map((c) => (
            <div key={c.id} className="bg-card border border-border rounded-xl p-5">
              <div className="flex items-start justify-between">
                <div className="flex items-center gap-3">
                  <div className="w-10 h-10 rounded-full bg-primary-100 text-primary-700 flex items-center justify-center font-semibold">
                    {c.nome.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <p className="font-medium">{c.nome}</p>
                    <p className="text-xs text-muted-foreground">{c.cargo ?? "—"}</p>
                  </div>
                </div>
                <div className="flex">
                  <button onClick={() => setModal(c)} className="text-muted-foreground hover:text-primary p-1"><i className="ri-edit-line" /></button>
                  <button onClick={() => confirm("Remover contato?") && del.mutate(c.id)} className="text-muted-foreground hover:text-destructive p-1"><i className="ri-delete-bin-line" /></button>
                </div>
              </div>
              <div className="mt-4 space-y-1 text-sm text-muted-foreground">
                <div className="flex items-center gap-2"><i className="ri-building-line" /> {clienteName(c.cliente_id)}</div>
                {c.email && <div className="flex items-center gap-2"><i className="ri-mail-line" /> {c.email}</div>}
                {c.telefone && <div className="flex items-center gap-2"><i className="ri-phone-line" /> {c.telefone}</div>}
              </div>
            </div>
          ))}
        </div>
      </div>

      {modal && (
        <Modal initial={modal} clientes={data?.clientes ?? []} onClose={() => setModal(null)} onSave={(c) => save.mutate(c)} saving={save.isPending} />
      )}
    </AppLayout>
  );
}

const inputCls = "w-full px-3 py-2 rounded-md border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/30";

function Modal({ initial, clientes, onClose, onSave, saving }: {
  initial: Partial<Contato>; clientes: { id: string; nome: string }[]; onClose: () => void; onSave: (c: Partial<Contato>) => void; saving: boolean;
}) {
  const [form, setForm] = useState<Partial<Contato>>(initial);
  const set = (k: keyof Contato, v: string | null) => setForm((f) => ({ ...f, [k]: v }));
  return (
    <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
      <div className="bg-card rounded-xl w-full max-w-lg border border-border">
        <div className="flex items-center justify-between px-6 py-4 border-b border-border">
          <h3 className="font-semibold">{initial.id ? "Editar contato" : "Novo contato"}</h3>
          <button onClick={onClose}><i className="ri-close-line text-xl" /></button>
        </div>
        <form onSubmit={(e) => { e.preventDefault(); onSave(form); }} className="p-6 space-y-3">
          <label className="block">
            <span className="text-xs font-medium text-muted-foreground">Cliente</span>
            <select value={form.cliente_id ?? ""} onChange={(e) => set("cliente_id", e.target.value || null)} className={`${inputCls} mt-1`}>
              <option value="">— Sem cliente —</option>
              {clientes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
            </select>
          </label>
          <div className="grid grid-cols-2 gap-3">
            <label><span className="text-xs font-medium text-muted-foreground">Nome *</span><input required value={form.nome ?? ""} onChange={(e) => set("nome", e.target.value)} className={`${inputCls} mt-1`} /></label>
            <label><span className="text-xs font-medium text-muted-foreground">Cargo</span><input value={form.cargo ?? ""} onChange={(e) => set("cargo", e.target.value)} className={`${inputCls} mt-1`} /></label>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <label><span className="text-xs font-medium text-muted-foreground">E-mail</span><input type="email" value={form.email ?? ""} onChange={(e) => set("email", e.target.value)} className={`${inputCls} mt-1`} /></label>
            <label><span className="text-xs font-medium text-muted-foreground">Telefone</span><input value={form.telefone ?? ""} onChange={(e) => set("telefone", e.target.value)} className={`${inputCls} mt-1`} /></label>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" onClick={onClose} className="px-4 py-2 rounded-md border border-border text-sm hover:bg-muted">Cancelar</button>
            <button disabled={saving} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 disabled:opacity-60">{saving ? "Salvando..." : "Salvar"}</button>
          </div>
        </form>
      </div>
    </div>
  );
}