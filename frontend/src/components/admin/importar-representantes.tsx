// Importação de planilhas do Admin (representantes, produtos). Primeiro a prévia (nada é gravado);
// depois "Importar" grava as linhas sem erro. ImportarPlanilha é o modal genérico; ImportarRepresentantes o usa.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Botao, Modal } from "@/components/crm-modais";
import { adminApi, type ResultadoImportacao } from "@/lib/admin";
import { campo, rotulo, td, th } from "./comum";

const COLUNAS = "RESP. · NOME REPRESENTAÇÃO · GRUP. SUP · CÓD. · EQUIPE DE VENDAS · GERENTE/REPRESENTANTE · CARGO · UF / REGIÃO · CONTATO · E-MAIL";

const ACAO: Record<string, { texto: string; cor: string }> = {
  CRIAR: { texto: "Criar", cor: "bg-emerald-100 text-emerald-700" },
  ATUALIZAR: { texto: "Atualizar", cor: "bg-blue-100 text-blue-700" },
  SEM_MUDANCA: { texto: "Sem mudança", cor: "bg-slate-100 text-slate-600" },
  ERRO: { texto: "Erro", cor: "bg-rose-100 text-rose-700" },
  EQUIPE: { texto: "Equipe do gerente", cor: "bg-violet-100 text-violet-700" },
  JUNTAR: { texto: "Juntar ao gerente", cor: "bg-amber-100 text-amber-800" },
};

function lerBase64(arquivo: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ""));
    r.onerror = () => reject(new Error("Não foi possível ler o arquivo."));
    r.readAsDataURL(arquivo);
  });
}

export function ImportarRepresentantes({ onClose }: { onClose: () => void }) {
  return (
    <ImportarPlanilha titulo="Importar planilha de representantes" subtitulo="Representantes, analistas e gerentes" onClose={onClose}
      importar={adminApi.importarUsuarios} invalidar={["admin-users"]} rotuloNome="Nome / login" coluna={{ titulo: "Cargo / gerente", valor: (l) => <>{l.cargo ?? "—"}{l.gerente && <div className="text-muted-foreground">↳ {l.gerente}</div>}</> }}
      ajuda={<>
        <p><b>Colunas esperadas:</b> {COLUNAS}.</p>
        <p className="mt-1">
          CÓD. é a chave: código novo cria o usuário; código existente atualiza. CARGO: Gerente e Analista entram como Comercial; Representante,
          como Representante. RESP. liga a pessoa ao Gerente ou Analista responsável. O Gerente vê as carteiras dos Analistas e Representantes da área dele.
          Usuários novos ficam <b>sem acesso</b> até você definir a senha em "Editar".
        </p>
      </>} />
  );
}

type Importador = (modo: "previa" | "aplicar", body: { nome_arquivo: string; conteudo_base64: string }) => Promise<ResultadoImportacao>;

