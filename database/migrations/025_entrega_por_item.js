// 025 — Data de entrega por item do pedido (vai ao SAP em itens[].data_entrega quando difere da do cabeçalho).
// Na tela, cada item nasce com a data de entrega do cabeçalho e pode ser alterado.
// Só acrescenta a coluna; não altera dados existentes.

export const descricao = 'Data de entrega por item do pedido';

export async function up(db) {
  await db.ensureColumn('pedido_itens', 'data_entrega', 'DATE NULL');
}
