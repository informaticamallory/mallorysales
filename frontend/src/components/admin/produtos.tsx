// Produtos (+ NCM): código, descrição, unidade, grupo, situação e vínculo com o NCM.
// Produto não é excluído: fica inativo, para preservar os pedidos e o histórico.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, fmtNcm, type Produto } from "@/lib/admin";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

type Form = { id?: number; codigo: string; descricao: string; unidade: string; categoria: string; ncm_codigo: string; ativo: boolean };

const vazio: Form = { codigo: "", descricao: "", unidade: "UN", categoria: "", ncm_codigo: "", ativo: true };

function useBuscaAtrasada(valor: string) {
  const [v, setV] = useState(valor);
  useEffect(() => {
    const t = setTimeout(() => setV(valor.trim()), 300);
    return () => clearTimeout(t);
  }, [valor]);
  return v;
}

export function AbaProdutos() {
  const qc = useQueryClient();
  const [busca, setBusca] = useState("");
  const buscaAtiva = useBuscaAtrasada(busca);
  const [situacao, setSituacao] = useState("ATIVO");
  const [semNcm, setSemNcm] = useState(false);
  const filtros = { busca: buscaAtiva, situacao, sem_ncm: semNcm ? "1" : undefined };
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-produtos", filtros], queryFn: () => adminApi.produtos(filtros) });
  const [form, setForm] = useState<Form | null>(null);
  const historico = useHistorico();

  const salvar = useMutation({
    mutationFn: (f: Form) => adminApi.salvarProduto(f.id ?? null, {
      codigo: f.codigo, descricao: f.descricao, unidade: f.unidade, categoria: f.categoria, ncm_codigo: f.ncm_codigo, ativo: f.ativo,
    }),
    onSuccess: () => {
      toast.success("Produto salvo.");
      qc.invalidateQueries({ queryKey: ["admin-produtos"] });
      qc.invalidateQueries({ queryKey: ["admin-ncm"] });
      setForm(null);
    },
  });
  const abrir = (f: Form) => { salvar.reset(); setForm(f); };
  const produtos = data?.produtos ?? [];

  return (
    <div className="space-y-4">
      <Cabecalho titulo="Produtos (+ NCM)" descricao="Cadastro usado na Entrada de Pedidos. O preço de cada produto fica na aba Preços."
        acao={<BotaoNovo onClick={() => abrir(vazio)}>Novo produto</BotaoNovo>} />
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
        <Busca valor={busca} onChange={setBusca} placeholder="Buscar por código, descrição ou NCM" />
        <select value={situacao} onChange={(e) => setSituacao(e.target.value)} className={`${campo} sm:w-40`} aria-label="Situação">
          <option value="">Todos</option><option value="ATIVO">Ativos</option><option value="INATIVO">Inativos</option>
        </select>
        <label className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground">
          <input type="checkbox" className="h-4 w-4" checked={semNcm} onChange={(e) => setSemNcm(e.target.checked)} /> Só sem NCM
        </label>
      </div>
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <Tabela colunas={7} vazia={isLoading ? "Carregando..." : produtos.length === 0 ? "Nenhum produto neste filtro." : null}>
        <thead className="bg-muted">
          <tr><th className={th}>Código</th><th className={th}>Descrição</th><th className={th}>Grupo</th><th className={th}>NCM</th>
            <th className={th}>Em tabelas</th><th className={th}>Situação</th><th className={`${th} text-right`}>Ações</th></tr>
        </thead>
        {produtos.length > 0 && (
          <tbody>
            {produtos.map((p: Produto) => (
              <tr key={p.id} className="border-t border-border hover:bg-muted/40">
                <td className={`${td} whitespace-nowrap font-mono text-xs`}>{p.codigo ?? "—"}</td>
                <td className={td}><div className="font-medium">{p.descricao}</div><div className="text-xs text-muted-foreground">{p.unidade ?? ""}</div></td>
                <td className={`${td} text-muted-foreground`}>{p.categoria ?? "—"}</td>
                <td className={td}>
                  {p.ncm_codigo
                    ? <><div className="font-mono text-xs">{fmtNcm(p.ncm_codigo)}</div><div className="max-w-[14rem] truncate text-xs text-muted-foreground" title={p.ncm_descricao ?? ""}>{p.ncm_descricao}</div></>
                    : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">Sem NCM</span>}
                </td>
                <td className={td}>{p.tabelas ?? 0}</td>
                <td className={td}><Selo ativo={p.ativo} /></td>
                <td className={td}>
                  <div className="flex justify-end gap-1.5">
                    <IconeAcao icone="ri-history-line" titulo="Histórico de alterações" onClick={() => historico.abrir({ entidade: "produto", id: p.id, titulo: p.descricao })} />
                    <IconeAcao icone="ri-edit-line" titulo="Editar" onClick={() => abrir({
                      id: p.id, codigo: p.codigo ?? "", descricao: p.descricao, unidade: p.unidade ?? "", categoria: p.categoria ?? "", ncm_codigo: p.ncm_codigo ?? "", ativo: p.ativo,
                    })} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        )}
      </Tabela>
      {form && <ProdutoModal form={form} setForm={setForm} salvando={salvar.isPending} erro={salvar.error ? (salvar.error as Error).message : null} onSalvar={() => !salvar.isPending && salvar.mutate(form)} />}
      {historico.modal}
    </div>
  );
}

function ProdutoModal({ form, setForm, salvando, erro, onSalvar }: { form: Form; setForm: (f: Form | null) => void; salvando: boolean; erro: string | null; onSalvar: () => void }) {
  const set = (p: Partial<Form>) => setForm({ ...form, ...p });
  const { data: ncms } = useQuery({ queryKey: ["admin-ncm", ""], queryFn: () => adminApi.ncm() });
  const digitos = form.ncm_codigo.replace(/\D/g, "");
  const ncmEscolhido = ncms?.ncm.find((n) => n.codigo === digitos);
  const faltando = !form.codigo.trim() ? "Informe o código." : !form.descricao.trim() ? "Informe a descrição."
    : digitos && digitos.length !== 8 ? "O NCM tem 8 dígitos." : digitos && ncms && !ncmEscolhido ? "NCM não cadastrado: cadastre-o antes na aba NCM e IPI." : null;
  return (
    <Modal titulo={form.id ? "Editar produto" : "Novo produto"} subtitulo={form.id ? form.descricao : undefined} onClose={() => setForm(null)} aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block"><span className={rotulo}>Código *</span>
          <input className={campo} maxLength={40} value={form.codigo} onChange={(e) => set({ codigo: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Unidade</span>
          <input className={campo} maxLength={10} value={form.unidade} onChange={(e) => set({ unidade: e.target.value.toUpperCase() })} /></label>
        <label className="block sm:col-span-2"><span className={rotulo}>Descrição *</span>
          <input className={campo} maxLength={180} value={form.descricao} onChange={(e) => set({ descricao: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Grupo</span>
          <input className={campo} maxLength={100} value={form.categoria} onChange={(e) => set({ categoria: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>NCM</span>
          <input className={campo} list="lista-ncm" inputMode="numeric" placeholder="0000.00.00" value={form.ncm_codigo} onChange={(e) => set({ ncm_codigo: e.target.value })} />
          <datalist id="lista-ncm">{ncms?.ncm.filter((n) => n.ativo).map((n) => <option key={n.codigo} value={n.codigo}>{fmtNcm(n.codigo)} — {n.descricao}</option>)}</datalist>
          {ncmEscolhido && <span className="mt-1 block text-xs text-muted-foreground">{ncmEscolhido.descricao}{ncmEscolhido.ativo ? "" : " (NCM inativo)"}</span>}
        </label>
        <label className="flex items-center gap-2 sm:col-span-2">
          <input type="checkbox" className="h-5 w-5 accent-primary" checked={form.ativo} onChange={(e) => set({ ativo: e.target.checked })} />
          <span className="text-sm">Produto ativo (inativo não aparece na Entrada de Pedidos)</span>
        </label>
        {faltando && <p className="text-xs text-muted-foreground sm:col-span-2">{faltando}</p>}
      </div>
    </Modal>
  );
}
