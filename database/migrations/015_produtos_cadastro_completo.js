// Cadastro completo de produto (planilha "Portal Vendas - CADASTRO DE PRODUTOS"): dados gerais, caixa individual
// (pesos, dimensões, volume e unidades) e caixa master (GTIN 14, unidades por caixa, pesos, dimensões, volume).
// centro e fabricado guardam listas de centros ("B102, B112"): um produto pode estar em várias plantas.
// Só acrescenta colunas (todas opcionais); nada é apagado. produtos.codigo_barras (já existente) guarda o EAN 13.
// Mesma lista de backend/src/services/produtoMedidas.js (a migração não importa código do backend).
export const descricao = 'Produtos: dados gerais, caixa individual e caixa master (pesos, medidas e volumes)';

const TXT = (n) => `VARCHAR(${n}) NULL`;
const NUM = 'DECIMAL(14,4) NULL';
const UM = 'VARCHAR(10) NULL';
const COLUNAS = [
  ['grupo_mercadoria_codigo', TXT(20)], ['centro', TXT(60)], ['linha_produto', TXT(100)], ['familia_produto', TXT(100)],
  ['curva_abc', TXT(5)], ['curva_abc_descricao', TXT(100)], ['fabricado', TXT(60)],
  ['peso_liquido', NUM], ['peso_bruto', NUM], ['unidade_peso', UM], ['comprimento', NUM], ['largura', NUM], ['altura', NUM],
  ['unidade_dimensao', UM], ['volume', NUM], ['unidade_volume', UM],
  ['gtin_master', TXT(20)], ['unidades_caixa_master', 'INT NULL'], ['master_peso_liquido', NUM], ['master_peso_bruto', NUM],
  ['master_unidade_peso', UM], ['master_comprimento', NUM], ['master_largura', NUM], ['master_altura', NUM],
  ['master_unidade_dimensao', UM], ['master_volume', NUM], ['master_unidade_volume', UM],
];

export async function up(db) {
  for (const [coluna, ddl] of COLUNAS) await db.ensureColumn('produtos', coluna, ddl);
}
