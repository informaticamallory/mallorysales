// Acompanhamento do pedido no SAP (integração JSON, layout 1.0): alerta de análise, resumo das quantidades,
// fluxo de documentos (por remessa e por item), notas fiscais e mensagens técnicas do SAP.
// Os dados vêm de pedido.acompanhamento_sap.
import { useState } from "react";
import { toast } from "sonner";
import { fmtDate, fmtMoney } from "@/lib/format";
import { dataHoraBr, EVENTO_LABEL, type AcompanhamentoSap, type NotaDaRemessa, type PedidoCompleto, type RemessaSap } from "@/lib/pedidos";

const EVENTO_SAP: Record<string, { label: string; icone: string }> = {
  CRIACAO: { label: "Criado no SAP", icone: "ri-checkbox-circle-line" },
  LIBERACAO: { label: "Liberado", icone: "ri-lock-unlock-line" },
  REMESSA: { label: "Remessa criada", icone: "ri-truck-line" },
  REMESSA_ELIMINADA: { label: "Remessa eliminada", icone: "ri-delete-back-2-line" },
  SAIDA_MERCADORIA: { label: "SM - Em faturamento", icone: "ri-truck-line" },
  SAIDA_MERCADORIA_ESTORNO: { label: "Saída da mercadoria estornada", icone: "ri-arrow-go-back-line" },
  FATURAMENTO: { label: "Faturado", icone: "ri-receipt-line" },
  FATURAMENTO_ESTORNO: { label: "Faturamento estornado", icone: "ri-arrow-go-back-line" },
  CANCELAMENTO: { label: "Cancelado no SAP", icone: "ri-close-circle-line" },
};

const num = (v: number | null | undefined) => (v == null ? "—" : Number(v).toLocaleString("pt-BR"));

function rotuloEvento(e: AcompanhamentoSap["eventos"][number]) {
  if (e.evento === "CRIACAO" && e.status === "ERRO") return "Recusado pelo SAP";
  if (e.evento === "CRIACAO" && e.status === "DUPLICADO") return "Já estava no SAP";
  if (e.evento === "CRIACAO" && (e.bloqueio_credito || e.bloqueio_remessa || e.bloqueio_faturamento || e.incompleto)) return "Criado no SAP · em análise";
  return EVENTO_SAP[e.evento]?.label ?? e.evento;
}

// Aviso discreto (opção A aprovada): faixa neutra, só o ícone em âmbar; o motivo do bloqueio fica em "Ver detalhes" (só o Admin vê).
export function AlertaAnaliseSap({ a }: { a: AcompanhamentoSap }) {
  if (!a.em_analise) return null;
  return (
    <div className="rounded-md border border-slate-200/80 bg-slate-50/60 px-4 py-2.5 text-sm text-muted-foreground">
      <i className="ri-time-line mr-1 text-amber-600" aria-hidden />Pedido criado no SAP, em análise. Avisamos quando for liberado.
    </div>
  );
}

// Dados do SAP do item na posição i do pedido (seq_item "001", "002"...).
export const itemSap = (a: AcompanhamentoSap | null | undefined, i: number) => a?.itens[String(i + 1).padStart(3, "0")];

const pct = (v: number, base: number) => (base > 0 ? Math.round((v / base) * 100) : 0);
const plural = (n: number, um: string, varios: string) => `${n} ${n === 1 ? um : varios}`;
const dataHoraCurta = (v: string | null | undefined) => (v ? dataHoraBr(v) : "—");

// Barra e cartões (cabeçalho do pedido): quanto da quantidade pedida (sem os recusados) está em cada etapa.
export function temResumoSap(a: AcompanhamentoSap | null | undefined) {
  return Boolean(a?.resumo && a.resumo.base > 0 && (a.remessas.length > 0 || a.notas.length > 0));
}
export function ResumoSap({ a }: { a: AcompanhamentoSap | null | undefined }) {
  if (!a || !temResumoSap(a)) return null;
  const r = a.resumo!;
  const partes = [
    { label: "Faturado", qtd: r.faturado, cor: "bg-emerald-600", borda: "border-t-emerald-600", sub: `${fmtMoney(a.valor_faturado)} · ${plural(r.notas, "NF-e", "NF-e")}` },
    { label: "Expedido, a faturar", qtd: r.a_faturar, cor: "bg-violet-600", borda: "border-t-violet-600", sub: plural(r.remessas_a_faturar, "remessa", "remessas") },
    { label: "Em separação", qtd: r.em_separacao, cor: "bg-sky-500", borda: "border-t-sky-500", sub: plural(r.remessas_em_separacao, "remessa", "remessas") },
    { label: "Ainda sem remessa", qtd: r.sem_remessa, cor: "bg-slate-200", borda: "border-t-slate-300", sub: plural(r.itens_com_saldo, "item com saldo", "itens com saldo") },
  ];
  return (
    <div className="space-y-3" aria-label="Andamento do pedido no SAP">
      <div className="flex h-2.5 w-full overflow-hidden rounded-full bg-slate-200">
        {partes.slice(0, 3).map((x) => x.qtd > 0 && <div key={x.label} className={x.cor} style={{ width: `${pct(x.qtd, r.base)}%` }} title={`${x.label}: ${num(x.qtd)} un. (${pct(x.qtd, r.base)}%)`} />)}
      </div>
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        {partes.map((x) => (
          <div key={x.label} className={`rounded-xl border border-t-[3px] border-slate-200 bg-white p-3 shadow-sm ${x.borda}`}>
            <p className="truncate text-[11px] font-medium text-slate-500">{x.label}</p>
            <p className="mt-0.5 text-sm font-extrabold text-slate-900">{num(x.qtd)} un. <span className="font-bold text-slate-400">·</span> {pct(x.qtd, r.base)}%</p>
            <p className="mt-1 truncate text-[11px] text-slate-500" title={x.sub}>{x.sub}</p>
          </div>
        ))}
      </div>
    </div>
  );
}

