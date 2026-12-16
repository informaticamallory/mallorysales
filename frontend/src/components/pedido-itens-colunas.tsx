// Grid de itens do pedido: colunas opcionais (escolhidas pelo usuário, salvas neste aparelho) e o balão com as
// explicações dos impostos. Por enquanto só a CBS/IBS é calculada (estimativa, com as alíquotas cadastradas no Admin);
// ICMS, IPI e Total c/ impostos aparecem como "—" até a regra de alíquota do ICMS ser definida. O cálculo oficial é o do SAP.
import { useEffect, useState } from "react";
import type { AliquotaCbsIbs } from "@/lib/offline/tipos";

export type ColunaItem = { chave: string; rotulo: string; grupo: string; padrao: boolean };

// Ordem das colunas no grid (Produto, Qtd, Preço unit. e Total são fixas e ficam fora desta lista).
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
// Colunas que vêm antes de Preço unit. / Total; as demais vêm depois.
export const COLUNAS_ANTES = new Set(["ncm", "preco_tabela", "desc_max"]);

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

export function BotaoColunas({ visiveis, alternar, restaurar }: { visiveis: string[]; alternar: (c: string) => void; restaurar: () => void }) {
  const [aberto, setAberto] = useState(false);
  const grupos = [...new Set(COLUNAS_ITENS.map((c) => c.grupo))];
  return (
    <div className="relative">
      <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto}
        className={`flex h-9 items-center gap-1.5 rounded-md border px-3 text-sm shadow-sm ${aberto ? "border-primary/60 text-primary" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}>
        <i className="ri-layout-column-line" />Colunas ({visiveis.length})
      </button>
      {aberto && (
        <>
          <button type="button" aria-label="Fechar" onClick={() => setAberto(false)} className="fixed inset-0 z-40 cursor-default" />
          <div className="absolute right-0 top-11 z-50 max-h-[60vh] w-64 overflow-y-auto rounded-xl border border-border bg-card p-3 text-sm shadow-lg">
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
        </>
      )}
    </div>
  );
}

const EXPLICACOES: [string, string][] = [
  ["BC CBS/IBS", "Base de cálculo da CBS/IBS: valor dos produtos sem impostos."],
  ["Alíq. CBS/IBS", "CBS + IBS Estadual + IBS Municipal, conforme as vigências cadastradas na Administração."],
  ["Valor CBS/IBS", "Alíq. CBS/IBS × BC CBS/IBS."],
  ["BC ICMS", "(Valor da mercadoria + CBS/IBS) ÷ (1 − alíquota do ICMS). Ex.: alíquota 12% → ÷ 0,88."],
  ["Alíq. ICMS", "Alíquota do ICMS."],
  ["Valor ICMS", "Alíq. ICMS × BC ICMS."],
  ["Valor desonerado", "Valor do ICMS desonerado."],
  ["BC IPI", "Valor da mercadoria + Valor ICMS."],
  ["Alíq. IPI", "Alíquota do IPI conforme o NCM do produto."],
  ["Valor IPI", "Alíq. IPI × BC IPI."],
];

// Abre ao passar o mouse; tocar/clicar fixa o balão aberto (no celular só o toque funciona).
export function BotaoInfoImpostos() {
  const [passando, setPassando] = useState(false);
  const [fixo, setFixo] = useState(false);
  const aberto = passando || fixo;
  return (
    <div className="relative" onMouseEnter={() => setPassando(true)} onMouseLeave={() => setPassando(false)}>
      <button type="button" onClick={() => setFixo((v) => !v)} aria-expanded={aberto} aria-label="Como os impostos são calculados"
        className={`flex h-9 w-9 items-center justify-center rounded-full border shadow-sm ${aberto ? "border-primary/60 text-primary" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
        <i className="ri-information-line text-lg" />
      </button>
      {aberto && (
        <div role="tooltip" className="absolute right-0 top-11 z-50 max-h-[70vh] w-[min(40rem,88vw)] overflow-y-auto rounded-xl border border-border bg-card p-4 text-sm shadow-lg">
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
            Por enquanto só a CBS/IBS é calculada. ICMS, IPI e Total c/ impostos aparecem como "—" até a alíquota do ICMS ser definida. O cálculo oficial é o do SAP.
          </p>
        </div>
      )}
    </div>
  );
}
