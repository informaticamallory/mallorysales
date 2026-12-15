// Etapa 2: manutenção dos grupos de clientes (Admin e Comercial), aberta pela tela Clientes.
// O vínculo de cada polo ao grupo é feito no cadastro do cliente (campo "Grupo de clientes").
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import type { GrupoArvore } from "@/lib/grupos";
import { gruposApi } from "@/lib/grupos";
import { adminApi } from "@/lib/admin";
import { SeletorResponsavel } from "@/components/admin/representantes";

type Edicao = { id?: number; nome: string; observacao: string; vendedor_id: number | null; tabela_preco_id: number | null };

const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20";

// podeDefinirCarteira (Admin): o grupo também define o representante e a tabela de preço padrão dos clientes dele
// que estão sem esses dados (opção A). Cliente com representante/tabela próprios (SAP ou Admin) não muda.
export function GruposGestaoModal({ grupos, onClose, podeDefinirCarteira = false }: { grupos: GrupoArvore[]; onClose: () => void; podeDefinirCarteira?: boolean }) {
  const qc = useQueryClient();
  const [editando, setEditando] = useState<Edicao | null>(null);
  const { data: usuarios } = useQuery({ queryKey: ["admin-users"], queryFn: adminApi.usuarios, enabled: podeDefinirCarteira && editando != null });
  const { data: tabelas } = useQuery({ queryKey: ["admin-tabelas"], queryFn: adminApi.tabelas, enabled: podeDefinirCarteira && editando != null });
  const representantes = (usuarios?.users ?? []).filter((u) => u.ativo && u.codigoRepresentanteSap && u.perfil !== "ADMIN");
  const [excluindo, setExcluindo] = useState<number | null>(null);
  const recarregar = () => { qc.invalidateQueries({ queryKey: ["grupos-arvore"] }); qc.invalidateQueries({ queryKey: ["clientes"] }); };

  const salvar = useMutation({
    mutationFn: (g: Edicao) => {
      const body = { nome: g.nome.trim(), observacao: g.observacao.trim() || null,
        ...(podeDefinirCarteira ? { vendedor_id: g.vendedor_id, tabela_preco_id: g.tabela_preco_id } : {}) };
      return g.id ? gruposApi.alterarGrupo(g.id, body) : gruposApi.criarGrupo(body);
    },
    onSuccess: (r) => {
      const a = (r as { aplicados?: { representante: number; tabela: number } }).aplicados;
      const n = Math.max(a?.representante ?? 0, a?.tabela ?? 0);
      toast.success(n ? `Grupo salvo. ${n} cliente(s) do grupo atualizado(s).` : "Grupo salvo.");
      setEditando(null); recarregar(); qc.invalidateQueries({ queryKey: ["opcoes-pedido"] });
    },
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
            {podeDefinirCarteira && (
              <div className="space-y-2 rounded-md bg-slate-50 p-2.5 dark:bg-muted/40">
                <div className="text-sm">Representante do grupo
                  <div className="mt-1">
                    <SeletorResponsavel comerciais={representantes} areaIds={[]} valor={editando.vendedor_id} rotuloLista="representante(s)"
                      vazio="Nenhum usuário ativo com código SAP." onChange={(id) => setEditando({ ...editando, vendedor_id: id })} />
                  </div>
                </div>
                <label className="block text-sm">Tabela de preço padrão
                  <select value={editando.tabela_preco_id ?? ""} onChange={(e) => setEditando({ ...editando, tabela_preco_id: e.target.value ? Number(e.target.value) : null })} className={`${campo} mt-1`}>
                    <option value="">Sem tabela padrão</option>
                    {(tabelas?.tabelas ?? []).filter((t) => t.ativa || t.id === editando.tabela_preco_id).map((t) => (
                      <option key={t.id} value={t.id}>{[t.codigo, t.nome].filter(Boolean).join(" - ")}</option>
                    ))}
                  </select>
                </label>
                <p className="text-xs text-muted-foreground">
                  Vale para os clientes do grupo que estão <b>sem</b> representante ou <b>sem</b> tabela. Quem já tem os seus (do SAP ou do cadastro) continua com eles.
                </p>
              </div>
            )}
            <div className="flex justify-end gap-2">
              <Botao onClick={() => setEditando(null)}>Cancelar</Botao>
              <Botao type="submit" primario disabled={salvar.isPending}>{salvar.isPending ? "Salvando..." : editando.id ? "Salvar" : "Criar grupo"}</Botao>
            </div>
          </form>
        ) : (
          <button type="button" onClick={() => setEditando({ nome: "", observacao: "", vendedor_id: null, tabela_preco_id: null })}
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
                {(g.representante || g.tabela_preco) && (
                  <p className="text-xs text-muted-foreground">{[g.representante && `Representante: ${g.representante}`, g.tabela_preco && `Tabela: ${g.tabela_preco}`].filter(Boolean).join(" · ")}</p>
                )}
              </div>
              {g.pode_editar && (
                <button type="button" onClick={() => setEditando({ id: g.id, nome: g.nome, observacao: g.observacao ?? "", vendedor_id: g.vendedor_id ?? null, tabela_preco_id: g.tabela_preco_id ?? null })}
                  className="min-h-9 rounded-md border border-slate-200 px-3 text-xs hover:bg-slate-50">{podeDefinirCarteira ? "Editar" : "Renomear"}</button>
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