const REMESSA: Record<RemessaSap["status"], { label: string; arvore: string; selo: string; pilula: string; texto: string; ponto: string }> = {
  EM_SEPARACAO: { label: "Em separação", arvore: "Em separação", selo: "bg-sky-500 text-white", pilula: "border-sky-200 bg-sky-50 text-sky-700", texto: "text-sky-700", ponto: "bg-sky-500" },
  EXPEDIDA: { label: "Expedido", arvore: "Expedido, a faturar", selo: "bg-violet-600 text-white", pilula: "border-violet-200 bg-violet-50 text-violet-700", texto: "text-violet-700", ponto: "bg-violet-600" },
  FATURADA_PARCIAL: { label: "Parcialmente faturada", arvore: "Parcialmente faturada", selo: "bg-emerald-100 text-emerald-700", pilula: "border-emerald-200 bg-emerald-50 text-emerald-700", texto: "text-emerald-700", ponto: "bg-emerald-600" },
  FATURADA: { label: "Faturada", arvore: "Faturada", selo: "bg-emerald-600 text-white", pilula: "border-emerald-200 bg-emerald-50 text-emerald-700", texto: "text-emerald-700", ponto: "bg-emerald-600" },
  ELIMINADA: { label: "Eliminada", arvore: "Eliminada", selo: "bg-slate-200 text-slate-600", pilula: "border-slate-200 bg-slate-100 text-slate-600", texto: "text-slate-500", ponto: "bg-slate-400" },
};

const chaveNf = (n: NotaDaRemessa) => n.documento;
const rotuloNf = (n: NotaDaRemessa) => `NF-e ${n.nf_numero ?? n.documento}`;

// Remessas de cada nota (para "agrupa 2 remessas" / "a mesma da remessa ...").
function gruposDeNotas(a: AcompanhamentoSap | null | undefined) {
  const grupos = new Map<string, string[]>();
  for (const r of a?.remessas ?? []) for (const n of r.notas) {
    const g = grupos.get(chaveNf(n)) ?? [];
    if (!g.includes(r.documento)) g.push(r.documento);
    grupos.set(chaveNf(n), g);
  }
  return grupos;
}

