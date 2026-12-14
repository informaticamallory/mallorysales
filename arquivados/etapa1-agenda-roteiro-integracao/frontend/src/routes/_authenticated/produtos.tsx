import { createFileRoute } from "@tanstack/react-router";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { AppLayout } from "@/components/app-layout";
import { fmtMoney } from "@/lib/format";
import { toast } from "sonner";

export const Route = createFileRoute("/_authenticated/produtos")({
  head: () => ({ meta: [{ title: "Produtos — CRM" }] }),
  component: ProdutosPage,
});

type Produto = {
  id: string;
  sku: string | null;
  nome: string;
  descricao: string | null;
  preco: number;
  estoque: number;
  ativo: boolean;
};

function ProdutosPage() {
  const qc = useQueryClient();
  const [modal, setModal] = useState<Partial<Produto> | null>(null);
  const [search, setSearch] = useState("");

  const { data: produtos = [] } = useQuery({
    queryKey: ["produtos"],
    queryFn: async () => {
      const { data, error } = await supabase.from("produtos").select("*").order("nome");
      if (error) throw error;
      return data as Produto[];
    },
  });

  const save = useMutation({
    mutationFn: async (p: Partial<Produto>) => {
      const { data: u } = await supabase.auth.getUser();
      if (!u.user) throw new Error("Sem sessão");
      if (!p.nome) throw new Error("Nome obrigatório");
      const payload: any = { ...p, nome: p.nome, user_id: u.user.id };
      const op = p.id
        ? supabase.from("produtos").update(payload).eq("id", p.id)
        : supabase.from("produtos").insert(payload);
      const { error } = await op;
      if (error) throw error;
    },
    onSuccess: () => { toast.success("Produto salvo"); qc.invalidateQueries({ queryKey: ["produtos"] }); setModal(null); },
    onError: (e: Error) => toast.error(e.message),
  });

  const del = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase.from("produtos").delete().eq("id", id);
      if (error) throw error;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["produtos"] }),
  });

  const filtered = produtos.filter((p) =>
    [p.nome, p.sku, p.descricao].some((f) => (f ?? "").toLowerCase().includes(search.toLowerCase()))
  );

  return (
    <AppLayout title="Produtos">
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold">Produtos</h1>
            <p className="text-sm text-muted-foreground">{produtos.length} cadastrado(s)</p>
          </div>
          <div className="flex gap-2">
            <div className="relative">
              <i className="ri-search-line absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Buscar..." className="pl-9 pr-3 py-2 rounded-md border border-border bg-card text-sm focus:outline-none" />
            </div>
            <button onClick={() => setModal({ ativo: true, preco: 0, estoque: 0 })} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 flex items-center gap-2">
              <i className="ri-add-line" /> Novo produto
            </button>
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl overflow-hidden">
          <table className="w-full text-sm">
            <thead className="bg-muted text-xs text-muted-foreground uppercase">
              <tr>
                <th className="text-left px-4 py-3">SKU</th>
                <th className="text-left px-4 py-3">Nome</th>
                <th className="text-right px-4 py-3">Preço</th>
                <th className="text-right px-4 py-3 hidden md:table-cell">Estoque</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3 w-20"></th>
              </tr>
            </thead>
            <tbody>
              {filtered.length === 0 && <tr><td colSpan={6} className="text-center py-12 text-muted-foreground">Nenhum produto.</td></tr>}
              {filtered.map((p) => {
                const precoTabela = Number(p.preco ?? 0);
                return (
                  <tr key={p.id} className="border-t border-border hover:bg-muted/40">
                    <td className="px-4 py-3 font-mono text-xs text-muted-foreground">{p.sku ?? "—"}</td>
                    <td className="px-4 py-3 font-medium">{p.nome}</td>
                    <td className="px-4 py-3 text-right">{fmtMoney(precoTabela)}</td>
                    <td className="px-4 py-3 text-right hidden md:table-cell">{p.estoque}</td>
                    <td className="px-4 py-3"><span className={`px-2 py-0.5 text-xs rounded-full ${p.ativo ? "bg-accent-100 text-accent-600" : "bg-muted text-muted-foreground"}`}>{p.ativo ? "Ativo" : "Inativo"}</span></td>
                    <td className="px-4 py-3 text-right">
                      <button onClick={() => setModal(p)} className="text-muted-foreground hover:text-primary p-1"><i className="ri-edit-line" /></button>
                      <button onClick={() => confirm("Excluir produto?") && del.mutate(p.id)} className="text-muted-foreground hover:text-destructive p-1"><i className="ri-delete-bin-line" /></button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {modal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-card rounded-xl w-full max-w-lg border border-border">
            <div className="flex items-center justify-between px-6 py-4 border-b border-border">
              <h3 className="font-semibold">{modal.id ? "Editar produto" : "Novo produto"}</h3>
              <button onClick={() => setModal(null)}><i className="ri-close-line text-xl" /></button>
            </div>
            <form onSubmit={(e) => { e.preventDefault(); save.mutate(modal); }} className="p-6 space-y-3">
              <div className="grid grid-cols-[120px_1fr] gap-3">
                <label><span className="text-xs font-medium text-muted-foreground">SKU</span><input value={modal.sku ?? ""} onChange={(e) => setModal({ ...modal, sku: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-md border border-border bg-card text-sm" /></label>
                <label><span className="text-xs font-medium text-muted-foreground">Nome *</span><input required value={modal.nome ?? ""} onChange={(e) => setModal({ ...modal, nome: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-md border border-border bg-card text-sm" /></label>
              </div>
              <label className="block"><span className="text-xs font-medium text-muted-foreground">Descrição</span><textarea rows={2} value={modal.descricao ?? ""} onChange={(e) => setModal({ ...modal, descricao: e.target.value })} className="w-full mt-1 px-3 py-2 rounded-md border border-border bg-card text-sm" /></label>
              <div className="grid grid-cols-3 gap-3">
                <label><span className="text-xs font-medium text-muted-foreground">Preço</span><input type="number" step="0.01" value={modal.preco ?? 0} onChange={(e) => setModal({ ...modal, preco: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 rounded-md border border-border bg-card text-sm" /></label>
                <label><span className="text-xs font-medium text-muted-foreground">Estoque</span><input type="number" value={modal.estoque ?? 0} onChange={(e) => setModal({ ...modal, estoque: Number(e.target.value) })} className="w-full mt-1 px-3 py-2 rounded-md border border-border bg-card text-sm" /></label>
                <label className="flex items-end gap-2 pb-2"><input type="checkbox" checked={!!modal.ativo} onChange={(e) => setModal({ ...modal, ativo: e.target.checked })} /> <span className="text-sm">Ativo</span></label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModal(null)} className="px-4 py-2 rounded-md border border-border text-sm hover:bg-muted">Cancelar</button>
                <button disabled={save.isPending} className="px-4 py-2 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600">{save.isPending ? "Salvando..." : "Salvar"}</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </AppLayout>
  );
}
