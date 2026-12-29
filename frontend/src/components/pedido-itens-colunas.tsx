// Grid de itens do pedido: colunas opcionais (escolhidas pelo usuário, salvas neste aparelho) e o balão com as
// explicações dos impostos. Estimativa conforme a planilha de cálculo: CBS/IBS e IPI com as alíquotas cadastradas no
// Admin (vigentes na data de faturamento), ICMS 12% fixo por enquanto. O cálculo oficial é o do SAP.
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import type { AliquotaCbsIbs, AliquotaIpi } from "@/lib/offline/tipos";

export type ColunaItem = { chave: string; rotulo: string; grupo: string; padrao: boolean };

// Colunas opcionais, escolhidas no botão "Colunas" (Produto, Qtd, Preço unit. e Total são fixas).
export const COLUNAS_ITENS: ColunaItem[] = [
  { chave: "ncm", rotulo: "NCM", grupo: "Pedido", padrao: false },
  { chave: "preco_tabela", rotulo: "Preço tabela", grupo: "Pedido", padrao: true },
  { chave: "desc_max", rotulo: "Desc. máx.", grupo: "Pedido", padrao: true },
  { chave: "bc_cbs", rotulo: "BC CBS/IBS", grupo: "CBS/IBS", padrao: false },
  { chave: "aliq_cbs", rotulo: "Alíq. CBS/IBS", grupo: "CBS/IBS", padrao: false },
  { chave: "valor_cbs", rotulo: "Valor CBS/IBS", grupo: "CBS/IBS", padrao: false },
  { chave: "bc_icms", rotulo: "BC ICMS", grupo: "ICMS", padrao: false },
  { chave: "aliq_icms", rotulo: "Alíq. ICMS", grupo: "ICMS", padrao: false },
  { chave: "valor_icms", rotulo: "Valor ICMS", grupo: "ICMS", padrao: false },
  { chave: "valor_desonerado", rotulo: "Valor desonerado", grupo: "ICMS", padrao: false },
  { chave: "bc_ipi", rotulo: "BC IPI", grupo: "IPI", padrao: false },
  { chave: "aliq_ipi", rotulo: "Alíq. IPI", grupo: "IPI", padrao: false },
  { chave: "valor_ipi", rotulo: "Valor IPI", grupo: "IPI", padrao: false },
  { chave: "total_impostos", rotulo: "Total c/ impostos", grupo: "Total", padrao: false },
];
// Ordem do grid igual à planilha do pedido (Dados base → Valor s/ impostos → CBS/IBS → ICMS → IPI → Total c/ impostos).
// Ligar ou desligar uma coluna não muda a posição das outras.
export type Faixa = "base" | "valor" | "cbs" | "icms" | "ipi" | "total";
export const FAIXAS: Record<Faixa, { rotulo: string; cor: string }> = {
  base: { rotulo: "Dados base", cor: "bg-slate-500/10 text-slate-700 dark:text-slate-300" },
  valor: { rotulo: "Valor s/ impostos", cor: "bg-slate-500/15 text-slate-700 dark:text-slate-300" },
  cbs: { rotulo: "CBS/IBS", cor: "bg-sky-500/15 text-sky-800 dark:text-sky-300" },
  icms: { rotulo: "ICMS", cor: "bg-emerald-500/15 text-emerald-800 dark:text-emerald-300" },
  ipi: { rotulo: "IPI", cor: "bg-violet-500/15 text-violet-800 dark:text-violet-300" },
  total: { rotulo: "Total c/ impostos", cor: "bg-amber-500/15 text-amber-800 dark:text-amber-300" },
};
const ORDEM_GRID: { chave: string; faixa: Faixa; fixa?: boolean }[] = [
  // Cód. SAP e unidade ficam embaixo do nome do produto (sem coluna própria, para o grid ficar mais limpo)
  { chave: "produto", faixa: "base", fixa: true }, { chave: "ncm", faixa: "base" },
  { chave: "qtd", faixa: "base", fixa: true }, { chave: "entrega", faixa: "base", fixa: true },
  { chave: "preco_tabela", faixa: "valor" }, { chave: "desc_max", faixa: "valor" },
  { chave: "preco_unit", faixa: "valor", fixa: true }, { chave: "total", faixa: "valor", fixa: true },
  { chave: "bc_cbs", faixa: "cbs" }, { chave: "aliq_cbs", faixa: "cbs" }, { chave: "valor_cbs", faixa: "cbs" },
  { chave: "bc_icms", faixa: "icms" }, { chave: "aliq_icms", faixa: "icms" }, { chave: "valor_icms", faixa: "icms" }, { chave: "valor_desonerado", faixa: "icms" },
  { chave: "bc_ipi", faixa: "ipi" }, { chave: "aliq_ipi", faixa: "ipi" }, { chave: "valor_ipi", faixa: "ipi" },
  { chave: "total_impostos", faixa: "total" },
];
const ROTULOS_FIXOS: Record<string, string> = { produto: "Produto", qtd: "Qtd", entrega: "Entrega", preco_unit: "Preço unit.", total: "Total" };

