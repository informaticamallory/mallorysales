// Painéis reutilizados pela tela de pedidos, pela ficha do cliente e pela fila de aprovação (Fase 2).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  arquivoParaBase64, dataHoraBr, EFEITO_INFO, pedidosApi, TAMANHO_MAX_ANEXO, tamanhoArquivo,
  type Anexo, type Ocorrencia, type Revalidacao,
} from "@/lib/pedidos";

// Lista as regras comerciais acionadas, com o efeito e o que o representante pode fazer.
const RESUMO_EFEITO = { BLOQUEIO: ["bloqueio", "bloqueios"], APROVACAO: ["pede aprovação", "pedem aprovação"], AVISO: ["aviso", "avisos"] } as const;

// recolhivel: mostra o botão Ocultar/Mostrar e sempre abre oculto (só o resumo por tipo); Mostrar vale só para aquela tela.
export function RegrasPainel({ ocorrencias, titulo = "Regras comerciais", vazio, recolhivel = false }: { ocorrencias: Ocorrencia[]; titulo?: string; vazio?: string; recolhivel?: boolean }) {
  const [ocultas, setOcultas] = useState(recolhivel);
  const alternar = () => setOcultas((v) => !v);
  if (!ocorrencias.length) {
    return vazio ? (
      <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <i className="ri-checkbox-circle-line mr-1" />{vazio}
      </div>
    ) : null;
  }
  const ordem = { BLOQUEIO: 0, APROVACAO: 1, AVISO: 2 } as const;
  const lista = [...ocorrencias].sort((a, b) => ordem[a.efeito] - ordem[b.efeito]);
  const botao = recolhivel && (
    <button type="button" onClick={alternar} aria-expanded={!ocultas} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-slate-50">
      <i className={ocultas ? "ri-eye-line" : "ri-eye-off-line"} />{ocultas ? "Mostrar" : "Ocultar"}
    </button>
  );
  if (recolhivel && ocultas) {
    const resumo = (Object.keys(ordem) as (keyof typeof ordem)[])
      .map((ef) => ({ ef, n: lista.filter((o) => o.efeito === ef).length })).filter((x) => x.n > 0);
    return (
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 px-3 py-2" role="status">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-semibold">Regras comerciais</span>
          {resumo.map(({ ef, n }) => (
            <span key={ef} className={`rounded-full border px-2 py-0.5 text-xs font-medium ${EFEITO_INFO[ef].cor}`}>{n} {RESUMO_EFEITO[ef][n === 1 ? 0 : 1]}</span>
          ))}
        </div>
        {botao}
      </div>
    );
  }
  return (
    <div className="space-y-2" role="status">
      <div className="flex items-center justify-between gap-2"><p className="text-sm font-semibold">{titulo}</p>{botao}</div>
      {lista.map((o) => {
        const info = EFEITO_INFO[o.efeito];
        return (
          <div key={o.regra} className={`rounded-md border px-3 py-2 text-sm ${info.cor}`}>
            <div className="flex flex-wrap items-center gap-2">
              <i className={info.icone} />
              <span className="font-semibold">{o.titulo}</span>
              <span className="rounded-full bg-white/70 px-2 py-0.5 text-xs font-medium">{info.label}</span>
              {o.responsavel === "COMERCIAL" && <span className="rounded-full bg-white/70 px-2 py-0.5 text-xs font-medium">Conferência do Comercial</span>}
            </div>
            <p className="mt-1">{o.mensagem}</p>
            <p className="mt-0.5 text-xs opacity-80">{o.efeito === "AVISO" && o.responsavel === "COMERCIAL" ? "Não impede a venda; o Comercial confere." : info.acao}</p>
          </div>
        );
      })}
    </div>
  );
}

