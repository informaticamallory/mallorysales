// 026 — Progresso do pedido no SAP guardado no pedido, para as barras da carteira (entrega / fatura).
// Percentuais sobre a quantidade pedida (sem os itens recusados), atualizados a cada retorno do SAP.
// Só acrescenta as colunas; não altera dados existentes (pedidos antigos ganham os valores no próximo retorno do SAP).

export const descricao = 'Progresso do pedido no SAP (% em separação, entregue e faturado)';

export async function up(db) {
  await db.ensureColumn('pedidos', 'pct_separacao_sap', 'DECIMAL(5,1) NULL');
  await db.ensureColumn('pedidos', 'pct_entregue_sap', 'DECIMAL(5,1) NULL');
  await db.ensureColumn('pedidos', 'pct_faturado_sap', 'DECIMAL(5,1) NULL');
}
