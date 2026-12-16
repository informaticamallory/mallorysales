// Condições de pagamento (código SAP, descrição, prazo médio, ordem, situação) e validades do "repetir pedido".
// A descrição é o que o pedido grava: depois de usada em pedidos, não muda (inative e cadastre outra).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { apiFetch } from "@/integrations/supabase/client";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

type Condicao = { id: number; codigo_sap: string | null; descricao: string; prazo_medio_dias: number | null; ordem: number; ativa: boolean; pedidos: number };
type Form = { id?: number; codigo_sap: string; descricao: string; prazo_medio_dias: string; ordem: string; ativa: boolean; pedidos: number };
type ConfigRepetir = { repetir_validade_dias: number };

const json = (b: unknown) => JSON.stringify(b);
const api = {
  listar: () => apiFetch<{ condicoes: Condicao[] }>("/api/admin/condicoes-pagamento"),
  criar: (b: unknown) => apiFetch<Condicao>("/api/admin/condicoes-pagamento", { method: "POST", body: json(b) }),
  alterar: (id: number, b: unknown) => apiFetch<Condicao>(`/api/admin/condicoes-pagamento/${id}`, { method: "PATCH", body: json(b) }),
  config: () => apiFetch<{ config: ConfigRepetir }>("/api/admin/config-repetir"),
  salvarConfig: (b: ConfigRepetir) => apiFetch<{ config: ConfigRepetir }>("/api/admin/config-repetir", { method: "PUT", body: json(b) }),
};

// Mesmo cálculo do servidor: média dos números da descrição (30/60/90 → 60; sem número → 0).
export function prazoMedio(descricao: string) {
  const n = (descricao.match(/\d+/g) ?? []).map(Number).filter((x) => x <= 720);
  return n.length ? Math.round(n.reduce((s, x) => s + x, 0) / n.length) : 0;
}

