// Editor de vigência de alíquota (IPI por NCM e CBS/IBS). Regras do servidor:
//   - períodos da mesma alíquota não se sobrepõem;
//   - nova vigência sem fim encerra a vigência aberta anterior no dia anterior ao início;
//   - vigência que já começou só tem o fim e a observação alterados;
//   - só vigência futura pode ser excluída.
import { useState } from "react";
import { Botao, Modal } from "@/components/crm-modais";
import { dataBr, fmtPct, SITUACAO_VIGENCIA, type Vigencia } from "@/lib/admin";
import { campo, IconeAcao, rotulo, Tabela, td, th } from "./comum";

export type FormVigencia = { id?: number; aliquota: string; vigencia_inicio: string; vigencia_fim: string; observacao: string; iniciada: boolean };

export const formNovaVigencia = (): FormVigencia => ({ aliquota: "", vigencia_inicio: "", vigencia_fim: "", observacao: "", iniciada: false });
export const formDaVigencia = (v: Vigencia): FormVigencia => ({
  id: v.id, aliquota: String(v.aliquota), vigencia_inicio: v.vigencia_inicio, vigencia_fim: v.vigencia_fim ?? "", observacao: v.observacao ?? "", iniciada: v.situacao !== "FUTURA",
});

export const corpoVigencia = (f: FormVigencia) => (f.iniciada
  ? { vigencia_fim: f.vigencia_fim || null, observacao: f.observacao }
  : { aliquota: Number(f.aliquota.replace(",", ".")), vigencia_inicio: f.vigencia_inicio, vigencia_fim: f.vigencia_fim || null, observacao: f.observacao });

