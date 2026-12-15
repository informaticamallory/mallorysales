// Etapa 2: manutenção dos grupos de clientes (Admin e Comercial), aberta pela tela Clientes.
// O vínculo de cada polo ao grupo é feito no cadastro do cliente (campo "Grupo de clientes").
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import type { GrupoArvore } from "@/lib/grupos";
import { gruposApi } from "@/lib/grupos";

const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";

export function GruposGestaoModal({ grupos, onClose }: { grupos: GrupoArvore[]; onClose: () => void }) {
  const qc = useQueryClient();
  const [editando, setEditando] = useState<{ id?: number; nome: string; observacao: string } | null>(null);
  const [excluindo, setExcluindo] = useState<number | null>(null);
  const recarregar = () => { qc.invalidateQueries({ queryKey: ["grupos-arvore"] }); qc.invalidateQueries({ queryKey: ["clientes"] }); };

  const salvar = useMutation({
    mutationFn: (g: { id?: number; nome: string; observacao: string }) =>
      g.id ? gruposApi.alterarGrupo(g.id, { nome: g.nome.trim(), observacao: g.observacao.trim() || null })
        : gruposApi.criarGrupo({ nome: g.nome.trim(), observacao: g.observacao.trim() || null }),
    onSuccess: () => { toast.success("Grupo salvo."); setEditando(null); recarregar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const excluir = useMutation({
    mutationFn: (id: number) => gruposApi.excluirGrupo(id),
    onSuccess: () => { toast.success("Grupo excluído."); setExcluindo(null); recarregar(); },
    onError: (e: Error) => { toast.error(e.message); setExcluindo(null); recarregar(); },
  });

  return (
    <Modal titulo="Grupos de clientes" subtitulo="Um grupo reúne os clientes (filiais ou unidades) da mesma empresa." onClose={onClose}
      rodape={<Botao onClick={onClose}>Fechar</Botao>}>
      <div className="space-y-3">
        {editando ? (
          <form className="space-y-2 rounded-lg border border-slate-200 p-3" onSubmit={(e) => { e.preventDefault(); if (editando.nome.trim()) salvar.mutate(editando); }}>
            <label className="block text-sm">Nome do grupo
              <input value={editando.nome} onChange={(e) => setEditando({ ...editando, nome: e.target.value })} maxLength={160} required autoFocus className={`${campo} mt-1`} />
            </label>
            <label className="block text-sm">Observação
              <textarea value={editando.observacao} onChange={(e) => setEditando({ ...editando, observacao: e.target.value })} maxLength={500} rows={2} className={`${campo} mt-1`} />
            </label>
            <div className="flex justify-end gap-2">
              <Botao onClick={() => setEditando(null)}>Cancelar</Botao>
              <Botao type="submit" primario disabled={salvar.isPending}>{salvar.isPending ? "Salvando..." : editando.id ? "Salvar" : "Criar grupo"}</Botao>
            </div>
          </form>
        ) : (
          <button type="button" onClick={() => setEditando({ nome: "", observacao: "" })}
            className="flex min-h-10 w-full items-center justify-center gap-2 rounded-md border border-dashed border-primary/50 text-sm font-medium text-primary-700 hover:bg-primary/5">
            <i className="ri-add-line" /> Novo grupo
          </button>
        )}

        {grupos.length === 0 && <p className="py-4 text-center text-sm text-muted-foreground">Nenhum grupo cadastrado.</p>}
        <ul className="divide-y divide-slate-100 rounded-lg border border-slate-200">
          {grupos.map((g) => (
            <li key={g.id} className="flex flex-wrap items-center gap-2 p-2.5 text-sm">
              <div className="min-w-0 flex-1">
                <p className="break-words font-medium">{g.nome}{!g.ativo && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-normal">Inativo</span>}</p>
                <p className="text-xs text-muted-foreground">{g.totais.polos} cliente{g.totais.polos === 1 ? "" : "s"} na sua carteira{g.observacao ? ` · ${g.observacao}` : ""}</p>
              </div>
              {g.pode_editar && (
                <button type="button" onClick={() => setEditando({ id: g.id, nome: g.nome, observacao: g.observacao ?? "" })}
                  className="min-h-9 rounded-md border border-slate-200 px-3 text-xs hover:bg-slate-50">Renomear</button>
              )}
              {g.pode_excluir && (excluindo === g.id ? (
                <>
                  <button type="button" disabled={excluir.isPending} onClick={() => excluir.mutate(g.id)}
                    className="min-h-9 rounded-md bg-rose-600 px-3 text-xs font-medium text-white hover:bg-rose-700 disabled:opacity-60">Confirmar exclusão</button>
                  <button type="button" onClick={() => setExcluindo(null)} className="min-h-9 rounded-md border border-slate-200 px-3 text-xs hover:bg-slate-50">Cancelar</button>
                </>
              ) : (
                <button type="button" onClick={() => setExcluindo(g.id)}
                  className="min-h-9 rounded-md border border-rose-200 px-3 text-xs text-rose-700 hover:bg-rose-50">Excluir</button>
              ))}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">Para colocar um cliente num grupo, escolha o grupo na coluna "Grupo" da lista de clientes (ou no cadastro do cliente). Só grupos sem clientes podem ser excluídos.</p>
      </div>
    </Modal>
  );
}
