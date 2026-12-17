// NCM e IPI por vigência: cadastro de NCM e histórico de alíquotas de IPI de cada NCM.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, fmtNcm, fmtPct, type Ncm } from "@/lib/admin";
import { BotaoNovo, Busca, Cabecalho, campo, ErroLinha, IconeAcao, rotulo, Selo, useHistorico } from "./comum";
import { corpoVigencia, formDaVigencia, formNovaVigencia, TabelaVigencias, useConfirmarExclusao, VigenciaModal, type FormVigencia } from "./vigencias";

// No "Novo NCM" a primeira vigência de IPI já entra junto (alíquota, início e fim). Depois, as vigências
// seguintes são mantidas na seção do NCM ("Nova vigência de IPI").
type FormNcm = { codigo: string; descricao: string; ativo: boolean; existente: boolean; aliquota?: string; vigencia_inicio?: string; vigencia_fim?: string };
const hoje = () => new Date().toLocaleDateString("sv-SE");
const aliquotaValida = (v?: string) => v != null && v.trim() !== "" && Number.isFinite(Number(v.replace(",", "."))) && Number(v.replace(",", ".")) >= 0;

export function AbaNcm() {
  const qc = useQueryClient();
  const [busca, setBusca] = useState("");
  const [buscaAtiva, setBuscaAtiva] = useState("");
  useEffect(() => {
    const t = setTimeout(() => setBuscaAtiva(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-ncm", buscaAtiva], queryFn: () => adminApi.ncm(buscaAtiva) });
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const [formNcm, setFormNcm] = useState<FormNcm | null>(null);
  const historico = useHistorico();
  const lista = data?.ncm ?? [];

  const salvarNcm = useMutation({
    mutationFn: async (f: FormNcm) => {
      const r = await adminApi.salvarNcm(f.existente ? f.codigo : null, { codigo: f.codigo, descricao: f.descricao, ativo: f.ativo });
      if (f.existente || !aliquotaValida(f.aliquota)) return { ...r, ipi: false };
      try {
        await adminApi.criarIpi(r.ncm.codigo, corpoVigencia({ ...formNovaVigencia(), aliquota: f.aliquota!, vigencia_inicio: f.vigencia_inicio || hoje(), vigencia_fim: f.vigencia_fim ?? "" }));
        return { ...r, ipi: true };
      } catch (e) {
        // O NCM já foi gravado: avisa e deixa a vigência para a seção do NCM.
        toast.error(`NCM salvo, mas a alíquota não: ${(e as Error).message} Inclua em "Nova vigência de IPI".`, { duration: 10000 });
        return { ...r, ipi: false };
      }
    },
    onSuccess: (r) => {
      toast.success(r.ipi ? "NCM e alíquota de IPI salvos." : "NCM salvo.");
      qc.invalidateQueries({ queryKey: ["admin-ncm"] });
      qc.invalidateQueries({ queryKey: ["admin-ipi"] });
      setSelecionado(r.ncm.codigo);
      setFormNcm(null);
    },
  });

  return (
    <div className="space-y-4">
      <Cabecalho titulo="NCM e IPI por vigência" descricao="Cada NCM guarda o histórico das alíquotas de IPI com início e fim de vigência."
        acao={<BotaoNovo onClick={() => { salvarNcm.reset(); setFormNcm({ codigo: "", descricao: "", ativo: true, existente: false, aliquota: "", vigencia_inicio: hoje(), vigencia_fim: "" }); }}>Novo NCM</BotaoNovo>} />
      <Busca valor={busca} onChange={setBusca} placeholder="Buscar por código ou descrição do NCM" />
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <div className="grid gap-4 lg:grid-cols-[22rem_1fr]">
        <ul className="max-h-[70vh] space-y-2 overflow-y-auto pr-1">
          {isLoading && <li className="text-sm text-muted-foreground">Carregando...</li>}
          {!isLoading && lista.length === 0 && <li className="rounded-lg border border-dashed border-slate-200 p-4 text-sm text-muted-foreground">Nenhum NCM encontrado.</li>}
          {lista.map((n) => (
            <li key={n.codigo}>
              <button type="button" onClick={() => setSelecionado(n.codigo)} aria-pressed={selecionado === n.codigo}
                className={`w-full rounded-lg border p-3 text-left text-sm ${selecionado === n.codigo ? "border-primary bg-primary-100/60" : "border-slate-200 bg-card hover:bg-slate-50"}`}>
                <div className="flex items-start justify-between gap-2">
                  <span className="font-mono font-medium">{fmtNcm(n.codigo)}</span>
                  {!n.ativo && <Selo ativo={false} />}
                </div>
                <p className="mt-0.5 line-clamp-2 text-xs text-muted-foreground">{n.descricao}</p>
                <p className="mt-1 text-xs">IPI vigente: <span className="font-medium">{n.ipi_vigente == null ? "sem vigência hoje" : fmtPct(n.ipi_vigente)}</span> · {n.produtos ?? 0} produto(s)</p>
              </button>
            </li>
          ))}
        </ul>
        {selecionado
          ? <IpiDoNcm codigo={selecionado} onEditarNcm={(n) => { salvarNcm.reset(); setFormNcm({ ...n, existente: true }); }} onHistorico={historico.abrir} />
          : <p className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-muted-foreground">Escolha um NCM para ver e manter as vigências de IPI.</p>}
      </div>

      {formNcm && (
        <Modal titulo={formNcm.existente ? "Editar NCM" : "Novo NCM"} onClose={() => setFormNcm(null)} aviso={salvarNcm.error ? (salvarNcm.error as Error).message : null}
          rodape={<>
            <Botao onClick={() => setFormNcm(null)}>Cancelar</Botao>
            <Botao primario disabled={salvarNcm.isPending || formNcm.codigo.replace(/\D/g, "").length !== 8 || !formNcm.descricao.trim()
              || (!formNcm.existente && (!aliquotaValida(formNcm.aliquota) || !formNcm.vigencia_inicio
                || Boolean(formNcm.vigencia_fim && formNcm.vigencia_fim < formNcm.vigencia_inicio)))}
              onClick={() => !salvarNcm.isPending && salvarNcm.mutate(formNcm)}>{salvarNcm.isPending ? "Salvando..." : "Salvar"}</Botao>
          </>}>
          <label className="block"><span className={rotulo}>Código (8 dígitos) *</span>
            <input className={campo} inputMode="numeric" disabled={formNcm.existente} placeholder="0000.00.00" value={formNcm.existente ? fmtNcm(formNcm.codigo) : formNcm.codigo}
              onChange={(e) => setFormNcm({ ...formNcm, codigo: e.target.value })} /></label>
          <label className="block"><span className={rotulo}>Descrição *</span>
            <textarea className={`${campo} min-h-20`} maxLength={255} value={formNcm.descricao} onChange={(e) => setFormNcm({ ...formNcm, descricao: e.target.value })} /></label>
          {!formNcm.existente && (
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block"><span className={rotulo}>Alíquota de IPI (%) *</span>
                <input className={campo} inputMode="decimal" placeholder="0,00" value={formNcm.aliquota ?? ""} onChange={(e) => setFormNcm({ ...formNcm, aliquota: e.target.value })} /></label>
              <label className="block"><span className={rotulo}>Início da vigência *</span>
                <input className={campo} type="date" max="9999-12-31" value={formNcm.vigencia_inicio ?? ""} onChange={(e) => setFormNcm({ ...formNcm, vigencia_inicio: e.target.value })} /></label>
              <label className="block"><span className={rotulo}>Fim da vigência</span>
                <input className={campo} type="date" max="9999-12-31" min={formNcm.vigencia_inicio} value={formNcm.vigencia_fim ?? ""} onChange={(e) => setFormNcm({ ...formNcm, vigencia_fim: e.target.value })} /></label>
              <p className="text-xs text-muted-foreground sm:col-span-3">Sem data de fim, a alíquota vale até uma nova vigência. Alíquotas seguintes: "Nova vigência de IPI", no NCM.</p>
            </div>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" className="h-5 w-5 accent-primary" checked={formNcm.ativo} onChange={(e) => setFormNcm({ ...formNcm, ativo: e.target.checked })} />
            <span className="text-sm">NCM ativo (inativo não aparece para novos produtos)</span>
          </label>
        </Modal>
      )}
      {historico.modal}
    </div>
  );
}

function IpiDoNcm({ codigo, onEditarNcm, onHistorico }: {
  codigo: string; onEditarNcm: (n: Ncm) => void; onHistorico: (a: { entidade: string; id: number | string; titulo: string }) => void;
}) {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-ipi", codigo], queryFn: () => adminApi.ipi(codigo) });
  const [form, setForm] = useState<FormVigencia | null>(null);
  const exclusao = useConfirmarExclusao();
  const atualizar = () => {
    qc.invalidateQueries({ queryKey: ["admin-ipi", codigo] });
    qc.invalidateQueries({ queryKey: ["admin-ncm"] });
  };
  const salvar = useMutation({
    mutationFn: (f: FormVigencia) => (f.id ? adminApi.alterarIpi(f.id, corpoVigencia(f)) : adminApi.criarIpi(codigo, corpoVigencia(f))),
    onSuccess: (r) => {
      toast.success("encerrou_anterior_id" in r && r.encerrou_anterior_id ? "Vigência salva. A vigência anterior foi encerrada no dia anterior." : "Vigência salva.");
      atualizar();
      setForm(null);
    },
  });
  const excluir = useMutation({
    mutationFn: (id: number) => adminApi.excluirIpi(id),
    onSuccess: () => { toast.success("Vigência futura excluída."); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const n = data?.ncm;
  return (
    <section className="min-w-0 space-y-3">
      {error && <ErroLinha mensagem={(error as Error).message} />}
      {n && (
        <div className="flex flex-wrap items-start justify-between gap-2 rounded-lg border border-slate-200 bg-card p-3">
          <div className="min-w-[12rem] flex-1">
            <p className="font-mono font-medium">{fmtNcm(n.codigo)} {!n.ativo && <Selo ativo={false} />}</p>
            <p className="text-sm text-muted-foreground">{n.descricao}</p>
          </div>
          <div className="flex shrink-0 flex-wrap gap-1.5">
            <IconeAcao icone="ri-history-line" titulo="Histórico do NCM" onClick={() => onHistorico({ entidade: "ncm", id: n.codigo, titulo: fmtNcm(n.codigo) })} />
            <IconeAcao icone="ri-edit-line" titulo="Editar NCM" onClick={() => onEditarNcm(n)} />
            <button type="button" onClick={() => { salvar.reset(); setForm(formNovaVigencia()); }}
              className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-sm font-medium hover:bg-slate-50">
              <i className="ri-add-line" /> Nova vigência de IPI
            </button>
          </div>
        </div>
      )}
      <TabelaVigencias vigencias={data?.vigencias ?? []} carregando={isLoading}
        onEditar={(v) => { salvar.reset(); setForm(formDaVigencia(v)); }}
        onExcluir={(v) => exclusao.pedir({ v, rotulo: `IPI do NCM ${fmtNcm(codigo)}`, excluir: () => excluir.mutate(v.id) })}
        onHistorico={(v) => onHistorico({ entidade: "ipi", id: v.id, titulo: `IPI ${fmtNcm(codigo)} a partir de ${v.vigencia_inicio.split("-").reverse().join("/")}` })} />
      {form && (
        <VigenciaModal titulo={form.id ? "Vigência de IPI" : "Nova vigência de IPI"} subtitulo={`NCM ${fmtNcm(codigo)}`} form={form} setForm={setForm}
          salvando={salvar.isPending} erro={salvar.error ? (salvar.error as Error).message : null} onSalvar={() => !salvar.isPending && salvar.mutate(form)} />
      )}
      {exclusao.modal}
    </section>
  );
}
