// Campo de busca com lista de sugestões (no lugar de um <select> longo). Busca por qualquer parte do texto,
// sem acento e sem diferença de maiúsculas; mostra até 8 resultados. Escolhido, mostra o item com um "x" para trocar.
import { useMemo, useRef, useState } from "react";

export type OpcaoBusca = { valor: string; rotulo: string; detalhe?: string };

const normalizar = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

export function CampoBusca({ opcoes, valor, onChange, placeholder, classe, rotuloAcessivel }: {
  opcoes: OpcaoBusca[]; valor: string; onChange: (valor: string) => void; placeholder?: string; classe: string; rotuloAcessivel: string;
}) {
  const [texto, setTexto] = useState("");
  const [aberto, setAberto] = useState(false);
  const [destaque, setDestaque] = useState(0);
  const entrada = useRef<HTMLInputElement>(null);
  const escolhido = opcoes.find((o) => o.valor === valor);

  const resultados = useMemo(() => {
    const termos = normalizar(texto.trim()).split(/\s+/).filter(Boolean);
    if (!termos.length) return opcoes.slice(0, 8);
    return opcoes.filter((o) => {
      const alvo = normalizar(`${o.rotulo} ${o.detalhe ?? ""}`);
      return termos.every((t) => alvo.includes(t));
    }).slice(0, 8);
  }, [opcoes, texto]);

  function escolher(o: OpcaoBusca) {
    onChange(o.valor);
    setTexto("");
    setAberto(false);
  }

  if (escolhido) {
    return (
      <div className={`${classe} flex items-center justify-between gap-2`}>
        <span className="min-w-0 truncate">{escolhido.rotulo}{escolhido.detalhe ? <span className="text-muted-foreground"> — {escolhido.detalhe}</span> : null}</span>
        <button type="button" aria-label={`Trocar ${rotuloAcessivel}`} title="Trocar"
          onClick={() => { onChange(""); setTimeout(() => entrada.current?.focus(), 0); }}
          className="-my-1 -mr-1 flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-slate-100">
          <i className="ri-close-line text-base" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative">
      <i className="ri-search-line pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
      <input ref={entrada} type="search" role="combobox" aria-expanded={aberto} aria-label={rotuloAcessivel} autoComplete="off"
        className={`${classe} pl-9`} placeholder={placeholder ?? "Digite código ou nome"} value={texto}
        onFocus={() => setAberto(true)}
        onBlur={() => setTimeout(() => setAberto(false), 150)}
        onChange={(e) => { setTexto(e.target.value); setAberto(true); setDestaque(0); }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") { e.preventDefault(); setDestaque((d) => Math.min(d + 1, resultados.length - 1)); }
          else if (e.key === "ArrowUp") { e.preventDefault(); setDestaque((d) => Math.max(d - 1, 0)); }
          else if (e.key === "Enter" && resultados[destaque]) { e.preventDefault(); escolher(resultados[destaque]); }
          else if (e.key === "Escape") setAberto(false);
        }} />
      {aberto && (
        <ul role="listbox" className="absolute left-0 right-0 z-10 mt-1 max-h-64 overflow-y-auto rounded-md border border-border bg-card py-1 text-sm shadow-lg">
          {resultados.length === 0 && <li className="px-3 py-2 text-muted-foreground">Nada encontrado.</li>}
          {resultados.map((o, i) => (
            <li key={o.valor} role="option" aria-selected={i === destaque}
              onMouseDown={(e) => { e.preventDefault(); escolher(o); }}
              onMouseEnter={() => setDestaque(i)}
              className={`cursor-pointer px-3 py-2 ${i === destaque ? "bg-primary-100/70" : ""}`}>
              <span>{o.rotulo}</span>{o.detalhe && <span className="text-muted-foreground"> — {o.detalhe}</span>}
            </li>
          ))}
          {!texto.trim() && opcoes.length > 8 && <li className="px-3 py-1.5 text-xs text-muted-foreground">Digite para buscar entre {opcoes.length}.</li>}
        </ul>
      )}
    </div>
  );
}
