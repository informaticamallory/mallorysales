// Produtos (+ NCM): código, descrição, unidade, grupo, situação e vínculo com o NCM, e o cadastro completo
// (planilha CADASTRO DE PRODUTOS) em abas: Geral, Caixa individual e Caixa master.
// Produto não é excluído: fica inativo, para preservar os pedidos e o histórico.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, CAMPOS_MEDIDAS, fmtNcm, type CampoMedida, type GrupoMedida, type Produto } from "@/lib/admin";
import { ImportarPlanilha } from "./importar-representantes";
import { API_URL } from "@/lib/offline/conexao";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, Tabela, td, th, useHistorico } from "./comum";

type Form = { id?: number; codigo: string; descricao: string; unidade: string; categoria: string; ncm_codigo: string; ativo: boolean; m: Partial<Record<CampoMedida, string>>;
  pvp: string; custo: string;
  // Imagem (opcional): a atual vem do cadastro; a nova fica no formulário e só é enviada ao salvar.
  imagem_url?: string | null; imagemNova?: { nome: string; base64: string; previa: string } | null; removerImagem?: boolean };

const vazio: Form = { codigo: "", descricao: "", unidade: "UN", categoria: "", ncm_codigo: "", ativo: true, m: {}, pvp: "", custo: "" };
// Valor em reais digitado (189,90 · 1.234,56 · 189.90) → número; "" = não informado; NaN = inválido.
const reais = (t: string) => {
  const s = t.trim().replace(/^R\$\s*/, "").replace(/\s/g, "");
  if (!s) return null;
  return Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s);
};
const fmtReais = (v: number | null | undefined) => (v == null ? "" : v.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtNum = (v: unknown) => (v == null || v === "" ? "" : String(v).replace(".", ","));
const formDoProduto = (p: Produto): Form => ({
  id: p.id, codigo: p.codigo ?? "", descricao: p.descricao, unidade: p.unidade ?? "", categoria: p.categoria ?? "", ncm_codigo: p.ncm_codigo ?? "", ativo: p.ativo,
  imagem_url: p.imagem_url ?? null, pvp: fmtReais(p.pvp), custo: fmtReais(p.custo_standard),
  m: Object.fromEntries(CAMPOS_MEDIDAS.map((x) => [x.c, x.tipo === "numero" ? fmtNum(p[x.c]) : p[x.c] == null ? "" : String(p[x.c])])),
});
const COLUNAS_PLANILHA = "Cód. SAP · Produto · Cód. Grupo · Grupo de Mercadorias · Centro · UM Produto · Linha de Produtos · Família de Produtos · Curva ABC · "
  + "Desc. Curva ABC · Fabricado · NCM · Cód. EAN/GTIN 13 · pesos, medidas e volume da caixa individual · Cód. EAN/GTIN 128 · Unid. por caixa · pesos, medidas e volume da caixa master";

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
  const [importando, setImportando] = useState(false);
  const historico = useHistorico();

  const salvar = useMutation({
    mutationFn: async (f: Form) => {
      const r = await adminApi.salvarProduto(f.id ?? null, {
        codigo: f.codigo, descricao: f.descricao, unidade: f.unidade, categoria: f.categoria, ncm_codigo: f.ncm_codigo, ativo: f.ativo,
        ...Object.fromEntries(CAMPOS_MEDIDAS.map((x) => [x.c, f.m[x.c] ?? ""])),
        pvp: reais(f.pvp), custo_standard: reais(f.custo),
      });
      // A imagem vai depois do produto (o produto novo só tem id depois de salvo).
      try {
        if (f.imagemNova) await adminApi.salvarImagemProduto(r.produto.id, { nome_arquivo: f.imagemNova.nome, conteudo_base64: f.imagemNova.base64 });
        else if (f.removerImagem && f.imagem_url) await adminApi.removerImagemProduto(r.produto.id);
      } catch (e) {
        toast.error(`Produto salvo, mas a imagem não: ${(e as Error).message}`, { duration: 10000 });
      }
      return r;
    },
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
        acao={<div className="flex flex-wrap gap-2">
          <button type="button" onClick={() => setImportando(true)}
            className="flex min-h-10 items-center gap-2 rounded-md border border-primary/40 px-4 text-sm font-medium text-primary-700 hover:bg-primary-50">
            <i className="ri-file-excel-2-line" /> Importar planilha
          </button>
          <BotaoNovo onClick={() => abrir(vazio)}>Novo produto</BotaoNovo>
        </div>} />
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
                <td className={td}><div className="font-medium">{p.descricao}</div>
                  <div className="text-xs text-muted-foreground">{[p.unidade, p.linha_produto, p.familia_produto, p.curva_abc && `Curva ${p.curva_abc}`].filter(Boolean).join(" · ")}</div></td>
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
                    <IconeAcao icone="ri-edit-line" titulo="Editar" onClick={() => abrir(formDoProduto(p))} />
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        )}
      </Tabela>
      {form && <ProdutoModal form={form} setForm={setForm} salvando={salvar.isPending} erro={salvar.error ? (salvar.error as Error).message : null} onSalvar={() => !salvar.isPending && salvar.mutate(form)} />}
      {importando && (
        <ImportarPlanilha titulo="Importar cadastro de produtos" subtitulo="Planilha CADASTRO DE PRODUTOS (.xlsx ou .csv)" onClose={() => setImportando(false)}
          importar={adminApi.importarProdutos} invalidar={["admin-produtos"]} rotuloNome="Produto"
          ajuda={<>
            <p><b>Colunas esperadas</b> (linha de cabeçalho com "Cód. SAP"): {COLUNAS_PLANILHA}.</p>
            <p className="mt-1">
              Cód. SAP é a chave: código novo cria o produto (ativo); código existente é atualizado. <b>Célula em branco mantém o valor atual.</b> O mesmo
              código em várias linhas (um por centro) vira um produto só, com todos os centros. O NCM precisa estar cadastrado
              em NCM e IPI; se não estiver, a prévia avisa e o produto entra sem NCM. Com várias abas, vale a aba do cadastro. Preços não vêm da planilha.
            </p>
          </>} />
      )}
      {historico.modal}
    </div>
  );
}

