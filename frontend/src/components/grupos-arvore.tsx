// Etapa 2: árvore Grupo de clientes → Polo (filial/unidade) → produtos comprados no período, exibida no Dashboard.
// Só consulta: criar grupos e vincular polos fica na tela Clientes. O servidor devolve apenas os polos da carteira
// do usuário; totais e produtos somam só esses polos.
import { useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { FiltroPeriodo } from "@/components/polo-compras";
import { SeloCadastro } from "@/components/cadastro-situacao";
import { fmtDate, fmtMoney, hojeLocal } from "@/lib/format";
import { fmtQtd, gruposApi, periodoMeses, type GrupoArvore, type PoloArvore } from "@/lib/grupos";

// Etapa 5: no Dashboard (aba Clientes) o período vem do filtro compartilhado (prop periodo) e o filtro próprio some.
export function GruposArvore({ periodo: periodoExterno }: { periodo?: { de: string; ate: string } } = {}) {
  const navigate = useNavigate();
  const [periodoProprio, setPeriodo] = useState(() => periodoMeses(12, hojeLocal()));
  const periodo = periodoExterno ?? periodoProprio;
  const [busca, setBusca] = useState("");
  const [abertos, setAbertos] = useState<Set<string>>(new Set());

  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ["grupos-arvore", periodo.de, periodo.ate, busca],
    queryFn: () => gruposApi.arvore({ ...periodo, busca }),
    placeholderData: (anterior) => anterior,
  });
  const alternar = (chave: string) => setAbertos((s) => { const n = new Set(s); if (n.has(chave)) n.delete(chave); else n.add(chave); return n; });
  const abrirPolo = (id: number) => navigate({ to: "/cliente/$clienteId", params: { clienteId: String(id) }, search: { aba: "compras" } as never });

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-labelledby="titulo-grupos">
      <div>
        <h3 id="titulo-grupos" className="font-semibold">Grupos de clientes</h3>
        <p className="text-sm text-muted-foreground">Grupo → clientes (filiais ou unidades) → produtos comprados no período. Abra um cliente para ver o ranking e as compras dele.</p>
      </div>

      <div className="flex flex-col gap-3 lg:flex-row lg:items-end">
        {!periodoExterno && <FiltroPeriodo de={periodo.de} ate={periodo.ate} onChange={setPeriodo} />}
        <div className="relative min-w-0 flex-1">
          <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
          <input type="search" value={busca} onChange={(e) => setBusca(e.target.value)} placeholder="Buscar grupo, cliente, CNPJ ou cidade" aria-label="Buscar grupo, cliente, CNPJ ou cidade"
            className="w-full rounded-md border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20" />
        </div>
      </div>
      {data && <p className="text-xs text-muted-foreground"><i className="ri-information-line" /> {data.observacao}{isFetching && " Atualizando..."}</p>}

      {error && <p className="rounded-md bg-rose-50 p-3 text-sm text-rose-700">{(error as Error).message}</p>}
      {isLoading && <p className="py-6 text-center text-sm text-muted-foreground">Carregando...</p>}

      {data && (
        <ul className="space-y-2">
          {data.grupos.length === 0 && data.sem_grupo.polos.length === 0 && (
            <li className="rounded-lg border border-dashed border-slate-200 p-6 text-center text-sm text-muted-foreground">Nenhum grupo ou cliente encontrado.</li>
          )}
          {data.grupos.map((g) => (
            <NoGrupo key={g.id} grupo={g} aberto={abertos.has(`g${g.id}`) || Boolean(busca)} onAlternar={() => alternar(`g${g.id}`)}
              abertos={abertos} alternar={alternar} abrirPolo={abrirPolo} />
          ))}
          {data.sem_grupo.polos.length > 0 && (
            <NoGrupo grupo={{ id: 0, nome: "Sem grupo", observacao: "Clientes ainda não vinculados a um grupo de clientes (o vínculo é feito na tela Clientes).", ativo: true, polos: data.sem_grupo.polos, totais: data.sem_grupo.totais, pode_editar: false, pode_excluir: false }}
              aberto={abertos.has("g0") || Boolean(busca)} onAlternar={() => alternar("g0")} abertos={abertos} alternar={alternar} abrirPolo={abrirPolo} />
          )}
        </ul>
      )}
    </section>
  );
}

