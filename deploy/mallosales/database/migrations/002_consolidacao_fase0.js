// 002 — Consolidação da Fase 0.
//
// 1. Itens de pedido numa única tabela (pedido_itens), com descrição, grupo e código
//    gravados no item. Os itens da tabela antiga itens_pedido são copiados e a
//    tabela é renomeada para legado_itens_pedido (fica para auditoria).
// 2. Chave de idempotência no pedido (evita duplicar pedido em reenvio ou clique duplo).
// 3. Cadastros comerciais que estavam fixos no código: condições de pagamento e tipos de pedido.
// 4. Sessões de login (token guardado apenas como hash).
// 5. clientes.codigo_sap passa a aceitar NULL (cliente novo ainda sem código no SAP).
// 6. Enums de integracao_logs aceitam o anexo de PDF (o log de anexo falhava em silêncio).

export const descricao = 'Consolidacao Fase 0: itens unificados, idempotencia, cadastros comerciais, sessoes';

const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

const CONDICOES_INICIAIS = ['À VISTA', '30 DIAS', '30/60 DIAS', '30/60/90 DIAS'];
const TIPOS_PEDIDO_INICIAIS = ['1-Nac Normal', '2-Manaus Fab', '3-Manaus Imp', '4-VPC', '5-Ped Mostruário'];

