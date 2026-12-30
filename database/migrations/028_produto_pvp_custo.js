// 028 — Produto: PVP (preço de venda ao público sugerido) e custo standard, por unidade do produto (aprovado em
// 2026-12-30). Cadastro só do Admin; o custo será a base do cálculo futuro da margem comercial.
// Só acrescenta as colunas (NULL = não informado); não altera dados existentes.

export const descricao = 'Produto: PVP e custo standard';

export async function up(db) {
  await db.ensureColumn('produtos', 'pvp', 'DECIMAL(14,2) NULL');
  await db.ensureColumn('produtos', 'custo_standard', 'DECIMAL(14,2) NULL');
}