// Colunas do grid na ordem da planilha (fixas + escolhidas) e as faixas de grupo com quantas colunas cada uma cobre.
export function colunasDoGrid(visiveis: string[]) {
  const colunas = ORDEM_GRID.filter((c) => c.fixa || visiveis.includes(c.chave)).map((c) => ({
    ...c, rotulo: ROTULOS_FIXOS[c.chave] ?? COLUNAS_ITENS.find((x) => x.chave === c.chave)?.rotulo ?? c.chave,
  }));
  const faixas: { faixa: Faixa; colunas: number }[] = [];
  for (const c of colunas) {
    const ultima = faixas[faixas.length - 1];
    if (ultima?.faixa === c.faixa) ultima.colunas += 1; else faixas.push({ faixa: c.faixa, colunas: 1 });
  }
  return { colunas, faixas };
}

const CHAVE_STORAGE = "mallosales.pedido.colunas.v1";
const PADRAO = COLUNAS_ITENS.filter((c) => c.padrao).map((c) => c.chave);

export function useColunasItens() {
  const [visiveis, setVisiveis] = useState<string[]>(() => {
    try {
      const salvo = JSON.parse(localStorage.getItem(CHAVE_STORAGE) ?? "null");
      if (Array.isArray(salvo)) return salvo.filter((c) => COLUNAS_ITENS.some((x) => x.chave === c));
    } catch { /* preferência inválida: usa o padrão */ }
    return PADRAO;
  });
  useEffect(() => {
    try { localStorage.setItem(CHAVE_STORAGE, JSON.stringify(visiveis)); } catch { /* sem armazenamento: só nesta sessão */ }
  }, [visiveis]);
  const alternar = (chave: string) => setVisiveis((v) => (v.includes(chave) ? v.filter((c) => c !== chave) : [...v, chave]));
  const colunas = COLUNAS_ITENS.filter((c) => visiveis.includes(c.chave));
  return { colunas, visiveis, alternar, restaurar: () => setVisiveis(PADRAO) };
}

