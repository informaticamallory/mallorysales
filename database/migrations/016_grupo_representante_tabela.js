// 016 — Grupo de clientes define o representante e a tabela de preço padrão (só preenche o que falta).
//
// Só acrescenta colunas; não apaga nem altera dados existentes.
//   - grupos_clientes.vendedor_id / tabela_preco_id: definidos pelo Admin.
//   - clientes.vendedor_pelo_grupo / tabela_pelo_grupo: 1 = o valor do cliente veio do grupo (e acompanha o grupo);
//     0 = definido no próprio cliente (SAP ou Admin), que tem prioridade.

export const descricao = 'Grupo de clientes com representante e tabela de preco padrao';

export async function up(db) {
  await db.ensureColumn('grupos_clientes', 'vendedor_id', 'INT NULL AFTER observacao');
  await db.ensureColumn('grupos_clientes', 'tabela_preco_id', 'INT NULL AFTER vendedor_id');
  await db.ensureColumn('clientes', 'vendedor_pelo_grupo', 'TINYINT(1) NOT NULL DEFAULT 0');
  await db.ensureColumn('clientes', 'tabela_pelo_grupo', 'TINYINT(1) NOT NULL DEFAULT 0');
  db.log?.('  ~ grupos_clientes: representante e tabela padrão; clientes: origem do representante/tabela');
}