export async function up(db) {
  // ── 1. Itens de pedido ──────────────────────────────────────────────────────
  await db.ensureColumn('pedido_itens', 'descricao', 'VARCHAR(255) NULL AFTER produto_id');
  await db.ensureColumn('pedido_itens', 'grupo', 'VARCHAR(100) NULL AFTER descricao');
  await db.ensureColumn('pedido_itens', 'codigo', 'VARCHAR(80) NULL AFTER grupo');

  // Itens antigos sem descrição: grava os dados do produto (nome e código, nunca preço).
  await db.query(`
    UPDATE pedido_itens pi JOIN produtos p ON p.id = pi.produto_id
       SET pi.descricao = COALESCE(pi.descricao, p.descricao, p.nome),
           pi.grupo = COALESCE(pi.grupo, p.categoria),
           pi.codigo = COALESCE(pi.codigo, p.codigo_sap, p.sku)
     WHERE pi.descricao IS NULL OR pi.grupo IS NULL OR pi.codigo IS NULL`);

  if (await db.tableExists('itens_pedido')) {
    const [[conflito]] = await db.query(`
      SELECT COUNT(DISTINCT ip.pedido_id) AS n FROM itens_pedido ip
       WHERE EXISTS (SELECT 1 FROM pedido_itens pi WHERE pi.pedido_id = ip.pedido_id)`);
    if (conflito.n > 0) {
      throw new Error(`${conflito.n} pedido(s) têm itens nas duas tabelas (itens_pedido e pedido_itens). ` +
        'Decida qual conjunto vale antes de migrar.');
    }
    const [[semProduto]] = await db.query('SELECT COUNT(*) AS n FROM itens_pedido WHERE produto_id IS NULL');
    if (semProduto.n > 0) {
      throw new Error(`${semProduto.n} item(ns) em itens_pedido sem produto_id. Corrija-os antes de migrar.`);
    }
    const [[orfao]] = await db.query(
      'SELECT COUNT(*) AS n FROM itens_pedido ip LEFT JOIN pedidos p ON p.id = ip.pedido_id WHERE p.id IS NULL');
    if (orfao.n > 0) {
      throw new Error(`${orfao.n} item(ns) em itens_pedido apontam para pedidos inexistentes.`);
    }

    await db.query(`
      INSERT INTO pedido_itens
        (pedido_id, produto_id, descricao, grupo, codigo, quantidade, preco_tabela, preco_unitario,
         desconto_pct, desconto_valor, valor_total, criado_em)
      SELECT ip.pedido_id, ip.produto_id, ip.descricao, ip.grupo, ip.codigo, ip.quantidade,
             COALESCE(ip.preco_tabela, ip.preco_unitario, ip.preco),
             COALESCE(ip.preco_unitario, ip.preco),
             CASE WHEN COALESCE(ip.preco_tabela, 0) > 0 AND COALESCE(ip.preco_unitario, ip.preco) < ip.preco_tabela
                  THEN ROUND((ip.preco_tabela - COALESCE(ip.preco_unitario, ip.preco)) / ip.preco_tabela * 100, 2)
                  ELSE 0 END,
             CASE WHEN COALESCE(ip.preco_tabela, 0) > COALESCE(ip.preco_unitario, ip.preco)
                  THEN ROUND((ip.preco_tabela - COALESCE(ip.preco_unitario, ip.preco)) * ip.quantidade, 2)
                  ELSE 0 END,
             ip.subtotal, ip.created_at
        FROM itens_pedido ip
       ORDER BY ip.id`);
    await db.query('RENAME TABLE itens_pedido TO legado_itens_pedido');
    db.log('itens_pedido copiada para pedido_itens e renomeada para legado_itens_pedido');
  }

  // ── 2. Idempotência e coerência de colunas duplicadas do pedido ─────────────
  await db.ensureColumn('pedidos', 'chave_idempotencia', 'VARCHAR(64) NULL');
  if (!(await db.indexExists('pedidos', 'uk_pedidos_chave_idempotencia'))) {
    await db.query('ALTER TABLE pedidos ADD UNIQUE KEY uk_pedidos_chave_idempotencia (chave_idempotencia)');
  }
  await db.query('UPDATE pedidos SET valor_total = total WHERE valor_total = 0 AND total <> 0');
  await db.query('UPDATE pedidos SET total = valor_total WHERE total = 0 AND valor_total <> 0');
  await db.query('UPDATE pedidos SET observacao = observacoes WHERE observacao IS NULL AND observacoes IS NOT NULL');

  // ── 3. Cadastros comerciais ─────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS condicoes_pagamento (
    id INT NOT NULL AUTO_INCREMENT,
    descricao VARCHAR(80) NOT NULL,
    ordem INT NOT NULL DEFAULT 0,
    ativa TINYINT(1) NOT NULL DEFAULT 1,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_condicoes_descricao (descricao)
  ) ${T}`);
  await db.query(`CREATE TABLE IF NOT EXISTS tipos_pedido (
    id INT NOT NULL AUTO_INCREMENT,
    descricao VARCHAR(80) NOT NULL,
    ordem INT NOT NULL DEFAULT 0,
    ativo TINYINT(1) NOT NULL DEFAULT 1,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_tipos_pedido_descricao (descricao)
  ) ${T}`);

  // Opções que estavam fixas na tela, mais as já gravadas em pedidos e clientes.
  let ordem = 0;
  for (const descricao of CONDICOES_INICIAIS) {
    await db.query('INSERT IGNORE INTO condicoes_pagamento (descricao, ordem) VALUES (?, ?)', [descricao, ordem += 10]);
  }
  await db.query(`INSERT IGNORE INTO condicoes_pagamento (descricao, ordem)
    SELECT DISTINCT TRIM(condicao_pagamento), 900 FROM pedidos WHERE TRIM(COALESCE(condicao_pagamento, '')) <> ''`);
  await db.query(`INSERT IGNORE INTO condicoes_pagamento (descricao, ordem)
    SELECT DISTINCT TRIM(condicao_pagamento), 900 FROM clientes WHERE TRIM(COALESCE(condicao_pagamento, '')) <> ''`);
  ordem = 0;
  for (const descricao of TIPOS_PEDIDO_INICIAIS) {
    await db.query('INSERT IGNORE INTO tipos_pedido (descricao, ordem) VALUES (?, ?)', [descricao, ordem += 10]);
  }
  await db.query(`INSERT IGNORE INTO tipos_pedido (descricao, ordem)
    SELECT DISTINCT TRIM(tipo_pedido), 900 FROM pedidos WHERE TRIM(COALESCE(tipo_pedido, '')) <> ''`);

  // ── 4. Sessões ──────────────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS sessoes (
    id INT NOT NULL AUTO_INCREMENT,
    usuario_id INT NOT NULL,
    token_hash CHAR(64) NOT NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    expira_em DATETIME NOT NULL,
    revogado_em DATETIME NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_sessoes_token (token_hash),
    KEY idx_sessoes_usuario (usuario_id),
    CONSTRAINT fk_sessoes_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE
  ) ${T}`);

  // ── 5. Cliente novo pode não ter código SAP ainda ───────────────────────────
  await db.query('ALTER TABLE clientes MODIFY codigo_sap VARCHAR(40) NULL');
  await db.query("UPDATE clientes SET codigo_sap = NULL WHERE codigo_sap = ''");

  // ── 6. Log de anexo de PDF ──────────────────────────────────────────────────
  await db.query("ALTER TABLE integracao_logs MODIFY direcao ENUM('ENVIO','RETORNO','ANEXO') NOT NULL");
  await db.query("ALTER TABLE integracao_logs MODIFY tipo ENUM('PEDIDO_TXT','RETORNO_SAP','PEDIDO_PDF') NOT NULL");
}
