// 020 — Tabela de preço como no SAP (condição ZBTA, chave País dest./RegiãoCent/Cliente/Material).
//
// Só acrescenta; não apaga nem altera dados existentes.
//   - tabelas_preco.tipo_sap: A925 (chave = código do cliente) ou A924 (chave = nó da hierarquia: PL-..., GS-..., numérico).
//     Tabelas já cadastradas ficam sem tipo e continuam funcionando como hoje.
//   - tabela_preco_vigencias: preço do produto na tabela com início e fim (histórico). Item sem vigência cadastrada
//     continua usando tabela_preco_itens.preco_base (vale sempre), como hoje.
//   - cliente_tabelas_preco: as tabelas em que o preço do cliente é procurado, em ordem (A925 → PL → GS → demais).
//     Cliente sem linhas aqui continua usando só clientes.tabela_preco_id, como hoje.

export const descricao = 'Preco com vigencia por produto e varias tabelas por cliente (ordem de busca)';

const TABELA = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export async function up(db) {
  await db.ensureColumn('tabelas_preco', 'tipo_sap', 'VARCHAR(4) NULL AFTER codigo_sap');

  await db.query(`
    CREATE TABLE IF NOT EXISTS tabela_preco_vigencias (
      id INT NOT NULL AUTO_INCREMENT,
      item_id INT NOT NULL,
      preco DECIMAL(12,2) NOT NULL,
      vigencia_inicio DATE NOT NULL,
      vigencia_fim DATE NULL,
      observacao VARCHAR(255) NULL,
      criado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_por INT NULL,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_preco_vig_item_inicio (item_id, vigencia_inicio),
      CONSTRAINT fk_preco_vig_item FOREIGN KEY (item_id) REFERENCES tabela_preco_itens (id) ON DELETE CASCADE
    ) ${TABELA}`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS cliente_tabelas_preco (
      cliente_id INT NOT NULL,
      tabela_preco_id INT NOT NULL,
      ordem INT NOT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (cliente_id, tabela_preco_id),
      KEY idx_cliente_tabelas_ordem (cliente_id, ordem),
      CONSTRAINT fk_cli_tab_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id) ON DELETE CASCADE,
      CONSTRAINT fk_cli_tab_tabela FOREIGN KEY (tabela_preco_id) REFERENCES tabelas_preco (id)
    ) ${TABELA}`);
}
