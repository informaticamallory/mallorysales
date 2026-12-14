import { createFileRoute, Link, useNavigate, useParams } from "@tanstack/react-router";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { AnexosPainel } from "@/components/pedido-paineis";
import { novaChave, pedidosApi } from "@/lib/pedidos";
import { AppLayout } from "@/components/app-layout";
import { FecharRetornoModal, RegistrarContatoModal, RetornoModal } from "@/components/crm-modais";
import { CANAL_ICONE, crmApi, dataCurta, dataHora, RESULTADO_COR, SITUACAO_RETORNO, somenteDigitos, textoCompra, type Retorno } from "@/lib/crm";
import { fmtDate, fmtMoney, getPedidoStatus } from "@/lib/format";

export const Route = createFileRoute("/_authenticated/cliente/$clienteId")({
  component: FichaClientePage,
});

const ABAS = [
  { chave: "historico", label: "Histórico" },
  { chave: "retornos", label: "Retornos" },
  { chave: "pedidos", label: "Pedidos e orçamentos" },
  { chave: "anexos", label: "Anexos" },
  { chave: "dados", label: "Dados" },
] as const;

function FichaClientePage() {
  const { clienteId } = useParams({ strict: false }) as { clienteId: string };
  const { data, isLoading, error } = useQuery({
    queryKey: ["ficha", clienteId],
    queryFn: () => crmApi.ficha(clienteId),
    enabled: /^\d+$/.test(clienteId),
    // 404/403 não muda tentando de novo: mostra a mensagem na hora
    retry: (tentativas, erro) => !((erro as { status?: number }).status! < 500) && tentativas < 2,
  });
  const [aba, setAba] = useState<(typeof ABAS)[number]["chave"]>("historico");
  const [contato, setContato] = useState<{ retorno?: Retorno | null } | null>(null);
  const [novoRetorno, setNovoRetorno] = useState(false);
  const [reagendar, setReagendar] = useState<Retorno | null>(null);
  const [fechar, setFechar] = useState<{ acao: "concluir" | "cancelar"; retorno: Retorno } | null>(null);
  const navigate = useNavigate();
  const qc = useQueryClient();
  const chaveRepetir = useRef(novaChave());
  const abrirPedidos = (search: Record<string, string | number>) => navigate({ to: "/pedidos", search: search as never });
  const repetir = useMutation({
    mutationFn: (id: number) => pedidosApi.repetirUltimo(id, chaveRepetir.current),
    onSuccess: (r) => {
      toast.success(r.repetido ? "O rascunho já tinha sido criado; abrindo." : "Novo rascunho criado a partir do último pedido. Revise e confirme.");
      chaveRepetir.current = novaChave();
      qc.invalidateQueries({ queryKey: ["ficha", clienteId] });
      abrirPedidos({ ver: r.pedido.id });
    },
    onError: (e: Error) => toast.error(e.message),
  });

  const idValido = /^\d+$/.test(clienteId);
  if (idValido && isLoading) return <AppLayout title="Cliente"><p className="py-10 text-center text-muted-foreground">Carregando...</p></AppLayout>;
  if (error || !data) {
    return (
      <AppLayout title="Cliente">
        <div className="py-10 text-center">
          <p className="text-rose-600">{!idValido || (error as { status?: number })?.status === 404 ? "Cliente não encontrado." : (error as Error)?.message ?? "Cliente não encontrado."}</p>
          <Link to="/carteira" className="mt-3 inline-block text-sm text-primary-700 underline">Voltar para a carteira</Link>
        </div>
      </AppLayout>
    );
  }
  const c = data.cliente;
  const nome = c.nome_fantasia || c.razao_social;
  const pendentes = data.retornos.filter((r) => r.status === "PENDENTE");
  const fone = somenteDigitos(c.telefone);

  return (
    <AppLayout title="Ficha do cliente">
      <div className="space-y-4">
        <Link to="/carteira" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"><i className="ri-arrow-left-line" /> Carteira</Link>

        <section className="rounded-lg border border-slate-200 bg-card p-4 shadow-sm">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
            <div className="min-w-0">
              <h1 className="text-xl font-semibold">{nome}</h1>
              {c.nome_fantasia && <p className="text-sm text-muted-foreground">{c.razao_social}</p>}
              <p className="mt-1 text-xs text-muted-foreground">
                {[c.codigo_sap ? `SAP ${c.codigo_sap}` : "Sem código SAP", c.cnpj ?? c.documento, [c.cidade, c.uf].filter(Boolean).join("/"), c.vendedor ? `Rep. ${c.vendedor}` : "Sem carteira"].filter(Boolean).join(" · ")}
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {!c.ativo && <span className="rounded-full bg-slate-200 px-2 py-0.5 text-xs">Inativo</span>}
                {c.bloqueado && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs text-rose-700">Bloqueado</span>}
                <span className={`rounded-full px-2 py-0.5 text-xs ${data.compra.situacao === "INDISPONIVEL" ? "bg-slate-100 italic text-slate-600" : "bg-sky-50 text-sky-800"}`}>{textoCompra(data.compra)}</span>
              </div>
            </div>
            <div className="flex gap-2">
              <button type="button" onClick={() => setContato({ retorno: pendentes.find((r) => r.situacao !== "PROXIMO") ?? null })}
                className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-600 sm:flex-none">
                <i className="ri-chat-check-line" /> Registrar contato
              </button>
              <button type="button" onClick={() => setNovoRetorno(true)} className="flex min-h-10 items-center justify-center gap-1.5 rounded-md border border-slate-200 bg-white px-3 text-sm hover:bg-slate-50">
                <i className="ri-calendar-event-line" /><span className="hidden sm:inline">Agendar</span>
              </button>
              {fone && <a href={`tel:${fone}`} aria-label="Ligar" className="flex h-10 w-10 items-center justify-center rounded-md border border-slate-200 hover:bg-slate-50"><i className="ri-phone-line" /></a>}
              {fone && <a href={`https://wa.me/55${fone.replace(/^55/, "")}`} target="_blank" rel="noreferrer" aria-label="WhatsApp" className="flex h-10 w-10 items-center justify-center rounded-md border border-slate-200 hover:bg-slate-50"><i className="ri-whatsapp-line" /></a>}
            </div>
          </div>
          {c.divergencia_representante && (
            <p className="mt-3 rounded-md bg-amber-50 p-2 text-xs text-amber-800"><i className="ri-error-warning-line" /> {c.divergencia_representante}</p>
          )}
          {pendentes.length > 0 && (
            <div className="mt-3 rounded-md bg-slate-50 p-3 text-sm">
              <p className="mb-1 text-xs font-medium text-slate-500">Próxima ação</p>
              <RetornoLinha retorno={pendentes[0]} />
            </div>
          )}
        </section>

        <div className="flex gap-1 overflow-x-auto border-b border-border">
          {ABAS.map((a) => (
            <button key={a.chave} type="button" onClick={() => setAba(a.chave)}
              className={`shrink-0 border-b-2 px-4 py-2 text-sm ${aba === a.chave ? "border-primary font-medium text-primary-700" : "border-transparent text-muted-foreground"}`}>
              {a.label}
              {a.chave === "historico" && ` (${data.interacoes.length})`}
              {a.chave === "retornos" && pendentes.length > 0 && ` (${pendentes.length})`}
              {a.chave === "pedidos" && ` (${data.pedidos.length})`}
            </button>
          ))}
        </div>

        {aba === "historico" && (
          <ul className="space-y-3">
            {data.interacoes.length === 0 && <li className="py-8 text-center text-sm text-muted-foreground">Nenhum contato registrado ainda.</li>}
            {data.interacoes.map((i) => (
              <li key={i.id} className="rounded-lg border border-slate-200 bg-card p-3 text-sm shadow-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <i className={CANAL_ICONE[i.canal] ?? "ri-chat-3-line"} />
                  <span className="font-medium">{i.canal_descricao}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${RESULTADO_COR[i.resultado] ?? "bg-slate-100"}`}>{RESULTADO_LABEL[i.resultado] ?? i.resultado}</span>
                  <span className="ml-auto text-xs text-muted-foreground">{dataHora(i.data_hora)}</span>
                </div>
                {i.motivo_descricao && <p className="mt-1 text-xs text-rose-700">Motivo: {i.motivo_descricao}</p>}
                {i.observacao && <p className="mt-1 whitespace-pre-wrap">{i.observacao}</p>}
                <p className="mt-1 text-xs text-muted-foreground">
                  {i.usuario_nome}{i.contato_nome ? ` · falou com ${i.contato_nome}` : ""}{i.retorno_gerado_id ? " · gerou retorno" : ""}
                </p>
              </li>
            ))}
          </ul>
        )}

        {aba === "retornos" && (
          <ul className="space-y-2">
            {data.retornos.length === 0 && <li className="py-8 text-center text-sm text-muted-foreground">Nenhum retorno agendado.</li>}
            {data.retornos.map((r) => (
              <li key={r.id} className="rounded-lg border border-slate-200 bg-card p-3 shadow-sm">
                <RetornoLinha retorno={r} />
                {r.status === "PENDENTE" && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    <AcaoPequena onClick={() => setContato({ retorno: r })} icone="ri-chat-check-line">Registrar contato</AcaoPequena>
                    <AcaoPequena onClick={() => setReagendar(r)} icone="ri-calendar-2-line">Reagendar</AcaoPequena>
                    <AcaoPequena onClick={() => setFechar({ acao: "concluir", retorno: r })} icone="ri-check-line">Concluir</AcaoPequena>
                    <AcaoPequena onClick={() => setFechar({ acao: "cancelar", retorno: r })} icone="ri-close-line">Cancelar</AcaoPequena>
                  </div>
                )}
                {r.motivo_cancelamento && <p className="mt-1 text-xs text-muted-foreground">Cancelado: {r.motivo_cancelamento}</p>}
              </li>
            ))}
          </ul>
        )}

        {aba === "pedidos" && (
          <ul className="space-y-2">
            <li className="flex flex-wrap gap-2">
              <AcaoPequena onClick={() => abrirPedidos({ novo: "orcamento", cliente: c.id })} icone="ri-draft-line">Novo orçamento</AcaoPequena>
              <AcaoPequena onClick={() => abrirPedidos({ novo: "pedido", cliente: c.id })} icone="ri-add-line">Novo pedido</AcaoPequena>
              {data.ultimo_pedido_repetivel && (
                <AcaoPequena onClick={() => { if (!repetir.isPending) repetir.mutate(c.id); }} icone="ri-repeat-line">
                  {repetir.isPending ? "Criando..." : `Repetir último pedido (#${data.ultimo_pedido_repetivel.numero_interno ?? data.ultimo_pedido_repetivel.id}, ${fmtMoney(data.ultimo_pedido_repetivel.valor_total)})`}
                </AcaoPequena>
              )}
            </li>
            {data.ultimo_pedido_repetivel && <li className="text-xs text-muted-foreground">Repetir cria um rascunho novo com os preços e a disponibilidade de hoje; o pedido antigo não muda.</li>}
            {data.pedidos.length === 0 && (
              <li className="py-8 text-center text-sm text-muted-foreground">
                Nenhum pedido registrado no CRM para este cliente.
                {data.compra.situacao === "INDISPONIVEL" && <span className="block text-xs italic">O histórico de compras do SAP não está disponível para este cliente.</span>}
              </li>
            )}
            {data.pedidos.map((p) => {
              const st = getPedidoStatus(p.status);
              return (
                <li key={p.id}>
                <button type="button" onClick={() => abrirPedidos({ ver: p.id })} className="flex w-full items-center justify-between gap-2 rounded-lg border border-slate-200 bg-card p-3 text-left text-sm shadow-sm hover:bg-slate-50">
                  <div className="min-w-0">
                    <p className="font-medium">#{p.numero_interno || p.id}{p.pedido_orcamento && <span className="ml-2 rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-700">Orçamento</span>}</p>
                    <p className="text-xs text-muted-foreground">
                      {fmtDate(String(p.created_at).slice(0, 10))}
                      {p.numero_sap ? ` · SAP ${p.numero_sap}` : ""}
                      {p.pedido_orcamento && p.validade_orcamento ? ` · válido até ${fmtDate(p.validade_orcamento)}` : ""}
                      {p.repete_pedido_id ? " · repetição" : ""}{p.orcamento_origem_id ? " · de orçamento" : ""}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="font-semibold">{fmtMoney(p.valor_total)}</p>
                    <span className={`rounded-full px-2 py-0.5 text-xs ${st.color}`}>{st.label}</span>
                  </div>
                </button>
                </li>
              );
            })}
            <li><Link to="/pedidos" className="text-sm text-primary-700 underline">Ir para Pedidos</Link></li>
          </ul>
        )}

        {aba === "anexos" && (
          <div className="rounded-lg border border-slate-200 bg-card p-4 shadow-sm"><AnexosPainel clienteId={c.id} /></div>
        )}

        {aba === "dados" && (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-200 bg-card p-4 text-sm shadow-sm">
              <h2 className="mb-2 text-sm font-semibold">Crédito e títulos (informados pelo SAP)</h2>
              <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
                <div><dt className="text-xs text-muted-foreground">Limite de crédito</dt><dd>{data.financeiro.limite_credito != null ? fmtMoney(data.financeiro.limite_credito) : "Não informado"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Crédito disponível</dt><dd>{data.financeiro.limite_credito != null && data.financeiro.titulos_atualizado_em ? fmtMoney(data.financeiro.limite_credito - data.financeiro.saldo_aberto) : "—"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Títulos em aberto</dt><dd>{data.financeiro.titulos_atualizado_em ? fmtMoney(data.financeiro.saldo_aberto) : "Não informado"}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Títulos vencidos</dt><dd className={data.financeiro.titulos_vencidos ? "font-medium text-rose-700" : ""}>{data.financeiro.titulos_atualizado_em ? `${data.financeiro.titulos_vencidos} (${fmtMoney(data.financeiro.saldo_vencido)})` : "—"}</dd></div>
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">
                Crédito atualizado em {data.financeiro.credito_atualizado_em ? dataHora(data.financeiro.credito_atualizado_em) : "nunca"} · títulos atualizados em {data.financeiro.titulos_atualizado_em ? dataHora(data.financeiro.titulos_atualizado_em) : "nunca"}.
                {" "}Sem dado atualizado, o pedido segue a regra configurada (padrão: aprovação do gerente).
              </p>
            </div>
            <dl className="grid gap-x-6 gap-y-2 rounded-lg border border-slate-200 bg-card p-4 text-sm shadow-sm sm:grid-cols-2">
              {[
                ["Razão social", c.razao_social], ["Nome fantasia", c.nome_fantasia], ["CNPJ", c.cnpj ?? c.documento],
                ["Inscrição estadual", c.inscricao_estadual], ["Telefone", c.telefone], ["E-mail", c.email],
                ["Endereço", [c.rua ?? c.endereco, c.numero, c.complemento, c.bairro].filter(Boolean).join(", ")],
                ["Cidade/UF", [c.cidade, c.uf].filter(Boolean).join("/")], ["CEP", c.cep],
                ["Tabela de preço", c.tabela_nome], ["Condição de pagamento", c.condicao_pagamento],
                ["Limite de crédito", c.limite_credito != null ? fmtMoney(c.limite_credito) : null],
                ["Atualizado pelo SAP em", c.sincronizado_sap_em ? dataHora(c.sincronizado_sap_em) : "Nunca"],
              ].map(([k, v]) => (
                <div key={k as string} className="flex justify-between gap-3 border-b border-slate-100 py-1 sm:block sm:border-0">
                  <dt className="text-xs text-muted-foreground">{k}</dt><dd className="text-right sm:text-left">{v || "—"}</dd>
                </div>
              ))}
            </dl>
            <div className="rounded-lg border border-slate-200 bg-card p-4 shadow-sm">
              <h2 className="mb-2 text-sm font-semibold">Contatos</h2>
              {data.contatos.length === 0 ? <p className="text-sm text-muted-foreground">Nenhum contato cadastrado.</p> : (
                <ul className="space-y-1 text-sm">
                  {data.contatos.map((ct) => <li key={ct.id}>{ct.nome}{ct.cargo ? ` (${ct.cargo})` : ""} · {[ct.telefone, ct.email].filter(Boolean).join(" · ") || "—"}</li>)}
                </ul>
              )}
            </div>
          </div>
        )}
      </div>

      {contato && <RegistrarContatoModal cliente={{ id: c.id, nome }} contatos={data.contatos} retornoPendente={contato.retorno} onClose={() => setContato(null)} />}
      {novoRetorno && <RetornoModal modo="novo" clienteFixo={{ id: c.id, nome }} onClose={() => setNovoRetorno(false)} />}
      {reagendar && <RetornoModal modo="reagendar" retorno={reagendar} onClose={() => setReagendar(null)} />}
      {fechar && <FecharRetornoModal acao={fechar.acao} retorno={fechar.retorno} onClose={() => setFechar(null)} />}
    </AppLayout>
  );
}

const RESULTADO_LABEL: Record<string, string> = {
  VENDA: "Venda", SEM_VENDA: "Sem venda", NAO_ATENDEU: "Não atendeu / indisponível", ACOMPANHAMENTO: "Acompanhamento",
};

function RetornoLinha({ retorno: r }: { retorno: Retorno }) {
  const s = SITUACAO_RETORNO[r.situacao];
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${s.cor}`}>{s.label}</span>
      <i className={CANAL_ICONE[r.canal] ?? "ri-calendar-line"} />
      <span className="font-medium">{dataCurta(r.data, true)}{r.hora ? ` ${r.hora}` : ""}</span>
      <span className="text-muted-foreground">{r.descricao || r.canal_descricao}</span>
      <span className="ml-auto text-xs text-muted-foreground">{r.responsavel_nome}{r.reagendamentos > 0 ? ` · reagendado ${r.reagendamentos}x` : ""}</span>
    </div>
  );
}

function AcaoPequena({ children, onClick, icone }: { children: React.ReactNode; onClick: () => void; icone: string }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-9 items-center gap-1 rounded-md border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
      <i className={icone} />{children}
    </button>
  );
}
