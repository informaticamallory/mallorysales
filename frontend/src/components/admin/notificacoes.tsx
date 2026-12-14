// Etapa 2: notificações por e-mail de novo cliente — destinatários (Administração de Vendas e Financeiro),
// resultado de cada envio, falhas que exigem intervenção e reenvio só para quem ficou pendente.
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { dataHora } from "@/lib/crm";
import { gruposApi, type EnvioAviso, type GrupoDestinatarios } from "@/lib/grupos";
import { Cabecalho, IconeAcao, Tabela, td, th, useHistorico } from "./comum";

const SITUACAO: Record<EnvioAviso["situacao"], { label: string; cor: string }> = {
  ENVIADO: { label: "Enviado", cor: "bg-emerald-100 text-emerald-700" },
  PENDENTE: { label: "Nova tentativa agendada", cor: "bg-sky-100 text-sky-800" },
  ENVIANDO: { label: "Enviando", cor: "bg-sky-100 text-sky-800" },
  FALHA: { label: "Falha: exige intervenção", cor: "bg-rose-100 text-rose-700" },
};

export function AbaNotificacoes() {
  const qc = useQueryClient();
  const [filtro, setFiltro] = useState<"" | "FALHA" | "PENDENTE" | "ENVIADO">("");
  const [tentativasDe, setTentativasDe] = useState<EnvioAviso | null>(null);
  const historico = useHistorico();
  const dest = useQuery({ queryKey: ["notif-destinatarios"], queryFn: gruposApi.destinatarios });
  const envios = useQuery({ queryKey: ["notif-envios", filtro], queryFn: () => gruposApi.envios(filtro || undefined) });
  const atualizar = () => { qc.invalidateQueries({ queryKey: ["notif-envios"] }); qc.invalidateQueries({ queryKey: ["notif-destinatarios"] }); };

  const reenviar = useMutation({
    mutationFn: (id: number) => gruposApi.reenviar(id),
    onSuccess: (r) => { (r.envio.situacao === "ENVIADO" ? toast.success : toast.error)(r.mensagem); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const processar = useMutation({
    mutationFn: gruposApi.processar,
    onSuccess: (r) => { toast.success(`Fila processada: ${r.enviados} enviado(s), ${r.reagendados} reagendado(s), ${r.falhas} falha(s).`); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });

  const c = envios.data?.contadores;
  return (
    <div className="space-y-5">
      <Cabecalho titulo="Notificações por e-mail"
        descricao="Cada cliente novo gera um único aviso para a Administração de Vendas e outro para o Financeiro. Falhas temporárias são tentadas de novo automaticamente."
        acao={<Botao onClick={() => processar.mutate()} disabled={processar.isPending}>{processar.isPending ? "Processando..." : "Processar fila agora"}</Botao>} />

      {dest.data && !dest.data.smtp_configurado && (
        <p className="rounded-md bg-amber-50 p-3 text-sm text-amber-800"><i className="ri-error-warning-line" /> O servidor de e-mail (SMTP) não está configurado neste ambiente: os avisos ficam com falha até a configuração no .env da API.</p>
      )}

      <div className="grid gap-3 md:grid-cols-2">
        {dest.data?.grupos.map((g) => <Destinatarios key={g.codigo} grupo={g} onSalvo={atualizar} onHistorico={() => historico.abrir({ entidade: "notificacao_destinatarios", id: g.codigo, titulo: `Destinatários: ${g.nome}` })} />)}
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {([["", "Todos"], ["FALHA", `Falhas${c ? ` (${c.falhas})` : ""}`], ["PENDENTE", `Pendentes${c ? ` (${c.pendentes})` : ""}`], ["ENVIADO", `Enviados${c ? ` (${c.enviados})` : ""}`]] as const).map(([v, l]) => (
          <button key={v} type="button" aria-pressed={filtro === v} onClick={() => setFiltro(v)}
            className={`min-h-9 rounded-full border px-3 text-sm ${filtro === v ? "border-primary bg-primary/10 font-medium text-primary-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"} ${v === "FALHA" && c?.falhas ? "text-rose-700" : ""}`}>
            {l}
          </button>
        ))}
      </div>

      <Tabela colunas={6} vazia={envios.isLoading ? "Carregando..." : envios.data?.envios.length ? null : "Nenhum envio."}>
        <thead className="bg-muted/60"><tr>
          <th className={th}>Ações</th><th className={th}>Cliente</th><th className={th}>Área</th><th className={th}>Situação</th><th className={th}>Destinatários</th><th className={th}>Detalhe</th>
        </tr></thead>
        <tbody>
          {envios.data?.envios.map((e) => (
            <tr key={e.id} className="border-t border-border">
              <td className={td}>
                <div className="flex gap-1.5">
                  {(e.situacao === "FALHA" || e.situacao === "PENDENTE") && (
                    <button type="button" disabled={reenviar.isPending} onClick={() => reenviar.mutate(e.id)}
                      className="min-h-9 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary-600 disabled:opacity-60">Reenviar</button>
                  )}
                  <IconeAcao icone="ri-list-check-2" titulo="Tentativas" onClick={() => setTentativasDe(e)} />
                </div>
              </td>
              <td className={td}>
                <Link to="/cliente/$clienteId" params={{ clienteId: String(e.cliente_id) }} className="font-medium text-primary-700 underline">{e.cliente_nome ?? `Cliente ${e.cliente_id}`}</Link>
                <p className="text-xs text-muted-foreground">gerado em {dataHora(e.criado_em)}</p>
              </td>
              <td className={td}>{e.grupo_nome}</td>
              <td className={td}>
                <span className={`rounded-full px-2 py-0.5 text-xs ${SITUACAO[e.situacao].cor}`}>{SITUACAO[e.situacao].label}</span>
                <p className="mt-1 text-xs text-muted-foreground">
                  {e.tentativas_total ?? e.tentativas} tentativa{(e.tentativas_total ?? e.tentativas) === 1 ? "" : "s"}
                  {e.enviado_em && ` · enviado em ${dataHora(e.enviado_em)}`}
                  {e.situacao === "PENDENTE" && e.proxima_tentativa_em && ` · próxima em ${dataHora(e.proxima_tentativa_em)}`}
                </p>
              </td>
              <td className={`${td} max-w-[14rem] break-words text-xs`}>{e.destinatarios ?? "—"}</td>
              <td className={`${td} max-w-[18rem] break-words text-xs ${e.situacao === "FALHA" ? "text-rose-700" : "text-muted-foreground"}`}>{e.ultimo_erro ?? "—"}</td>
            </tr>
          ))}
        </tbody>
      </Tabela>

      {tentativasDe && <TentativasModal envio={tentativasDe} onClose={() => setTentativasDe(null)} />}
      {historico.modal}
    </div>
  );
}

function Destinatarios({ grupo, onSalvo, onHistorico }: { grupo: GrupoDestinatarios; onSalvo: () => void; onHistorico: () => void }) {
  const [texto, setTexto] = useState(grupo.emails.join("\n"));
  useEffect(() => setTexto(grupo.emails.join("\n")), [grupo.emails]);
  const salvar = useMutation({
    mutationFn: () => gruposApi.salvarDestinatarios(grupo.codigo, texto.split(/[\s,;]+/).map((s) => s.trim()).filter(Boolean)),
    onSuccess: () => { toast.success(`Destinatários de ${grupo.nome} salvos.`); onSalvo(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const mudou = texto.split(/[\s,;]+/).filter(Boolean).join(",") !== grupo.emails.join(",");
  return (
    <div className="rounded-lg border border-slate-200 bg-card p-3 shadow-sm">
      <div className="mb-1 flex items-center justify-between">
        <h3 className="text-sm font-semibold">{grupo.nome}</h3>
        <IconeAcao icone="ri-history-line" titulo="Histórico de alterações" onClick={onHistorico} />
      </div>
      <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} placeholder="Um e-mail por linha"
        aria-label={`E-mails de ${grupo.nome}`}
        className="w-full rounded-md border border-slate-200 bg-white px-3 py-2 font-mono text-xs focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20" />
      <div className="mt-1 flex items-center justify-between gap-2">
        <p className={`text-xs ${grupo.emails.length ? "text-muted-foreground" : "font-medium text-rose-700"}`}>
          {grupo.emails.length ? `${grupo.emails.length} destinatário(s) ativo(s)` : "Sem destinatário: os avisos desta área vão falhar."}
        </p>
        <Botao primario onClick={() => salvar.mutate()} disabled={!mudou || salvar.isPending}>{salvar.isPending ? "Salvando..." : "Salvar"}</Botao>
      </div>
    </div>
  );
}

const RESULTADO: Record<string, string> = { ENVIADO: "Enviado", ERRO_TEMPORARIO: "Erro temporário", ERRO_PERMANENTE: "Erro permanente", SEM_DESTINATARIO: "Sem destinatário" };

function TentativasModal({ envio, onClose }: { envio: EnvioAviso; onClose: () => void }) {
  const { data, isLoading } = useQuery({ queryKey: ["notif-tentativas", envio.id], queryFn: () => gruposApi.tentativas(envio.id) });
  return (
    <Modal titulo={`Tentativas: ${envio.grupo_nome}`} subtitulo={envio.cliente_nome ?? undefined} onClose={onClose} rodape={<Botao onClick={onClose}>Fechar</Botao>}>
      {isLoading && <p className="text-sm text-muted-foreground">Carregando...</p>}
      <ul className="space-y-2">
        {data?.tentativas.map((t) => (
          <li key={t.id} className="rounded-md border border-slate-200 p-2 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full px-2 py-0.5 text-xs ${t.resultado === "ENVIADO" ? "bg-emerald-100 text-emerald-700" : "bg-rose-100 text-rose-700"}`}>{RESULTADO[t.resultado] ?? t.resultado}</span>
              <span className="text-xs text-muted-foreground">{dataHora(t.criado_em)}{t.usuario_nome ? ` · reenviado por ${t.usuario_nome}` : " · automático"}</span>
            </div>
            {t.destinatarios && <p className="mt-1 text-xs">Para: {t.destinatarios}</p>}
            {t.detalhe && <p className="mt-0.5 break-words text-xs text-muted-foreground">{t.detalhe}</p>}
          </li>
        ))}
        {data && data.tentativas.length === 0 && <li className="text-sm text-muted-foreground">Nenhuma tentativa ainda.</li>}
      </ul>
    </Modal>
  );
}