export function ImportarPlanilha({ titulo, subtitulo, ajuda, importar, invalidar, rotuloNome, coluna, onClose }: {
  titulo: string; subtitulo: string; ajuda: ReactNode; importar: Importador; invalidar: string[]; rotuloNome: string;
  coluna?: { titulo: string; valor: (l: ResultadoImportacao["linhas"][number]) => ReactNode }; onClose: () => void;
}) {
  const qc = useQueryClient();
  const [arquivo, setArquivo] = useState<{ nome: string; base64: string } | null>(null);
  const [resultado, setResultado] = useState<ResultadoImportacao | null>(null);
  const [filtro, setFiltro] = useState("");

  const enviar = useMutation({
    mutationFn: (modo: "previa" | "aplicar") =>
      importar(modo, { nome_arquivo: arquivo!.nome, conteudo_base64: arquivo!.base64 }),
    onSuccess: (r) => {
      setResultado(r);
      if (r.modo === "aplicar") {
        toast.success(`Importação concluída: ${r.resumo.criar} criado(s), ${r.resumo.atualizar} atualizado(s).`);
        for (const k of invalidar) qc.invalidateQueries({ queryKey: [k] });
      }
    },
  });

  async function escolher(f: File | undefined) {
    setResultado(null);
    enviar.reset();
    if (!f) return setArquivo(null);
    try {
      setArquivo({ nome: f.name, base64: await lerBase64(f) });
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  const aplicado = resultado?.modo === "aplicar";
  const gravaveis = resultado ? resultado.resumo.criar + resultado.resumo.atualizar + (resultado.resumo.juntar ?? 0) + (resultado.resumo.equipe ?? 0) : 0;
  const linhas = (resultado?.linhas ?? []).filter((l) => !filtro || l.acao === filtro);

  return (
    <Modal
      titulo={titulo}
      subtitulo={subtitulo}
      onClose={onClose}
      aviso={enviar.error ? (enviar.error as Error).message : null}
      rodape={<>
        <Botao onClick={onClose}>{aplicado ? "Fechar" : "Cancelar"}</Botao>
        {!aplicado && (
          resultado
            ? <Botao primario disabled={enviar.isPending || gravaveis === 0} onClick={() => enviar.mutate("aplicar")}>
                {enviar.isPending ? "Importando..." : `Importar ${gravaveis} linha(s)`}
              </Botao>
            : <Botao primario disabled={enviar.isPending || !arquivo} onClick={() => enviar.mutate("previa")}>
                {enviar.isPending ? "Lendo..." : "Ver prévia"}
              </Botao>
        )}
      </>}
    >
      <div className="space-y-3">
        {!aplicado && (
          <label className="block">
            <span className={rotulo}>Planilha (.xlsx ou .csv)</span>
            <input type="file" accept=".xlsx,.csv" className={campo} onChange={(e) => escolher(e.target.files?.[0])} />
          </label>
        )}
        <div className="rounded-md bg-muted/60 p-2 text-xs text-muted-foreground">{ajuda}</div>

        {resultado && (
          <>
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium">{aplicado ? "Resultado:" : "Prévia (nada foi gravado):"}</span>
              {[["", `${resultado.resumo.total} linha(s)`], ["CRIAR", `${resultado.resumo.criar} criar`], ["ATUALIZAR", `${resultado.resumo.atualizar} atualizar`],
                ["SEM_MUDANCA", `${resultado.resumo.sem_mudanca} sem mudança`], ["ERRO", `${resultado.resumo.erro} com erro`],
                ...(resultado.resumo.equipe ? [["EQUIPE", `${resultado.resumo.equipe} equipe(s) de gerente`]] : []),
                ...(resultado.resumo.juntar ? [["JUNTAR", `${resultado.resumo.juntar} a juntar`]] : [])].map(([v, t]) => (
                <button key={v} type="button" onClick={() => setFiltro(v)}
                  className={`rounded-full border px-2 py-0.5 text-xs ${filtro === v ? "border-primary bg-primary/10 text-primary" : "border-border"}`}>{t}</button>
              ))}
            </div>
            {(resultado.avisos ?? []).map((a) => <p key={a} className="text-xs text-amber-700">{a}</p>)}
            {!aplicado && resultado.resumo.erro > 0 && (
              <p className="text-xs text-muted-foreground">As linhas com erro não serão importadas. Corrija a planilha e escolha o arquivo de novo, se quiser incluí-las.</p>
            )}
            <div className="max-h-[50vh] overflow-auto rounded-md border border-border">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-muted">
                  <tr><th className={th}>Linha</th><th className={th}>Cód.</th><th className={th}>{rotuloNome}</th>{coluna && <th className={th}>{coluna.titulo}</th>}<th className={th}>Ação</th></tr>
                </thead>
                <tbody>
                  {linhas.map((l) => (
                    <tr key={l.linha} className="border-t border-border align-top">
                      <td className={`${td} text-xs text-muted-foreground`}>{l.linha}</td>
                      <td className={`${td} font-mono text-xs`}>{l.codigo || "—"}</td>
                      <td className={td}>
                        <div>{l.nome || "—"}</div>{l.login && <div className="text-xs text-muted-foreground">{l.login}</div>}
                        <div className="mt-1 space-y-0.5 text-xs">
                          {l.erros.map((e) => <div key={e} className="text-rose-700">✕ {e}</div>)}
                          {l.mudancas.length > 0 && <div className="text-muted-foreground">Muda: {l.mudancas.join(", ")}</div>}
                          {l.avisos.map((a) => <div key={a} className="text-amber-700">! {a}</div>)}
                        </div>
                      </td>
                      {coluna && <td className={`${td} text-xs`}>{coluna.valor(l)}</td>}
                      <td className={td}><span className={`rounded-full px-2 py-0.5 text-xs ${ACAO[l.acao].cor}`}>{ACAO[l.acao].texto}</span></td>
                    </tr>
                  ))}
                  {linhas.length === 0 && <tr><td className={`${td} text-center text-muted-foreground`} colSpan={coluna ? 5 : 4}>Nenhuma linha neste filtro.</td></tr>}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
