// Preços: tabelas de preço, preço de cada produto com vigência (migração 020) e desconto máximo.
// Como no SAP (ZBTA, chave País/RegiãoCent/Cliente/Material): A925 = tabela do cliente, A924 = hierarquia (PL, GS, numérica).
// O preço do cliente é procurado nas tabelas dele em ordem (A925 → PL → GS → demais), pela data de faturamento do pedido.
// Mudar um preço não altera pedidos já gravados: cada pedido guarda o próprio preço.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import type { ApiError } from "@/integrations/supabase/client";
import { adminApi, dataBr, SITUACAO_VIGENCIA, type ItemPreco, type PrecoVigencia, type TabelaPreco } from "@/lib/admin";
import { fmtMoney, hojeLocal } from "@/lib/format";
import { ImportarPlanilha } from "./importar-representantes";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

type FormTabela = { id?: number; codigo: string; tipo_sap: string; nome: string; vigencia_inicio: string; vigencia_fim: string; ativa: boolean; confirmar_inativacao?: boolean };
type FormItem = {
  produto_id: number | ""; descricao?: string; preco_base: string; desconto_max_pct: string; desconto_inicio: string; desconto_fim: string; ativo: boolean; novo: boolean;
  // preço com vigência: com "vale de", o preço entra como nova vigência. precoGravado/precoInicial: para não mexer no preço sem vigência por engano.
  preco_inicio: string; preco_fim: string; comVigencia: boolean; precoGravado?: number; precoInicial?: string;
};