function Etapa({ ponto, texto, children }: { ponto: string; texto: string; children: React.ReactNode }) {
  return <span className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${texto}`}><span className={`h-1.5 w-1.5 shrink-0 rounded-full ${ponto}`} />{children}</span>;
}
const Traco = () => <span className="mx-1 text-slate-300">—</span>;

function CartaoRemessa({ r, nome, grupos }: { r: RemessaSap; nome: (seq: string) => string; grupos: Map<string, string[]> }) {
  const st = REMESSA[r.status];
  const nfs = [...new Map(r.notas.map((n) => [chaveNf(n), n])).values()];
  const etiqueta = nfs.length
    ? nfs.map((n) => {
      const g = grupos.get(chaveNf(n)) ?? [];
      if (g.length > 1 && g[0] !== r.documento) return `${rotuloNf(n)} · a mesma da remessa ${g[0]}`;
      return `${rotuloNf(n)}${n.nf_serie ? ` · série ${n.nf_serie}` : ""}${g.length > 1 ? ` · agrupa ${g.length} remessas` : ""}`;
    }).join(" | ")
    : r.status === "EXPEDIDA" ? "Aguardando faturamento" : null;
  const valor = (seq: string) => {
    const v = r.notas.filter((n) => n.seq_item === seq);
    return v.length && v.every((n) => n.valor != null) ? fmtMoney(v.reduce((t, n) => t + (n.valor ?? 0), 0)) : "—";
  };
  return (
    <div className={`overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm ${r.eliminada ? "opacity-70" : ""}`}>
      <div className="space-y-2.5 p-4 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <span className="text-sm font-extrabold text-slate-900">Remessa {r.documento}</span>
            <span className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${st.selo}`}>{st.label}</span>
          </div>
          {etiqueta && <span className="inline-flex items-center rounded-full border border-slate-200 bg-slate-100 px-2.5 py-1 text-[11px] font-medium text-slate-600">{etiqueta}</span>}
        </div>
        <div className="flex flex-wrap items-center gap-y-1">
          <Etapa ponto={st.ponto} texto={st.texto}>Criada {r.criada_em ? dataHoraBr(r.criada_em) : fmtDate(r.data)}</Etapa>
          {r.saida && <><Traco /><Etapa ponto={st.ponto} texto={st.texto}>Saída {r.saida_em ? dataHoraBr(r.saida_em) : fmtDate(r.saida)}</Etapa></>}
          {nfs.length > 0 && <><Traco /><Etapa ponto={st.ponto} texto={st.texto}>NF-e {nfs.map((n) => (n.em ? dataHoraBr(n.em) : fmtDate(n.data))).join(", ")}</Etapa></>}
          {r.status === "EXPEDIDA" && <><Traco /><Etapa ponto="bg-slate-300" texto="text-slate-400">Faturamento pendente</Etapa></>}
          {r.status === "EM_SEPARACAO" && <><Traco /><Etapa ponto="bg-slate-300" texto="text-slate-400">Saída pendente</Etapa></>}
        </div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left">
          <thead>
            <tr className="border-t border-slate-100 bg-slate-50/70 text-[11px] font-semibold text-slate-400">
              <th className="px-3 py-2">Produto</th><th className="px-3 py-2 text-right">Quantidade</th><th className="px-3 py-2 text-right">Valor faturado</th>
            </tr>
          </thead>
          <tbody>
            {r.itens.map((i) => (
              <tr key={i.seq_item} className="border-t border-slate-100">
                <td className="px-3 py-2.5 text-xs font-medium text-slate-700">{nome(i.seq_item)}</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs font-semibold text-slate-800">{num(i.quantidade)} un.</td>
                <td className="whitespace-nowrap px-3 py-2.5 text-right text-xs font-bold text-slate-900">{valor(i.seq_item)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Pendente({ texto, selo }: { texto: string; selo: string }) {
  return (
    <div className="arvore-galho mt-2"><div className="arvore-no pt-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-dashed border-slate-300 bg-slate-50 p-2">
        <span className="flex items-center gap-2 text-xs font-medium text-slate-600"><i className="ri-time-line text-slate-400" />{texto}</span>
        <span className="rounded bg-slate-200/70 px-2 py-0.5 text-[10px] font-semibold text-slate-600">{selo}</span>
      </div>
    </div></div>
  );
}

function ArvoreItem({ seq, pos, nome, total, a, grupos, aberto, alternar }: { seq: string; pos: string; nome: string; total: string; a: AcompanhamentoSap; grupos: Map<string, string[]>; aberto: boolean; alternar: () => void }) {
  const s = a.itens[seq];
  const remessas = a.remessas.filter((r) => !r.eliminada && r.itens.some((i) => i.seq_item === seq));
  const semRemessa = (a.notas_sem_remessa ?? []).filter((n) => n.seq_item === seq);
  const menor = s?.qtd_confirmada != null && s?.qtd_pedida != null && Number(s.qtd_confirmada) < Number(s.qtd_pedida);
  const copiar = (chave: string) => navigator.clipboard?.writeText(chave).then(() => toast.success("Chave da NF-e copiada"), () => toast.error("Não foi possível copiar"));
  const cartaoNota = (n: NotaDaRemessa, k: string, remessa?: string) => {
    const g = grupos.get(chaveNf(n)) ?? [];
    const agrupada = g.length > 1 && remessa != null && g[0] !== remessa;
    return (
      <div key={k} className="arvore-galho mt-2"><div className="arvore-no pt-1.5">
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-emerald-50 p-2.5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700"><i className="ri-file-check-line text-sm" /></span>
            <div>
              <p className="text-xs font-bold text-emerald-900">{rotuloNf(n)}{agrupada ? " (agrupada)" : n.nf_serie ? ` · série ${n.nf_serie}` : ""}</p>
              <p className="text-[11px] text-emerald-700">{num(n.quantidade)} un.{n.valor != null ? ` · ${fmtMoney(n.valor)}` : ""} · {n.em ? dataHoraBr(n.em) : fmtDate(n.data)}</p>
            </div>
          </div>
          {n.nf_chave && (
            <button type="button" onClick={() => copiar(n.nf_chave!)} title={n.nf_chave}
              className="rounded-lg border border-emerald-200 bg-white px-2.5 py-1 text-[10px] font-bold text-emerald-700 hover:bg-emerald-600 hover:text-white">Copiar chave</button>
          )}
        </div>
      </div></div>
    );
  };
  return (
    <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-50/40">
      <button type="button" onClick={alternar} aria-expanded={aberto} className="flex w-full flex-wrap items-center justify-between gap-3 bg-white p-3.5 text-left hover:bg-slate-50">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-primary-100 bg-primary-50 text-xs font-bold text-primary-700">{pos}</span>
          <div className="min-w-0">
            <p className="truncate text-xs font-bold text-slate-900">{nome}</p>
            <p className="mt-0.5 text-[11px] text-slate-500">
              Pedida: <b className="text-slate-700">{num(s?.qtd_pedida)}</b>
              {menor && <> · <span className="text-amber-700" title="O SAP confirmou menos que o pedido"><i className="ri-alert-line" /> Confirmada: <b>{num(s?.qtd_confirmada)}</b></span></>}
              {" "}· Entregue: <b className="text-sky-700">{num(s?.qtd_entregue ?? 0)}</b> · Faturada: <b className="text-emerald-700">{num(s?.qtd_faturada ?? 0)}</b>
            </p>
          </div>
        </div>
        <span className="flex shrink-0 items-center gap-3"><span className="text-xs font-bold text-slate-900">{total}</span><i className={`text-base text-slate-400 ${aberto ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"}`} /></span>
      </button>
      {aberto && (
        <div className="border-t border-slate-100 bg-white px-3.5 pb-3.5 pt-1">
          <div className="arvore-galho">
            {remessas.map((r) => {
              const qtd = r.itens.find((i) => i.seq_item === seq)?.quantidade ?? 0;
              const notas = r.notas.filter((n) => n.seq_item === seq);
              const faturado = notas.reduce((t, n) => t + n.quantidade, 0);
              return (
                <div key={r.documento} className="arvore-no pt-2.5">
                  <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2.5">
                        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-slate-600"><i className="ri-truck-line" /></span>
                        <div>
                          <p className="text-xs font-bold text-slate-800">Remessa #{r.documento} <span className="font-medium text-slate-400">({num(qtd)} un.)</span></p>
                          <p className="text-[11px] text-slate-400">{dataHoraCurta(r.criada_em ?? r.data)}</p>
                        </div>
                      </div>
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${REMESSA[r.status].pilula}`}>{REMESSA[r.status].arvore}</span>
                    </div>
                    {notas.map((n, k) => cartaoNota(n, `${n.documento}-${k}`, r.documento))}
                    {r.saida && faturado < qtd - 1e-9 && <Pendente texto={faturado > 0 ? `${num(qtd - faturado)} un. aguardando faturamento` : "Aguardando faturamento"} selo="Pendente" />}
                    {!r.saida && <Pendente texto="Aguardando saída da mercadoria" selo="Pendente" />}
                  </div>
                </div>
              );
            })}
            {semRemessa.length > 0 && (
              <div className="arvore-no pt-2.5">
                <div className="rounded-xl border border-slate-200 bg-white p-2.5 shadow-sm">
                  <p className="text-xs font-bold text-slate-800">Faturado sem remessa identificada</p>
                  {semRemessa.map((n, k) => cartaoNota(n, `sr-${k}`))}
                </div>
              </div>
            )}
            {(s?.qtd_sem_remessa ?? 0) > 0 && (
              <div className="arvore-no pt-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-2.5">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700"><i className="ri-alert-line" /></span>
                    <div>
                      <p className="text-xs font-bold text-amber-900">Saldo sem remessa</p>
                      <p className="text-[11px] text-amber-700">{num(s!.qtd_sem_remessa)} un. ainda sem remessa</p>
                    </div>
                  </div>
                  <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">Saldo aberto</span>
                </div>
              </div>
            )}
            {remessas.length === 0 && semRemessa.length === 0 && !(s?.qtd_sem_remessa) && <div className="arvore-no pt-2.5 text-xs text-muted-foreground">Sem remessa para este item.</div>}
          </div>
        </div>
      )}
    </div>
  );
}

// Aba "Fluxo de Documentos (Árvore)": por remessa ou por item.
export function FluxoDocumentosSap({ p }: { p: PedidoCompleto }) {
  const [visao, setVisao] = useState<"remessa" | "item">("remessa");
  const [abertos, setAbertos] = useState<Set<number>>(() => new Set([0]));
  const a = p.acompanhamento_sap;
  const nome = (seq: string) => { const it = p.itens[Number(seq) - 1]; return it ? `${it.codigo ? `${it.codigo} · ` : ""}${it.descricao}` : `Item ${seq}`; };
  const grupos = gruposDeNotas(a);
  const ordem: RemessaSap["status"][] = ["FATURADA", "FATURADA_PARCIAL", "EXPEDIDA", "EM_SEPARACAO", "ELIMINADA"];
  const remessas = [...(a?.remessas ?? [])].sort((x, y) => ordem.indexOf(x.status) - ordem.indexOf(y.status));
  const deduzido = (a?.remessas ?? []).some((r) => r.notas.some((n) => n.deduzido));
  const semRemessa = Object.entries(a?.itens ?? {}).filter(([, s]) => (s.qtd_sem_remessa ?? 0) > 0);
  const todosAbertos = p.itens.length > 0 && abertos.size === p.itens.length;
  const botao = (v: "remessa" | "item", icone: string, texto: string) => (
    <button type="button" aria-pressed={visao === v} onClick={() => setVisao(v)}
      className={`flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs transition-all ${visao === v ? "bg-white font-bold text-primary-700 shadow-sm" : "font-semibold text-slate-600 hover:text-slate-900"}`}>
      <i className={icone} />{texto}
    </button>
  );

  if (!a || (a.remessas.length === 0 && a.notas.length === 0)) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-sm text-muted-foreground">
        <i className="ri-truck-line mb-1 block text-2xl text-slate-400" />
        {a ? "Ainda sem remessa no SAP. As remessas e notas aparecem aqui conforme o SAP informa." : "Aguardando o retorno do SAP."}
      </div>
    );
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-xl border border-slate-200/80 bg-slate-100 p-1">
          {botao("remessa", "ri-truck-line", "Por remessa")}
          {botao("item", "ri-git-branch-line", "Por item")}
        </div>
        {visao === "item" && (
          <button type="button" onClick={() => setAbertos(todosAbertos ? new Set() : new Set(p.itens.map((_, i) => i)))}
            className="flex items-center gap-1 text-xs font-semibold text-primary-700 hover:text-primary-600">
            <i className={todosAbertos ? "ri-contract-up-down-line" : "ri-expand-up-down-line"} />{todosAbertos ? "Recolher todos" : "Expandir todos"}
          </button>
        )}
      </div>
      {visao === "remessa" ? (
        <div className="space-y-3.5">
          {remessas.map((r) => <CartaoRemessa key={r.documento} r={r} nome={nome} grupos={grupos} />)}
          {(a.notas_sem_remessa ?? []).length > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">
              <p className="font-semibold">Faturado sem remessa identificada</p>
              {(a.notas_sem_remessa ?? []).map((n, k) => <p key={k}>{rotuloNf(n)} · {nome(n.seq_item)} · {num(n.quantidade)} un.</p>)}
            </div>
          )}
          {semRemessa.length > 0 && (
            <div className="rounded-2xl border border-dashed border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
              <i className="ri-alert-line mr-1" />Ainda sem remessa: {semRemessa.map(([seq, s]) => `${nome(seq)} · ${num(s.qtd_sem_remessa)} un.`).join(" | ")}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3">
          {p.itens.map((it, i) => {
            const seq = String(i + 1).padStart(3, "0");
            return <ArvoreItem key={it.id ?? i} seq={seq} pos={a.itens[seq]?.item_sap ?? String((i + 1) * 10)} nome={nome(seq)} total={fmtMoney(it.valor_total)} a={a} grupos={grupos}
              aberto={abertos.has(i)} alternar={() => setAbertos((x) => { const n = new Set(x); if (n.has(i)) n.delete(i); else n.add(i); return n; })} />;
          })}
        </div>
      )}
      {deduzido && <p className="text-[11px] text-muted-foreground"><i className="ri-information-line mr-1" />Nota ligada à remessa pela ordem da saída: o SAP ainda não informa a remessa na nota.</p>}
    </div>
  );
}

// Aba "Histórico & Observações": linha do tempo dos eventos do SAP (mais recente primeiro) e mensagens técnicas (só Admin).
// Timeline & Histórico (aba Histórico & Observações): eventos do SAP e do portal numa linha só, do mais recente
// para o mais antigo. Origem em etiqueta (SAP / Portal / Portal · automático / SAP + Portal); nota ou saída
// estornada aparece apagada. Detalhes técnicos (mensagens do SAP e arquivo do envio) só para o Admin
// (decisão de 2026-12-29).
type Cor = "emerald" | "slate" | "slateClaro" | "violet" | "sky" | "blue" | "amber" | "rose";
const PONTO: Record<Cor, { cheio: string; vazado: string }> = {
  emerald: { cheio: "bg-emerald-500", vazado: "border-emerald-500" },
  slate: { cheio: "bg-slate-500", vazado: "border-slate-400" },
  slateClaro: { cheio: "bg-slate-300", vazado: "border-slate-300" },
  violet: { cheio: "bg-violet-500", vazado: "border-violet-500" },
  sky: { cheio: "bg-sky-500", vazado: "border-sky-500" },
  blue: { cheio: "bg-blue-500", vazado: "border-blue-500" },
  amber: { cheio: "bg-amber-500", vazado: "border-amber-500" },
  rose: { cheio: "bg-rose-500", vazado: "border-rose-500" },
};
type Origem = "SAP" | "PORTAL" | "AMBOS";
type EventoTimeline = {
  chave: string; quando: string | null; ordem: number; titulo: string; meta?: string; desc?: string;
  origem: Origem; automatico?: boolean; cor: Cor; estorno?: boolean; estornada?: boolean;
  tecnico?: { linhas: { texto: string; tipo?: string | null }[]; copiar?: string };
};
const COR_PORTAL: Record<string, Cor> = {
  CONFIRMADO_SAP: "blue", REJEITADO_SAP: "rose", CANCELADO_SAP: "slate", APROVADO: "emerald", REPROVADO: "rose",
  SOLICITOU_APROVACAO: "amber", EMAIL_ENVIADO: "sky", EMAIL_FALHOU: "rose", FALHA_ENVIO: "rose", ENVIO_INCERTO: "amber",
  ENVIO_CONFERIDO_NAO_RECEBIDO: "rose", ENVIO_CONFERIDO_RECEBIDO: "blue", ENVIO_RECONCILIADO: "blue",
};
const ordenavel = (v: string | null) => String(v ?? "").replace("T", " ").slice(0, 19);

function montarTimeline(p: PedidoCompleto): EventoTimeline[] {
  const a = p.acompanhamento_sap;
  const grupos = gruposDeNotas(a);
  const lista: EventoTimeline[] = [];
  let ordem = 0;
  const sap = a?.eventos ?? [];
  const estornadoDepois = (e: (typeof sap)[number], tipo: string) => sap.some((x) => x.evento === tipo && x.id > e.id && (x.documento ?? "") === (e.documento ?? ""));
  const qtdRemessa = (doc: string) => {
    const r = a?.remessas.find((x) => x.documento === doc);
    return r ? r.itens.reduce((t, i) => t + i.quantidade, 0) : null;
  };
  for (const e of sap) {
    const doc = e.documento ?? "";
    const nf = e.nf_numero ?? doc;
    const q = qtdRemessa(doc);
    let ev: Omit<EventoTimeline, "chave" | "quando" | "ordem" | "origem"> | null = null;
    if (e.evento === "CRIACAO") {
      const analise = rotuloEvento(e).includes("análise");
      ev = e.status === "ERRO"
        ? { titulo: "Recusado pelo SAP", desc: (e.mensagens ?? []).filter((m) => m.tipo === "E").map((m) => m.texto).join(" ") || undefined, cor: "rose" }
        : { titulo: `${rotuloEvento(e)}${e.ordem_sap ? ` (${e.ordem_sap})` : ""}`,
            desc: [e.valor_liquido != null ? `Valor líquido no SAP: ${fmtMoney(e.valor_liquido)}.` : "", analise ? "Aguardando liberação." : ""].filter(Boolean).join(" ") || undefined,
            cor: analise ? "amber" : "blue" };
    } else if (e.evento === "LIBERACAO") ev = { titulo: `Ordem liberada no SAP${e.ordem_sap ? ` (${e.ordem_sap})` : ""}`, desc: "Bloqueio retirado; o pedido segue para remessa.", cor: "blue" };
    else if (e.evento === "REMESSA") ev = { titulo: `Remessa #${doc} criada`, desc: q != null ? `${num(q)} un. em separação.` : undefined, cor: "sky" };
    else if (e.evento === "SAIDA_MERCADORIA") {
      const est = estornadoDepois(e, "SAIDA_MERCADORIA_ESTORNO");
      ev = { titulo: `Remessa #${doc} expedida`, desc: q != null ? `${num(q)} un. com saída da mercadoria.` : undefined, cor: est ? "slateClaro" : "violet", estornada: est };
    } else if (e.evento === "SAIDA_MERCADORIA_ESTORNO") ev = { titulo: `Saída da remessa #${doc} estornada`, desc: "A mercadoria volta a contar como não expedida.", cor: "slate", estorno: true };
    else if (e.evento === "REMESSA_ELIMINADA") ev = { titulo: `Remessa #${doc} eliminada`, cor: "slate", estorno: true };
    else if (e.evento === "FATURAMENTO") {
      const est = estornadoDepois(e, "FATURAMENTO_ESTORNO");
      const g = grupos.get(doc) ?? [];
      const partes = (a?.remessas ?? []).flatMap((r) => r.notas.filter((n) => n.documento === doc));
      const qtd = partes.reduce((t, n) => t + n.quantidade, 0);
      const resumo = [qtd ? `${num(qtd)} un.` : "", e.valor_liquido != null ? fmtMoney(e.valor_liquido) : ""].filter(Boolean).join(" · ");
      ev = { titulo: `NF-e ${nf} emitida${g.length > 1 ? " (agrupada)" : ""}`,
        desc: !est && g.length ? `${g.length > 1 ? `Agrupa as remessas ${g.slice(0, -1).join(", ")} e ${g[g.length - 1]}` : `Remessa ${g[0]}`}${resumo ? ` (${resumo})` : ""}.` : resumo || undefined,
        cor: est ? "slateClaro" : "emerald", estornada: est };
    } else if (e.evento === "FATURAMENTO_ESTORNO") ev = { titulo: `NF-e ${nf} estornada`, desc: "A nota deixa de contar como faturada.", cor: "slate", estorno: true };
    else if (e.evento === "CANCELAMENTO") ev = { titulo: "Pedido cancelado no SAP", cor: "slate", estorno: true };
    if (!ev) continue;
    const msgs = (e.mensagens ?? []).map((m) => ({ texto: `${m.tipo ?? "I"} ${m.codigo ? `${m.codigo} ` : ""}${m.seq_item ? `(item ${m.seq_item}) ` : ""}— ${m.texto}`, tipo: m.tipo }));
    lista.push({ chave: `sap-${e.id}`, quando: e.data_hora_evento, ordem: ordem++, origem: "SAP", ...ev, tecnico: msgs.length ? { linhas: msgs } : undefined });
  }

  // Envio ao SAP: o evento do portal e o arquivo entregue ao SAP viram uma linha só ("SAP + Portal").
  const envios = p.eventos.filter((e) => e.evento === "ENVIADO");
  for (const e of envios) {
    const m = /^Tentativa (\d+): (.+)$/.exec(e.detalhe ?? "");
    lista.push({ chave: `portal-${e.id}`, quando: e.criado_em, ordem: ordem++, origem: "AMBOS", cor: "blue", titulo: "Enviado ao SAP",
      meta: e.usuario_nome ?? undefined, desc: "Arquivo do pedido entregue ao SAP.",
      tecnico: e.detalhe ? { linhas: [{ texto: m ? `Tentativa ${m[1]} · ${m[2]}` : e.detalhe }], copiar: m?.[2] } : undefined });
  }
  if (!envios.length) {
    // Pedido anterior ao histórico do portal: usa o registro do envio.
    for (const e of p.envios.filter((x) => x.status !== "PREPARANDO")) {
      lista.push({ chave: `envio-${e.id}`, quando: e.criado_em, ordem: ordem++, origem: "AMBOS", cor: "blue", titulo: "Enviado ao SAP",
        meta: e.usuario_nome ?? undefined, desc: "Arquivo do pedido entregue ao SAP.",
        tecnico: { linhas: [{ texto: `Tentativa ${e.tentativa} · ${e.arquivo}` }], copiar: e.arquivo } });
    }
  }

  for (const e of p.eventos) {
    if (e.evento === "ENVIADO") continue;
    let desc = e.detalhe ?? undefined;
    if (e.evento === "SOLICITOU_APROVACAO") {
      const ap = p.aprovacoes.find((x) => x.versao === e.versao);
      desc = [e.detalhe ? `Regras: ${e.detalhe}` : "", ap?.justificativa ? `“${ap.justificativa}”` : ""].filter(Boolean).join(" — ") || undefined;
    } else if (["APROVADO", "REPROVADO"].includes(e.evento) && e.detalhe) desc = `“${e.detalhe}”`;
    else if (["CANCELADO", "ORCAMENTO_PERDIDO"].includes(e.evento) && e.detalhe) desc = `Motivo: ${e.detalhe}`;
    lista.push({ chave: `portal-${e.id}`, quando: e.criado_em, ordem: ordem++, origem: "PORTAL", automatico: !e.usuario_nome,
      cor: COR_PORTAL[e.evento] ?? "slate", titulo: EVENTO_LABEL[e.evento] ?? e.evento, desc,
      meta: [e.usuario_nome, e.versao ? `v${e.versao}` : ""].filter(Boolean).join(" · ") || undefined,
      estorno: e.evento === "CANCELADO_SAP" });
  }
  return lista.sort((x, y) => ordenavel(y.quando).localeCompare(ordenavel(x.quando)) || y.ordem - x.ordem);
}

const SELO: Record<Origem | "AUTO", { texto: string; cls: string }> = {
  SAP: { texto: "SAP", cls: "bg-sky-100 text-sky-800" },
  PORTAL: { texto: "Portal", cls: "bg-slate-100 text-slate-600" },
  AUTO: { texto: "Portal · automático", cls: "bg-slate-100 text-slate-600" },
  AMBOS: { texto: "SAP + Portal", cls: "bg-violet-100 text-violet-700" },
};

export function TimelineUnificada({ p, isAdmin }: { p: PedidoCompleto; isAdmin: boolean }) {
  const eventos = montarTimeline(p);
  const [filtro, setFiltro] = useState<"todos" | "SAP" | "PORTAL" | "estornos">("todos");
  const comTecnico = isAdmin ? eventos.filter((e) => e.tecnico).map((e) => e.chave) : [];
  const [abertos, setAbertos] = useState<Set<string>>(() => new Set(eventos.filter((e) => e.origem === "AMBOS").map((e) => e.chave)));
  const todosAbertos = comTecnico.length > 0 && comTecnico.every((c) => abertos.has(c));
  const visiveis = eventos.filter((e) => filtro === "todos" ? true
    : filtro === "SAP" ? e.origem !== "PORTAL"
    : filtro === "PORTAL" ? e.origem !== "SAP"
    : e.estorno || e.estornada);
  const alternar = (c: string) => setAbertos((s) => { const n = new Set(s); if (n.has(c)) n.delete(c); else n.add(c); return n; });
  const copiar = (texto: string) => navigator.clipboard?.writeText(texto).then(() => toast.success("Nome do arquivo copiado"), () => toast.error("Não foi possível copiar"));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h4 className="text-xs font-bold uppercase tracking-wider text-slate-500">Timeline &amp; Histórico</h4>
          {comTecnico.length > 0 && (
            <button type="button" onClick={() => setAbertos(todosAbertos ? new Set() : new Set(comTecnico))}
              className="rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50">
              {todosAbertos ? "Recolher detalhes" : "Expandir detalhes"}
            </button>
          )}
        </div>
        <div role="group" aria-label="Filtrar eventos da timeline" className="flex flex-wrap gap-1.5">
          {([["todos", `Todos (${eventos.length})`], ["SAP", "SAP"], ["PORTAL", "Portal"], ["estornos", "Estornos"]] as const).map(([k, t]) => (
            <button key={k} type="button" onClick={() => setFiltro(k)} aria-pressed={filtro === k}
              className={`rounded-full px-3 py-1 text-[11px] ${filtro === k ? "bg-primary font-semibold text-white" : "bg-slate-100 font-medium text-slate-600 hover:bg-slate-200"}`}>{t}</button>
          ))}
        </div>
      </div>
      {eventos.length === 0 ? <p className="text-xs text-muted-foreground">Sem eventos registrados (pedido anterior à Fase 2).</p>
        : visiveis.length === 0 ? <p className="rounded-lg border border-dashed border-slate-200 py-6 text-center text-xs text-muted-foreground">Nenhum evento encontrado para o filtro selecionado.</p> : (
        <ol className="ml-1.5 space-y-4 border-l-2 border-slate-200 pl-1.5">
          {visiveis.map((e) => {
            const selo = SELO[e.origem === "PORTAL" && e.automatico ? "AUTO" : e.origem];
            const ponto = e.origem === "PORTAL" ? `border-2 bg-card ${PONTO[e.cor].vazado}`
              : e.origem === "AMBOS" ? `${PONTO[e.cor].cheio} ring-2 ring-offset-2 ring-offset-card ${PONTO[e.cor].vazado.replace("border-", "ring-")}`
              : PONTO[e.cor].cheio;
            const aberto = abertos.has(e.chave);
            return (
              <li key={e.chave} className={`relative pl-4 ${e.estornada ? "opacity-60" : ""}`}>
                <span className={`absolute -left-[0.83rem] top-1 h-2.5 w-2.5 rounded-full ${ponto}`} aria-hidden />
                <div className="flex flex-wrap items-start justify-between gap-x-3 gap-y-1">
                  <p className={`text-xs font-bold text-slate-800 ${e.estornada ? "line-through decoration-slate-400" : ""}`}>{e.titulo}</p>
                  <span className="flex shrink-0 gap-1">
                    {e.estornada && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-semibold text-rose-700">Estornada</span>}
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${selo.cls}`}>{selo.texto}</span>
                  </span>
                </div>
                <p className="mt-0.5 text-[11px] text-slate-400">{dataHoraCurta(e.quando)}{e.meta ? ` · ${e.meta}` : ""}</p>
                {e.desc && <p className="mt-1 text-xs text-slate-600">{e.desc}</p>}
                {isAdmin && e.tecnico && (
                  <div className="mt-1.5">
                    <button type="button" onClick={() => alternar(e.chave)} aria-expanded={aberto} className="text-[11px] font-medium text-primary-700 hover:underline">
                      {aberto ? "▾ Detalhes técnicos" : "▸ Ver detalhes técnicos"}
                    </button>
                    {aberto && (
                      <div className="mt-1 flex items-start justify-between gap-2 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] text-slate-600">
                        <ul className="min-w-0 space-y-0.5 break-all">
                          {e.tecnico.linhas.map((l, i) => <li key={i} className={l.tipo === "E" ? "text-rose-700" : l.tipo === "W" ? "text-amber-700" : ""}>{l.texto}</li>)}
                        </ul>
                        {e.tecnico.copiar && (
                          <button type="button" onClick={() => copiar(e.tecnico!.copiar!)} className="inline-flex shrink-0 items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-0.5 font-medium text-slate-700 hover:bg-slate-50">
                            <i className="ri-file-copy-line" aria-hidden />Copiar nome
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </li>
            );
          })}
        </ol>
      )}
    </div>
  );
}