// Soma das alíquotas (%) vigentes na data: CBS + IBS Estadual + IBS Municipal. Para cada tributo, a do NCM do
// produto vale antes da geral. Registros antigos de "IBS" (sem esfera) só contam se não houver as duas esferas.
// null = nenhuma alíquota cadastrada para a data (a tela mostra "—").
export function aliquotaCbsIbs(aliquotas: AliquotaCbsIbs[] | undefined, ncm: string | null | undefined, data: string): number | null {
  if (!aliquotas?.length) return null;
  const vigente = (tributo: string) => {
    const doTributo = aliquotas.filter((a) => a.tributo === tributo && a.vigencia_inicio <= data && (!a.vigencia_fim || a.vigencia_fim >= data));
    // A lista vem ordenada por início da vigência: a última que vale na data é a atual.
    const ultima = (l: AliquotaCbsIbs[]) => l[l.length - 1];
    const escolhida = (ncm && ultima(doTributo.filter((a) => a.ncm_codigo === ncm))) || ultima(doTributo.filter((a) => !a.ncm_codigo));
    return escolhida ? escolhida.aliquota : null;
  };
  const cbs = vigente("CBS");
  const ibsUf = vigente("IBS_UF");
  const ibsMun = vigente("IBS_MUN");
  const ibsAntigo = ibsUf == null && ibsMun == null ? vigente("IBS") : null;
  const partes = [cbs, ibsUf, ibsMun, ibsAntigo].filter((v): v is number => v != null);
  return partes.length ? Math.round(partes.reduce((s, v) => s + v, 0) * 10000) / 10000 : null;
}

// Alíquota de IPI (%) do NCM vigente na data (cadastro NCM e IPI). null = produto sem NCM ou sem vigência na data ("—").
export function aliquotaIpi(aliquotas: AliquotaIpi[] | undefined, ncm: string | null | undefined, data: string): number | null {
  if (!ncm || !aliquotas?.length) return null;
  // A lista vem ordenada por início da vigência: a última que vale na data é a atual.
  const validas = aliquotas.filter((a) => a.ncm_codigo === ncm && a.vigencia_inicio <= data && (!a.vigencia_fim || a.vigencia_fim >= data));
  return validas.length ? validas[validas.length - 1].aliquota : null;
}

