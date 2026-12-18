// Peças comuns das abas de cadastro do Admin.
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, type EventoCadastro } from "@/lib/admin";
import { dataHora } from "@/lib/crm";

export const campo = "w-full rounded-md border border-slate-200 bg-white px-3 py-2.5 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20 disabled:bg-slate-50 disabled:text-slate-500";
export const rotulo = "mb-1 block text-xs font-medium text-slate-600";
export const th = "px-3 py-2.5 text-left text-xs font-medium uppercase text-muted-foreground";
export const td = "px-3 py-2.5 align-top";

export function Cabecalho({ titulo, descricao, acao }: { titulo: string; descricao?: string; acao?: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div>
        <h2 className="text-lg font-semibold">{titulo}</h2>
        {descricao && <p className="text-sm text-muted-foreground">{descricao}</p>}
      </div>
      {acao}
    </div>
  );
}

export function BotaoNovo({ children, onClick }: { children: React.ReactNode; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} className="flex min-h-10 items-center justify-center gap-2 rounded-md bg-primary px-4 text-sm font-medium text-white hover:bg-primary-600">
      <i className="ri-add-line" /> {children}
    </button>
  );
}

export function Busca({ valor, onChange, placeholder }: { valor: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <div className="relative min-w-0 flex-1">
      <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input type="search" value={valor} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder}
        className="w-full rounded-md border border-slate-200 bg-white py-2.5 pl-9 pr-3 text-sm shadow-sm focus:border-primary/60 focus:outline-none focus:ring-2 focus:ring-primary/20" />
    </div>
  );
}

export function Selo({ ativo, sim = "Ativo", nao = "Inativo" }: { ativo: boolean; sim?: string; nao?: string }) {
  return <span className={`rounded-full px-2 py-0.5 text-xs ${ativo ? "bg-emerald-100 text-emerald-700" : "bg-slate-100 text-slate-600"}`}>{ativo ? sim : nao}</span>;
}

export function Tabela({ children, vazia, colunas }: { children: React.ReactNode; vazia: string | null; colunas: number }) {
  return (
    <div className="overflow-x-auto rounded-2xl border border-border bg-card shadow-sm">
      <table className="w-full min-w-[720px] text-sm">
        {children}
        {vazia && <tbody><tr><td colSpan={colunas} className="py-10 text-center text-muted-foreground">{vazia}</td></tr></tbody>}
      </table>
    </div>
  );
}

export function IconeAcao({ icone, titulo, onClick }: { icone: string; titulo: string; onClick: () => void }) {
  return (
    <button type="button" title={titulo} aria-label={titulo} onClick={onClick}
      className="flex h-9 w-9 items-center justify-center rounded-md border border-border text-muted-foreground hover:bg-muted hover:text-foreground">
      <i className={icone} />
    </button>
  );
}

const ROTULO_ACAO: Record<string, string> = { CRIADO: "Criado", ALTERADO: "Alterado", ENCERRADO: "Encerrado", EXCLUIDO: "Excluído" };

// Nomes legíveis para os campos gravados na trilha.
const CAMPO: Record<string, string> = {
  login: "Login", nome: "Nome", email: "E-mail", perfil: "Perfil", ativo: "Ativo", ativa: "Ativa", senha: "Senha",
  codigo_representante_sap: "Código SAP", referencia_landix: "Referência LANDIX", gerente_id: "Comercial responsável (id)",
  codigo_sap: "Código", descricao: "Descrição", unidade: "Unidade", categoria: "Grupo", ncm_codigo: "NCM",
  preco_base: "Preço base", desconto_max_pct: "Desconto máximo (%)", tabela_preco_id: "Tabela (id)", produto_id: "Produto (id)",
  vigencia_inicio: "Início", vigencia_fim: "Fim", aliquota: "Alíquota (%)", observacao: "Observação", tributo: "Tributo",
  motivo: "Motivo", codigo: "Código", emails: "E-mails", prazo_medio_dias: "Prazo médio (dias)", ordem: "Ordem", valor: "Valor",
  desconto_inicio: "Desconto vale de", desconto_fim: "Desconto vale até",
};
const PERFIL: Record<string, string> = { VENDEDOR: "Representante", GERENTE: "Comercial", ADMIN: "Admin" };

function valorTexto(v: unknown, chave?: string) {
  if (v === null || v === undefined || v === "") return "vazio";
  if (chave && ["ativo", "ativa"].includes(chave)) return v === 1 || v === true || v === "1" ? "sim" : "não";
  if (chave === "perfil" && typeof v === "string") return PERFIL[v] ?? v;
  if (chave && ["vigencia_inicio", "vigencia_fim", "desconto_inicio", "desconto_fim"].includes(chave) && typeof v === "string") return v.slice(0, 10).split("-").reverse().join("/");
  if (chave === "motivo" && v === "nova vigência") return "encerrada por nova vigência";
  if (Array.isArray(v)) return v.length ? v.join(", ") : "vazio";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function Mudancas({ ev }: { ev: EventoCadastro }) {
  const chaves = [...new Set([...Object.keys(ev.antes ?? {}), ...Object.keys(ev.depois ?? {})])];
  if (!chaves.length) return null;
  return (
    <ul className="mt-1 space-y-0.5 text-xs">
      {chaves.map((k) => (
        <li key={k}>
          <span className="text-muted-foreground">{CAMPO[k] ?? k}:</span>{" "}
          {ev.antes && k in ev.antes ? <><span className="line-through decoration-rose-400">{valorTexto(ev.antes[k], k)}</span> → </> : null}
          <span className="font-medium">{ev.depois && k in ev.depois ? valorTexto(ev.depois[k], k) : "—"}</span>
        </li>
      ))}
    </ul>
  );
}

// Trilha de alterações de um registro (quem, quando, antes e depois).
export function HistoricoModal({ entidade, id, titulo, onClose }: { entidade: string; id: number | string; titulo: string; onClose: () => void }) {
  const { data, isLoading, error } = useQuery({ queryKey: ["admin-historico", entidade, id], queryFn: () => adminApi.historico(entidade, id) });
  return (
    <Modal titulo="Histórico de alterações" subtitulo={titulo} onClose={onClose} rodape={<Botao onClick={onClose}>Fechar</Botao>}>
      {isLoading && <p className="text-sm text-muted-foreground">Carregando...</p>}
      {error && <p className="text-sm text-rose-700">{(error as Error).message}</p>}
      {data && data.eventos.length === 0 && <p className="text-sm text-muted-foreground">Nenhuma alteração registrada desde a Etapa 1.</p>}
      <ol className="space-y-3">
        {data?.eventos.map((ev) => (
          <li key={ev.id} className="rounded-md border border-slate-200 p-3 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{ROTULO_ACAO[ev.acao] ?? ev.acao}</span>
              <span className="text-xs text-muted-foreground">{dataHora(ev.criado_em)} · {ev.usuario_nome ?? "sistema"}</span>
            </div>
            <Mudancas ev={ev} />
          </li>
        ))}
      </ol>
    </Modal>
  );
}

export function useHistorico() {
  const [alvo, setAlvo] = useState<{ entidade: string; id: number | string; titulo: string } | null>(null);
  const modal = alvo ? <HistoricoModal {...alvo} onClose={() => setAlvo(null)} /> : null;
  return { abrir: setAlvo, modal };
}

export function ErroLinha({ mensagem }: { mensagem: string | null }) {
  if (!mensagem) return null;
  return <p className="rounded-md bg-rose-50 p-2 text-xs text-rose-700">{mensagem}</p>;
}
