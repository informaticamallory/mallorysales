// Preços: tabelas de preço (com vigência), preço base e desconto máximo de cada produto.
// O vínculo comercial é a tabela do cliente (cadastro do cliente). Mudar um preço não altera
// pedidos já gravados: cada pedido guarda o próprio preço.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import type { ApiError } from "@/integrations/supabase/client";
import { adminApi, dataBr, type ItemPreco, type TabelaPreco } from "@/lib/admin";
import { fmtMoney } from "@/lib/format";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

type FormTabela = { id?: number; codigo: string; nome: string; vigencia_inicio: string; vigencia_fim: string; ativa: boolean; confirmar_inativacao?: boolean };
type FormItem = { produto_id: number | ""; descricao?: string; preco_base: string; desconto_max_pct: string; desconto_inicio: string; desconto_fim: string; ativo: boolean; novo: boolean };

// Situação do desconto hoje: sem desconto, sem datas (vale sempre), vigente, futuro ou vencido.
function situacaoDesconto(i: ItemPreco) {
  if (!(i.desconto_max_pct > 0)) return { texto: "Sem desconto", cor: "bg-slate-100 text-slate-600" };
  if (!i.desconto_inicio && !i.desconto_fim) return { texto: "Sem datas: sempre vale", cor: "bg-emerald-100 text-emerald-700" };
  if (i.desconto_vigente) return { texto: "Vigente", cor: "bg-emerald-100 text-emerald-700" };
  const hoje = new Date().toLocaleDateString("sv-SE");
  if (i.desconto_inicio && i.desconto_inicio > hoje) return { texto: "Ainda não começou", cor: "bg-sky-100 text-sky-700" };
  return { texto: "Vencido", cor: "bg-amber-100 text-amber-800" };
}

const num = (v: string) => Number(String(v).replace(",", "."));