function NoGrupo({ grupo, aberto, onAlternar, abertos, alternar, abrirPolo }: {
  grupo: GrupoArvore; aberto: boolean; onAlternar: () => void; abertos: Set<string>; alternar: (c: string) => void; abrirPolo: (id: number) => void;
}) {
  return (
    <li className="rounded-lg border border-slate-200 bg-white">
      <button type="button" onClick={onAlternar} aria-expanded={aberto} className="flex w-full min-w-0 items-center gap-2 p-3 text-left">
        <i className={`${aberto ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} text-lg text-muted-foreground`} />
        <i className={grupo.id ? "ri-building-2-line text-primary-700" : "ri-question-line text-muted-foreground"} />
        <span className="min-w-0">
          <span className="block break-words font-semibold">{grupo.nome}{!grupo.ativo && <span className="ml-2 rounded-full bg-slate-100 px-2 py-0.5 text-xs font-normal">Inativo</span>}</span>
          <span className="block text-xs text-muted-foreground">
            {grupo.totais.polos} cliente{grupo.totais.polos === 1 ? "" : "s"} · {grupo.totais.compras} compra{grupo.totais.compras === 1 ? "" : "s"} · {fmtMoney(grupo.totais.valor_compras)}
          </span>
        </span>
      </button>
      {aberto && (
        <ul className="space-y-1.5 border-t border-slate-100 p-2 sm:pl-8">
          {grupo.observacao && <li className="px-2 text-xs text-muted-foreground">{grupo.observacao}</li>}
          {grupo.polos.length === 0 && <li className="px-2 py-3 text-sm text-muted-foreground">Nenhum cliente deste grupo na sua carteira.</li>}
          {grupo.polos.map((p) => (
            <NoPolo key={p.id} polo={p} aberto={abertos.has(`p${p.id}`)} onAlternar={() => alternar(`p${p.id}`)} abrirPolo={abrirPolo} />
          ))}
        </ul>
      )}
    </li>
  );
}

function NoPolo({ polo, aberto, onAlternar, abrirPolo }: { polo: PoloArvore; aberto: boolean; onAlternar: () => void; abrirPolo: (id: number) => void }) {
  return (
    <li className="rounded-md border border-slate-100 bg-white">
      <div className="flex flex-wrap items-center gap-2 p-2">
        <button type="button" onClick={onAlternar} aria-expanded={aberto} className="flex min-w-0 flex-1 basis-60 items-center gap-2 text-left">
          <i className={`${aberto ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} text-muted-foreground`} />
          <i className="ri-map-pin-2-line text-sky-700" />
          <span className="min-w-0">
            <span className="flex flex-wrap items-center gap-1.5 font-medium">
              <span className="break-words">{polo.nome}</span>
              {!polo.ativo && <span className="rounded-full bg-slate-100 px-2 py-0.5 text-xs font-normal">Inativo</span>}
              <SeloCadastro situacao={polo.cadastro_situacao} />
            </span>
            <span className="block text-xs text-muted-foreground">
              {[[polo.cidade, polo.uf].filter(Boolean).join("/"), polo.cnpj, polo.representante].filter(Boolean).join(" · ")}
            </span>
            <span className="block text-xs text-muted-foreground">
              {polo.resumo.COMPRA.documentos} compra{polo.resumo.COMPRA.documentos === 1 ? "" : "s"} ({fmtMoney(polo.resumo.COMPRA.valor)})
              {polo.resumo.PENDENTE.documentos > 0 && ` · ${polo.resumo.PENDENTE.documentos} pendente${polo.resumo.PENDENTE.documentos === 1 ? "" : "s"}`}
              {polo.resumo.ORCAMENTO.documentos > 0 && ` · ${polo.resumo.ORCAMENTO.documentos} orçamento${polo.resumo.ORCAMENTO.documentos === 1 ? "" : "s"}`}
              {` · última compra ${polo.ultima_compra ? fmtDate(polo.ultima_compra) : "sem registro no CRM"}`}
            </span>
          </span>
        </button>
        <button type="button" onClick={() => abrirPolo(polo.id)} className="ml-auto flex min-h-9 shrink-0 items-center gap-1 rounded-md bg-primary px-3 text-xs font-medium text-white hover:bg-primary-600">
          Abrir cliente <i className="ri-arrow-right-line" />
        </button>
      </div>
      {aberto && (
        <div className="border-t border-slate-100 px-3 py-2">
          {polo.produtos.length === 0 ? (
            <p className="text-xs text-muted-foreground">Nenhuma compra deste cliente no período.</p>
          ) : (
            <>
              <p className="mb-1 text-xs font-medium text-muted-foreground">Produtos mais comprados no período</p>
              <ul className="space-y-0.5">
                {polo.produtos.map((pr) => (
                  <li key={pr.produto_id} className="flex items-center gap-2 text-sm">
                    <i className="ri-box-3-line text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate">{pr.descricao ?? pr.codigo}</span>
                    <span className="shrink-0 font-medium">{fmtQtd(pr.quantidade)} un.</span>
                    <span className="w-24 shrink-0 text-right text-xs text-muted-foreground">{fmtMoney(pr.valor)}</span>
                  </li>
                ))}
              </ul>
              <button type="button" onClick={() => abrirPolo(polo.id)} className="mt-1 text-xs text-primary-700 underline">Ver ranking completo e compras</button>
            </>
          )}
        </div>
      )}
    </li>
  );
}
