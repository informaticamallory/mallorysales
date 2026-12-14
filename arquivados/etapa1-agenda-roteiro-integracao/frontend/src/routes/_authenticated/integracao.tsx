import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { AppLayout } from "@/components/app-layout";
import { apiFetch, supabase } from "@/integrations/supabase/client";
import { dataHora, type ListasCrm } from "@/lib/crm";
import { ENVIO_LABEL, EFEITO_INFO, type Efeito } from "@/lib/pedidos";

export const Route = createFileRoute("/_authenticated/integracao")({
  component: IntegracaoPage,
});

type Carga = {
  id: number; tipo: string; arquivo: string; origem: string; status: "PROCESSANDO" | "SUCESSO" | "PARCIAL" | "FALHA";
  lidos: number; inseridos: number; atualizados: number; inalterados: number; rejeitados: number; avisos: number;
  mensagem: string | null; usuario_nome: string | null; iniciado_em: string; arquivo_guardado: string | null; reprocessa_carga_id: number | null;
};
type Ocorrencia = { id: number; linha: number | null; chave: string | null; nivel: "ERRO" | "AVISO"; mensagem: string; conteudo: string | null };
type Painel = {
  cargas: Carga[]; pendentes: string[]; pasta: string; tipos: string[];
  divergencias: { id: number; codigo_sap: string; razao_social: string; representante_sap: string; vendedor_codigo: string | null; vendedor_nome: string | null }[];
  sem_carteira: { id: number; codigo_sap: string; razao_social: string; representante_sap: string | null }[];
};

const COR_STATUS: Record<Carga["status"], string> = {
  SUCESSO: "bg-emerald-100 text-emerald-700", PARCIAL: "bg-amber-100 text-amber-800", FALHA: "bg-rose-100 text-rose-700", PROCESSANDO: "bg-slate-100 text-slate-600",
};

async function arquivoBase64(file: File) {
  const buffer = await file.arrayBuffer();
  let binario = "";
  const bytes = new Uint8Array(buffer);
  for (let i = 0; i < bytes.length; i += 0x8000) binario += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binario);
}

function IntegracaoPage() {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const user = data.user as { perfil?: string } | null;
      setIsAdmin(String(user?.perfil ?? "").toUpperCase() === "ADMIN");
    });
  }, []);
  if (isAdmin === null) return <AppLayout title="Integração SAP"><p className="text-sm text-muted-foreground">Carregando...</p></AppLayout>;
  if (!isAdmin) {
    return (
      <AppLayout title="Integração SAP">
        <div className="rounded-xl border border-border bg-card p-6">
          <h1 className="text-xl font-semibold">Acesso restrito</h1>
          <p className="mt-2 text-sm text-muted-foreground">A integração com o SAP fica disponível apenas para administradores.</p>
        </div>
      </AppLayout>
    );
  }
  return <IntegracaoAdmin />;
}

