// Etapa 4 — pacote de dados para uso offline (clientes, tabelas, preços, condições) da conta conectada.
import { useEffect, useState } from "react";
import { apiFetch } from "@/integrations/supabase/client";
import { EVENTO_PACOTE, indexedDbDisponivel, lerPacoteDaConta, salvarPacoteDaConta, usuarioAtualId, type PacoteGuardado } from "./db";
import { estaOffline } from "./conexao";
import type { ClientePacote, OpcoesPedido, PacoteOffline } from "./tipos";

const UMA_HORA = 3600_000;
const UM_DIA = 24 * UMA_HORA;

let baixando: Promise<PacoteGuardado | null> | null = null;

// Baixa o pacote da conta conectada e guarda no aparelho.
export function baixarPacote(): Promise<PacoteGuardado | null> {
  if (baixando) return baixando;
  baixando = (async () => {
    const uid = usuarioAtualId();
    if (uid == null) return null;
    const pacote = await apiFetch<PacoteOffline>("/api/offline/pacote");
    // A resposta precisa ser da mesma conta que continua conectada no aparelho.
    if (pacote.usuario?.id !== uid || usuarioAtualId() !== uid) return null;
    await salvarPacoteDaConta(pacote);
    return lerPacoteDaConta();
  })().finally(() => { baixando = null; });
  return baixando;
}

// Ao entrar no app: baixa se estiver online e o pacote não existir ou tiver mais de 1 h.
export async function garantirPacoteAtualizado() {
  if (!indexedDbDisponivel() || estaOffline()) return null;
  const atual = await lerPacoteDaConta().catch(() => null);
  if (atual && Date.now() - Date.parse(atual.baixado_em) < UMA_HORA) return atual;
  return baixarPacote();
}

export type StatusOffline = { pronto: boolean; faltando: string[]; desatualizado: boolean; idadeHoras: number | null };

export function statusOffline(guardado: PacoteGuardado | null, swAtivo: boolean): StatusOffline {
  const faltando: string[] = [];
  if (!indexedDbDisponivel()) faltando.push("Este navegador não permite guardar dados no aparelho.");
  if (!guardado) faltando.push("Dados não baixados (clientes, tabelas e preços). Use \"Atualizar dados agora\" com conexão.");
  if (!swAtivo) {
    faltando.push(import.meta.env.PROD
      ? "Aplicativo ainda não guardado para offline (recarregue a página uma vez com conexão)."
      : "Modo de desenvolvimento: o aplicativo só fica disponível offline no build de produção (npm run build + npm run preview).");
  }
  if (guardado) faltando.push(...guardado.pacote.pendencias);
  const idade = guardado ? Date.now() - Date.parse(guardado.baixado_em) : null;
  const impeditivo = !guardado || !swAtivo || !indexedDbDisponivel()
    || guardado.pacote.condicoesPagamento.length === 0 || guardado.pacote.tiposPedido.length === 0 || guardado.pacote.resumo.clientes_aptos === 0;
  return { pronto: !impeditivo, faltando, desatualizado: idade != null && idade > UM_DIA, idadeHoras: idade == null ? null : Math.floor(idade / UMA_HORA) };
}

// Opções do editor (mesmo formato de /api/comercial/opcoes-pedido) a partir do pacote guardado.
export function opcoesDoPacote(pacote: PacoteOffline, clienteId: number | null): OpcoesPedido | null {
  if (clienteId == null) return null;
  const cliente = pacote.clientes.find((c) => c.id === Number(clienteId));
  if (!cliente) return null;
  const tabela = pacote.tabelas.find((t) => t.id === cliente.tabela_preco_id) ?? null;
  const produtos = tabela?.produtos ?? [];
  const vendedor = pacote.vendedores.find((v) => v.id === cliente.vendedor_id) ?? null;
  const problemas = [...cliente.problemas];
  if (pacote.condicoesPagamento.length === 0) problemas.push("Nenhuma condição de pagamento ativa cadastrada.");
  if (pacote.tiposPedido.length === 0) problemas.push("Nenhum tipo de pedido ativo cadastrado.");
  const condicaoCliente = pacote.condicoesPagamento.find((c) => c.descricao === cliente.condicao_pagamento);
  return {
    cliente: { id: cliente.id, razao_social: cliente.razao_social, condicao_pagamento: cliente.condicao_pagamento },
    vendedor,
    tabela: tabela ? { id: tabela.id, nome: tabela.nome, vigencia_inicio: tabela.vigencia_inicio, vigencia_fim: tabela.vigencia_fim } : null,
    produtos,
    grupos: [...new Set(produtos.map((p) => p.grupo))],
    condicoesPagamento: pacote.condicoesPagamento,
    tiposPedido: pacote.tiposPedido,
    tiposFrete: pacote.tiposFrete,
    condicaoPadrao: condicaoCliente?.descricao ?? pacote.condicoesPagamento[0]?.descricao ?? null,
    problemas,
  };
}

export function clienteDoPacote(pacote: PacoteOffline, clienteId: number | null): ClientePacote | null {
  return pacote.clientes.find((c) => c.id === Number(clienteId)) ?? null;
}

// Pacote guardado da conta atual, atualizado quando outro trecho do app (ou outra aba) baixa um novo.
export function usePacoteOffline() {
  const [guardado, setGuardado] = useState<PacoteGuardado | null>(null);
  const [carregado, setCarregado] = useState(false);
  useEffect(() => {
    let vivo = true;
    const ler = () => lerPacoteDaConta().catch(() => null).then((g) => { if (vivo) { setGuardado(g); setCarregado(true); } });
    void ler();
    window.addEventListener(EVENTO_PACOTE, ler);
    window.addEventListener("crm-auth-change", ler);
    return () => {
      vivo = false;
      window.removeEventListener(EVENTO_PACOTE, ler);
      window.removeEventListener("crm-auth-change", ler);
    };
  }, []);
  return { guardado, carregado };
}
