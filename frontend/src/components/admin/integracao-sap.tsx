// Integração SAP em JSON (layout 1.0): código SAP do tipo de ordem por tipo de pedido, situação das pastas da VPS,
// área de vendas fixa e retornos que pedem conferência do administrador.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { Botao } from "@/components/crm-modais";
import { apiFetch } from "@/integrations/supabase/client";
import { dataHoraBr } from "@/lib/pedidos";
import { Cabecalho, campo, ErroLinha, IconeAcao, Tabela, td, th, useHistorico } from "./comum";

type Tipo = { id: number; descricao: string; codigo_sap: string | null; ativo: boolean };
type Retorno = { id: number; arquivo: string; referencia: string | null; situacao: string; mensagem: string | null; observacao: string | null; numero_interno: string | null; processado_em: string };
type Painel = {
  retornos: Retorno[];
  pendencias_retorno: number;
  situacao_pastas: { aguardando_sap: number | null; erro_po: number | null; retorno_a_importar: number | null; retorno_com_erro: number | null };
  arquivos_com_erro: { pasta: string; arquivo: string }[];
  area_vendas: { org_vendas: string; canal: string; setor: string };
  layout: string;
};

const json = (b: unknown) => JSON.stringify(b);
const api = {
  tipos: () => apiFetch<{ tipos: Tipo[] }>("/api/admin/tipos-pedido"),
  salvarTipo: (id: number, codigo_sap: string) => apiFetch<{ tipos: Tipo[] }>(`/api/admin/tipos-pedido/${id}`, { method: "PATCH", body: json({ codigo_sap }) }),
  painel: () => apiFetch<Painel>("/api/sap/integracao?pendencias=1"),
  processar: () => apiFetch<unknown>("/api/sap/retornos/processar", { method: "POST" }),
  conferir: (id: number, b: { aplicar?: boolean; observacao: string }) => apiFetch<unknown>(`/api/sap/retornos/${id}/conferir`, { method: "POST", body: json(b) }),
};

const SITUACAO_RETORNO: Record<string, string> = {
  SEM_PEDIDO: "Pedido não encontrado", AMBIGUO: "Mais de um pedido", INVALIDO: "Arquivo ou evento inválido", CONFLITO: "Não bate com o pedido",
};

