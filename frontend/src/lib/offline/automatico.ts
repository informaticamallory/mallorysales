// Etapa 4 — gatilhos automáticos (montados uma vez na área autenticada):
// ao abrir o app, ao voltar a conexão, ao voltar para a aba e a cada 60 s enquanto houver pendentes.
import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { estaOffline, inscreverConexao, sondarApi } from "./conexao";
import { listarPedidosDaConta } from "./db";
import { baixarPacote, garantirPacoteAtualizado } from "./pacote";
import { EVENTO_SINCRONIZADO, sincronizarPendentes, type ResultadoSync } from "./sync";

export function avisarResultado(r: ResultadoSync | null, { silencioso = false } = {}) {
  if (!r || r.ocupado) return;
  if (r.enviados) toast.success(`${r.enviados} pedido(s) do aparelho sincronizado(s) com o CRM.`);
  if (r.revisao) toast.warning(`${r.revisao} pedido(s) precisam de revisão antes de sincronizar. Veja "Pedidos no aparelho" em Pedidos.`, { duration: 10000 });
  if (r.bloqueados) toast.error(`${r.bloqueados} pedido(s) não puderam ser sincronizados. Veja o motivo em "Pedidos no aparelho".`, { duration: 10000 });
  if (!silencioso && r.semConexao && r.pendentes) toast.info(`Sem conexão: ${r.pendentes} pedido(s) continuam guardados no aparelho.`);
}

export function useOfflineAutomatico() {
  const qc = useQueryClient();
  useEffect(() => {
    let vivo = true;
    const rodar = async () => {
      if (!vivo) return;
      await garantirPacoteAtualizado().catch(() => null);
      await sincronizarEAtualizar(true);
    };
    // Revisão ou bloqueio na sincronização = preços/cadastros do aparelho ficaram velhos: baixa o pacote de novo
    // na hora, para que o próximo pedido offline já use os dados atuais.
    const sincronizarEAtualizar = async (silencioso: boolean) => {
      const r = await sincronizarPendentes().catch(() => null);
      avisarResultado(r, { silencioso });
      if (r && (r.revisao || r.bloqueados) && !estaOffline()) await baixarPacote().catch(() => null);
    };
    const aoVoltarConexao = () => { void sondarApi().then((ok) => { if (ok) void rodar(); }); };
    const aoVoltarAba = () => { if (document.visibilityState === "visible") void rodar(); };
    const aoSincronizar = () => { qc.invalidateQueries({ queryKey: ["pedidos-all"] }); qc.invalidateQueries({ queryKey: ["pedidos-filtros"] }); };
    const intervalo = window.setInterval(async () => {
      const pendentes = (await listarPedidosDaConta().catch(() => [])).some((p) => p.situacao === "PENDENTE");
      if (pendentes) await sincronizarEAtualizar(true);
    }, 60_000);
    // Conexão com a API voltou (inclusive sem evento "online" do navegador): refaz as consultas que falharam.
    let estavaOffline = estaOffline();
    const pararConexao = inscreverConexao(() => {
      const agoraOffline = estaOffline();
      if (estavaOffline && !agoraOffline) {
        qc.invalidateQueries();
        void rodar();
      }
      estavaOffline = agoraOffline;
    });
    void rodar();
    window.addEventListener("online", aoVoltarConexao);
    document.addEventListener("visibilitychange", aoVoltarAba);
    window.addEventListener(EVENTO_SINCRONIZADO, aoSincronizar);
    return () => {
      vivo = false;
      pararConexao();
      window.clearInterval(intervalo);
      window.removeEventListener("online", aoVoltarConexao);
      document.removeEventListener("visibilitychange", aoVoltarAba);
      window.removeEventListener(EVENTO_SINCRONIZADO, aoSincronizar);
    };
  }, [qc]);
}