function IntegracaoAdmin() {
  const qc = useQueryClient();
  const { data, isLoading, error } = useQuery({ queryKey: ["sap-cadastros"], queryFn: () => apiFetch<Painel>("/api/sap/cadastros") });
  const [aberta, setAberta] = useState<number | null>(null);
  const detalhe = useQuery({
    queryKey: ["sap-carga", aberta],
    queryFn: () => apiFetch<{ carga: Carga; ocorrencias: Ocorrencia[] }>(`/api/sap/cadastros/cargas/${aberta}`),
    enabled: aberta != null,
  });
  const painelDetalhe = useRef<HTMLElement>(null);
  useEffect(() => {
    if (aberta != null && detalhe.data) painelDetalhe.current?.scrollIntoView({ behavior: "smooth", block: "start" });
  }, [aberta, detalhe.data]);
  const atualizar = () => {
    qc.invalidateQueries({ queryKey: ["sap-cadastros"] });
    qc.invalidateQueries({ queryKey: ["sap-carga"] });
    qc.invalidateQueries({ queryKey: ["carteira"] });
  };
  const processar = useMutation({
    mutationFn: () => apiFetch<{ cargas: Carga[]; ignorados: string[] }>("/api/sap/cadastros/processar", { method: "POST" }),
    onSuccess: (r) => {
      toast.success(r.cargas.length ? `${r.cargas.length} arquivo(s) processado(s).` : "Nenhum arquivo na pasta de entrada.");
      if (r.ignorados.length) toast.warning(`Ignorados (nome sem tipo): ${r.ignorados.join(", ")}`);
      atualizar();
    },
    onError: (e: Error) => toast.error(e.message),
  });
  const enviar = useMutation({
    mutationFn: async (file: File) => apiFetch<{ carga: Carga }>("/api/sap/cadastros/enviar", {
      method: "POST", body: JSON.stringify({ fileName: file.name, contentBase64: await arquivoBase64(file) }),
    }),
    onSuccess: (r) => { toast.success(`Carga ${r.carga.id}: ${r.carga.status}`); setAberta(r.carga.id); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const reprocessar = useMutation({
    mutationFn: (id: number) => apiFetch<{ carga: Carga }>(`/api/sap/cadastros/cargas/${id}/reprocessar`, { method: "POST" }),
    onSuccess: (r) => { toast.success(`Reprocessado na carga ${r.carga.id}: ${r.carga.status}`); setAberta(r.carga.id); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <AppLayout title="Integração SAP">
      <div className="space-y-5">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Cadastros do SAP</h1>
            <p className="text-sm text-muted-foreground">Condições de pagamento, produtos, tabelas de preço, preços, clientes, estoque e títulos em aberto.</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <label className="flex min-h-10 cursor-pointer items-center gap-2 rounded-md border border-slate-200 bg-white px-4 text-sm font-medium shadow-sm hover:bg-slate-50">
              <i className="ri-upload-2-line" /> {enviar.isPending ? "Enviando..." : "Enviar arquivo"}
              <input type="file" accept=".csv,.txt" className="hidden" disabled={enviar.isPending}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) enviar.mutate(f); e.currentTarget.value = ""; }} />
            </label>
            <button type="button" onClick={() => processar.mutate()} disabled={processar.isPending}
              className="flex min-h-10 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-600 disabled:opacity-60">
              <i className="ri-refresh-line" /> {processar.isPending ? "Processando..." : `Processar pasta de entrada${data?.pendentes.length ? ` (${data.pendentes.length})` : ""}`}
            </button>
          </div>
        </div>

        <p className="rounded-md bg-amber-50 p-3 text-xs text-amber-900">
          <b>Layout provisório.</b> Arquivos CSV com cabeçalho e separador ";", nome começando pelo tipo ({data?.tipos.join(", ") ?? "…"}),
          por exemplo <code>CLIENTES_20261210.csv</code>. Pasta de entrada: <code className="break-all">{data?.pasta ?? "…"}\entrada</code>.
          O formato precisa ser confirmado com a equipe do SAP.
        </p>

        {isLoading && <p className="text-muted-foreground">Carregando...</p>}
        {error && <p className="text-rose-600">{(error as Error).message}</p>}

        {data && (
          <section className="overflow-x-auto rounded-lg border border-slate-200 bg-card shadow-sm">
            <table className="w-full min-w-[860px] text-sm">
              <thead className="bg-slate-50/80 text-xs uppercase text-slate-500">
                <tr>
                  <th className="px-3 py-2 text-left">Carga</th><th className="px-3 py-2 text-left">Tipo / arquivo</th><th className="px-3 py-2 text-left">Status</th>
                  <th className="px-3 py-2 text-right">Lidos</th><th className="px-3 py-2 text-right">Inseridos</th><th className="px-3 py-2 text-right">Atualizados</th>
                  <th className="px-3 py-2 text-right">Inalterados</th><th className="px-3 py-2 text-right">Rejeitados</th><th className="px-3 py-2 text-right">Avisos</th><th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody>
                {data.cargas.length === 0 && <tr><td colSpan={10} className="py-8 text-center text-muted-foreground">Nenhuma carga executada.</td></tr>}
                {data.cargas.map((c) => (
                  <tr key={c.id} className={`border-t border-slate-100 ${aberta === c.id ? "bg-primary-50/40" : ""}`}>
                    <td className="px-3 py-2">
                      <p className="font-medium">#{c.id}</p>
                      <p className="text-xs text-muted-foreground">{dataHora(c.iniciado_em)}</p>
                    </td>
                    <td className="px-3 py-2">
                      <p>{c.tipo}</p>
                      <p className="text-xs text-muted-foreground">{c.arquivo} · {c.origem === "PASTA" ? "pasta" : c.origem === "ENVIO_MANUAL" ? "envio manual" : `reprocessa #${c.reprocessa_carga_id}`}{c.usuario_nome ? ` · ${c.usuario_nome}` : ""}</p>
                    </td>
                    <td className="px-3 py-2"><span className={`rounded-full px-2 py-0.5 text-xs font-medium ${COR_STATUS[c.status]}`}>{c.status}</span></td>
                    {[c.lidos, c.inseridos, c.atualizados, c.inalterados].map((n, i) => <td key={i} className="px-3 py-2 text-right">{n}</td>)}
                    <td className={`px-3 py-2 text-right ${c.rejeitados ? "font-semibold text-rose-700" : ""}`}>{c.rejeitados}</td>
                    <td className="px-3 py-2 text-right">{c.avisos}</td>
                    <td className="px-3 py-2">
                      <div className="flex justify-end gap-1">
                        <button type="button" onClick={() => setAberta(aberta === c.id ? null : c.id)} className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50">Detalhes</button>
                        {c.arquivo_guardado && (
                          <button type="button" disabled={reprocessar.isPending} onClick={() => reprocessar.mutate(c.id)} className="rounded-md border border-slate-200 px-2 py-1 text-xs hover:bg-slate-50 disabled:opacity-60">Reprocessar</button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}

        {aberta != null && detalhe.data && (
          <section ref={painelDetalhe} className="scroll-mt-4 rounded-lg border border-slate-200 bg-card p-4 shadow-sm">
            <h2 className="text-sm font-semibold">Carga #{detalhe.data.carga.id} — {detalhe.data.carga.arquivo}</h2>
            {detalhe.data.carga.mensagem && <p className="mt-1 text-sm">{detalhe.data.carga.mensagem}</p>}
            {detalhe.data.ocorrencias.length === 0 ? <p className="mt-2 text-sm text-muted-foreground">Sem ocorrências.</p> : (
              <div className="mt-3 overflow-x-auto">
                <table className="w-full min-w-[700px] text-xs">
                  <thead className="text-left text-slate-500"><tr><th className="py-1 pr-3">Nível</th><th className="py-1 pr-3">Linha</th><th className="py-1 pr-3">Chave</th><th className="py-1 pr-3">Mensagem</th><th className="py-1">Conteúdo da linha</th></tr></thead>
                  <tbody>
                    {detalhe.data.ocorrencias.map((o) => (
                      <tr key={o.id} className="border-t border-slate-100 align-top">
                        <td className={`py-1 pr-3 font-medium ${o.nivel === "ERRO" ? "text-rose-700" : "text-amber-700"}`}>{o.nivel}</td>
                        <td className="py-1 pr-3">{o.linha ?? "—"}</td>
                        <td className="py-1 pr-3">{o.chave ?? "—"}</td>
                        <td className="py-1 pr-3">{o.mensagem}</td>
                        <td className="py-1 font-mono text-[11px] text-muted-foreground">{o.conteudo ?? ""}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {data && (data.divergencias.length > 0 || data.sem_carteira.length > 0) && (
          <section className="grid gap-4 lg:grid-cols-2">
            <div className="rounded-lg border border-amber-200 bg-amber-50/50 p-4">
              <h2 className="text-sm font-semibold">Divergência de carteira ({data.divergencias.length})</h2>
              <p className="mb-2 text-xs text-muted-foreground">O SAP informa outro representante. A carteira do CRM foi mantida; corrija na origem ou no cadastro do cliente.</p>
              <ul className="space-y-1 text-sm">
                {data.divergencias.map((d) => (
                  <li key={d.id}><Link to={`/cliente/${d.id}`} className="underline">{d.codigo_sap} {d.razao_social}</Link>: SAP {d.representante_sap} × CRM {d.vendedor_codigo ?? d.vendedor_nome ?? "sem carteira"}</li>
                ))}
                {data.divergencias.length === 0 && <li className="text-muted-foreground">Nenhuma.</li>}
              </ul>
            </div>
            <div className="rounded-lg border border-slate-200 bg-card p-4">
              <h2 className="text-sm font-semibold">Clientes sem carteira ({data.sem_carteira.length})</h2>
              <p className="mb-2 text-xs text-muted-foreground">Nenhum representante os vê. Vincule em Clientes.</p>
              <ul className="space-y-1 text-sm">
                {data.sem_carteira.map((d) => <li key={d.id}>{d.codigo_sap ?? "—"} {d.razao_social}{d.representante_sap ? ` (SAP: ${d.representante_sap})` : ""}</li>)}
              </ul>
            </div>
          </section>
        )}

        <PedidosSapAdmin />
        <RegrasComerciaisAdmin />
        <ListasCrmAdmin />
      </div>
    </AppLayout>
  );
}

function ListasCrmAdmin() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["crm-listas", "todos"], queryFn: () => apiFetch<ListasCrm>("/api/crm/listas?todos=1") });
  const [novoMotivo, setNovoMotivo] = useState("");
  const atualizar = () => qc.invalidateQueries({ queryKey: ["crm-listas"] });
  const salvarMotivo = useMutation({
    mutationFn: ({ id, body }: { id?: number; body: Record<string, unknown> }) =>
      apiFetch(id ? `/api/crm/motivos/${id}` : "/api/crm/motivos", { method: id ? "PATCH" : "POST", body: JSON.stringify(body) }),
    onSuccess: () => { setNovoMotivo(""); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const salvarCanal = useMutation({
    mutationFn: ({ codigo, body }: { codigo: string; body: Record<string, unknown> }) =>
      apiFetch(`/api/crm/canais/${codigo}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: atualizar,
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <section className="grid gap-4 lg:grid-cols-2">
      <div className="rounded-lg border border-slate-200 bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold">Motivos de não venda</h2>
        <p className="mb-2 text-xs text-muted-foreground">Lista inicial do sistema, editável. Motivo desativado some do formulário mas fica no histórico.</p>
        <ul className="space-y-1 text-sm">
          {data?.motivos.map((m) => (
            <li key={m.id} className="flex items-center justify-between gap-2">
              <span className={m.ativo ? "" : "text-muted-foreground line-through"}>{m.descricao}</span>
              <button type="button" onClick={() => salvarMotivo.mutate({ id: m.id, body: { ativo: !m.ativo } })} className="rounded border border-slate-200 px-2 py-0.5 text-xs hover:bg-slate-50">{m.ativo ? "Desativar" : "Ativar"}</button>
            </li>
          ))}
        </ul>
        <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (novoMotivo.trim()) salvarMotivo.mutate({ body: { descricao: novoMotivo } }); }}>
          <input value={novoMotivo} onChange={(e) => setNovoMotivo(e.target.value)} maxLength={120} placeholder="Novo motivo" className="flex-1 rounded-md border border-slate-200 px-3 py-2 text-sm" />
          <button type="submit" className="rounded-md bg-primary px-3 text-sm text-white">Adicionar</button>
        </form>
      </div>
      <div className="rounded-lg border border-slate-200 bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold">Canais de contato</h2>
        <p className="mb-2 text-xs text-muted-foreground">Usados no registro de contato e no tipo de ação da agenda.</p>
        <ul className="space-y-1 text-sm">
          {data?.canais.map((c) => (
            <li key={c.codigo} className="flex items-center justify-between gap-2">
              <span className={c.ativo ? "" : "text-muted-foreground line-through"}>{c.descricao}</span>
              <button type="button" onClick={() => salvarCanal.mutate({ codigo: c.codigo, body: { ativo: !c.ativo } })} className="rounded border border-slate-200 px-2 py-0.5 text-xs hover:bg-slate-50">{c.ativo ? "Desativar" : "Ativar"}</button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

// ─── Fase 2: envios e retornos de pedidos ────────────────────────────────────

type Retorno = {
  id: number; arquivo: string; arquivo_guardado: string | null; linha: number; conteudo: string; referencia: string | null; resultado: string | null;
  numero_sap: string | null; mensagem: string | null; situacao: "APLICADO" | "JA_APLICADO" | "SEM_PEDIDO" | "AMBIGUO" | "INVALIDO" | "CONFLITO";
  observacao: string | null; pedido_id: number | null; numero_interno: string | null; processado_em: string; conferido_em: string | null;
  conferido_por_nome: string | null; processado_por: string;
};
type EnvioPainel = { id: number; pedido_id: number; referencia: string; tentativa: number; arquivo: string; status: string; mensagem: string | null; criado_em: string; atualizado_em: string; numero_interno: string | null; pedido_status: string; cliente_nome: string };
type PainelSap = { retornos: Retorno[]; envios: EnvioPainel[]; pendentes_pasta: string[]; pendencias_retorno: number; pastas: { saida: string; retorno: string }; automatico: string };

const SITUACAO_RETORNO: Record<Retorno["situacao"], { label: string; cor: string }> = {
  APLICADO: { label: "Aplicado", cor: "bg-emerald-100 text-emerald-700" },
  JA_APLICADO: { label: "Já aplicado (sem efeito)", cor: "bg-slate-100 text-slate-600" },
  SEM_PEDIDO: { label: "Sem pedido", cor: "bg-amber-100 text-amber-800" },
  AMBIGUO: { label: "Ambíguo", cor: "bg-amber-100 text-amber-800" },
  INVALIDO: { label: "Inválido", cor: "bg-rose-100 text-rose-700" },
  CONFLITO: { label: "Conflito", cor: "bg-rose-100 text-rose-700" },
};

function PedidosSapAdmin() {
  const qc = useQueryClient();
  const [soPendencias, setSoPendencias] = useState(false);
  const { data, error } = useQuery({
    queryKey: ["sap-integracao", soPendencias],
    queryFn: () => apiFetch<PainelSap>(`/api/sap/integracao${soPendencias ? "?pendencias=1" : ""}`),
    refetchInterval: 30_000,
  });
  const atualizar = () => { qc.invalidateQueries({ queryKey: ["sap-integracao"] }); qc.invalidateQueries({ queryKey: ["pedidos-all"] }); };
  const processar = useMutation({
    mutationFn: () => apiFetch<{ arquivos: { arquivo: string; linhas: { situacao: string }[] }[] }>("/api/sap/retornos/processar", { method: "POST" }),
    onSuccess: (r) => { toast.success(r.arquivos.length ? `${r.arquivos.length} arquivo(s) de retorno lido(s).` : "Nenhum arquivo de retorno na pasta."); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const conferir = useMutation({
    mutationFn: ({ id, observacao, aplicar = false }: { id: number; observacao: string; aplicar?: boolean }) => apiFetch(`/api/sap/retornos/${id}/conferir`, { method: "POST", body: JSON.stringify({ observacao, aplicar }) }),
    onSuccess: (_r, v) => { toast.success(v.aplicar ? "Retorno aplicado ao pedido" : "Retorno marcado como conferido"); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });
  const conferirEnvio = useMutation({
    mutationFn: ({ pedidoId, resultado, observacao }: { pedidoId: number; resultado: "RECEBIDO" | "NAO_RECEBIDO"; observacao: string }) =>
      apiFetch(`/api/pedidos/${pedidoId}/envio/conferir`, { method: "POST", body: JSON.stringify({ resultado, observacao }) }),
    onSuccess: () => { toast.success("Conferência registrada"); atualizar(); },
    onError: (e: Error) => toast.error(e.message),
  });

  return (
    <section className="space-y-3 rounded-lg border border-slate-200 bg-card p-4">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h2 className="text-lg font-semibold">Pedidos: envios e retornos do SAP</h2>
          <p className="text-xs text-muted-foreground">
            Leitura automática do retorno: {data?.automatico ?? "…"}. Pasta de envio <code className="break-all">{data?.pastas.saida ?? "…"}</code>; pasta de retorno <code className="break-all">{data?.pastas.retorno ?? "…"}</code>.
          </p>
          <p className="text-xs text-amber-800">Layout do TXT provisório (código SAP do representante, do cliente e da condição; referência CRM no fim do cabeçalho) até a equipe do SAP enviar o modelo homologado.</p>
        </div>
        <button type="button" onClick={() => processar.mutate()} disabled={processar.isPending}
          className="flex min-h-10 shrink-0 items-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white disabled:opacity-60">
          <i className="ri-download-2-line" /> {processar.isPending ? "Lendo..." : `Ler retornos agora${data?.pendentes_pasta.length ? ` (${data.pendentes_pasta.length})` : ""}`}
        </button>
      </div>
      {error && <p className="text-sm text-rose-600">{(error as Error).message}</p>}

      <div>
        <h3 className="text-sm font-semibold">Envios que pedem atenção ({data?.envios.length ?? 0})</h3>
        <p className="mb-1 text-xs text-muted-foreground">Resultado incerto (conferir no SAP antes de reenviar), falha de comunicação ou enviados aguardando retorno.</p>
        {data && data.envios.length === 0 && <p className="text-sm text-muted-foreground">Nenhum.</p>}
        <ul className="space-y-1 text-sm">
          {data?.envios.map((e) => (
            <li key={e.id} className="flex flex-wrap items-center gap-2 border-b border-slate-100 py-1">
              <Link to="/pedidos" search={{ ver: e.pedido_id } as never} className="font-medium text-primary-700 underline">#{e.numero_interno ?? e.pedido_id}</Link>
              <span>{e.cliente_nome}</span>
              <span className={`rounded-full px-2 py-0.5 text-xs ${e.status === "INCERTO" || e.status === "PREPARANDO" ? "bg-amber-100 text-amber-800" : e.status === "FALHA" ? "bg-rose-100 text-rose-700" : "bg-blue-100 text-blue-700"}`}>{ENVIO_LABEL[e.status] ?? e.status}</span>
              <span className="text-xs text-muted-foreground">tentativa {e.tentativa} · {e.arquivo} · {dataHora(e.atualizado_em)}</span>
              {["INCERTO", "PREPARANDO"].includes(e.status) && (
                <span className="ml-auto flex gap-1">
                  <button type="button" className="rounded-md border border-slate-200 px-2 py-1 text-xs" onClick={() => conferirEnvio.mutate({ pedidoId: e.pedido_id, resultado: "RECEBIDO", observacao: window.prompt("Observação (opcional):") ?? "" })}>SAP recebeu</button>
                  <button type="button" className="rounded-md border border-slate-200 px-2 py-1 text-xs" onClick={() => conferirEnvio.mutate({ pedidoId: e.pedido_id, resultado: "NAO_RECEBIDO", observacao: window.prompt("Observação (opcional):") ?? "" })}>SAP não recebeu</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </div>

      <div>
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Retornos lidos {data?.pendencias_retorno ? <span className="ml-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-800">{data.pendencias_retorno} para conferir</span> : null}</h3>
          <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={soPendencias} onChange={(e) => setSoPendencias(e.target.checked)} /> Só pendências</label>
        </div>
        <div className="mt-1 overflow-x-auto">
          <table className="w-full min-w-[820px] text-xs">
            <thead className="text-left text-muted-foreground"><tr><th className="py-1">Quando</th><th>Arquivo/linha</th><th>Referência</th><th>Resultado</th><th>Situação</th><th>Pedido</th><th>Observação</th><th /></tr></thead>
            <tbody>
              {data?.retornos.length === 0 && <tr><td colSpan={8} className="py-3 text-muted-foreground">Nenhum retorno.</td></tr>}
              {data?.retornos.map((r) => {
                const s = SITUACAO_RETORNO[r.situacao];
                const pendente = ["SEM_PEDIDO", "AMBIGUO", "INVALIDO", "CONFLITO"].includes(r.situacao) && !r.conferido_em;
                return (
                  <tr key={r.id} className="border-t border-slate-100 align-top">
                    <td className="py-1 pr-2">{dataHora(r.processado_em)}<span className="block text-muted-foreground">{r.processado_por}</span></td>
                    <td className="pr-2"><span className="break-all">{r.arquivo}</span>:{r.linha}<code className="block max-w-[220px] truncate text-muted-foreground" title={r.conteudo}>{r.conteudo}</code></td>
                    <td className="pr-2">{r.referencia ?? "—"}</td>
                    <td className="pr-2">{r.resultado ?? "—"}{r.numero_sap ? ` · ${r.numero_sap}` : ""}{r.mensagem ? <span className="block text-muted-foreground">{r.mensagem}</span> : null}</td>
                    <td className="pr-2"><span className={`rounded-full px-2 py-0.5 ${s.cor}`}>{s.label}</span></td>
                    <td className="pr-2">{r.pedido_id ? <Link to="/pedidos" search={{ ver: r.pedido_id } as never} className="text-primary-700 underline">#{r.numero_interno ?? r.pedido_id}</Link> : "—"}</td>
                    <td className="pr-2">{r.observacao ?? ""}{r.conferido_em ? <span className="block text-muted-foreground">Conferido por {r.conferido_por_nome} em {dataHora(r.conferido_em)}</span> : null}</td>
                    <td className="space-y-1">
                      {pendente && <button type="button" className="block rounded-md border border-slate-200 px-2 py-1" onClick={() => { const obs = window.prompt("O que foi verificado?"); if (obs != null) conferir.mutate({ id: r.id, observacao: obs }); }}>Marcar conferido</button>}
                      {pendente && r.situacao === "CONFLITO" && r.observacao?.startsWith("Retorno idêntico") && (
                        <button type="button" title="Use só depois de confirmar no SAP que é uma resposta nova para a tentativa atual" className="block rounded-md border border-amber-300 bg-amber-50 px-2 py-1"
                          onClick={() => { const obs = window.prompt("Confirmou no SAP que é uma resposta nova? Descreva a conferência:"); if (obs) conferir.mutate({ id: r.id, observacao: obs, aplicar: true }); }}>Aplicar (resposta nova)</button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}

// ─── Fase 2: efeito de cada regra comercial ─────────────────────────────────

type Regra = { codigo: string; descricao: string; efeito: Efeito; validade_horas: number | null; atualizado_em: string | null; atualizado_por_nome: string | null };

function RegrasComerciaisAdmin() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["regras-comerciais"], queryFn: () => apiFetch<{ regras: Regra[]; podeEditar: boolean }>("/api/regras-comerciais") });
  const salvar = useMutation({
    mutationFn: ({ codigo, ...body }: { codigo: string; efeito?: Efeito; validade_horas?: number }) =>
      apiFetch(`/api/regras-comerciais/${codigo}`, { method: "PATCH", body: JSON.stringify(body) }),
    onSuccess: () => { toast.success("Regra atualizada"); qc.invalidateQueries({ queryKey: ["regras-comerciais"] }); },
    onError: (e: Error) => toast.error(e.message),
  });
  return (
    <section className="space-y-2 rounded-lg border border-slate-200 bg-card p-4">
      <h2 className="text-lg font-semibold">Regras comerciais do pedido</h2>
      <p className="text-xs text-muted-foreground">
        Efeito de cada regra: <b>Aviso</b> (só informa), <b>Aprovação</b> (o gerente da equipe precisa aprovar) ou <b>Bloqueio</b> (o representante precisa corrigir).
        Regras "indisponível" valem quando o SAP não informou o dado ou ele é mais velho que a validade. O padrão de fábrica é Aprovação; ajuste conforme a política comercial confirmada.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead className="text-left text-xs text-muted-foreground"><tr><th className="py-1">Regra</th><th>Efeito</th><th>Validade do dado</th><th>Última alteração</th></tr></thead>
          <tbody>
            {data?.regras.map((r) => (
              <tr key={r.codigo} className="border-t border-slate-100">
                <td className="py-2 pr-2">{r.descricao}<span className="block text-xs text-muted-foreground">{r.codigo}</span></td>
                <td className="pr-2">
                  <select value={r.efeito} disabled={salvar.isPending} onChange={(e) => salvar.mutate({ codigo: r.codigo, efeito: e.target.value as Efeito })} className="rounded-md border border-slate-200 px-2 py-1 text-sm" aria-label={`Efeito de ${r.descricao}`}>
                    {(Object.keys(EFEITO_INFO) as Efeito[]).map((ef) => <option key={ef} value={ef}>{EFEITO_INFO[ef].label}</option>)}
                  </select>
                </td>
                <td className="pr-2">{r.validade_horas == null ? "—" : (
                  <input type="number" min={1} max={2160} defaultValue={r.validade_horas} aria-label={`Validade em horas de ${r.descricao}`}
                    onBlur={(e) => { const v = Number(e.target.value); if (v !== r.validade_horas) salvar.mutate({ codigo: r.codigo, validade_horas: v }); }}
                    className="w-20 rounded-md border border-slate-200 px-2 py-1 text-sm" />
                )}{r.validade_horas != null && <span className="ml-1 text-xs text-muted-foreground">horas</span>}</td>
                <td className="text-xs text-muted-foreground">{r.atualizado_por_nome ? `${r.atualizado_por_nome} · ${dataHora(r.atualizado_em)}` : "Padrão de fábrica"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
