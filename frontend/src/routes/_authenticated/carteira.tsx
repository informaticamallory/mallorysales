import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { AppLayout } from "@/components/app-layout";
import { EquipeArvore } from "@/components/equipe-arvore";
import type { SessionUser } from "@/integrations/supabase/client";
import { crmApi, dataCurta, dataHora, somenteDigitos, textoCompra, type ClienteCarteira } from "@/lib/crm";

export const Route = createFileRoute("/_authenticated/carteira")({
  component: CarteiraPage,
});

const FILTROS = [
  { chave: "todos", label: "Todos", contador: "total" },
  { chave: "sem_compra", label: "Sem compra recente", contador: "sem_compra" },
  { chave: "indisponivel", label: "Histórico indisponível", contador: "indisponivel" },
  { chave: "orcamentos", label: "Orçamentos em aberto", contador: "orcamentos" },
] as const;

// Gerente e Admin: abas "Clientes" (a lista de sempre) e "Árvore da equipe".
function CarteiraPage() {
  const { user } = Route.useRouteContext() as { user?: SessionUser };
  const comEquipe = user?.perfil === "GERENTE" || user?.perfil === "ADMIN";
  const [aba, setAba] = useState<"clientes" | "equipe">("clientes");
  const abas = comEquipe ? (
    <div className="grid grid-cols-2 gap-1 rounded-full border border-border bg-muted p-1 sm:w-96" role="tablist">
      {([["clientes", "Clientes"], ["equipe", "Árvore da equipe"]] as const).map(([v, t]) => (
        <button key={v} type="button" role="tab" aria-selected={aba === v} onClick={() => setAba(v)}
          className={`rounded-full px-3 py-1.5 text-sm ${aba === v ? "bg-card font-semibold text-primary-700 shadow-sm" : "text-muted-foreground"}`}>{t}</button>
      ))}
    </div>
  ) : null;
  if (aba === "equipe" && comEquipe) {
    return (
      <AppLayout title="Minha carteira">
        <div className="space-y-4">
          <h1 className="text-2xl font-semibold">Minha carteira</h1>
          {abas}
          <EquipeArvore />
        </div>
      </AppLayout>
    );
  }
  return <ListaCarteira abas={abas} />;
}

function ListaCarteira({ abas }: { abas: React.ReactNode }) {
  const [busca, setBusca] = useState("");
  const [buscaAtiva, setBuscaAtiva] = useState("");
  const [filtro, setFiltro] = useState<string>("todos");
  const [dias, setDias] = useState(90);

  // Busca enquanto digita, com pequena espera.
  useEffect(() => {
    const t = setTimeout(() => setBuscaAtiva(busca.trim()), 300);
    return () => clearTimeout(t);
  }, [busca]);

  const params = useMemo(() => {
    const p = new URLSearchParams({ filtro, dias: String(dias) });
    if (buscaAtiva) p.set("busca", buscaAtiva);
    return p;
  }, [filtro, dias, buscaAtiva]);
  const { data, isLoading, error } = useQuery({ queryKey: ["carteira", params.toString()], queryFn: () => crmApi.carteira(params) });

  return (
    <AppLayout title="Minha carteira">
      <div className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-semibold">Minha carteira</h1>
            <p className="text-sm text-muted-foreground">
              {data ? `${data.contadores.total} cliente(s) · hoje ${dataCurta(data.hoje, true)}` : "Carregando..."}
            </p>
          </div>
        </div>
        {abas}

        <div className="relative">
          <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input
            type="search"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
            placeholder="Buscar por nome, fantasia, código, cidade ou CNPJ"
            aria-label="Buscar cliente"
            className="w-full rounded-lg border border-slate-200 bg-white py-3 pl-10 pr-3 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20"
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {FILTROS.map((f) => {
            const n = data?.contadores[f.contador];
            const ativo = filtro === f.chave;
            return (
              <button key={f.chave} type="button" onClick={() => setFiltro(f.chave)} aria-pressed={ativo}
                className={`flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm ${ativo ? "border-primary bg-primary-100 font-medium text-primary-700" : "border-slate-200 bg-white text-slate-600 hover:bg-slate-50"}`}>
                {f.label}
                {n !== undefined && <span className="rounded-full bg-slate-100 px-1.5 text-xs text-slate-600">{n}</span>}
              </button>
            );
          })}
        </div>
        {filtro === "sem_compra" && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            Sem compra há mais de
            <select value={dias} onChange={(e) => setDias(Number(e.target.value))} className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-sm">
              {[30, 45, 60, 90, 120, 180, 365].map((d) => <option key={d} value={d}>{d} dias</option>)}
            </select>
            <span className="hidden sm:inline">(inclui clientes que o SAP informa sem compras; não inclui histórico indisponível)</span>
          </label>
        )}

        {isLoading && <p className="py-10 text-center text-muted-foreground">Carregando...</p>}
        {error && <p className="py-10 text-center text-rose-600">{(error as Error).message}</p>}
        {data && data.clientes.length === 0 && (
          <p className="rounded-lg border border-dashed border-slate-200 py-10 text-center text-muted-foreground">
            {buscaAtiva ? `Nenhum cliente encontrado para "${buscaAtiva}".` : "Nenhum cliente neste filtro."}
          </p>
        )}
        <ul className="grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
          {data?.clientes.map((c) => (
            <ClienteCard key={c.id} cliente={c} />
          ))}
        </ul>
        {data && data.total_filtrado > data.clientes.length && (
          <p className="text-center text-xs text-muted-foreground">Mostrando {data.clientes.length} de {data.total_filtrado}. Refine a busca.</p>
        )}
      </div>

    </AppLayout>
  );
}

