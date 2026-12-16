// Árvore da equipe (Minha carteira, Gerente e Admin): Equipe (código SAP, ex.: BH2 Nordeste 1) → Representante →
// Clientes. Os clientes de cada representante são carregados ao abrir o nó. "Abrir" leva à ficha do cliente.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { apiFetch } from "@/integrations/supabase/client";
import { fmtMoney } from "@/lib/format";

type Totais = { clientes: number; pedidos: number; valor: number };
type Pessoa = { id: number; nome: string; representacao: string | null; codigo: string | null; uf_regiao: string | null } & Totais;
type Equipe = { codigo: string | null; nome: string | null; regiao: string | null; representantes: Pessoa[]; totais: Totais };
type Gerente = { id: number; nome: string; codigo: string | null; equipes: Equipe[]; carteira_propria: Pessoa | null; totais: Totais };
type Arvore = { periodo: { de: string; ate: string }; gerentes: Gerente[] };
type ClienteNo = { id: number; nome: string; cidade: string | null; uf: string | null; valor: number; ultima_compra: string | null };

const dataBr = (d: string | null) => (d ? d.slice(0, 10).split("-").reverse().join("/") : "—");
const resumo = (t: Totais) => `${t.clientes} cliente(s) · ${fmtMoney(t.valor)} no período`;

function Linha({ aberto, onClick, icone, titulo, detalhe, forte, nivel }: {
  aberto?: boolean; onClick?: () => void; icone: string; titulo: string; detalhe?: string; forte?: boolean; nivel: number;
}) {
  return (
    <button type="button" onClick={onClick} aria-expanded={onClick ? aberto : undefined}
      className="flex w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-md px-2 py-2 text-left text-sm hover:bg-muted" style={{ paddingLeft: 8 + nivel * 18 }}>
      <i className={`${onClick ? (aberto ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line") : ""} w-4 text-muted-foreground`} />
      <i className={`${icone} text-primary-700`} />
      <span className={`min-w-0 break-words ${forte ? "font-semibold" : ""}`}>{titulo}</span>
      {detalhe && <span className="ml-auto text-xs text-muted-foreground">{detalhe}</span>}
    </button>
  );
}

function NoRepresentante({ r, nivel, periodo }: { r: Pessoa; nivel: number; periodo: Arvore["periodo"] }) {
  const [aberto, setAberto] = useState(false);
  const { data, isLoading, error } = useQuery({
    queryKey: ["equipe-clientes", r.id, periodo.de, periodo.ate],
    queryFn: () => apiFetch<{ clientes: ClienteNo[] }>(`/api/equipe/representantes/${r.id}/clientes?de=${periodo.de}&ate=${periodo.ate}`),
    enabled: aberto,
  });
  const titulo = [r.nome, r.representacao].filter(Boolean).join(" · ");
  return (
    <li>
      <Linha nivel={nivel} aberto={aberto} onClick={() => setAberto(!aberto)} icone="ri-user-line" titulo={titulo}
        detalhe={[r.codigo, r.uf_regiao, resumo(r)].filter(Boolean).join(" · ")} />
      {aberto && (
        <ul className="border-l border-border" style={{ marginLeft: 16 + nivel * 18 }}>
          {isLoading && <li className="px-3 py-2 text-xs text-muted-foreground">Carregando clientes...</li>}
          {error && <li className="px-3 py-2 text-xs text-rose-600">{(error as Error).message}</li>}
          {data?.clientes.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground">Nenhum cliente na carteira.</li>}
          {data?.clientes.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1.5 text-sm">
              <i className="ri-store-2-line text-muted-foreground" />
              <span className="min-w-0 break-words">{c.nome}</span>
              <span className="text-xs text-muted-foreground">
                {[[c.cidade, c.uf].filter(Boolean).join("/"), `última compra ${dataBr(c.ultima_compra)}`, c.valor ? fmtMoney(c.valor) : null].filter(Boolean).join(" · ")}
              </span>
              <Link to="/cliente/$clienteId" params={{ clienteId: String(c.id) }} className="ml-auto rounded-md border border-border px-2.5 py-1 text-xs hover:bg-muted">Abrir</Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function NoEquipe({ e, nivel, periodo, inicial }: { e: Equipe; nivel: number; periodo: Arvore["periodo"]; inicial: boolean }) {
  const [aberto, setAberto] = useState(inicial);
  const titulo = [e.nome, e.codigo && `(${e.codigo})`].filter(Boolean).join(" ") || "Equipe";
  return (
    <li>
      <Linha nivel={nivel} aberto={aberto} onClick={() => setAberto(!aberto)} icone="ri-map-pin-line" forte titulo={titulo}
        detalhe={`${e.representantes.length} representante(s) · ${resumo(e.totais)}`} />
      {aberto && (
        <ul>
          {e.representantes.length === 0 && <li className="px-3 py-2 text-xs text-muted-foreground" style={{ paddingLeft: 26 + (nivel + 1) * 18 }}>Nenhum representante nesta equipe.</li>}
          {e.representantes.map((r) => <NoRepresentante key={r.id} r={r} nivel={nivel + 1} periodo={periodo} />)}
        </ul>
      )}
    </li>
  );
}

function NoGerente({ g, periodo, varios }: { g: Gerente; periodo: Arvore["periodo"]; varios: boolean }) {
  const [aberto, setAberto] = useState(!varios);
  const nivel = varios ? 1 : 0;
  const corpo = (
    <ul>
      {g.equipes.map((e) => <NoEquipe key={e.codigo ?? "outros"} e={e} nivel={nivel} periodo={periodo} inicial={!varios} />)}
      {g.carteira_propria && <NoRepresentante r={{ ...g.carteira_propria, nome: "Carteira própria", representacao: null }} nivel={nivel} periodo={periodo} />}
    </ul>
  );
  if (!varios) return corpo;
  return (
    <li>
      <Linha nivel={0} aberto={aberto} onClick={() => setAberto(!aberto)} icone="ri-user-star-line" forte titulo={g.nome}
        detalhe={`${g.equipes.filter((e) => e.codigo).length} equipe(s) · ${resumo(g.totais)}`} />
      {aberto && corpo}
    </li>
  );
}

export function EquipeArvore() {
  const { data, isLoading, error } = useQuery({ queryKey: ["equipe-arvore"], queryFn: () => apiFetch<Arvore>("/api/equipe/arvore") });
  if (isLoading) return <p className="py-8 text-center text-sm text-muted-foreground">Carregando a equipe...</p>;
  if (error) return <p className="py-8 text-center text-sm text-rose-600">{(error as Error).message}</p>;
  if (!data?.gerentes.length) return <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nenhuma equipe ligada a você ainda. As equipes vêm da importação da planilha de representantes.</p>;
  const varios = data.gerentes.length > 1;
  return (
    <div className="rounded-xl border border-border bg-card p-2">
      <p className="px-2 pb-2 text-xs text-muted-foreground">Período: {dataBr(data.periodo.de)} a {dataBr(data.periodo.ate)} · valores dos pedidos que contam como compra.</p>
      <ul>{data.gerentes.map((g) => <NoGerente key={g.id} g={g} periodo={data.periodo} varios={varios} />)}</ul>
    </div>
  );
}