export function VigenciaModal({ titulo, subtitulo, form, setForm, salvando, erro, onSalvar, extra }: {
  titulo: string; subtitulo?: string; form: FormVigencia; setForm: (f: FormVigencia | null) => void; salvando: boolean; erro: string | null; onSalvar: () => void; extra?: React.ReactNode;
}) {
  const set = (p: Partial<FormVigencia>) => setForm({ ...form, ...p });
  const aliquota = Number(form.aliquota.replace(",", "."));
  const faltando = !form.iniciada && (form.aliquota === "" || !(aliquota >= 0 && aliquota <= 100)) ? "Informe a alíquota entre 0 e 100%."
    : !form.vigencia_inicio ? "Informe o início da vigência."
    : form.vigencia_fim && form.vigencia_fim < form.vigencia_inicio ? "O fim não pode ser anterior ao início." : null;
  return (
    <Modal titulo={titulo} subtitulo={subtitulo} onClose={() => setForm(null)} aviso={erro}
      rodape={<>
        <Botao onClick={() => setForm(null)}>Cancelar</Botao>
        <Botao primario disabled={salvando || Boolean(faltando)} onClick={onSalvar}>{salvando ? "Salvando..." : "Salvar"}</Botao>
      </>}>
      {extra}
      {form.iniciada && (
        <p className="rounded-md bg-slate-50 p-3 text-xs text-slate-600">
          Esta vigência já começou: a alíquota e o início ficam preservados no histórico. Para mudar a alíquota, informe o fim desta vigência
          e cadastre uma nova.
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-3">
        <label className="block"><span className={rotulo}>Alíquota (%) *</span>
          <input className={campo} inputMode="decimal" disabled={form.iniciada} value={form.aliquota} onChange={(e) => set({ aliquota: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Início *</span>
          <input type="date" max="9999-12-31" className={campo} disabled={form.iniciada} value={form.vigencia_inicio} onChange={(e) => set({ vigencia_inicio: e.target.value })} /></label>
        <label className="block"><span className={rotulo}>Fim (opcional)</span>
          <input type="date" max="9999-12-31" className={campo} value={form.vigencia_fim} min={form.vigencia_inicio || undefined} onChange={(e) => set({ vigencia_fim: e.target.value })} /></label>
      </div>
      <label className="block"><span className={rotulo}>Observação (ex.: base legal)</span>
        <input className={campo} maxLength={255} value={form.observacao} onChange={(e) => set({ observacao: e.target.value })} /></label>
      {!form.id && !form.vigencia_fim && (
        <p className="text-xs text-muted-foreground">Se houver uma vigência sem fim que começou antes, ela será encerrada no dia anterior a este início.</p>
      )}
      {faltando && <p className="text-xs text-muted-foreground">{faltando}</p>}
    </Modal>
  );
}

export function TabelaVigencias({ vigencias, carregando, colunaExtra, onEditar, onExcluir, onHistorico }: {
  vigencias: Vigencia[]; carregando: boolean; colunaExtra?: { titulo: string; valor: (v: Vigencia) => React.ReactNode };
  onEditar: (v: Vigencia) => void; onExcluir: (v: Vigencia) => void; onHistorico: (v: Vigencia) => void;
}) {
  const colunas = colunaExtra ? 7 : 6;
  return (
    <Tabela colunas={colunas} vazia={carregando ? "Carregando..." : vigencias.length === 0 ? "Nenhuma vigência cadastrada." : null}>
      <thead className="bg-muted">
        <tr>
          {colunaExtra && <th className={th}>{colunaExtra.titulo}</th>}
          <th className={`${th} text-right`}>Alíquota</th><th className={th}>Início</th><th className={th}>Fim</th>
          <th className={th}>Situação</th><th className={th}>Observação</th><th className={`${th} text-right`}>Ações</th>
        </tr>
      </thead>
      {vigencias.length > 0 && (
        <tbody>
          {vigencias.map((v) => (
            <tr key={v.id} className="border-t border-border hover:bg-muted/40">
              {colunaExtra && <td className={td}>{colunaExtra.valor(v)}</td>}
              <td className={`${td} text-right font-medium tabular-nums`}>{fmtPct(v.aliquota)}</td>
              <td className={td}>{dataBr(v.vigencia_inicio)}</td>
              <td className={td}>{v.vigencia_fim ? dataBr(v.vigencia_fim) : "sem fim"}</td>
              <td className={td}><span className={`rounded-full px-2 py-0.5 text-xs ${SITUACAO_VIGENCIA[v.situacao].cor}`}>{SITUACAO_VIGENCIA[v.situacao].label}</span></td>
              <td className={`${td} max-w-[16rem] text-xs text-muted-foreground`}>{v.observacao ?? "—"}</td>
              <td className={td}>
                <div className="flex justify-end gap-1.5">
                  <IconeAcao icone="ri-history-line" titulo="Histórico" onClick={() => onHistorico(v)} />
                  <IconeAcao icone="ri-edit-line" titulo={v.situacao === "FUTURA" ? "Editar" : "Encerrar ou anotar"} onClick={() => onEditar(v)} />
                  {v.situacao === "FUTURA" && <IconeAcao icone="ri-delete-bin-line" titulo="Excluir vigência futura" onClick={() => onExcluir(v)} />}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      )}
    </Tabela>
  );
}

export function useConfirmarExclusao() {
  const [alvo, setAlvo] = useState<{ v: Vigencia; rotulo: string; excluir: () => void } | null>(null);
  const modal = alvo ? (
    <Modal titulo="Excluir vigência futura" subtitulo={alvo.rotulo} onClose={() => setAlvo(null)}
      rodape={<>
        <Botao onClick={() => setAlvo(null)}>Voltar</Botao>
        <Botao perigo onClick={() => { alvo.excluir(); setAlvo(null); }}>Excluir</Botao>
      </>}>
      <p className="text-sm">
        A vigência de {fmtPct(alvo.v.aliquota)} a partir de {dataBr(alvo.v.vigencia_inicio)} ainda não começou e será excluída. A exclusão fica
        registrada no histórico. Se ela encerrou uma vigência anterior, o fim da anterior não é desfeito automaticamente.
      </p>
    </Modal>
  ) : null;
  return { pedir: setAlvo, modal };
}
