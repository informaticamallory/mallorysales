// Colunas da carteira de pedidos (grade do computador): incluir, ocultar, mover e alargar.
// A preferência fica neste aparelho (localStorage), como a dos itens do pedido. "Nº / SAP" é sempre a
// primeira e "Ações" a última; as duas não podem ser ocultadas.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";

export type ColunaCarteira = { chave: string; rotulo: string; padrao?: boolean; direita?: boolean; dica?: string };

export const COLUNAS_CARTEIRA: ColunaCarteira[] = [
  { chave: "cliente", rotulo: "Cliente", padrao: true },
  { chave: "representante", rotulo: "Representante", padrao: true },
  { chave: "data", rotulo: "Data", padrao: true },
  { chave: "status", rotulo: "Status global", padrao: true },
  { chave: "progresso", rotulo: "Progresso (entrega / fatura)", padrao: true },
  { chave: "valor", rotulo: "Valor s/ impostos", padrao: true, direita: true },
  { chave: "valor_impostos", rotulo: "Valor c/ impostos", padrao: true, direita: true, dica: "Estimativa do portal (CBS/IBS, ICMS e IPI cadastrados); o valor final é o da NF-e do SAP" },
  { chave: "tipo_pedido", rotulo: "Tipo de pedido" },
  { chave: "data_entrega", rotulo: "Data de entrega" },
  { chave: "id_portal", rotulo: "ID portal", dica: "Referência enviada ao SAP (PVM + data + sequência)" },
  { chave: "ordem_sap", rotulo: "Ordem SAP" },
  { chave: "condicao", rotulo: "Condição de pagamento" },
  { chave: "frete", rotulo: "Tipo de frete" },
  { chave: "tabela", rotulo: "Tabela de preço" },
  { chave: "data_faturamento", rotulo: "Data de faturamento" },
  { chave: "data_pedido_cliente", rotulo: "Data do pedido do cliente" },
  { chave: "grupo", rotulo: "Grupo" },
  { chave: "cidade", rotulo: "Cidade/UF" },
  { chave: "valor_faturado", rotulo: "Valor faturado (SAP)", direita: true },
  { chave: "validade", rotulo: "Validade do orçamento" },
  { chave: "enviado_em", rotulo: "Enviado ao SAP em" },
  { chave: "versao", rotulo: "Versão", direita: true },
];

const CHAVE_STORAGE = "mallosales.carteira.colunas.v1";
const PADRAO = COLUNAS_CARTEIRA.filter((c) => c.padrao).map((c) => c.chave);
export const LARGURA_MIN = 70;
type Preferencia = { ordem: string[]; larguras: Record<string, number> };

function ler(): Preferencia {
  try {
    const s = JSON.parse(localStorage.getItem(CHAVE_STORAGE) ?? "null");
    if (s && Array.isArray(s.ordem)) {
      const ordem = s.ordem.filter((c: unknown, i: number, a: unknown[]) => typeof c === "string" && COLUNAS_CARTEIRA.some((x) => x.chave === c) && a.indexOf(c) === i);
      const larguras: Record<string, number> = {};
      for (const [k, v] of Object.entries(s.larguras ?? {})) if (typeof v === "number" && v >= LARGURA_MIN) larguras[k] = Math.round(v);
      return { ordem, larguras };
    }
  } catch { /* preferência inválida: usa o padrão */ }
  return { ordem: PADRAO, larguras: {} };
}

export function useColunasCarteira() {
  const [pref, setPref] = useState<Preferencia>(ler);
  useEffect(() => {
    try { localStorage.setItem(CHAVE_STORAGE, JSON.stringify(pref)); } catch { /* sem armazenamento: só nesta sessão */ }
  }, [pref]);
  const colunas = pref.ordem.map((c) => COLUNAS_CARTEIRA.find((x) => x.chave === c)!).filter(Boolean);
  return {
    colunas,
    ordem: pref.ordem,
    largura: (c: string) => pref.larguras[c],
    alternar: (c: string) => setPref((p) => ({ ...p, ordem: p.ordem.includes(c) ? p.ordem.filter((x) => x !== c) : [...p.ordem, c] })),
    // Move a coluna "de" para a posição da coluna "para" (antes dela se vier de trás, depois se vier da frente).
    mover: (de: string, para: string) => setPref((p) => {
      const i = p.ordem.indexOf(de), j = p.ordem.indexOf(para);
      if (i < 0 || j < 0 || i === j) return p;
      const ordem = p.ordem.filter((x) => x !== de);
      ordem.splice(j, 0, de);
      return { ...p, ordem };
    }),
    passo: (c: string, d: -1 | 1) => setPref((p) => {
      const i = p.ordem.indexOf(c), j = i + d;
      if (i < 0 || j < 0 || j >= p.ordem.length) return p;
      const ordem = [...p.ordem];
      [ordem[i], ordem[j]] = [ordem[j], ordem[i]];
      return { ...p, ordem };
    }),
    alargar: (c: string, w: number) => setPref((p) => ({ ...p, larguras: { ...p.larguras, [c]: Math.max(LARGURA_MIN, Math.round(w)) } })),
    restaurar: () => setPref({ ordem: PADRAO, larguras: {} }),
  };
}

type Ctl = ReturnType<typeof useColunasCarteira>;