export function AbaPrecos() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-tabelas"], queryFn: adminApi.tabelas });
  const [selecionada, setSelecionada] = useState<number | null>(null);
  const [formTabela, setFormTabela] = useState<FormTabela | null>(null);
  const historico = useHistorico();
  const tabelas = data?.tabelas ?? [];

  useEffect(() => {
    if (selecionada == null && tabelas.length) setSelecionada(tabelas[0].id);
  }, [tabelas, selecionada]);

  const salvarTabela = useMutation({
    mutationFn: (f: FormTabela) => adminApi.salvarTabela(f.id ?? null, {
      codigo: f.codigo, nome: f.nome, vigencia_inicio: f.vigencia_inicio || null, vigencia_fim: f.vigencia_fim || null, ativa: f.ativa,
      confirmar_inativacao: f.confirmar_inativacao,
    }),
    onSuccess: (r) => {
      toast.success("Tabela de preço salva.");
      qc.invalidateQueries({ queryKey: ["admin-tabelas"] });
      qc.invalidateQueries({ queryKey: ["admin-itens"] });
      setSelecionada(r.tabela.id);
      setFormTabela(null);
    },
  });
  const erroTabela = salvarTabela.error as ApiError | null;
  const exigeConfirmacao = Boolean(erroTabela?.dados?.exige_confirmacao);

  return (
    <div className="space-y-4">
      <Cabecalho titulo="Preços" descricao="Tabelas de preço, vigência, preço base e desconto máximo por produto. Cada cliente usa a tabela definida no cadastro dele."
        acao={<BotaoNovo onClick={() => { salvarTabela.reset(); setFormTabela({ codigo: "", nome: "", vigencia_inicio: "", vigencia_fim: "", ativa: true }); }}>Nova tabela</BotaoNovo>} />
      {error && <ErroLinha mensagem={(error as Error).message} />}
      {isLoading && <p className="text-sm text-muted-foreground">Carregando...</p>}
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <ul className="space-y-2">
          {tabelas.length === 0 && !isLoading && <li className="rounded-lg border border-dashed border-slate-200 p-4 text-sm text-muted-foreground">Nenhuma tabela cadastrada.</li>}
          {tabelas.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => setSelecionada(t.id)} aria-pressed={selecionada === t.id}
                className={`w-full rounded-lg border p-3 text-left text-sm ${selecionada === t.id ? "border-primary bg-primary-100/60" : "border-slate-200 bg-card hover:bg-slate-50"}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium">{t.nome}</span>
                  <Selo ativo={t.ativa} sim="Ativa" nao="Inativa" />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {[t.codigo ? `Cód. ${t.codigo}` : null, `${t.itens ?? 0} produto(s)`, `${t.clientes ?? 0} cliente(s)`].filter(Boolean).join(" · ")}
                </p>
                <p className="text-xs text-muted-foreground">Vigência: {t.vigencia_inicio ? dataBr(t.vigencia_inicio) : "sem início"} a {t.vigencia_fim ? dataBr(t.vigencia_fim) : "sem fim"}</p>
              </button>
            </li>
          ))}
        </ul>
        {selecionada != null && (
          <ItensDaTabela
            tabelaId={selecionada}
            onEditarTabela={(t) => { salvarTabela.reset(); setFormTabela({ id: t.id, codigo: t.codigo ?? "", nome: t.nome, vigencia_inicio: t.vigencia_inicio ?? "", vigencia_fim: t.vigencia_fim ?? "", ativa: t.ativa }); }}
            onHistoricoTabela={(t) => historico.abrir({ entidade: "tabela_preco", id: t.id, titulo: t.nome })}
            onHistoricoItem={(i) => historico.abrir({ entidade: "preco", id: i.id, titulo: i.produto_descricao })}
          />
        )}
      </div>

      {formTabela && (
        <Modal titulo={formTabela.id ? "Editar tabela de preço" : "Nova tabela de preço"} onClose={() => setFormTabela(null)}
          aviso={erroTabela && !exigeConfirmacao ? erroTabela.message : null}
          rodape={<>
            <Botao onClick={() => setFormTabela(null)}>Cancelar</Botao>
            {exigeConfirmacao
              ? <Botao perigo disabled={salvarTabela.isPending} onClick={() => salvarTabela.mutate({ ...formTabela, confirmar_inativacao: true })}>Inativar mesmo assim</Botao>
              : <Botao primario disabled={salvarTabela.isPending || !formTabela.nome.trim()} onClick={() => !salvarTabela.isPending && salvarTabela.mutate(formTabela)}>{salvarTabela.isPending ? "Salvando..." : "Salvar"}</Botao>}
          </>}>
          {exigeConfirmacao && <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">{erroTabela?.message}</p>}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2"><span className={rotulo}>Nome *</span>
              <input className={campo} maxLength={120} value={formTabela.nome} onChange={(e) => setFormTabela({ ...formTabela, nome: e.target.value })} /></label>
            <label className="block"><span className={rotulo}>Código de referência</span>
              <input className={campo} maxLength={40} value={formTabela.codigo} onChange={(e) => setFormTabela({ ...formTabela, codigo: e.target.value })} /></label>
            <span className="hidden sm:block" />
            <label className="block"><span className={rotulo}>Início da vigência</span>
              <input type="date" max="9999-12-31" className={campo} value={formTabela.vigencia_inicio} onChange={(e) => setFormTabela({ ...formTabela, vigencia_inicio: e.target.value })} /></label>
            <label className="block"><span className={rotulo}>Fim da vigência</span>
              <input type="date" max="9999-12-31" className={campo} value={formTabela.vigencia_fim} onChange={(e) => setFormTabela({ ...formTabela, vigencia_fim: e.target.value })} /></label>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" className="h-5 w-5 accent-primary" checked={formTabela.ativa} onChange={(e) => { salvarTabela.reset(); setFormTabela({ ...formTabela, ativa: e.target.checked }); }} />
              <span className="text-sm">Tabela ativa</span>
            </label>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              Hoje a Entrada de Pedidos usa a tabela do cliente enquanto ela estiver ativa; as datas de vigência são informativas. Aplicar a vigência
              automaticamente nos pedidos é uma decisão pendente.
            </p>
          </div>
        </Modal>
      )}
      {historico.modal}
    </div>
  );
}

function ItensDaTabela({ tabelaId, onEditarTabela, onHistoricoTabela, onHistoricoItem }: {
  tabelaId: number; onEditarTabela: (t: TabelaPreco) => void; onHistoricoTabela: (t: TabelaPreco) => void; onHistoricoItem: (i: ItemPreco) => void;
}) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-itens", tabelaId], queryFn: () => adminApi.itensTabela(tabelaId) });
  const [busca, setBusca] = useState("");
  const [form, setForm] = useState<FormItem | null>(null);
  const salvar = useMutation({
    mutationFn: (f: FormItem) => adminApi.salvarItem(tabelaId, {
      produto_id: f.produto_id, preco_base: num(f.preco_base), desconto_max_pct: num(f.desconto_max_pct || "0"), ativo: f.ativo,
      desconto_inicio: f.desconto_inicio || null, desconto_fim: f.desconto_fim || null,
    }),
    onSuccess: () => {
      toast.success("Preço salvo. Pedidos já gravados não mudam.");
      qc.invalidateQueries({ queryKey: ["admin-itens", tabelaId] });
      qc.invalidateQueries({ queryKey: ["admin-tabelas"] });
      qc.invalidateQueries({ queryKey: ["admin-produtos"] });
      setForm(null);
    },
  });
  const itens = (data?.itens ?? []).filter((i) => {
    const b = busca.trim().toLowerCase();
    return !b || `${i.produto_codigo} ${i.produto_descricao}`.toLowerCase().includes(b);
  });
  const t = data?.tabela;
  return (
    <section className="min-w-0 space-y-3">
      {t && (
        <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="font-medium">{t.nome}</p>
            <p className="text-xs text-muted-foreground">Vigência {t.vigencia_inicio ? dataBr(t.vigencia_inicio) : "sem início"} a {t.vigencia_fim ? dataBr(t.vigencia_fim) : "sem fim"} · {t.ativa ? "ativa" : "inativa"}</p>
          </div>
          <div className="flex gap-1.5">
            <IconeAcao icone="ri-history-line" titulo="Histórico da tabela" onClick={() => onHistoricoTabela(t)} />
            <IconeAcao icone="ri-edit-line" titulo="Editar tabela" onClick={() => onEditarTabela(t)} />
            <button type="button" onClick={() => { salvar.reset(); setForm({ produto_id: "", preco_base: "", desconto_max_pct: "0", desconto_inicio: "", desconto_fim: "", ativo: true, novo: true }); }}
              className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium hover:bg-slate-50">
              <i className="ri-add-line" /> Incluir produto
            </button>
          </div>
        </div>
      )}
      <Busca valor={busca} onChange={setBusca} placeholder="Buscar produto nesta tabela" />
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <Tabela colunas={8} vazia={isLoading ? "Carregando..." : itens.length === 0 ? "Nenhum produto nesta tabela." : null}>
        <thead className="bg-muted">
          <tr><th className={th}>Produto</th><th className={`${th} text-right`}>Preço base</th><th className={`${th} text-right`}>Desc. máx.</th>
            <th className={th}>Vigência do desconto</th>
            <th className={`${th} text-right`}>Preço mínimo</th><th className={th}>Situação</th><th className={`${th} text-right`}>Ações</th></tr>
        </thead>
        {itens.length > 0 && (
          <tbody>
            {itens.map((i) => (
              <tr key={i.id} className="border-t border-border hover:bg-muted/40">
                <td className={td}>
                  <div className="font-medium">{i.produto_descricao}</div>
                  <div className="text-xs text-muted-foreground">{i.produto_codigo}{i.unidade ? ` · ${i.unidade}` : ""}{i.produto_ativo ? "" : " · produto inativo"}</div>
                </td>
                <td className={`${td} text-right tabular-nums`}>{fmtMoney(i.preco_base)}</td>
                <td className={`${td} text-right tabular-nums`}>{i.desconto_max_pct.toLocaleString("pt-BR")}%</td>
                <td className={td}>
                  {(i.desconto_inicio || i.desconto_fim) && (
                    <div className="whitespace-nowrap tabular-nums">{i.desconto_inicio ? dataBr(i.desconto_inicio) : "sem início"} a {i.desconto_fim ? dataBr(i.desconto_fim) : "sem fim"}</div>
                  )}
                  {(() => { const s = situacaoDesconto(i); return <span className={`mt-0.5 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${s.cor}`}>{s.texto}</span>; })()}
                </td>
                <td className={`${td} text-right tabular-nums text-muted-foreground`}>{fmtMoney(i.preco_minimo)}</td>
                <td className={td}><Selo ativo={i.ativo && i.produto_ativo} sim="À venda" nao="Fora de venda" /></td>
                <td className={td}>
                  <div className="flex justify-end gap-1.5">
                    <IconeAcao icone="ri-history-line" titulo="Histórico do preço" onClick={() => onHistoricoItem(i)} />
                    <IconeAcao icone="ri-edit-line" titulo="Editar preço" onClick={() => { salvar.reset(); setForm({ produto_id: i.produto_id, descricao: i.produto_descricao, preco_base: String(i.preco_base), desconto_max_pct: String(i.desconto_max_pct), desconto_inicio: i.desconto_inicio ?? "", desconto_fim: i.desconto_fim ?? "", ativo: i.ativo, novo: false }); }} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        )}
      </Tabela>
      {form && (
        <ItemModal form={form} setForm={setForm} existentes={new Set((data?.itens ?? []).map((i) => i.produto_id))}
          salvando={salvar.isPending} erro={salvar.error ? (salvar.error as Error).message : null} onSalvar={() => !salvar.isPending && salvar.mutate(form)} />
      )}
    </section>
  );
}

function ItemModal({ form, setForm, existentes, salvando, erro, onSalvar }: {
  form: FormItem; setForm: (f: FormItem | null) => void; existentes: Set<number>; salvando: boolean; erro: string | null; onSalvar: () => void;
}) {
  const set = (p: Partial<FormItem>) => setForm({ ...form, ...p });
  const { data } = useQuery({ queryKey: ["admin-produtos", { situacao: "ATIVO" }], queryFn: () => adminApi.produtos({ situacao: "ATIVO" }), enabled: form.novo });
  const disponiveis = useMemo(() => (data?.produtos ?? []).filter((p) => !existentes.has(p.id)), [data, existentes]);
  const preco = num(form.preco_base);
  const desc = num(form.desconto_max_pct || "0");
  const faltando = form.produto_id === "" ? "Escolha o produto." : !(preco > 0) ? "Informe um preço maior que zero." : !(desc >= 0 && desc <= 100) ? "Desconto máximo entre 0 e 100%."
    : form.desconto_inicio && form.desconto_fim && form.desconto_fim < form.desconto_inicio ? "O fim do desconto não pode ser antes do início." : null;
  return (
    <Modal titulo={form.novo ? "Incluir produto na tabela" : "Editar preço"} subtitulo={form.descricao} onClose={() => setForm(null)} aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      {form.novo && (
        <label className="block"><span className={rotulo}>Produto *</span>
          <select className={campo} value={form.produto_id} onChange={(e) => set({ produto_id: e.target.value ? Number(e.target.value) : "" })}>
            <option value="">Selecione...</option>
            {disponiveis.map((p) => <option key={p.id} value={p.id}>{p.codigo} — {p.descricao}</option>)}
          </select></label>
      )}
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={rotulo}>Preço base (R$) *</span>
          <input className={campo} inputMode="decimal" value={form.preco_base} onChange={(e) => set({ preco_base: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Desconto máximo (%)</span>
          <input className={campo} inputMode="decimal" value={form.desconto_max_pct} onChange={(e) => set({ desconto_max_pct: e.target.value })} /></label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={rotulo}>Desconto vale de</span>
          <input type="date" max="9999-12-31" className={campo} value={form.desconto_inicio} onChange={(e) => set({ desconto_inicio: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>até</span>
          <input type="date" max="9999-12-31" className={campo} value={form.desconto_fim} onChange={(e) => set({ desconto_fim: e.target.value })} /></label>
      </div>
      <p className="text-xs text-muted-foreground">
        Sem datas, o desconto vale sempre. Fora das datas, o desconto máximo vale 0%: qualquer desconto no pedido vai para aprovação do gerente.
      </p>
      {preco > 0 && desc >= 0 && desc <= 100 && <p className="text-xs text-muted-foreground">Preço mínimo dentro da vigência: {fmtMoney(Math.round(preco * (1 - desc / 100) * 100) / 100)}</p>}
      <label className="flex items-center gap-2">
        <input type="checkbox" className="h-5 w-5 accent-primary" checked={form.ativo} onChange={(e) => set({ ativo: e.target.checked })} />
        <span className="text-sm">À venda nesta tabela</span>
      </label>
      {faltando && <p className="text-xs text-muted-foreground">{faltando}</p>}
    </Modal>
  );
}
