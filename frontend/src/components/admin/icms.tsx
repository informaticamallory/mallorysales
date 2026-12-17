// Alíquotas de ICMS por UF de origem × UF de destino, com vigência (como no SAP: emissor × receptor × válido desde).
// Por enquanto é só o cadastro: o pedido continua estimando o ICMS com 12% fixo.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { adminApi, type Vigencia } from "@/lib/admin";
import { hojeLocal } from "@/lib/format";
import { BotaoNovo, Cabecalho, campo, ErroLinha, rotulo, useHistorico } from "./comum";
import { corpoVigencia, formDaVigencia, formNovaVigencia, TabelaVigencias, useConfirmarExclusao, VigenciaModal, type FormVigencia } from "./vigencias";

const UFS = ["AC", "AL", "AP", "AM", "BA", "CE", "DF", "ES", "GO", "MA", "MT", "MS", "MG", "PA", "PB", "PR", "PE", "PI", "RJ", "RN", "RS", "RO", "RR", "SC", "SP", "SE", "TO"];

type Form = FormVigencia & { uf_origem: string; uf_destino: string };

export function AbaIcms() {
  const qc = useQueryClient();
  const [origem, setOrigem] = useState("");
  const [destino, setDestino] = useState("");
  const [situacao, setSituacao] = useState("");
  const filtros = { origem, destino, situacao };
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-icms", filtros], queryFn: () => adminApi.icms(filtros) });
  const [form, setForm] = useState<Form | null>(null);
  const historico = useHistorico();
  const exclusao = useConfirmarExclusao();

  const salvar = useMutation({
    mutationFn: (f: Form) => (f.id
      ? adminApi.alterarIcms(f.id, corpoVigencia(f))
      : adminApi.criarIcms({ uf_origem: f.uf_origem, uf_destino: f.uf_destino, ...corpoVigencia(f) })),
    onSuccess: (r) => {
      toast.success("encerrou_anterior_id" in r && r.encerrou_anterior_id ? "Alíquota salva. A vigência anterior foi encerrada no dia anterior." : "Alíquota salva.");
      qc.invalidateQueries({ queryKey: ["admin-icms"] });
      setForm(null);
    },
  });
  const excluir = useMutation({
    mutationFn: (id: number) => adminApi.excluirIcms(id),
    onSuccess: () => { toast.success("Vigência futura excluída."); qc.invalidateQueries({ queryKey: ["admin-icms"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const rota = (o?: string, d?: string) => `${o ?? "?"} → ${d ?? "?"}`;
  const alvo = (v: Vigencia) => `ICMS ${rota(v.uf_origem, v.uf_destino)}`;
  const ufFaltando = form && !form.id && (!form.uf_origem || !form.uf_destino);

  return (
    <div className="space-y-4">
      <Cabecalho titulo="Alíquotas de ICMS" descricao="Alíquota por UF de origem e UF de destino, com início e fim de vigência."
        acao={<BotaoNovo onClick={() => { salvar.reset(); setForm({ ...formNovaVigencia(), vigencia_inicio: hojeLocal(), uf_origem: "", uf_destino: "" }); }}>Nova alíquota de ICMS</BotaoNovo>} />
      <div className="flex flex-col gap-2 sm:flex-row">
        <select className={`${campo} sm:w-40`} value={origem} onChange={(e) => setOrigem(e.target.value)} aria-label="UF de origem">
          <option value="">Toda origem</option>{UFS.map((u) => <option key={u} value={u}>Origem {u}</option>)}
        </select>
        <select className={`${campo} sm:w-40`} value={destino} onChange={(e) => setDestino(e.target.value)} aria-label="UF de destino">
          <option value="">Todo destino</option>{UFS.map((u) => <option key={u} value={u}>Destino {u}</option>)}
        </select>
        <select className={`${campo} sm:w-48`} value={situacao} onChange={(e) => setSituacao(e.target.value)} aria-label="Situação">
          <option value="">Todo o histórico</option><option value="VIGENTE">Vigentes hoje</option>
        </select>
      </div>
      <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-900">
        Por enquanto o pedido continua estimando o ICMS com 12% fixo. Estas alíquotas passam a valer no pedido quando a UF de origem dos centros
        for definida. O cálculo oficial é o do SAP.
      </p>
      {error && <ErroLinha mensagem={(error as Error).message} />}
      <TabelaVigencias vigencias={data?.aliquotas ?? []} carregando={isLoading}
        colunaExtra={{ titulo: "Origem → Destino", valor: (v) => <span className="font-medium">{rota(v.uf_origem, v.uf_destino)}</span> }}
        onEditar={(v) => { salvar.reset(); setForm({ ...formDaVigencia(v), uf_origem: v.uf_origem ?? "", uf_destino: v.uf_destino ?? "" }); }}
        onExcluir={(v) => exclusao.pedir({ v, rotulo: alvo(v), excluir: () => excluir.mutate(v.id) })}
        onHistorico={(v) => historico.abrir({ entidade: "icms", id: v.id, titulo: alvo(v) })} />
      {form && (
        <VigenciaModal titulo={form.id ? "Vigência de ICMS" : "Nova alíquota de ICMS"} subtitulo={form.id ? `ICMS ${rota(form.uf_origem, form.uf_destino)}` : undefined}
          form={form} setForm={(f) => setForm(f ? { ...form, ...f } : null)}
          salvando={salvar.isPending} erro={salvar.error ? (salvar.error as Error).message : null}
          onSalvar={() => { if (ufFaltando) toast.error("Informe a UF de origem e a UF de destino."); else if (!salvar.isPending) salvar.mutate(form); }}
          extra={!form.id && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block"><span className={rotulo}>UF de origem *</span>
                <select className={campo} value={form.uf_origem} onChange={(e) => setForm({ ...form, uf_origem: e.target.value })}>
                  <option value="">Selecione</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select></label>
              <label className="block"><span className={rotulo}>UF de destino *</span>
                <select className={campo} value={form.uf_destino} onChange={(e) => setForm({ ...form, uf_destino: e.target.value })}>
                  <option value="">Selecione</option>{UFS.map((u) => <option key={u} value={u}>{u}</option>)}
                </select></label>
            </div>
          )} />
      )}
      {historico.modal}
      {exclusao.modal}
    </div>
  );
}