// Puxador na borda direita do título: arrastar muda a largura; duplo clique volta ao automático.
export function PuxadorLargura({ chave, ctl }: { chave: string; ctl: Ctl }) {
  const inicio = useRef<{ x: number; w: number } | null>(null);
  return (
    <span role="separator" aria-orientation="vertical" aria-label="Arraste para alterar a largura" title="Arraste para alterar a largura"
      draggable={false}
      onClick={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        e.preventDefault(); e.stopPropagation();
        const th = e.currentTarget.parentElement!;
        inicio.current = { x: e.clientX, w: th.getBoundingClientRect().width };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => { if (inicio.current) ctl.alargar(chave, inicio.current.w + e.clientX - inicio.current.x); }}
      onPointerUp={() => { inicio.current = null; }}
      className="absolute inset-y-0 right-0 z-10 w-2 cursor-col-resize touch-none after:absolute after:inset-y-2.5 after:right-0.5 after:w-px after:bg-slate-300 hover:after:w-0.5 hover:after:bg-primary" />
  );
}

export function BotaoColunasCarteira({ ctl }: { ctl: Ctl }) {
  const [aberto, setAberto] = useState(false);
  const [arrastando, setArrastando] = useState<string | null>(null);
  // O painel abre por cima da página (portal, posição fixa): dentro do cartão dos filtros ele era cortado.
  const botao = useRef<HTMLButtonElement>(null);
  const [estilo, setEstilo] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!aberto) { setEstilo(null); return; }
    const posicionar = () => {
      const r = botao.current?.getBoundingClientRect();
      if (!r) return;
      const abaixo = window.innerHeight - r.bottom - 12, acima = r.top - 12;
      const right = Math.max(8, window.innerWidth - r.right);
      setEstilo(abaixo >= 320 || abaixo >= acima
        ? { position: "fixed", top: r.bottom + 4, right, maxHeight: Math.max(200, abaixo) }
        : { position: "fixed", bottom: window.innerHeight - r.top + 4, right, maxHeight: Math.max(200, acima) });
    };
    posicionar();
    window.addEventListener("resize", posicionar);
    window.addEventListener("scroll", posicionar, true);
    return () => { window.removeEventListener("resize", posicionar); window.removeEventListener("scroll", posicionar, true); };
  }, [aberto]);
  const ocultas = COLUNAS_CARTEIRA.filter((c) => !ctl.ordem.includes(c.chave));
  const seta = "flex h-6 w-6 items-center justify-center rounded text-slate-400 hover:bg-muted hover:text-slate-700 disabled:opacity-30 disabled:hover:bg-transparent";
  return (
    <div className="relative">
      <button ref={botao} type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto}
        className={`flex h-8 items-center gap-1.5 rounded-md border px-3 text-xs font-medium shadow-sm ${aberto ? "border-primary/60 text-primary" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
        <i className="ri-layout-column-line text-sm" aria-hidden />Colunas ({ctl.ordem.length + 2})
      </button>
      {aberto && estilo && createPortal(
        <>
          <button type="button" aria-label="Fechar" onClick={() => setAberto(false)} className="fixed inset-0 z-[90] cursor-default" />
          <div style={estilo} className="z-[91] w-72 overflow-y-auto rounded-xl border border-border bg-card p-3 text-sm text-foreground shadow-lg">
            <p className="mb-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Visíveis · arraste para ordenar</p>
            <div className="flex items-center gap-2 px-1 py-1 text-slate-500"><i className="ri-lock-line w-4" aria-hidden />Nº / SAP<span className="ml-auto text-[11px]">fixa</span></div>
            <ul>
              {ctl.colunas.map((c, i) => (
                <li key={c.chave} draggable
                  onDragStart={(e) => { setArrastando(c.chave); e.dataTransfer.effectAllowed = "move"; }}
                  onDragOver={(e) => { if (arrastando) { e.preventDefault(); if (arrastando !== c.chave) ctl.mover(arrastando, c.chave); } }}
                  onDragEnd={() => setArrastando(null)}
                  className={`flex items-center gap-2 rounded px-1 py-0.5 hover:bg-muted ${arrastando === c.chave ? "bg-primary/10" : ""}`}>
                  <i className="ri-draggable w-4 cursor-grab text-slate-400" aria-hidden />
                  <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 py-0.5">
                    <input type="checkbox" checked onChange={() => ctl.alternar(c.chave)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                    <span className="truncate">{c.rotulo}</span>
                  </label>
                  <button type="button" className={seta} disabled={i === 0} onClick={() => ctl.passo(c.chave, -1)} aria-label={`Mover ${c.rotulo} para a esquerda`}><i className="ri-arrow-up-s-line" aria-hidden /></button>
                  <button type="button" className={seta} disabled={i === ctl.colunas.length - 1} onClick={() => ctl.passo(c.chave, 1)} aria-label={`Mover ${c.rotulo} para a direita`}><i className="ri-arrow-down-s-line" aria-hidden /></button>
                </li>
              ))}
            </ul>
            <div className="flex items-center gap-2 px-1 py-1 text-slate-500"><i className="ri-lock-line w-4" aria-hidden />Ações<span className="ml-auto text-[11px]">fixa</span></div>
            {ocultas.length > 0 && (
              <>
                <p className="mb-1 mt-2 border-t border-border pt-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">Ocultas</p>
                {ocultas.map((c) => (
                  <label key={c.chave} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 pl-7 hover:bg-muted">
                    <input type="checkbox" checked={false} onChange={() => ctl.alternar(c.chave)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                    {c.rotulo}
                  </label>
                ))}
              </>
            )}
            <div className="mt-2 flex items-center justify-between gap-2 whitespace-nowrap border-t border-border pt-2 text-xs text-muted-foreground">
              <button type="button" onClick={ctl.restaurar} className="font-medium text-primary hover:underline">Restaurar padrão</button>
              <span>Salvo neste aparelho</span>
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}
