// Etapa 2: situação do cadastro de cliente novo, na ficha do cliente.
// Admin conclui ou aponta pendência; quem tem o cliente na carteira devolve para análise depois de corrigir.
// Mudar a situação não envia novo e-mail (o aviso sai uma única vez, na inclusão).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { dataHora } from "@/lib/crm";
import { gruposApi, SITUACAO_CADASTRO, type SituacaoCadastro } from "@/lib/grupos";

export function SeloCadastro({ situacao }: { situacao: string | null | undefined }) {
  const s = situacao ? SITUACAO_CADASTRO[situacao as SituacaoCadastro] : null;
  if (!s) return null;
  return <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.cor}`}>Cadastro: {s.label}</span>;
}

const AVISO: Record<string, string> = { ENVIADO: "enviado", PENDENTE: "aguardando envio", ENVIANDO: "enviando", FALHA: "falhou (o Admin foi avisado)" };

export function CadastroSituacao({ clienteId }: { clienteId: number }) {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["cadastro-cliente", clienteId], queryFn: () => gruposApi.cadastroDoCliente(clienteId) });
  const [obs, setObs] = useState("");
  const atualizar = () => {
    qc.invalidateQueries({ queryKey: ["cadastro-cliente", clienteId] });
    qc.invalidateQueries({ queryKey: ["cadastros"] });
    // Selo do cabeçalho da ficha (a chave usa o id como veio da URL).
    qc.invalidateQueries({ queryKey: ["ficha"] });
    setObs("");
  };
  const analisar = useMutation({
    mutationFn: (situacao: SituacaoCadastro) => gruposApi.analisar(clienteId, { situacao, observacao: obs.trim() || undefined }),
    onSuccess: () => { toast.success("Situação do cadastro atualizada."); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const devolver = useMutation({
    mutationFn: () => gruposApi.devolver(clienteId, obs.trim() || undefined),
    onSuccess: () => { toast.success("Cadastro devolvido para análise."); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  if (!data?.situacao) return null;
  const s = SITUACAO_CADASTRO[data.situacao];
  const ocupado = analisar.isPending || devolver.isPending;

  return (
    <section className={`rounded-lg border p-3 text-sm shadow-sm ${data.situacao === "PENDENCIA" ? "border-amber-300 bg-amber-50" : "border-slate-200 bg-card"}`}>
      <div className="flex flex-wrap items-center gap-2">
        <i className="ri-file-user-line" />
        <span className="font-semibold">Cadastro de cliente novo</span>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.cor}`}>{s.label}</span>
        {data.situacao_em && <span className="text-xs text-muted-foreground">desde {dataHora(data.situacao_em)}</span>}
      </div>
      {data.observacao && <p className="mt-1.5 whitespace-pre-wrap">{data.situacao === "PENDENCIA" ? <b>Pendência: </b> : <b>Observação: </b>}{data.observacao}</p>}
      {data.avisos.length > 0 && (
        <p className="mt-1.5 text-xs text-muted-foreground">
          Aviso por e-mail: {data.avisos.map((a) => `${a.grupo_nome} ${AVISO[a.situacao] ?? a.situacao}`).join(" · ")}
        </p>
      )}
      {(data.pode_analisar || data.pode_devolver) && (
        <div className="mt-2 space-y-2">
          <textarea value={obs} onChange={(e) => setObs(e.target.value)} rows={2} maxLength={500}
            placeholder={data.pode_analisar ? "Observação (obrigatória para apontar pendência)" : "O que foi corrigido (opcional)"}
            className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 text-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20" />
          <div className="flex flex-wrap gap-2">
            {data.pode_analisar && data.situacao !== "CONCLUIDO" && (
              <button type="button" disabled={ocupado} onClick={() => analisar.mutate("CONCLUIDO")}
                className="min-h-9 rounded-md bg-emerald-600 px-3 text-xs font-medium text-white hover:bg-emerald-700 disabled:opacity-60">Concluir cadastro</button>
            )}
            {data.pode_analisar && (
              <button type="button" disabled={ocupado} onClick={() => analisar.mutate("PENDENCIA")}
                className="min-h-9 rounded-md border border-amber-400 bg-white px-3 text-xs font-medium text-amber-800 hover:bg-amber-50 disabled:opacity-60">Apontar pendência</button>
            )}
            {data.pode_analisar && data.situacao !== "EM_ANALISE" && (
              <button type="button" disabled={ocupado} onClick={() => analisar.mutate("EM_ANALISE")}
                className="min-h-9 rounded-md border border-slate-200 bg-white px-3 text-xs hover:bg-slate-50 disabled:opacity-60">Voltar para em análise</button>
            )}
            {!data.pode_analisar && data.pode_devolver && (
              <button type="button" disabled={ocupado} onClick={() => devolver.mutate()}
                className="min-h-9 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary-600 disabled:opacity-60">Pendência resolvida: devolver para análise</button>
            )}
          </div>
          {!data.pode_analisar && <p className="text-xs text-muted-foreground">Anexe os documentos que faltam na aba Anexos antes de devolver.</p>}
        </div>
      )}
    </section>
  );
}