// Diferenças encontradas ao converter orçamento ou repetir pedido (revisar antes de confirmar).
export function RevalidacaoPainel({ revalidacao }: { revalidacao: Revalidacao }) {
  const { alteracoes, removidos, origem } = revalidacao;
  const origemTxt = origem.tipo === "ORCAMENTO" ? `orçamento #${origem.numero ?? origem.id}` : `pedido #${origem.numero ?? origem.id}`;
  if (!alteracoes.length && !removidos.length) {
    return (
      <div className="rounded-md border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800">
        <i className="ri-checkbox-circle-line mr-1" />Copiado do {origemTxt}: preços, itens e condições continuam os mesmos.
      </div>
    );
  }
  return (
    <div role="alert" className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
      <p className="font-semibold"><i className="ri-alert-line mr-1" />Revise antes de confirmar: o {origemTxt} mudou em relação aos dados atuais.</p>
      {alteracoes.length > 0 && (
        <ul className="mt-2 list-disc space-y-0.5 pl-5">{alteracoes.map((a, i) => <li key={i}>{a.mensagem}</li>)}</ul>
      )}
      {removidos.length > 0 && (
        <>
          <p className="mt-2 font-medium">Itens indisponíveis (não foram copiados):</p>
          <ul className="list-disc space-y-0.5 pl-5">{removidos.map((r) => <li key={r.produto_id}>{r.descricao}{r.codigo ? ` (${r.codigo})` : ""} — {r.mensagem}</li>)}</ul>
        </>
      )}
      <p className="mt-2 text-xs">O {origemTxt} não foi alterado.</p>
    </div>
  );
}

const TIPOS_ACEITOS = ["application/pdf", "image/png", "image/jpeg"];