function Contador({ rotulo, valor, alerta = false }: { rotulo: string; valor: number | null | undefined; alerta?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${alerta && valor ? "border-amber-200 bg-amber-50" : "border-border bg-card"}`}>
      <div className="text-xs text-muted-foreground">{rotulo}</div>
      <div className="text-xl font-semibold tabular-nums">{valor === undefined ? "—" : valor === null ? <span className="text-sm text-rose-700">pasta não encontrada</span> : valor}</div>
    </div>
  );
}

export function AbaIntegracaoSap() {
  const qc = useQueryClient();
  const tipos = useQuery({ queryKey: ["admin-tipos-pedido"], queryFn: api.tipos });
  const painel = useQuery({ queryKey: ["admin-sap-painel"], queryFn: api.painel, refetchInterval: 60_000 });
  const [editando, setEditando] = useState<{ id: number; codigo: string } | null>(null);
  const historico = useHistorico();
  const salvarTipo = useMutation({
    mutationFn: (e: { id: number; codigo: string }) => api.salvarTipo(e.id, e.codigo),
    onSuccess: () => { toast.success("Código SAP salvo."); setEditando(null); qc.invalidateQueries({ queryKey: ["admin-tipos-pedido"] }); },
  });
  const processar = useMutation({
    mutationFn: api.processar,
    onSuccess: () => { toast.success("Pastas lidas."); qc.invalidateQueries({ queryKey: ["admin-sap-painel"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const conferir = useMutation({
    mutationFn: (a: { id: number; aplicar?: boolean; observacao: string }) => api.conferir(a.id, a),
    onSuccess: () => { toast.success("Conferência registrada."); qc.invalidateQueries({ queryKey: ["admin-sap-painel"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const p = painel.data;

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <Cabecalho titulo="Integração SAP" descricao={`Pedidos e retornos em JSON (layout ${p?.layout ?? "1.0"}). O SAP pega os pedidos a cada 2 minutos; os retornos são lidos aqui a cada minuto.`}
          acao={<Botao onClick={() => processar.mutate()} disabled={processar.isPending}><i className="ri-refresh-line mr-1" />{processar.isPending ? "Lendo..." : "Ler pastas agora"}</Botao>} />
        {painel.error && <ErroLinha mensagem={(painel.error as Error).message} />}
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Contador rotulo="Aguardando o SAP pegar" valor={p?.situacao_pastas.aguardando_sap} />
          <Contador rotulo="Retornos a importar" valor={p?.situacao_pastas.retorno_a_importar} />
          <Contador rotulo="Pedidos com erro (SAP)" valor={p?.situacao_pastas.erro_po} alerta />
          <Contador rotulo="Retornos com erro" valor={p?.situacao_pastas.retorno_com_erro} alerta />
        </div>
        {p && p.arquivos_com_erro.length > 0 && (
          <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Ver arquivos com erro ({p.arquivos_com_erro.length})</summary>
            <ul className="mt-2 space-y-1 font-mono text-xs">{p.arquivos_com_erro.map((a) => <li key={`${a.pasta}/${a.arquivo}`}>{a.pasta}/{a.arquivo}</li>)}</ul>
          </details>
        )}
        {p && (
          <p className="text-xs text-muted-foreground">
            Área de vendas fixa: organização <b>{p.area_vendas.org_vendas}</b> · canal <b>{p.area_vendas.canal}</b> · setor <b>{p.area_vendas.setor}</b>.
            Observação interna vai como texto interno da ordem; a observação para NF-e vai para a nota.
          </p>
        )}
      </div>

      <div className="space-y-3">
        <Cabecalho titulo="Tipos de pedido" descricao="Código do tipo de ordem que vai no pedido para o SAP (4 letras ou números)." />
        {tipos.error && <ErroLinha mensagem={(tipos.error as Error).message} />}
        <Tabela colunas={3} vazia={tipos.isLoading ? "Carregando..." : tipos.data?.tipos.length ? null : "Nenhum tipo de pedido."}>
          <thead className="border-b border-border bg-muted/40"><tr><th className={th}>Tipo de pedido</th><th className={th}>Código SAP</th><th className={th} /></tr></thead>
          <tbody>
            {(tipos.data?.tipos ?? []).map((t) => (
              <tr key={t.id} className="border-b border-border last:border-0">
                <td className={td}><span className="font-medium">{t.descricao}</span>{!t.ativo && <span className="ml-2 text-xs text-muted-foreground">(inativo)</span>}</td>
                <td className={td}>
                  {editando?.id === t.id ? (
                    <div className="flex items-center gap-2">
                      <input className={`${campo.replace("w-full ", "")} w-24 uppercase`} maxLength={4} value={editando.codigo} autoFocus
                        onChange={(e) => setEditando({ id: t.id, codigo: e.target.value.toUpperCase() })} />
                      <Botao primario disabled={salvarTipo.isPending} onClick={() => salvarTipo.mutate(editando)}>Salvar</Botao>
                      <Botao onClick={() => setEditando(null)}>Cancelar</Botao>
                    </div>
                  ) : t.codigo_sap ? <span className="font-mono">{t.codigo_sap}</span> : <span className="text-rose-700">sem código</span>}
                  {editando?.id === t.id && salvarTipo.error && <div className="mt-1"><ErroLinha mensagem={(salvarTipo.error as Error).message} /></div>}
                </td>
                <td className={`${td} w-24`}>
                  <div className="flex justify-end gap-1">
                    <IconeAcao icone="ri-edit-line" titulo="Editar código SAP" onClick={() => { salvarTipo.reset(); setEditando({ id: t.id, codigo: t.codigo_sap ?? "" }); }} />
                    <IconeAcao icone="ri-history-line" titulo="Histórico" onClick={() => historico.abrir({ entidade: "tipo_pedido", id: t.id, titulo: t.descricao })} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Tabela>
      </div>

      <div className="space-y-3">
        <Cabecalho titulo="Retornos para conferir" descricao="Eventos do SAP que não puderam ser aplicados sozinhos. Confira no SAP e registre." />
        <Tabela colunas={5} vazia={painel.isLoading ? "Carregando..." : p?.retornos.length ? null : "Nada para conferir."}>
          <thead className="border-b border-border bg-muted/40"><tr><th className={th}>Quando</th><th className={th}>Arquivo</th><th className={th}>Pedido</th><th className={th}>Situação</th><th className={th} /></tr></thead>
          <tbody>
            {(p?.retornos ?? []).map((r) => (
              <tr key={r.id} className="border-b border-border last:border-0">
                <td className={`${td} whitespace-nowrap`}>{dataHoraBr(r.processado_em)}</td>
                <td className={`${td} font-mono text-xs`}>{r.arquivo}</td>
                <td className={td}>{r.numero_interno ? `#${r.numero_interno}` : r.referencia ?? "—"}</td>
                <td className={td}><span className="font-medium">{SITUACAO_RETORNO[r.situacao] ?? r.situacao}</span>{(r.mensagem || r.observacao) && <div className="text-xs text-muted-foreground">{r.mensagem ?? r.observacao}</div>}</td>
                <td className={`${td} whitespace-nowrap text-right`}>
                  <div className="flex justify-end gap-2">
                    {r.situacao === "CONFLITO" && (
                      <Botao disabled={conferir.isPending} onClick={() => { const obs = window.prompt("Conferido no SAP. Observação (opcional):"); if (obs != null) conferir.mutate({ id: r.id, aplicar: true, observacao: obs }); }}>Aplicar</Botao>
                    )}
                    <Botao disabled={conferir.isPending} onClick={() => { const obs = window.prompt("Observação da conferência (opcional):"); if (obs != null) conferir.mutate({ id: r.id, observacao: obs }); }}>Conferido</Botao>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Tabela>
      </div>
      {historico.modal}
    </div>
  );
}
