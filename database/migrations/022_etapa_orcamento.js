// 022 — Etapa da negociação do orçamento em aberto.
//
// Só acrescenta uma coluna; não apaga nem altera dados existentes.
// O status continua ORCAMENTO (toda a regra de edição, conversão e perda segue igual); a etapa só detalha
// em que pé está a negociação: vazia = em aberto, PROPOSTA_ENVIADA, AGUARDANDO_CLIENTE, NEGOCIANDO, FECHANDO.

export const descricao = 'Etapa da negociacao do orcamento (proposta enviada, aguardando cliente, negociando, fechando)';

export async function up(db) {
  await db.ensureColumn('pedidos', 'etapa_orcamento', 'VARCHAR(30) NULL');
}
