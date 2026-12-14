// 005 — Fase 2: orçamentos, regras comerciais com aprovação do gerente, envio/retorno SAP rastreável,
// estoque/crédito/títulos vindos do SAP e anexos do cliente.
//
// Só acrescenta estruturas e valores de enum; não altera nem apaga dados existentes.
//   - usuarios.gerente_id: equipe do gerente (definida pelo admin).
//   - pedidos: status de orçamento e de aprovação, versão, vínculo orçamento→pedido e pedido repetido,
//     referência estável para o SAP e resultado da última avaliação das regras comerciais.
//   - regras_comerciais: efeito de cada regra (aviso, aprovação ou bloqueio), editável pelo admin.
//     Padrão "APROVACAO" (decisão registrada na Fase 2) até a empresa confirmar a política.
//   - pedido_aprovacoes, pedido_eventos: fila do gerente e histórico do pedido.
//   - pedido_envios: cada tentativa de envio ao SAP (inclusive as de resultado incerto).
//   - sap_retornos: cada linha de retorno lida, com o efeito aplicado (ou por que não foi aplicado).
//   - titulos_abertos e datas de atualização de estoque, crédito e títulos.
//   - anexos: arquivos do cliente (e, opcionalmente, de um pedido). Os PDFs já anexados a pedidos
//     (registrados em integracao_logs) são copiados para cá, mantendo o vínculo com o pedido.

export const descricao = 'Fase 2: orcamentos, aprovacao comercial, envio e retorno SAP rastreaveis, titulos e anexos';

const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

const STATUS_PEDIDO = [
  'RASCUNHO', 'PENDENTE_TXT', 'TXT_GERADO', 'ENVIADO_SAP', 'IMPORTADO', 'ERRO_SAP', 'CANCELADO',
  'AGUARDANDO_APROVACAO', 'REPROVADO', 'ORCAMENTO', 'ORCAMENTO_CONVERTIDO', 'ORCAMENTO_PERDIDO',
];

const REGRAS = [
  ['DESCONTO_ACIMA_MAXIMO', 'Desconto acima do máximo da tabela de preço', 'APROVACAO', null],
  ['TABELA_FORA_VIGENCIA', 'Tabela de preço fora da vigência', 'APROVACAO', null],
  ['CLIENTE_BLOQUEADO', 'Cliente bloqueado no cadastro', 'APROVACAO', null],
  ['ESTOQUE_INSUFICIENTE', 'Quantidade acima do estoque informado pelo SAP', 'APROVACAO', null],
  ['ESTOQUE_INDISPONIVEL', 'Estoque não informado ou desatualizado', 'APROVACAO', 24],
  ['CREDITO_EXCEDIDO', 'Pedido acima do crédito disponível', 'APROVACAO', null],
  ['CREDITO_INDISPONIVEL', 'Limite de crédito ou títulos não informados ou desatualizados', 'APROVACAO', 24],
  ['TITULOS_VENCIDOS', 'Cliente com títulos vencidos', 'APROVACAO', null],
  ['TITULOS_INDISPONIVEL', 'Títulos em aberto não informados ou desatualizados', 'APROVACAO', 24],
];