// Regras da planilha "Portal Pedidos - cálculo impostos" (aba 1). Pelo tipo de pedido, só o Manaus Fab (ZBNM)
// zera a CBS/IBS; a alíquota do IPI vem do cadastro de NCM. ICMS 12% fixo por enquanto (sem regra por UF).
// Estimativa; o cálculo oficial é o do SAP.
export const ALIQ_ICMS_PADRAO = 12;
function cbsZeradaNoTipo(tipoPedido: string | null | undefined) {
  return /manaus\s*fab/.test(String(tipoPedido ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase());
}

export type ImpostosItem = {
  aliqCbs: number | null; valorCbs: number | null; bcIcms: number | null; aliqIcms: number; valorIcms: number | null;
  bcIpi: number | null; aliqIpi: number; valorIpi: number | null; totalComImpostos: number | null;
};
// valor = valor líquido total do item (qtd × preço unit.). Sem CBS/IBS cadastrada, o que depende dela fica null ("—").
// Produto sem NCM ou sem IPI vigente na data: IPI 0% (decisão do usuário: o total aparece mesmo sem o cadastro).
export function calcularImpostos(valor: number, aliqCbsCadastrada: number | null, aliqIpiCadastrada: number | null, tipoPedido: string | null | undefined): ImpostosItem {
  const aliqCbs = cbsZeradaNoTipo(tipoPedido) ? 0 : aliqCbsCadastrada;
  const aliqIpi = aliqIpiCadastrada ?? 0;
  const aliqIcms = ALIQ_ICMS_PADRAO;
  if (aliqCbs == null) return { aliqCbs: null, valorCbs: null, bcIcms: null, aliqIcms, valorIcms: null, bcIpi: null, aliqIpi, valorIpi: null, totalComImpostos: null };
  const valorCbs = valor * aliqCbs / 100;
  const bcIcms = (valor + valorCbs) / (1 - aliqIcms / 100); // ICMS "por dentro": ex. 12% → ÷ 0,88
  const valorIcms = bcIcms * aliqIcms / 100;
  const bcIpi = valor + valorIcms;
  const valorIpi = bcIpi * aliqIpi / 100;
  return { aliqCbs, valorCbs, bcIcms, aliqIcms, valorIcms, bcIpi, aliqIpi, valorIpi, totalComImpostos: valor + valorCbs + valorIcms + valorIpi };
}

// Lista/balão flutuante: desenhado no <body> (não é cortado pela janela do pedido), abre para baixo ou para cima
// conforme o espaço livre na tela, com altura limitada a esse espaço (rolagem própria). Rolar a página fecha.
function useFlutuante(aberto: boolean, fechar: () => void, alturaMax: number) {
  const ancora = useRef<HTMLDivElement>(null);
  const painel = useRef<HTMLDivElement>(null);
  const [estilo, setEstilo] = useState<CSSProperties | null>(null);
  useLayoutEffect(() => {
    if (!aberto || !ancora.current) { setEstilo(null); return; }
    const r = ancora.current.getBoundingClientRect();
    const margem = 8;
    const abaixo = window.innerHeight - r.bottom - margem * 2;
    const acima = r.top - margem * 2;
    const paraCima = abaixo < Math.min(alturaMax, 280) && acima > abaixo;
    const right = Math.max(margem, window.innerWidth - r.right);
    setEstilo(paraCima
      ? { position: "fixed", right, bottom: window.innerHeight - r.top + margem, maxHeight: Math.min(alturaMax, acima) }
      : { position: "fixed", right, top: r.bottom + margem, maxHeight: Math.min(alturaMax, abaixo) });
  }, [aberto, alturaMax]);
  useEffect(() => {
    if (!aberto) return;
    const aoRolar = (e: Event) => { if (!painel.current?.contains(e.target as Node)) fechar(); };
    const aoTecla = (e: KeyboardEvent) => { if (e.key === "Escape") fechar(); };
    window.addEventListener("scroll", aoRolar, true);
    window.addEventListener("resize", fechar);
    window.addEventListener("keydown", aoTecla);
    return () => {
      window.removeEventListener("scroll", aoRolar, true);
      window.removeEventListener("resize", fechar);
      window.removeEventListener("keydown", aoTecla);
    };
  }, [aberto, fechar]);
  return { ancora, painel, estilo };
}

export function BotaoColunas({ visiveis, alternar, restaurar }: { visiveis: string[]; alternar: (c: string) => void; restaurar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const fechar = useCallback(() => setAberto(false), []);
  const { ancora, painel, estilo } = useFlutuante(aberto, fechar, 420);
  const grupos = [...new Set(COLUNAS_ITENS.map((c) => c.grupo))];
  return (
    <div className="relative" ref={ancora}>
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto}
        className={`flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm shadow-sm ${aberto ? "border-primary/60 text-primary" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
        <i className="ri-layout-column-line" />Colunas ({visiveis.length})
      </button>
      {aberto && estilo && createPortal(
        <>
          <button type="button" aria-label="Fechar" onClick={fechar} className="fixed inset-0 z-[90] cursor-default" />
          <div ref={painel} style={estilo} className="z-[91] w-64 overflow-y-auto rounded-xl border border-border bg-card p-3 text-sm text-foreground shadow-lg">
            {grupos.map((g) => (
              <div key={g} className="mb-2">
                <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g}</p>
                {COLUNAS_ITENS.filter((c) => c.grupo === g).map((c) => (
                  <label key={c.chave} className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 hover:bg-muted">
                    <input type="checkbox" checked={visiveis.includes(c.chave)} onChange={() => alternar(c.chave)} className="h-4 w-4 accent-[hsl(var(--primary))]" />
                    {c.rotulo}
                  </label>
                ))}
              </div>
            ))}
            <div className="flex items-center justify-between gap-2 whitespace-nowrap border-t border-border pt-2 text-xs text-muted-foreground">
              <button type="button" onClick={restaurar} className="font-medium text-primary hover:underline">Restaurar padrão</button>
              <span>Salvo neste aparelho</span>
            </div>
          </div>
        </>,
        document.body,
      )}
    </div>
  );
}

const EXPLICACOES: [string, string][] = [
  ["BC CBS/IBS", "Base de cálculo da CBS/IBS: valor dos produtos sem impostos."],
  ["Alíq. CBS/IBS", "CBS + IBS Estadual + IBS Municipal, conforme as vigências cadastradas na Administração. Pedido Manaus Fab (ZBNM): 0%."],
  ["Valor CBS/IBS", "Alíq. CBS/IBS × BC CBS/IBS."],
  ["BC ICMS", "(Valor da mercadoria + CBS/IBS) ÷ (1 − alíquota do ICMS). Ex.: alíquota 12% → ÷ 0,88."],
  ["Alíq. ICMS", "12% por enquanto (ainda sem regra por estado)."],
  ["Valor ICMS", "Alíq. ICMS × BC ICMS."],
  ["Valor desonerado", "Valor do ICMS desonerado (ainda sem regra: \"—\")."],
  ["BC IPI", "Valor da mercadoria + Valor ICMS."],
  ["Alíq. IPI", "Alíquota do IPI conforme a NCM do produto (cadastro NCM e IPI), vigente na data de faturamento."],
  ["Valor IPI", "Alíq. IPI × BC IPI."],
  ["Total c/ impostos", "Valor da mercadoria + CBS/IBS + ICMS + IPI."],
];

// Abre ao passar o mouse; tocar/clicar fixa o balão aberto (no celular só o toque funciona).
export function BotaoInfoImpostos() {
  const [passando, setPassando] = useState(false);
  const [fixo, setFixo] = useState(false);
  const aberto = passando || fixo;
  const fechar = useCallback(() => { setFixo(false); setPassando(false); }, []);
  const { ancora, painel, estilo } = useFlutuante(aberto, fechar, 520);
  // Pequena espera ao sair: dá tempo de levar o mouse do botão até o balão.
  const saida = useRef<number | undefined>(undefined);
  const entrar = () => { window.clearTimeout(saida.current); setPassando(true); };
  const sair = () => { saida.current = window.setTimeout(() => setPassando(false), 180); };
  useEffect(() => () => window.clearTimeout(saida.current), []);
  return (
    <div className="relative" ref={ancora} onMouseEnter={entrar} onMouseLeave={sair}>
      <button type="button" onClick={() => setFixo((v) => !v)} aria-expanded={aberto} aria-label="Como os impostos são calculados"
        className={`flex h-9 w-9 items-center justify-center rounded-full border shadow-sm ${aberto ? "border-primary/60 text-primary" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
        <i className="ri-information-line text-lg" />
      </button>
      {aberto && estilo && createPortal(
        <div ref={painel} role="tooltip" style={estilo} onMouseEnter={entrar} onMouseLeave={sair}
          className="z-[91] w-[min(40rem,88vw)] overflow-y-auto rounded-xl border border-border bg-card p-4 text-sm text-foreground shadow-lg">
          <div className="mb-2 flex items-start justify-between gap-2">
            <p className="font-semibold">Como os impostos são calculados (estimativa)</p>
            {fixo && <button type="button" onClick={() => { setFixo(false); setPassando(false); }} aria-label="Fechar" className="text-muted-foreground hover:text-foreground"><i className="ri-close-line" /></button>}
          </div>
          <dl className="grid gap-x-5 gap-y-2 text-xs sm:grid-cols-2">
            {EXPLICACOES.map(([t, d]) => (
              <div key={t}><dt className="font-semibold">{t}</dt><dd className="text-muted-foreground">{d}</dd></div>
            ))}
          </dl>
          <p className="mt-3 border-t border-border pt-2 text-xs text-muted-foreground">
            Estimativa conforme a planilha de cálculo, com as alíquotas vigentes na data de faturamento (ICMS 12% fixo por enquanto). Sem alíquota cadastrada, o valor aparece como "—". O cálculo oficial é o do SAP.
          </p>
        </div>,
        document.body,
      )}
    </div>
  );
}
