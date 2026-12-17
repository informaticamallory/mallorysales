// Etapa 5: filtros compartilhados do Dashboard e dos Relatórios (período, grupo, polo, produto e — para Comercial/Admin —
// representante). As opções já vêm restritas ao escopo do usuário (GET /api/indicadores/filtros); o backend valida tudo
// de novo. No celular os filtros ficam recolhidos atrás do botão "Filtros".
import { useState } from "react";
import {
  CHAVES_FILTRO, dataBr, periodoMesAtual, periodoRapido, ROTULO_FILTRO,
  type ChaveFiltro, type FiltrosPainel, type OpcoesFiltros,
} from "@/lib/indicadores";

const campo = "mt-1 block w-full rounded-md border border-slate-200 bg-white px-2 py-2 text-sm text-slate-800 shadow-sm focus:outline-none focus:ring-2 focus:ring-primary/20";
const RAPIDOS = [
  { chave: "mes", label: "Mês atual" },
  { chave: "mes_anterior", label: "Mês anterior" },
  { chave: "trimestre", label: "3 meses" },
  { chave: "ano", label: "Ano" },
] as const;

export function PainelFiltros({ filtros, opcoes, onChange, ignorados = [], extras }: {
  filtros: FiltrosPainel;
  opcoes: OpcoesFiltros | undefined;
  onChange: (patch: Partial<Record<keyof FiltrosPainel, string | undefined>>) => void;
  ignorados?: ChaveFiltro[];
  extras?: React.ReactNode;
}) {
  const [aberto, setAberto] = useState(false);
  const ativos = CHAVES_FILTRO.filter((k) => filtros[k]).length;
  const polos = (opcoes?.polos ?? []).filter((p) => !filtros.grupo_id || (filtros.grupo_id === "sem" ? !p.grupo_id : String(p.grupo_id) === filtros.grupo_id));
  const padrao = periodoMesAtual();
  const mudouPeriodo = filtros.de !== padrao.de || filtros.ate !== padrao.ate;
  const marcar = (k: ChaveFiltro) => (ignorados.includes(k) ? "opacity-60" : "");
  const dica = (k: ChaveFiltro) => (ignorados.includes(k) ? " (não se aplica nesta aba)" : "");

  return (
    <section className="rounded-lg border border-slate-200/80 bg-white/90 p-3 shadow-sm" aria-label="Filtros">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" onClick={() => setAberto((v) => !v)} aria-expanded={aberto}
          className="flex min-h-9 items-center gap-1.5 rounded-md border border-slate-200 px-3 text-sm font-medium text-slate-700 hover:bg-slate-50 md:hidden">
          <i className="ri-filter-3-line" />Filtros{ativos ? ` (${ativos})` : ""}
          <i className={aberto ? "ri-arrow-up-s-line" : "ri-arrow-down-s-line"} />
        </button>
        <span className="text-xs text-muted-foreground">
          <i className="ri-calendar-line mr-1" />{dataBr(filtros.de)} a {dataBr(filtros.ate)}
        </span>
        <div className="flex flex-wrap gap-1">
          {RAPIDOS.map((r) => {
            const p = periodoRapido(r.chave);
            const ativo = p.de === filtros.de && p.ate === filtros.ate;
            return (
              <button key={r.chave} type="button" onClick={() => onChange(p)} aria-pressed={ativo}
                className={`shrink-0 rounded-full border px-2.5 py-1 text-xs ${ativo ? "border-primary bg-primary text-white" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                {r.label}
              </button>
            );
          })}
        </div>
        {(ativos > 0 || mudouPeriodo) && (
          <button type="button" onClick={() => onChange({ ...padrao, grupo_id: undefined, cliente_id: undefined, produto_id: undefined, vendedor_id: undefined })}
            className="ml-auto rounded-md px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-50">
            <i className="ri-filter-off-line mr-1" />Limpar
          </button>
        )}
      </div>

      <div className={`${aberto ? "grid" : "hidden"} mt-3 grid-cols-2 gap-3 md:grid md:grid-cols-4 xl:grid-cols-6`}>
        <label className="text-xs font-medium text-muted-foreground">De
          <input type="date" value={filtros.de} max={filtros.ate} onChange={(e) => e.target.value && onChange({ de: e.target.value })} className={campo} />
        </label>
        <label className="text-xs font-medium text-muted-foreground">Até
          <input type="date" max="9999-12-31" value={filtros.ate} min={filtros.de} onChange={(e) => e.target.value && onChange({ ate: e.target.value })} className={campo} />
        </label>
        <label className={`text-xs font-medium text-muted-foreground ${marcar("grupo_id")}`} title={dica("grupo_id")}>Grupo{dica("grupo_id")}
          <select value={filtros.grupo_id ?? ""} onChange={(e) => {
            const g = e.target.value || undefined;
            const polo = opcoes?.polos.find((p) => String(p.id) === filtros.cliente_id);
            const manterPolo = polo && (!g || (g === "sem" ? !polo.grupo_id : String(polo.grupo_id) === g));
            onChange({ grupo_id: g, cliente_id: manterPolo ? filtros.cliente_id : undefined });
          }} className={campo}>
            <option value="">Todos</option>
            <option value="sem">Sem grupo</option>
            {opcoes?.grupos.map((g) => <option key={g.id} value={String(g.id)}>{g.nome}</option>)}
          </select>
        </label>
        <label className={`text-xs font-medium text-muted-foreground ${marcar("cliente_id")}`}>Cliente{dica("cliente_id")}
          <select value={filtros.cliente_id ?? ""} onChange={(e) => onChange({ cliente_id: e.target.value || undefined })} className={campo}>
            <option value="">Todos</option>
            {polos.map((p) => <option key={p.id} value={String(p.id)}>{p.nome}{p.cidade ? ` — ${p.cidade}${p.uf ? `/${p.uf}` : ""}` : ""}</option>)}
          </select>
        </label>
        <label className={`text-xs font-medium text-muted-foreground ${marcar("produto_id")}`}>Produto{dica("produto_id")}
          <select value={filtros.produto_id ?? ""} onChange={(e) => onChange({ produto_id: e.target.value || undefined })} className={campo}>
            <option value="">Todos</option>
            {opcoes?.produtos.map((p) => <option key={p.id} value={String(p.id)}>{p.codigo ? `${p.codigo} — ` : ""}{p.descricao}{p.ativo ? "" : " (inativo)"}</option>)}
          </select>
        </label>
        {opcoes?.pode_filtrar_representante && (
          <label className={`text-xs font-medium text-muted-foreground ${marcar("vendedor_id")}`}>Representante{dica("vendedor_id")}
            <select value={filtros.vendedor_id ?? ""} onChange={(e) => onChange({ vendedor_id: e.target.value || undefined })} className={campo}>
              <option value="">Todos</option>
              {opcoes.representantes.map((r) => <option key={r.id} value={String(r.id)}>{r.nome}{r.ativo ? "" : " (inativo)"}</option>)}
            </select>
          </label>
        )}
        {extras}
      </div>
      {ignorados.some((k) => filtros[k]) && (
        <p className="mt-2 text-xs text-amber-700">
          <i className="ri-information-line mr-1" />Nesta visão não se aplica o filtro de {ignorados.filter((k) => filtros[k]).map((k) => ROTULO_FILTRO[k]).join(", ")}.
        </p>
      )}
    </section>
  );
}