export async function up(db) {
  // ── Equipe do gerente ──────────────────────────────────────────────────────
  if (await db.ensureColumn('usuarios', 'gerente_id', 'INT NULL AFTER perfil')) {
    await db.query('ALTER TABLE usuarios ADD KEY idx_usuarios_gerente (gerente_id)');
    await db.query('ALTER TABLE usuarios ADD CONSTRAINT fk_usuarios_gerente FOREIGN KEY (gerente_id) REFERENCES usuarios (id) ON DELETE SET NULL');
  }

  // ── Pedidos ────────────────────────────────────────────────────────────────
  await db.query(`ALTER TABLE pedidos MODIFY status ENUM(${STATUS_PEDIDO.map((s) => `'${s}'`).join(',')}) NOT NULL DEFAULT 'RASCUNHO'`);
  await db.query('ALTER TABLE pedidos MODIFY numero_interno VARCHAR(30) NULL'); // rascunho pode nascer sem número
  await db.ensureColumn('pedidos', 'versao', 'INT NOT NULL DEFAULT 1');
  await db.ensureColumn('pedidos', 'orcamento_origem_id', 'INT NULL');
  await db.ensureColumn('pedidos', 'pedido_convertido_id', 'INT NULL');
  await db.ensureColumn('pedidos', 'repete_pedido_id', 'INT NULL');
  await db.ensureColumn('pedidos', 'validade_orcamento', 'DATE NULL');
  await db.ensureColumn('pedidos', 'motivo_perda', 'VARCHAR(255) NULL');
  await db.ensureColumn('pedidos', 'referencia_sap', 'VARCHAR(20) NULL');
  await db.ensureColumn('pedidos', 'regras_resultado', 'JSON NULL');
  await db.ensureColumn('pedidos', 'revalidacao', 'JSON NULL');
  await db.ensureColumn('pedidos', 'aprovacao_id', 'INT NULL');
  await db.ensureColumn('pedidos', 'aprovacao_hash', 'CHAR(64) NULL');
  await db.ensureColumn('pedidos', 'erro_detalhe', 'TEXT NULL');
  if (!(await db.indexExists('pedidos', 'uk_pedidos_referencia_sap'))) {
    await db.query('ALTER TABLE pedidos ADD UNIQUE KEY uk_pedidos_referencia_sap (referencia_sap)');
  }
  if (!(await db.indexExists('pedidos', 'uk_pedidos_convertido'))) {
    // um orçamento converte em no máximo um pedido
    await db.query('ALTER TABLE pedidos ADD UNIQUE KEY uk_pedidos_convertido (pedido_convertido_id)');
  }
  if (!(await db.indexExists('pedidos', 'idx_pedidos_orcamento_origem'))) {
    await db.query('ALTER TABLE pedidos ADD KEY idx_pedidos_orcamento_origem (orcamento_origem_id)');
  }

  // ── Regras comerciais ──────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS regras_comerciais (
    codigo VARCHAR(40) NOT NULL,
    descricao VARCHAR(160) NOT NULL,
    efeito ENUM('AVISO','APROVACAO','BLOQUEIO') NOT NULL,
    validade_horas INT NULL,
    ordem INT NOT NULL DEFAULT 0,
    atualizado_por INT NULL,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (codigo),
    CONSTRAINT fk_regras_usuario FOREIGN KEY (atualizado_por) REFERENCES usuarios (id) ON DELETE SET NULL
  ) ${T}`);
  let ordem = 0;
  for (const [codigo, desc, efeito, validade] of REGRAS) {
    await db.query('INSERT IGNORE INTO regras_comerciais (codigo, descricao, efeito, validade_horas, ordem) VALUES (?, ?, ?, ?, ?)',
      [codigo, desc, efeito, validade, ordem += 10]);
  }

  // ── Aprovação e histórico ──────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS pedido_aprovacoes (
    id INT NOT NULL AUTO_INCREMENT,
    pedido_id INT NOT NULL,
    versao INT NOT NULL,
    hash_pedido CHAR(64) NOT NULL,
    regras JSON NOT NULL,
    status ENUM('PENDENTE','APROVADO','REPROVADO','SUBSTITUIDO') NOT NULL DEFAULT 'PENDENTE',
    solicitado_por INT NOT NULL,
    solicitado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    justificativa VARCHAR(1000) NULL,
    decidido_por INT NULL,
    decidido_em DATETIME NULL,
    motivo VARCHAR(1000) NULL,
    PRIMARY KEY (id),
    KEY idx_aprovacoes_pedido (pedido_id),
    KEY idx_aprovacoes_status (status),
    CONSTRAINT fk_aprovacoes_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE CASCADE,
    CONSTRAINT fk_aprovacoes_solicitante FOREIGN KEY (solicitado_por) REFERENCES usuarios (id),
    CONSTRAINT fk_aprovacoes_decisor FOREIGN KEY (decidido_por) REFERENCES usuarios (id)
  ) ${T}`);

  await db.query(`CREATE TABLE IF NOT EXISTS pedido_eventos (
    id INT NOT NULL AUTO_INCREMENT,
    pedido_id INT NOT NULL,
    usuario_id INT NULL,
    evento VARCHAR(40) NOT NULL,
    versao INT NULL,
    status_anterior VARCHAR(40) NULL,
    status_novo VARCHAR(40) NULL,
    detalhe VARCHAR(2000) NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_pedido_eventos_pedido (pedido_id, id),
    CONSTRAINT fk_pedido_eventos_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE CASCADE,
    CONSTRAINT fk_pedido_eventos_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE SET NULL
  ) ${T}`);

  // ── Envio e retorno SAP ────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS pedido_envios (
    id INT NOT NULL AUTO_INCREMENT,
    pedido_id INT NOT NULL,
    referencia VARCHAR(20) NOT NULL,
    tentativa INT NOT NULL,
    versao INT NOT NULL,
    arquivo VARCHAR(180) NOT NULL,
    conteudo MEDIUMTEXT NOT NULL,
    hash_sha256 CHAR(64) NOT NULL,
    status ENUM('PREPARANDO','ENVIADO','FALHA','INCERTO','NAO_RECEBIDO','CONFIRMADO','REJEITADO') NOT NULL,
    mensagem VARCHAR(1000) NULL,
    usuario_id INT NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_envios_tentativa (pedido_id, tentativa),
    KEY idx_envios_status (status),
    CONSTRAINT fk_envios_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE CASCADE,
    CONSTRAINT fk_envios_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE SET NULL
  ) ${T}`);

  await db.query(`CREATE TABLE IF NOT EXISTS sap_retornos (
    id INT NOT NULL AUTO_INCREMENT,
    arquivo VARCHAR(180) NOT NULL,
    arquivo_guardado VARCHAR(255) NULL,
    linha INT NOT NULL,
    conteudo VARCHAR(2000) NOT NULL,
    hash_arquivo CHAR(64) NOT NULL,
    hash_linha CHAR(64) NOT NULL,
    referencia VARCHAR(40) NULL,
    resultado VARCHAR(10) NULL,
    numero_sap VARCHAR(40) NULL,
    mensagem VARCHAR(1000) NULL,
    pedido_id INT NULL,
    envio_id INT NULL,
    situacao ENUM('APLICADO','JA_APLICADO','SEM_PEDIDO','AMBIGUO','INVALIDO','CONFLITO') NOT NULL,
    observacao VARCHAR(1000) NULL,
    usuario_id INT NULL,
    conferido_por INT NULL,
    conferido_em DATETIME NULL,
    processado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_sap_retornos_situacao (situacao),
    KEY idx_sap_retornos_pedido (pedido_id),
    KEY idx_sap_retornos_linha (hash_linha),
    CONSTRAINT fk_sap_retornos_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE SET NULL,
    CONSTRAINT fk_sap_retornos_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE SET NULL,
    CONSTRAINT fk_sap_retornos_conferente FOREIGN KEY (conferido_por) REFERENCES usuarios (id) ON DELETE SET NULL
  ) ${T}`);

  // ── Estoque, crédito e títulos ─────────────────────────────────────────────
  await db.ensureColumn('produtos', 'estoque_atualizado_em', 'DATETIME NULL');
  await db.ensureColumn('clientes', 'credito_atualizado_em', 'DATETIME NULL');
  await db.ensureColumn('clientes', 'titulos_atualizado_em', 'DATETIME NULL');
  await db.query(`CREATE TABLE IF NOT EXISTS titulos_abertos (
    id INT NOT NULL AUTO_INCREMENT,
    cliente_id INT NOT NULL,
    documento VARCHAR(40) NOT NULL,
    parcela VARCHAR(10) NOT NULL DEFAULT '',
    emissao DATE NULL,
    vencimento DATE NOT NULL,
    valor DECIMAL(14,2) NOT NULL,
    saldo DECIMAL(14,2) NOT NULL,
    carga_id INT NULL,
    PRIMARY KEY (id),
    UNIQUE KEY uk_titulos_documento (cliente_id, documento, parcela),
    KEY idx_titulos_vencimento (cliente_id, vencimento),
    CONSTRAINT fk_titulos_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id) ON DELETE CASCADE
  ) ${T}`);
  await db.query(`ALTER TABLE sap_cargas MODIFY tipo
    ENUM('CONDICOES_PAGAMENTO','PRODUTOS','TABELAS_PRECO','PRECOS','CLIENTES','ESTOQUE','TITULOS') NOT NULL`);

  // ── Anexos ─────────────────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS anexos (
    id INT NOT NULL AUTO_INCREMENT,
    cliente_id INT NOT NULL,
    pedido_id INT NULL,
    nome_original VARCHAR(180) NOT NULL,
    caminho VARCHAR(500) NOT NULL,
    tipo_mime VARCHAR(80) NOT NULL,
    tamanho INT NOT NULL,
    hash_sha256 CHAR(64) NULL,
    usuario_id INT NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    removido_em DATETIME NULL,
    removido_por INT NULL,
    PRIMARY KEY (id),
    KEY idx_anexos_cliente (cliente_id),
    KEY idx_anexos_pedido (pedido_id),
    CONSTRAINT fk_anexos_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id),
    CONSTRAINT fk_anexos_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE SET NULL,
    CONSTRAINT fk_anexos_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE SET NULL
  ) ${T}`);
  // PDFs anexados a pedidos antes da Fase 2 (só existiam em integracao_logs): passam a aparecer nos anexos.
  await db.query(`
    INSERT INTO anexos (cliente_id, pedido_id, nome_original, caminho, tipo_mime, tamanho, usuario_id, criado_em)
    SELECT p.cliente_id, l.pedido_id, COALESCE(l.arquivo_nome, 'pedido.pdf'), l.caminho_arquivo, 'application/pdf', 0, l.usuario_id, l.criado_em
      FROM integracao_logs l JOIN pedidos p ON p.id = l.pedido_id
     WHERE l.tipo = 'PEDIDO_PDF' AND l.caminho_arquivo IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM anexos a WHERE a.pedido_id = l.pedido_id AND a.caminho = l.caminho_arquivo)`);
}