const ABAS_PRODUTO: { chave: "geral" | Exclude<GrupoMedida, "geral"> | "valores"; label: string }[] = [
  { chave: "geral", label: "Geral" }, { chave: "individual", label: "Caixa individual" }, { chave: "master", label: "Caixa master" },
  { chave: "valores", label: "Preço e custo" },
];

// Códigos de barras (13/14 dígitos) ocupam duas colunas para o número aparecer inteiro.
const CAMPOS_CODIGO = new Set<string>(["codigo_barras", "gtin_master"]);

// Campos de uma aba, em linhas: [campo, unidade ao lado]. Medidas sempre com a unidade junto (ex.: 0,68 KG).
function CamposMedida({ grupo, form, set }: { grupo: GrupoMedida; form: Form; set: (p: Partial<Form>) => void }) {
  const campos = CAMPOS_MEDIDAS.filter((x) => x.grupo === grupo);
  const muda = (c: CampoMedida, v: string) => set({ m: { ...form.m, [c]: v } });
  return (
    <div className="grid gap-3 sm:grid-cols-4">
      {campos.map((x) => (
        <label key={x.c} className={`block ${(x.tipo === "texto" && (x.max ?? 0) > 20) || CAMPOS_CODIGO.has(x.c) ? "sm:col-span-2" : ""}`}>
          <span className={rotulo}>{x.rotulo}</span>
          <input className={campo} value={form.m[x.c] ?? ""} inputMode={x.tipo === "numero" || x.tipo === "inteiro" ? "decimal" : undefined}
            maxLength={x.tipo === "unidade" ? 10 : "max" in x ? x.max : 20}
            placeholder={x.tipo === "unidade" ? (x.c.includes("peso") ? "KG" : x.c.includes("volume") ? "L" : "CM") : x.tipo === "numero" ? "0,000" : ""}
            onChange={(e) => muda(x.c, x.tipo === "unidade" ? e.target.value.toUpperCase() : e.target.value)} />
        </label>
      ))}
    </div>
  );
}

