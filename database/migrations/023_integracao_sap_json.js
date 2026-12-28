// 023 — Integração com o SAP em JSON (layout "Portal de Vendas – pedidos e retorno", versão 1.0).
//
// Só acrescenta; não apaga nem altera dados existentes:
//   - tipos_pedido.codigo_sap: tipo de ordem do SAP (VBAK-AUART). Preenche só onde está vazio:
//     Nac Normal = ZBNA, Manaus Fab = ZBNM, Manaus Imp = ZBIM, os demais = ZBNA (decisão de 2026-12-28).
//   - pedidos.numero_interno passa de 30 para 35 caracteres (VBKD-BSTKD, número do pedido do cliente).
//   - pedidos: data do pedido do cliente e o resumo do que o SAP informou (situação, valor líquido, faturado).
//   - sap_eventos: cada evento recebido do SAP (criação, liberação, remessas, saídas, faturas, estornos,
//     cancelamento), com itens e mensagens. A chave única evita aplicar o mesmo evento duas vezes.
//   - sap_sequencia_portal: sequencial diário do id_portal (PVM + AAAAMMDD + 6 dígitos), único no sistema.

export const descricao = 'Integracao SAP em JSON: codigo SAP do tipo de pedido, eventos do SAP, id_portal';

export async function up(db) {
  await db.ensureColumn('tipos_pedido', 'codigo_sap', 'VARCHAR(4) NULL AFTER descricao');
  await db.query(`UPDATE tipos_pedido SET codigo_sap = CASE
      WHEN descricao LIKE '%Manaus Fab%' THEN 'ZBNM'
      WHEN descricao LIKE '%Manaus Imp%' THEN 'ZBIM'
      ELSE 'ZBNA' END
    WHERE codigo_sap IS NULL OR codigo_sap = ''`);

  const [[col]] = await db.query(
    "SELECT CHARACTER_MAXIMUM_LENGTH AS n FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'pedidos' AND COLUMN_NAME = 'numero_interno'");
  if (col && Number(col.n) < 35) {
    await db.query('ALTER TABLE pedidos MODIFY numero_interno VARCHAR(35) NULL');
    db.log?.('  ~ pedidos.numero_interno: VARCHAR(35)');
  }
  await db.ensureColumn('pedidos', 'data_pedido_cliente', 'DATE NULL');
  await db.ensureColumn('pedidos', 'situacao_sap', 'VARCHAR(20) NULL');
  await db.ensureColumn('pedidos', 'situacao_sap_em', 'DATETIME NULL');
  await db.ensureColumn('pedidos', 'valor_liquido_sap', 'DECIMAL(14,2) NULL');
  await db.ensureColumn('pedidos', 'valor_faturado_sap', 'DECIMAL(14,2) NULL');

  await db.query(`
    CREATE TABLE IF NOT EXISTS sap_eventos (
      id INT NOT NULL AUTO_INCREMENT,
      pedido_id INT NOT NULL,
      id_portal VARCHAR(35) NOT NULL,
      ordem_sap VARCHAR(10) NULL,
      evento VARCHAR(30) NOT NULL,
      status VARCHAR(20) NOT NULL,
      data_hora_evento DATETIME NULL,
      documento VARCHAR(10) NULL,
      data_documento DATE NULL,
      bloqueio_credito TINYINT(1) NOT NULL DEFAULT 0,
      bloqueio_remessa VARCHAR(2) NULL,
      bloqueio_faturamento VARCHAR(2) NULL,
      incompleto TINYINT(1) NOT NULL DEFAULT 0,
      valor_liquido DECIMAL(14,2) NULL,
      moeda VARCHAR(5) NULL,
      nf_numero VARCHAR(9) NULL,
      nf_serie VARCHAR(3) NULL,
      nf_chave VARCHAR(44) NULL,
      valor_nf DECIMAL(14,2) NULL,
      itens JSON NULL,
      mensagens JSON NULL,
      arquivo VARCHAR(180) NOT NULL,
      hash_evento CHAR(64) NOT NULL,
      recebido_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uq_sap_eventos_hash (hash_evento),
      KEY idx_sap_eventos_pedido (pedido_id, data_hora_evento),
      CONSTRAINT fk_sap_eventos_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE CASCADE
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS sap_sequencia_portal (
      data DATE NOT NULL,
      ultimo INT NOT NULL,
      PRIMARY KEY (data)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}