export function AbaCondicoes() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-condicoes"], queryFn: api.listar });
  const [busca, setBusca] = useState("");
  const [form, setForm] = useState<Form | null>(null);
  const historico = useHistorico();
  const salvar = useMutation({
    mutationFn: (f: Form) => {
      const corpo = { codigo_sap: f.codigo_sap, descricao: f.descricao, prazo_medio_dias: f.prazo_medio_dias === "" ? null : f.prazo_medio_dias, ordem: f.ordem, ativa: f.ativa };
      return f.id ? api.alterar(f.id, corpo) : api.criar(corpo);
    },
    onSuccess: () => { toast.success("Condição de pagamento salva."); qc.invalidateQueries({ queryKey: ["admin-condicoes"] }); setForm(null); },
  });
  const termo = busca.trim().toUpperCase();
  const lista = (data?.condicoes ?? []).filter((c) => !termo || c.descricao.includes(termo) || (c.codigo_sap ?? "").toUpperCase().includes(termo));

  return (
    <div className="space-y-6">
      <ValidadesRepetir />
      <div className="space-y-4">
        <Cabecalho titulo="Condições de pagamento" descricao="Aparecem na Entrada de Pedidos (só as ativas), com o prazo médio ao lado."
          acao={<BotaoNovo onClick={() => { salvar.reset(); setForm({ codigo_sap: "", descricao: "", prazo_medio_dias: "", ordem: "500", ativa: true, pedidos: 0 }); }}>Nova condição</BotaoNovo>} />
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar por descrição ou código SAP" />
        {error && <ErroLinha mensagem={(error as Error).message} />}
        <Tabela colunas={6} vazia={isLoading ? "Carregando..." : lista.length ? null : "Nenhuma condição encontrada."}>
          <thead className="border-b border-border bg-muted/40">
            <tr><th className={th}>Cód. SAP</th><th className={th}>Descrição</th><th className={`${th} text-right`}>Prazo médio</th><th className={`${th} text-right`}>Ordem</th><th className={th}>Situação</th><th className={th} /></tr>
          </thead>
          <tbody>
            {lista.map((c) => (
              <tr key={c.id} className="border-b border-border last:border-0">
                <td className={td}>{c.codigo_sap ?? <span className="text-muted-foreground">—</span>}</td>
                <td className={td}><span className="font-medium">{c.descricao}</span>{c.pedidos > 0 && <div className="text-xs text-muted-foreground">{c.pedidos} pedido(s)</div>}</td>
                <td className={`${td} text-right tabular-nums`}>{c.prazo_medio_dias == null ? "—" : `${c.prazo_medio_dias} dias`}</td>
                <td className={`${td} text-right tabular-nums`}>{c.ordem}</td>
                <td className={td}><Selo ativo={c.ativa} sim="Ativa" nao="Inativa" /></td>
                <td className={`${td} w-24`}>
                  <div className="flex justify-end gap-1">
                    <IconeAcao icone="ri-edit-line" titulo="Editar" onClick={() => { salvar.reset(); setForm({ id: c.id, codigo_sap: c.codigo_sap ?? "", descricao: c.descricao, prazo_medio_dias: c.prazo_medio_dias == null ? "" : String(c.prazo_medio_dias), ordem: String(c.ordem), ativa: c.ativa, pedidos: c.pedidos }); }} />
                    <IconeAcao icone="ri-history-line" titulo="Histórico" onClick={() => historico.abrir({ entidade: "condicao_pagamento", id: c.id, titulo: c.descricao })} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </Tabela>
      </div>
      {form && (
        <Modal titulo={form.id ? "Editar condição de pagamento" : "Nova condição de pagamento"} onClose={() => setForm(null)}
          rodape={<><Botao onClick={() => setForm(null)}>Cancelar</Botao><Botao primario disabled={salvar.isPending} onClick={() => !salvar.isPending && salvar.mutate(form)}>{salvar.isPending ? "Salvando..." : "Salvar"}</Botao></>}>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2"><span className={rotulo}>Descrição *</span>
              <input className={campo} value={form.descricao} maxLength={80} disabled={form.pedidos > 0}
                onChange={(e) => setForm({ ...form, descricao: e.target.value.toUpperCase() })} placeholder="Ex.: 30/60/90 DIAS" />
              {form.pedidos > 0 && <span className="mt-1 block text-xs text-muted-foreground">Usada em {form.pedidos} pedido(s): a descrição não muda. Para trocar, inative esta e cadastre outra.</span>}
            </label>
            <label className="block"><span className={rotulo}>Código SAP</span>
              <input className={campo} value={form.codigo_sap} maxLength={40} onChange={(e) => setForm({ ...form, codigo_sap: e.target.value })} /></label>
            <label className="block"><span className={rotulo}>Prazo médio (dias)</span>
              <input className={campo} inputMode="numeric" value={form.prazo_medio_dias} placeholder={`Calculado: ${prazoMedio(form.descricao)}`}
                onChange={(e) => setForm({ ...form, prazo_medio_dias: e.target.value.replace(/\D/g, "") })} />
              <span className="mt-1 block text-xs text-muted-foreground">Vazio: média dos números da descrição ({prazoMedio(form.descricao)} dias).</span></label>
            <label className="block"><span className={rotulo}>Ordem na lista</span>
              <input className={campo} inputMode="numeric" value={form.ordem} onChange={(e) => setForm({ ...form, ordem: e.target.value.replace(/\D/g, "") })} /></label>
            <label className="flex items-center gap-2 self-end pb-2 text-sm">
              <input type="checkbox" checked={form.ativa} onChange={(e) => setForm({ ...form, ativa: e.target.checked })} className="h-4 w-4 accent-[hsl(var(--primary))]" /> Ativa
            </label>
          </div>
          {salvar.error && <div className="mt-3"><ErroLinha mensagem={(salvar.error as Error).message} /></div>}
        </Modal>
      )}
      {historico.modal}
    </div>
  );
}

function ValidadesRepetir() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["admin-config-repetir"], queryFn: api.config });
  const [dias, setDias] = useState<string | null>(null);
  useEffect(() => { if (data) setDias(String(data.config.repetir_validade_dias)); }, [data]);
  const salvar = useMutation({
    mutationFn: () => api.salvarConfig({ repetir_validade_dias: Number(dias) }),
    onSuccess: () => { toast.success("Validade salva."); qc.invalidateQueries({ queryKey: ["admin-config-repetir"] }); },
  });
  const mudou = data && dias != null && Number(dias) !== data.config.repetir_validade_dias;
  return (
    <div className="rounded-2xl border border-border bg-card p-4 shadow-sm">
      <h2 className="text-lg font-semibold">Repetir pedido</h2>
      <p className="text-sm text-muted-foreground">
        Vale para preço, desconto e condição de pagamento do pedido de origem, contando da data dele. O preço vem sempre da tabela atual, com o
        mesmo % de desconto; se o desconto não estiver vigente em Preços, o pedido vai para aprovação do gerente.
      </p>
      <div className="mt-3 flex flex-wrap items-end justify-between gap-3">
        <label className="block"><span className={rotulo}>Repetir pedido vale por</span>
          <div className="flex items-center gap-2">
            <input className={`${campo.replace("w-full ", "")} w-24 text-right tabular-nums`} inputMode="numeric" value={dias ?? ""} disabled={dias == null}
              onChange={(e) => setDias(e.target.value.replace(/\D/g, ""))} />
            <span className="text-sm text-muted-foreground">dias</span>
          </div>
          <span className="mt-1 block text-xs text-muted-foreground">Depois disso o botão Repetir não funciona: lança-se um pedido novo.</span>
        </label>
        <Botao primario disabled={!mudou || salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending ? "Salvando..." : "Salvar"}</Botao>
      </div>
      {salvar.error && <div className="mt-3"><ErroLinha mensagem={(salvar.error as Error).message} /></div>}
    </div>
  );
}
