// Alíquotas de CBS e IBS por vigência. Sem NCM = vale para todos os produtos; com NCM = específica.
// Os critérios definitivos da empresa (ex.: por UF, por classificação tributária) ainda estão pendentes.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { adminApi, fmtNcm, type Vigencia, rotuloTributo, type Tributo } from "@/lib/admin";
import { BotaoNovo, Cabecalho, campo, ErroLinha, rotulo, useHistorico } from "./comum";
import { corpoVigencia, formDaVigencia, formNovaVigencia, TabelaVigencias, useConfirmarExclusao, VigenciaModal, type FormVigencia } from "./vigencias";

type Form = FormVigencia & { tributo: Tributo; ncm_codigo: string };

export function AbaCbsIbs() {
  const qc = useQueryClient();
  const [tributo, setTributo] = useState("");
  const [situacao, setSituacao] = useState("");
  const filtros = { tributo, situacao };
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-cbs-ibs", filtros], queryFn: () => adminApi.cbsIbs(filtros) });
  const { data: ncms } = useQuery({ queryKey: ["admin-ncm", ""], queryFn: () => adminApi.ncm() });
  const [form, setForm] = useState<Form | null>(null);
  const historico = useHistorico();
  const exclusao = useConfirmarExclusao();

  const salvar = useMutation({
    mutationFn: (f: Form) => (f.id
      ? adminApi.alterarCbsIbs(f.id, corpoVigencia(f))
      : adminApi.criarCbsIbs({ tributo: f.tributo, ncm_codigo: f.ncm_codigo.replace(/\D/g, "") || null, ...corpoVigencia(f) })),
    onSuccess: (r) => {
      toast.success("encerrou_anterior_id" in r && r.encerrou_anterior_id ? "Alíquota salva. A vigência anterior foi encerrada no dia anterior." : "Alíquota salva.");
      qc.invalidateQueries({ queryKey: ["admin-cbs-ibs"] });
      setForm(null);
    },
  });
  const excluir = useMutation({
    mutationFn: (id: number) => adminApi.excluirCbsIbs(id),
    onSuccess: () => { toast.success("Vigência futura excluída."); qc.invalidateQueries({ queryKey: ["admin-cbs-ibs"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const alvo = (v: Vigencia) => `${rotuloTributo(v.tributo)} ${v.ncm_codigo ? `NCM ${fmtNcm(v.ncm_codigo)}` : "geral"}`;

  return (
    <div className="space-y-4">
      <Cabecalho titulo="Alíquotas de CBS e IBS" descricao="Alíquotas com início e fim de vigência. Sem NCM, a alíquota vale para todos os produtos."
        acao={<BotaoNovo onClick={() => { salvar.reset(); setForm({ ...formNovaVigencia(), tributo: "CBS", ncm_codigo: "" }); }}>Nova alíquota</BotaoNovo>} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <select className={`${campo} sm:w-48`} value={tributo} onChange={(e) => setTributo(e.target.value)} aria-label="Tributo">
          <option value="">CBS e IBS</option><option value="CBS">Só CBS</option><option value="IBS">IBS (Estad. + Munic.)</option>
          <option value="IBS_UF">Só IBS Estad.</option><option value="IBS_MUN">Só IBS Munic.</option>
        </select>
        <select className={`${campo} sm:w-48`} value={situacao} onChange={(e) => setSituacao(e.target.value)} aria-label="Situação">
          <option value="">Todo o histórico</option><option value="VIGENTE">Vigentes hoje</option>
        </select>
      </div>
      <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-900">
        Os critérios aprovados pela empresa para CBS e IBS (por exemplo, por UF de destino ou por classificação tributária) e a regra de
        cálculo no pedido ainda estão pendentes. Por enquanto este cadastro guarda as alíquotas e as vigências; os pedidos não calculam esses tributos. O IBS é cadastrado por esfera (IBS Estad. e IBS Munic.); quando o cálculo entrar, o IBS do item será a soma das duas.
      </p>
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <TabelaVigencias vigencias={data?.aliquotas ?? []} carregando={isLoading}
        colunaExtra={{
          titulo: "Tributo / alcance",
          valor: (v) => <><span className="font-medium">{rotuloTributo(v.tributo)}</span><div className="text-xs text-muted-foreground">{v.ncm_codigo ? `NCM ${fmtNcm(v.ncm_codigo)}` : "Geral (todos os produtos)"}</div></>,
        }}
        onEditar={(v) => { salvar.reset(); setForm({ ...formDaVigencia(v), tributo: v.tributo ?? "CBS", ncm_codigo: v.ncm_codigo ?? "" }); }}
        onExcluir={(v) => exclusao.pedir({ v, rotulo: alvo(v), excluir: () => excluir.mutate(v.id) })}
        onHistorico={(v) => historico.abrir({ entidade: "cbs_ibs", id: v.id, titulo: alvo(v) })} />
      {form && (
        <VigenciaModal titulo={form.id ? "Vigência de alíquota" : "Nova alíquota de CBS/IBS"} subtitulo={form.id ? `${rotuloTributo(form.tributo)} ${form.ncm_codigo ? `NCM ${fmtNcm(form.ncm_codigo)}` : "geral"}` : undefined}
          form={form} setForm={(f) => setForm(f ? { ...form, ...f } : null)}
          salvando={salvar.isPending} erro={salvar.error ? (salvar.error as Error).message : null} onSalvar={() => !salvar.isPending && salvar.mutate(form)}
          extra={!form.id && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className={rotulo}>Tributo *</span>
                <select className={campo} value={form.tributo} onChange={(e) => setForm({ ...form, tributo: e.target.value as Form["tributo"] })}>
                  <option value="CBS">CBS</option><option value="IBS_UF">IBS Estad. (estadual)</option><option value="IBS_MUN">IBS Munic. (municipal)</option>
                  {form.tributo === "IBS" && <option value="IBS" disabled>IBS (sem esfera, registro antigo)</option>}
                </select></label>
              <label className="block"><span className={rotulo}>NCM (vazio = geral)</span>
                <select className={campo} value={form.ncm_codigo} onChange={(e) => setForm({ ...form, ncm_codigo: e.target.value })}>
                  <option value="">Geral (todos os produtos)</option>
                  {ncms?.ncm.filter((n) => n.ativo).map((n) => <option key={n.codigo} value={n.codigo}>{fmtNcm(n.codigo)} — {n.descricao.slice(0, 60)}</option>)}
                </select></label>
            </div>
          )} />
      )}
      {historico.modal}
      {exclusao.modal}
    </div>
  );
}
