// 021 — Hierarquia de preço do cliente (SAP): Plataforma (PL), Grp Sup. (GS) e Area Dist.
//
// Só acrescenta colunas; não apaga nem altera dados existentes.
// A importação de clientes guarda aqui as chaves mesmo quando a tabela de preço ainda não existe; a importação
// de preços, ao criar uma tabela, liga sozinha os clientes que apontam para ela (ordem cliente → PL → GS → área).
// Assim as duas planilhas podem ser importadas em qualquer ordem.

export const descricao = 'Hierarquia de preco do cliente (PL, GS, area) para ligar as tabelas em qualquer ordem';

export async function up(db) {
  await db.ensureColumn('clientes', 'sap_plataforma', 'VARCHAR(40) NULL');
  await db.ensureColumn('clientes', 'sap_grp_sup', 'VARCHAR(40) NULL');
  await db.ensureColumn('clientes', 'sap_area_dist', 'VARCHAR(40) NULL');
}