// Ajuste da Etapa 3: o card não registra atendimento; a ação é editar o cadastro do cliente (formulário da tela Clientes).
function ClienteCard({ cliente: c }: { cliente: ClienteCarteira }) {
  const fone = somenteDigitos(c.telefone);
  return (
    <li className="min-w-0 rounded-lg border border-slate-200 bg-card p-4 shadow-sm">
      <Link to={`/cliente/${c.id}`} className="block">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate font-semibold">{c.nome_fantasia || c.razao_social}</p>
            <p className="truncate text-xs text-muted-foreground">
              {[c.codigo_sap ?? "sem código SAP", c.nome_fantasia ? c.razao_social : null, [c.cidade, c.uf].filter(Boolean).join("/")].filter(Boolean).join(" · ")}
            </p>
          </div>
          <div className="flex shrink-0 flex-col items-end gap-1">
            {c.bloqueado && <span className="rounded-full bg-rose-100 px-2 py-0.5 text-xs text-rose-700">Bloqueado</span>}
            {c.orcamentos_abertos > 0 && <span className="rounded-full bg-violet-100 px-2 py-0.5 text-xs text-violet-700">{c.orcamentos_abertos} orçamento(s)</span>}
          </div>
        </div>
        <div className="mt-3 space-y-1 text-sm">
          {c.ultima_interacao && <p className="text-muted-foreground">Último atendimento: {dataHora(c.ultima_interacao)}</p>}
          <p className={`text-xs ${c.compra.situacao === "INDISPONIVEL" ? "italic text-muted-foreground" : c.sem_compra_recente ? "text-rose-700" : "text-muted-foreground"}`}>
            {textoCompra(c.compra)}
          </p>
        </div>
      </Link>
      <div className="mt-3 flex gap-2">
        <Link to="/clientes" search={{ editar: c.id } as never} className="flex min-h-10 flex-1 items-center justify-center gap-1.5 rounded-md bg-primary px-3 text-sm font-medium text-white hover:bg-primary-600">
          <i className="ri-edit-line" /> Editar cliente
        </Link>
        {fone && (
          <a href={`tel:${fone}`} title="Ligar" aria-label="Ligar" className="flex h-10 w-10 items-center justify-center rounded-md border border-slate-200 text-slate-600 hover:bg-slate-50">
            <i className="ri-phone-line" />
          </a>
        )}
      </div>
    </li>
  );
}
