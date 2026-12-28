// 024 — Local do frete no pedido (Local do Incoterms do SAP, VBKD-INCO2, até 28 caracteres).
// Na tela vem preenchido com Cidade/UF do cliente e pode ser editado. Vai ao SAP como incoterms2.
// Só acrescenta a coluna; não altera dados existentes.

export const descricao = 'Local do frete no pedido (incoterms2 do SAP)';

export async function up(db) {
  await db.ensureColumn('pedidos', 'local_frete', 'VARCHAR(28) NULL AFTER tipo_frete');
}