const TIPO_TABELA: Record<string, string> = { A924: "Hierarquia (A924)", A925: "Cliente (A925)" };
const precoDoItem = (i: ItemPreco) => (i.precos?.length ? i.preco_vigente ?? null : i.preco_base);
const periodo = (v: { vigencia_inicio: string; vigencia_fim: string | null }) => `${dataBr(v.vigencia_inicio)} a ${v.vigencia_fim ? dataBr(v.vigencia_fim) : "sem fim"}`;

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
  const [importando, setImportando] = useState<"precos" | "clientes" | null>(null);
  const [consultando, setConsultando] = useState(false);
  const [buscaTabela, setBuscaTabela] = useState("");
  const historico = useHistorico();
  const todas = data?.tabelas ?? [];
  const tabelas = todas.filter((t) => { const b = buscaTabela.trim().toLowerCase(); return !b || `${t.nome} ${t.codigo ?? ""}`.toLowerCase().includes(b); });

  useEffect(() => {
    if (selecionada == null && tabelas.length) setSelecionada(tabelas[0].id);
  }, [tabelas, selecionada]);

  const salvarTabela = useMutation({
    mutationFn: (f: FormTabela) => adminApi.salvarTabela(f.id ?? null, {
      codigo: f.codigo, tipo_sap: f.tipo_sap || null, nome: f.nome, vigencia_inicio: f.vigencia_inicio || null, vigencia_fim: f.vigencia_fim || null, ativa: f.ativa,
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
      <Cabecalho titulo="Preços"
        acao={<div className="flex flex-wrap items-center gap-2 lg:flex-nowrap [&>button]:whitespace-nowrap">
          <button type="button" onClick={() => setConsultando(true)} className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium hover:bg-slate-50">
            <i className="ri-search-line" /> Consultar preço</button>
          <button type="button" onClick={() => setImportando("precos")} className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium hover:bg-slate-50">
            <i className="ri-file-excel-2-line" /> Importar preços</button>
          <button type="button" onClick={() => setImportando("clientes")} className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium hover:bg-slate-50">
            <i className="ri-file-excel-2-line" /> Importar cliente × tabelas</button>
          <BotaoNovo onClick={() => { salvarTabela.reset(); setFormTabela({ codigo: "", tipo_sap: "", nome: "", vigencia_inicio: "", vigencia_fim: "", ativa: true }); }}>Nova tabela</BotaoNovo>
        </div>} />
      {error && <ErroLinha mensagem={(error as Error).message} />}
      {isLoading && <p className="text-sm text-muted-foreground">Carregando...</p>}
      <div className="grid gap-4 lg:grid-cols-[18rem_1fr]">
        <ul className="space-y-2 lg:max-h-[75vh] lg:overflow-y-auto lg:pr-1">
          {todas.length > 8 && <li><Busca valor={buscaTabela} onChange={setBuscaTabela} placeholder={`Buscar entre ${todas.length} tabelas`} /></li>}
          {tabelas.length === 0 && !isLoading && <li className="rounded-lg border border-dashed border-slate-200 p-4 text-sm text-muted-foreground">{todas.length ? "Nenhuma tabela encontrada." : "Nenhuma tabela cadastrada."}</li>}
          {tabelas.map((t) => (
            <li key={t.id}>
              <button type="button" onClick={() => setSelecionada(t.id)} aria-pressed={selecionada === t.id}
                className={`w-full rounded-lg border p-3 text-left text-sm ${selecionada === t.id ? "border-primary bg-primary-100/60" : "border-slate-200 bg-card hover:bg-slate-50"}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-medium">{t.nome}</span>
                  <Selo ativo={t.ativa} sim="Ativa" nao="Inativa" />
                </div>
                <p className="mt-1 text-xs text-muted-foreground">
                  {[t.tipo_sap ? TIPO_TABELA[t.tipo_sap] : null, t.codigo ? `Cód. ${t.codigo}` : null, `${t.itens ?? 0} produto(s)`, `${t.clientes ?? 0} cliente(s)`].filter(Boolean).join(" · ")}
                </p>
                <p className="text-xs text-muted-foreground">Vigência: {t.vigencia_inicio ? dataBr(t.vigencia_inicio) : "sem início"} a {t.vigencia_fim ? dataBr(t.vigencia_fim) : "sem fim"}</p>
              </button>
            </li>
          ))}
        </ul>
        {selecionada != null && (
          <ItensDaTabela
            tabelaId={selecionada}
            onEditarTabela={(t) => { salvarTabela.reset(); setFormTabela({ id: t.id, codigo: t.codigo ?? "", tipo_sap: t.tipo_sap ?? "", nome: t.nome, vigencia_inicio: t.vigencia_inicio ?? "", vigencia_fim: t.vigencia_fim ?? "", ativa: t.ativa }); }}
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
            <label className="block"><span className={rotulo}>Tipo (SAP)</span>
              <select className={campo} value={formTabela.tipo_sap} onChange={(e) => setFormTabela({ ...formTabela, tipo_sap: e.target.value })}>
                <option value="">Sem tipo</option><option value="A925">Cliente (A925)</option><option value="A924">Hierarquia (A924)</option>
              </select></label>
            <label className="block"><span className={rotulo}>Início da vigência</span>
              <input type="date" max="9999-12-31" className={campo} value={formTabela.vigencia_inicio} onChange={(e) => setFormTabela({ ...formTabela, vigencia_inicio: e.target.value })} /></label>
            <label className="block"><span className={rotulo}>Fim da vigência</span>
              <input type="date" max="9999-12-31" className={campo} value={formTabela.vigencia_fim} onChange={(e) => setFormTabela({ ...formTabela, vigencia_fim: e.target.value })} /></label>
            <label className="flex items-center gap-2 sm:col-span-2">
              <input type="checkbox" className="h-5 w-5 accent-primary" checked={formTabela.ativa} onChange={(e) => { salvarTabela.reset(); setFormTabela({ ...formTabela, ativa: e.target.checked }); }} />
              <span className="text-sm">Tabela ativa</span>
            </label>
            <p className="text-xs text-muted-foreground sm:col-span-2">
              O código de referência é a chave do SAP: o código do cliente (A925) ou o nó da hierarquia (A924). As datas da tabela são informativas:
              no pedido vale a vigência do preço de cada produto, pela data de faturamento.
            </p>
          </div>
        </Modal>
      )}
      {importando === "precos" && (
        <ImportarPlanilha titulo="Importar preços (SAP ZBTA)" subtitulo="Exportação do portal: tabela A924/A925, cliente, material, válido de/até, montante" onClose={() => setImportando(null)}
          importar={adminApi.importarPrecos} invalidar={["admin-tabelas", "admin-itens"]} rotuloNome="Material"
          coluna={{ titulo: "Tabela · preço · vigência", valor: (l) => <><div className="font-medium">{l.tabela ?? "—"}</div><div>{l.preco != null ? fmtMoney(l.preco) : "—"}</div><div className="text-muted-foreground">{l.vigencia ?? ""}</div></> }}
          ajuda={<>
            <p><b>Colunas usadas:</b> tabela (A924 = hierarquia, A925 = cliente), cliente (a chave: PL-…, GS-…, código), material, valido_de, valido_ate, montante. País BR e região CE.</p>
            <p className="mt-1">Cada chave vira uma tabela (código de referência = chave); chave nova cria a tabela. Cada linha é o preço do material com vigência.
              Preço que começa depois encerra o anterior no dia anterior, como no SAP; preço já em vigor não muda de valor. Material que não está em Produtos dá erro.
              O desconto máximo não vem da planilha: produto novo na tabela entra com 0%.</p>
          </>} />
      )}
      {importando === "clientes" && (
        <ImportarPlanilha titulo="Importar cliente × tabelas" subtitulo="Planilha COD CLIENTE e TABELA (ex.: A9250001088276, A924PL-MPLACE)" onClose={() => setImportando(null)}
          importar={adminApi.importarClienteTabelas} invalidar={["admin-tabelas"]} rotuloNome="Cliente"
          coluna={{ titulo: "Ordem de busca", valor: (l) => <span className="whitespace-normal">{l.tabela ?? "—"}</span> }}
          ajuda={<>
            <p><b>Colunas:</b> COD CLIENTE e TABELA (A925 + código do cliente ou A924 + hierarquia). Uma linha por tabela do cliente.</p>
            <p className="mt-1">A ordem de busca fica: A925 (cliente) → hierarquia PL → hierarquia GS → demais. A primeira vira a tabela do cadastro do cliente.
              Uma tabela que ainda não existe é criada sem preços.</p>
          </>} />
      )}
      {consultando && <ConsultaPreco onClose={() => setConsultando(false)} />}
      {historico.modal}
    </div>
  );
}

function ConsultaPreco({ onClose }: { onClose: () => void }) {
  const [f, setF] = useState({ cliente: "", produto: "", data: hojeLocal() });
  const consulta = useMutation({ mutationFn: () => adminApi.consultaPreco({ cliente: f.cliente.trim(), produto: f.produto.trim(), data: f.data }) });
  const r = consulta.data;
  return (
    <Modal titulo="Consultar preço" subtitulo="A busca do pedido, tabela por tabela" onClose={onClose} aviso={consulta.error ? (consulta.error as Error).message : null}
      rodape={<><Botao onClick={onClose}>Fechar</Botao>
        <Botao primario disabled={consulta.isPending || !f.cliente.trim() || !f.produto.trim() || !f.data} onClick={() => consulta.mutate()}>{consulta.isPending ? "Consultando..." : "Consultar"}</Botao></>}>
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block"><span className={rotulo}>Cliente (cód. SAP) *</span>
          <input className={campo} value={f.cliente} onChange={(e) => setF({ ...f, cliente: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Produto (cód. SAP) *</span>
          <input className={campo} value={f.produto} onChange={(e) => setF({ ...f, produto: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Data de faturamento *</span>
          <input type="date" max="9999-12-31" className={campo} value={f.data} onChange={(e) => setF({ ...f, data: e.target.value })} /></label>
      </div>
      {r && (
        <div className="space-y-2">
          <p className="text-sm"><b>{r.cliente.codigo}</b> {r.cliente.razao_social} · <b>{r.produto.codigo}</b> {r.produto.descricao} · {dataBr(r.data)}</p>
          {r.passos.length === 0 ? <p className="text-sm text-muted-foreground">O cliente não tem tabela de preço.</p> : (
            <Tabela colunas={5} vazia={null}>
              <thead className="bg-muted"><tr><th className={th}>Ordem</th><th className={th}>Tabela</th><th className={`${th} text-right`}>Preço na data</th><th className={th}>Vigência</th><th className={th}>Resultado</th></tr></thead>
              <tbody>
                {r.passos.map((p) => (
                  <tr key={p.ordem} className={`border-t border-border ${p.usado ? "bg-emerald-50" : ""}`}>
                    <td className={td}>{p.ordem}</td>
                    <td className={td}><div className="font-medium">{p.tabela}</div><div className="text-xs text-muted-foreground">{p.tipo_sap ? TIPO_TABELA[p.tipo_sap] : "sem tipo"}</div></td>
                    <td className={`${td} text-right tabular-nums`}>{p.preco != null ? fmtMoney(p.preco) : "—"}</td>
                    <td className={`${td} text-xs`}>{p.periodo ?? "—"}</td>
                    <td className={`${td} text-xs`}>{p.usado ? <span className="font-medium text-emerald-700">✔ usa este</span> : p.motivo ?? "não usado (já achou antes)"}</td>
                  </tr>
                ))}
              </tbody>
            </Tabela>
          )}
          <p className="text-sm font-medium">{r.preco != null ? `Preço no pedido: ${fmtMoney(r.preco)}` : "Sem preço: o produto não aparece no pedido deste cliente nesta data."}</p>
        </div>
      )}
    </Modal>
  );
}

function PrecosDoItem({ item, tabelaId, onClose }: { item: ItemPreco; tabelaId: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [fins, setFins] = useState<Record<number, string>>({});
  const atualizar = () => { qc.invalidateQueries({ queryKey: ["admin-itens", tabelaId] }); };
  const salvarFim = useMutation({
    mutationFn: (v: PrecoVigencia) => adminApi.alterarPrecoVigencia(v.id, { vigencia_fim: fins[v.id] || null }),
    onSuccess: () => { toast.success("Vigência do preço salva."); atualizar(); onClose(); },
  });
  const excluir = useMutation({
    mutationFn: (v: PrecoVigencia) => adminApi.excluirPrecoVigencia(v.id),
    onSuccess: () => { toast.success("Preço futuro excluído."); atualizar(); onClose(); },
  });
  const erro = (salvarFim.error ?? excluir.error) as Error | null;
  return (
    <Modal titulo="Preços do produto" subtitulo={`${item.produto_codigo ?? ""} ${item.produto_descricao}`} onClose={onClose} aviso={erro?.message ?? null}
      rodape={<Botao onClick={onClose}>Fechar</Botao>}>
      <p className="text-xs text-muted-foreground">Preço já em vigor não muda de valor: para trocar, inclua um novo preço com "vale de" (o anterior é encerrado no dia anterior). Aqui você encerra um preço ou exclui um preço futuro.</p>
      <Tabela colunas={5} vazia={(item.precos ?? []).length ? null : "Sem preço com vigência: vale o preço base."}>
        <thead className="bg-muted"><tr><th className={`${th} text-right`}>Preço</th><th className={th}>Vigência</th><th className={th}>Situação</th><th className={th}>Encerrar em</th><th className={`${th} text-right`}>Ações</th></tr></thead>
        {(item.precos ?? []).length > 0 && (
          <tbody>
            {(item.precos ?? []).map((v) => (
              <tr key={v.id} className="border-t border-border">
                <td className={`${td} text-right font-medium tabular-nums`}>{fmtMoney(v.preco)}</td>
                <td className={`${td} whitespace-nowrap text-xs`}>{periodo(v)}{v.observacao && <div className="text-muted-foreground">{v.observacao}</div>}</td>
                <td className={td}><span className={`rounded-full px-2 py-0.5 text-xs ${SITUACAO_VIGENCIA[v.situacao].cor}`}>{SITUACAO_VIGENCIA[v.situacao].label}</span></td>
                <td className={td}>
                  {v.situacao !== "ENCERRADA" && (
                    <input type="date" max="9999-12-31" min={v.vigencia_inicio} className={`${campo} min-w-[9rem]`} value={fins[v.id] ?? v.vigencia_fim ?? ""}
                      onChange={(e) => setFins({ ...fins, [v.id]: e.target.value })} />
                  )}
                </td>
                <td className={td}>
                  <div className="flex justify-end gap-1.5">
                    {fins[v.id] !== undefined && fins[v.id] !== (v.vigencia_fim ?? "") && (
                      <IconeAcao icone="ri-check-line" titulo="Salvar o fim" onClick={() => !salvarFim.isPending && salvarFim.mutate(v)} />
                    )}
                    {v.situacao === "FUTURA" && <IconeAcao icone="ri-delete-bin-line" titulo="Excluir preço futuro" onClick={() => !excluir.isPending && excluir.mutate(v)} />}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        )}
      </Tabela>
    </Modal>
  );
}

function ItensDaTabela({ tabelaId, onEditarTabela, onHistoricoTabela, onHistoricoItem }: {
  tabelaId: number; onEditarTabela: (t: TabelaPreco) => void; onHistoricoTabela: (t: TabelaPreco) => void; onHistoricoItem: (i: ItemPreco) => void;
}) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-itens", tabelaId], queryFn: () => adminApi.itensTabela(tabelaId) });
  const [busca, setBusca] = useState("");
  const [form, setForm] = useState<FormItem | null>(null);
  const [precosDe, setPrecosDe] = useState<ItemPreco | null>(null);
  const salvar = useMutation({
    mutationFn: (f: FormItem) => adminApi.salvarItem(tabelaId, {
      produto_id: f.produto_id,
      // Com vigências e sem "vale de": o preço só muda se foi digitado outro (o servidor então pede a data).
      preco_base: f.comVigencia && !f.preco_inicio && f.preco_base === f.precoInicial && f.precoGravado != null ? f.precoGravado : num(f.preco_base),
      desconto_max_pct: num(f.desconto_max_pct || "0"), ativo: f.ativo,
      desconto_inicio: f.desconto_inicio || null, desconto_fim: f.desconto_fim || null,
      preco_inicio: f.preco_inicio || null, preco_fim: f.preco_fim || null,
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
            <button type="button" onClick={() => { salvar.reset(); setForm({ produto_id: "", preco_base: "", desconto_max_pct: "0", desconto_inicio: "", desconto_fim: "", ativo: true, novo: true, preco_inicio: hojeLocal(), preco_fim: t.vigencia_fim ?? "", comVigencia: false }); }}
              className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium hover:bg-slate-50">
              <i className="ri-add-line" /> Incluir produto
            </button>
          </div>
        </div>
      )}
      <Busca valor={busca} onChange={setBusca} placeholder="Buscar produto nesta tabela" />
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <Tabela colunas={9} vazia={isLoading ? "Carregando..." : itens.length === 0 ? "Nenhum produto nesta tabela." : null}>
        <thead className="bg-muted">
          <tr><th className={th}>Produto</th><th className={`${th} text-right`}>Preço vigente</th><th className={th}>Vigência do preço</th><th className={`${th} text-right`}>Desc. máx.</th>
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
                <td className={`${td} text-right tabular-nums`}>{precoDoItem(i) != null ? fmtMoney(precoDoItem(i)!) : <span className="text-amber-700">sem preço hoje</span>}</td>
                <td className={`${td} text-xs`}>
                  {(() => {
                    const ps = i.precos ?? [];
                    if (!ps.length) return <span className="text-muted-foreground">sem vigência (vale sempre)</span>;
                    const vig = ps.find((v) => v.situacao === "VIGENTE");
                    const futuras = ps.filter((v) => v.situacao === "FUTURA").length;
                    return <>
                      <div className="whitespace-nowrap tabular-nums">{vig ? periodo(vig) : "—"}</div>
                      <button type="button" onClick={() => setPrecosDe(i)} className="text-primary hover:underline">
                        {ps.length} preço(s){futuras ? ` · ${futuras} futuro(s)` : ""}</button>
                    </>;
                  })()}
                </td>
                <td className={`${td} text-right tabular-nums`}>{i.desconto_max_pct.toLocaleString("pt-BR")}%</td>
                <td className={td}>
                  {(i.desconto_inicio || i.desconto_fim) && (
                    <div className="whitespace-nowrap tabular-nums">{i.desconto_inicio ? dataBr(i.desconto_inicio) : "sem início"} a {i.desconto_fim ? dataBr(i.desconto_fim) : "sem fim"}</div>
                  )}
                  {(() => { const s = situacaoDesconto(i); return <span className={`mt-0.5 inline-block whitespace-nowrap rounded-full px-2 py-0.5 text-xs ${s.cor}`}>{s.texto}</span>; })()}
                </td>
                <td className={`${td} text-right tabular-nums text-muted-foreground`}>{precoDoItem(i) != null ? fmtMoney(Math.round(precoDoItem(i)! * (1 - (i.desconto_vigente ? i.desconto_max_pct : 0) / 100) * 100) / 100) : "—"}</td>
                <td className={td}><Selo ativo={i.ativo && i.produto_ativo} sim="À venda" nao="Fora de venda" /></td>
                <td className={td}>
                  <div className="flex justify-end gap-1.5">
                    <IconeAcao icone="ri-history-line" titulo="Histórico do preço" onClick={() => onHistoricoItem(i)} />
                    {(i.precos ?? []).length > 0 && <IconeAcao icone="ri-price-tag-3-line" titulo="Preços com vigência" onClick={() => setPrecosDe(i)} />}
                    <IconeAcao icone="ri-edit-line" titulo="Editar preço" onClick={() => {
                      salvar.reset();
                      const inicial = String(precoDoItem(i) ?? i.preco_base);
                      setForm({ produto_id: i.produto_id, descricao: i.produto_descricao, preco_base: inicial, desconto_max_pct: String(i.desconto_max_pct), desconto_inicio: i.desconto_inicio ?? "", desconto_fim: i.desconto_fim ?? "", ativo: i.ativo, novo: false,
                        preco_inicio: "", preco_fim: "", comVigencia: (i.precos ?? []).length > 0, precoGravado: i.preco_base, precoInicial: inicial });
                    }} />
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
      {precosDe && <PrecosDoItem item={(data?.itens ?? []).find((x) => x.id === precosDe.id) ?? precosDe} tabelaId={tabelaId} onClose={() => setPrecosDe(null)} />}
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
    : form.desconto_inicio && form.desconto_fim && form.desconto_fim < form.desconto_inicio ? "O fim do desconto não pode ser antes do início."
    : form.preco_fim && !form.preco_inicio ? "Informe a partir de quando o preço vale."
    : form.preco_inicio && form.preco_fim && form.preco_fim < form.preco_inicio ? "O fim do preço não pode ser antes do início."
    : form.comVigencia && !form.preco_inicio && form.preco_base !== form.precoInicial ? "Preço com vigência: informe a partir de quando vale o novo preço." : null;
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
        <label className="block"><span className={rotulo}>{form.novo ? "Preço (R$) *" : "Preço (R$) *"}</span>
          <input className={campo} inputMode="decimal" value={form.preco_base} onChange={(e) => set({ preco_base: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Desconto máximo (%)</span>
          <input className={campo} inputMode="decimal" value={form.desconto_max_pct} onChange={(e) => set({ desconto_max_pct: e.target.value })} /></label>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className={rotulo}>Preço vale de</span>
          <input type="date" max="9999-12-31" className={campo} value={form.preco_inicio} onChange={(e) => set({ preco_inicio: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>até</span>
          <input type="date" max="9999-12-31" className={campo} value={form.preco_fim} min={form.preco_inicio || undefined} onChange={(e) => set({ preco_fim: e.target.value })} /></label>
      </div>
      <p className="text-xs text-muted-foreground">
        {form.preco_inicio
          ? "O preço entra como nova vigência; um preço sem fim que começou antes é encerrado no dia anterior. No pedido vale o preço da data de faturamento."
          : form.comVigencia ? "Sem data, só o desconto e a situação mudam. Para trocar o preço, informe a partir de quando vale." : "Sem datas, o preço vale sempre."}
      </p>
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