// Anexos do cliente (opcionalmente filtrados/vinculados a um pedido). Permissão é conferida no backend.
// compacto: faixa única (aba Histórico & Observações do pedido) com os arquivos em etiquetas.
export function AnexosPainel({ clienteId, pedidoId, podeAnexar = true, compacto = false }: { clienteId: number; pedidoId?: number; podeAnexar?: boolean; compacto?: boolean }) {
  const qc = useQueryClient();
  const input = useRef<HTMLInputElement>(null);
  const chave = ["anexos", clienteId];
  const { data, isLoading, error } = useQuery({ queryKey: chave, queryFn: () => pedidosApi.anexosCliente(clienteId) });
  const anexos = (data ?? []).filter((a) => !pedidoId || a.pedido_id === pedidoId);

  const enviar = useMutation({
    mutationFn: async (file: File) => {
      if (!TIPOS_ACEITOS.includes(file.type) && !/\.(pdf|png|jpe?g)$/i.test(file.name)) throw new Error("Tipo de arquivo não aceito. Envie PDF, JPG ou PNG.");
      if (file.size > TAMANHO_MAX_ANEXO) throw new Error(`Arquivo com ${tamanhoArquivo(file.size)}: o limite é 10 MB.`);
      if (file.size === 0) throw new Error("O arquivo está vazio.");
      return pedidosApi.anexar(clienteId, { nome: file.name, conteudo_base64: await arquivoParaBase64(file), pedido_id: pedidoId ?? null });
    },
    onSuccess: (r) => { toast.success(`Anexado: ${r.anexo.nome}`); qc.invalidateQueries({ queryKey: chave }); },
    onError: (e: Error) => toast.error(e.message),
  });
  const remover = useMutation({
    mutationFn: async (a: Anexo) => {
      if (!window.confirm(`Remover o anexo "${a.nome}"?`)) return false;
      await pedidosApi.removerAnexo(a.id);
      return true;
    },
    onSuccess: (ok) => { if (ok) { toast.success("Anexo removido"); qc.invalidateQueries({ queryKey: chave }); } },
    onError: (e: Error) => toast.error(e.message),
  });

  const campoArquivo = (
    <input ref={input} type="file" accept=".pdf,.png,.jpg,.jpeg,application/pdf,image/png,image/jpeg" className="hidden"
      onChange={(e) => { const f = e.target.files?.[0]; if (f) enviar.mutate(f); e.currentTarget.value = ""; }} />
  );
  if (compacto) {
    return (
      <div className="rounded-xl border border-dashed border-slate-300 px-3.5 py-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex items-center gap-1.5 text-xs text-slate-500">
            <i className="ri-attachment-2 text-sm" aria-hidden />
            <span><strong className="font-semibold text-slate-700">Anexos do {pedidoId ? "pedido" : "cliente"} ({anexos.length})</strong> · PDF, JPG ou PNG, até 10 MB</span>
          </p>
          {podeAnexar && (
            <>
              {campoArquivo}
              <button type="button" disabled={enviar.isPending} onClick={() => input.current?.click()}
                className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">
                <i className="ri-add-line" aria-hidden />{enviar.isPending ? "Enviando..." : "Anexar arquivo"}
              </button>
            </>
          )}
        </div>
        {error && <p className="mt-1.5 text-xs text-rose-600">{(error as Error).message}</p>}
        {anexos.length > 0 && (
          <ul className="mt-2 flex flex-wrap gap-1.5">
            {anexos.map((a) => (
              <li key={a.id} className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-slate-200 bg-white py-0.5 pl-2 pr-1 text-xs"
                title={`${tamanhoArquivo(a.tamanho)} · ${dataHoraBr(a.criado_em)}${a.usuario_nome ? ` · ${a.usuario_nome}` : ""}`}>
                <i className={a.tipo_mime === "application/pdf" ? "ri-file-pdf-2-line text-rose-600" : "ri-image-line text-sky-600"} aria-hidden />
                <button type="button" onClick={() => pedidosApi.baixarAnexo(a).catch((e: Error) => toast.error(e.message))} className="min-w-0 truncate font-medium text-primary-700 hover:underline">{a.nome}</button>
                <span className="shrink-0 text-[10px] text-slate-400">{tamanhoArquivo(a.tamanho)}</span>
                {podeAnexar && (
                  <button type="button" aria-label={`Remover ${a.nome}`} onClick={() => remover.mutate(a)} className="h-5 w-5 shrink-0 rounded text-slate-400 hover:bg-rose-50 hover:text-rose-600">×</button>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold">Anexos{pedidoId ? " do pedido" : " do cliente"}</p>
        {podeAnexar && (
          <>
            {campoArquivo}
            <button type="button" disabled={enviar.isPending} onClick={() => input.current?.click()}
              className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60">
              <i className="ri-attachment-2" />{enviar.isPending ? "Enviando..." : "Anexar arquivo"}
            </button>
          </>
        )}
      </div>
      <p className="text-xs text-muted-foreground">PDF, JPG ou PNG, até 10 MB.</p>
      {isLoading && <p className="text-sm text-muted-foreground">Carregando...</p>}
      {error && <p className="text-sm text-rose-600">{(error as Error).message}</p>}
      {!isLoading && !error && anexos.length === 0 && <p className="text-sm text-muted-foreground">Nenhum anexo.</p>}
      <ul className="space-y-1">
        {anexos.map((a) => (
          <li key={a.id} className="flex items-center gap-2 rounded-md border border-slate-200 bg-white px-3 py-2 text-sm">
            <i className={a.tipo_mime === "application/pdf" ? "ri-file-pdf-2-line text-rose-600" : "ri-image-line text-sky-600"} />
            <button type="button" onClick={() => pedidosApi.baixarAnexo(a).catch((e: Error) => toast.error(e.message))} className="min-w-0 flex-1 truncate text-left font-medium text-primary-700 hover:underline">{a.nome}</button>
            <span className="hidden text-xs text-muted-foreground sm:inline">
              {tamanhoArquivo(a.tamanho)} · {dataHoraBr(a.criado_em)}{a.usuario_nome ? ` · ${a.usuario_nome}` : ""}{!pedidoId && a.numero_pedido ? ` · pedido #${a.numero_pedido}` : ""}
            </span>
            {podeAnexar && (
              <button type="button" title="Remover" aria-label={`Remover ${a.nome}`} onClick={() => remover.mutate(a)} className="h-8 w-8 rounded-md text-slate-400 hover:bg-rose-50 hover:text-rose-600"><i className="ri-delete-bin-line" /></button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