function ProdutoModal({ form, setForm, salvando, erro, onSalvar }: { form: Form; setForm: (f: Form | null) => void; salvando: boolean; erro: string | null; onSalvar: () => void }) {
  const set = (p: Partial<Form>) => setForm({ ...form, ...p });
  const [aba, setAba] = useState<(typeof ABAS_PRODUTO)[number]["chave"]>("geral");
  const numeroRuim = CAMPOS_MEDIDAS.find((x) => (x.tipo === "numero" || x.tipo === "inteiro") && (form.m[x.c] ?? "").trim()
    && !(Number((form.m[x.c] ?? "").replace(",", ".")) >= 0 && (x.tipo !== "inteiro" || Number.isInteger(Number(form.m[x.c])))));
  const { data: ncms } = useQuery({ queryKey: ["admin-ncm", ""], queryFn: () => adminApi.ncm() });
  const digitos = form.ncm_codigo.replace(/\D/g, "");
  const ncmEscolhido = ncms?.ncm.find((n) => n.codigo === digitos);
  const faltando = !form.codigo.trim() ? "Informe o código." : !form.descricao.trim() ? "Informe a descrição."
    : digitos && digitos.length !== 8 ? "O NCM tem 8 dígitos." : digitos && ncms && !ncmEscolhido ? "NCM não cadastrado: cadastre-o antes na aba NCM e IPI."
    : numeroRuim ? `${numeroRuim.rotulo} (${ABAS_PRODUTO.find((a) => a.chave === numeroRuim.grupo)?.label}): número inválido.`
    : [["PVP", form.pvp], ["Custo standard", form.custo]].map(([r, v]) => { const n = reais(v); return n != null && !(n >= 0 && Math.round(n * 100) / 100 === n) ? `${r} (Preço e custo): valor inválido (use até 2 casas, ex.: 189,90).` : null; }).find(Boolean) ?? null;
  return (
    <Modal titulo={form.id ? "Editar produto" : "Novo produto"} subtitulo={form.id ? form.descricao : undefined} onClose={() => setForm(null)} aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl sm:grid-cols-4 sm:rounded-full border border-border bg-muted p-1" role="tablist">
        {ABAS_PRODUTO.map((a) => (
          <button key={a.chave} type="button" role="tab" aria-selected={aba === a.chave} onClick={() => setAba(a.chave)}
            className={`truncate rounded-full px-2 py-1.5 text-[13px] ${aba === a.chave ? "bg-card font-semibold text-primary-700 shadow-sm" : "text-muted-foreground"}`}>{a.label}</button>
        ))}
      </div>
      {aba === "individual" && <CamposMedida grupo="individual" form={form} set={set} />}
      {aba === "master" && <CamposMedida grupo="master" form={form} set={set} />}
      {aba === "valores" && (
        <div className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block"><span className={rotulo}>PVP (R$)</span>
              <input className={campo} inputMode="decimal" placeholder="0,00" value={form.pvp} onChange={(e) => set({ pvp: e.target.value })} />
              <span className="mt-1 block text-xs text-muted-foreground">Preço de venda ao público sugerido.</span></label>
            <label className="block"><span className={rotulo}>Custo standard (R$)</span>
              <input className={campo} inputMode="decimal" placeholder="0,00" value={form.custo} onChange={(e) => set({ custo: e.target.value })} />
              <span className="mt-1 block text-xs text-muted-foreground">Por unidade{form.unidade ? ` (${form.unidade})` : ""}.</span></label>
          </div>
          <p className="flex gap-2 rounded-md border border-border px-3 py-2 text-xs text-muted-foreground">
            <i className="ri-lock-line text-sm" aria-hidden />
            Visível só para o Admin. O custo será usado no cálculo da margem comercial (ainda não calculada). Alterações ficam no histórico do produto.
          </p>
        </div>
      )}
      {aba !== "geral" && faltando && <p className="mt-3 text-xs text-muted-foreground">{faltando}</p>}
      <div className={`grid gap-3 sm:grid-cols-2 ${aba === "geral" ? "" : "hidden"}`}>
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
        <div className="sm:col-span-2"><CamposMedida grupo="geral" form={form} set={set} /></div>
        <div className="sm:col-span-2"><ImagemProduto form={form} set={set} /></div>
        <label className="flex items-center gap-2 sm:col-span-2">
          <input type="checkbox" className="h-5 w-5 accent-primary" checked={form.ativo} onChange={(e) => set({ ativo: e.target.checked })} />
          <span className="text-sm">Produto ativo (inativo não aparece na Entrada de Pedidos)</span>
        </label>
        {faltando && <p className="text-xs text-muted-foreground sm:col-span-2">{faltando}</p>}
      </div>
    </Modal>
  );
}

const TIPOS_IMAGEM = ["image/jpeg", "image/png", "image/webp"];

// Imagem opcional: JPG, PNG ou WebP de até 2 MB. Prévia na hora; o envio acontece ao salvar o produto.
function ImagemProduto({ form, set }: { form: Form; set: (p: Partial<Form>) => void }) {
  const atual = form.imagemNova?.previa ?? (form.removerImagem || !form.imagem_url ? null : `${API_URL}${form.imagem_url}`);
  function escolher(arquivo: File | undefined) {
    if (!arquivo) return;
    if (!TIPOS_IMAGEM.includes(arquivo.type)) return void toast.error("Formato não aceito: use JPG, PNG ou WebP.");
    if (arquivo.size > 2 * 1024 * 1024) return void toast.error("Imagem acima de 2 MB. Reduza o tamanho e escolha de novo.");
    const leitor = new FileReader();
    leitor.onload = () => { const dados = String(leitor.result ?? ""); set({ imagemNova: { nome: arquivo.name, base64: dados, previa: dados }, removerImagem: false }); };
    leitor.onerror = () => toast.error("Não foi possível ler a imagem.");
    leitor.readAsDataURL(arquivo);
  }
  return (
    <div>
      <span className={rotulo}>Imagem do produto (opcional)</span>
      <div className="flex items-center gap-3 rounded-xl border border-dashed border-border p-3">
        <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
          {atual ? <img src={atual} alt="Imagem do produto" className="h-full w-full object-contain" /> : <i className="ri-image-line text-2xl text-muted-foreground" />}
        </div>
        <div className="min-w-0 space-y-1.5">
          <div className="flex flex-wrap gap-2">
            <label className="flex min-h-9 cursor-pointer items-center gap-1 rounded-md border border-border bg-card px-3 text-sm font-medium hover:bg-muted">
              <i className="ri-upload-2-line" /> {atual ? "Trocar imagem" : "Escolher imagem"}
              <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={(e) => { escolher(e.target.files?.[0]); e.target.value = ""; }} />
            </label>
            {atual && <Botao onClick={() => set({ imagemNova: null, removerImagem: Boolean(form.imagem_url) })}>Remover</Botao>}
          </div>
          <p className="text-xs text-muted-foreground">JPG, PNG ou WebP, até 2 MB.{form.imagemNova || form.removerImagem ? " A mudança vale ao salvar." : ""}</p>
        </div>
      </div>
    </div>
  );
}
