// 004 — Fase 1: acompanhamento comercial (interações, agenda de retornos) e cargas de cadastros do SAP.
//
// CRM
//   - canais_contato e motivos_nao_venda: listas iniciais editáveis pelo administrador.
//   - interacoes: contato registrado com o cliente (canal, resultado, motivo, observação).
//   - retornos (+ retornos_eventos): agenda de próximas ações, com histórico de reagendamentos.
//   Tudo vinculado a clientes.id, que não muda quando o cadastro é atualizado pelo SAP.
//
// Cadastros do SAP
//   - Códigos SAP em tabelas_preco e condicoes_pagamento (chave estável para atualizar sem duplicar).
//   - tabela_preco_itens.ativo: preço retirado pelo SAP deixa de ser oferecido sem apagar a linha.
//   - clientes: código do representante informado pelo SAP (para expor divergência com a carteira)
//     e última compra informada pelo SAP.
//   - sap_cargas e sap_carga_ocorrencias: registro de cada execução de carga e das linhas com problema.

export const descricao = 'Fase 1: interacoes, agenda de retornos, motivos de nao venda e cargas de cadastros SAP';

const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

const CANAIS = [
  ['LIGACAO', 'Ligação'], ['WHATSAPP', 'WhatsApp'], ['VISITA', 'Visita'], ['EMAIL', 'E-mail'], ['OUTRO', 'Outro'],
];
const MOTIVOS = [
  'Preço acima do esperado', 'Cliente com estoque suficiente', 'Comprou de concorrente', 'Sem demanda no momento',
  'Restrição de crédito', 'Produto indisponível', 'Responsável ausente', 'Outro',
];

export async function up(db) {
  // ── Listas do CRM ───────────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS canais_contato (
    codigo VARCHAR(30) NOT NULL,
    descricao VARCHAR(80) NOT NULL,
    ordem INT NOT NULL DEFAULT 0,
    ativo TINYINT(1) NOT NULL DEFAULT 1,
    PRIMARY KEY (codigo)
  ) ${T}`);
  let ordem = 0;
  for (const [codigo, descricao] of CANAIS) {
    await db.query('INSERT IGNORE INTO canais_contato (codigo, descricao, ordem) VALUES (?, ?, ?)', [codigo, descricao, ordem += 10]);
  }

  await db.query(`CREATE TABLE IF NOT EXISTS motivos_nao_venda (
    id INT NOT NULL AUTO_INCREMENT,
    descricao VARCHAR(120) NOT NULL,
    ordem INT NOT NULL DEFAULT 0,
    ativo TINYINT(1) NOT NULL DEFAULT 1,
    PRIMARY KEY (id),
    UNIQUE KEY uk_motivos_descricao (descricao)
  ) ${T}`);
  ordem = 0;
  for (const descricao of MOTIVOS) {
    await db.query('INSERT IGNORE INTO motivos_nao_venda (descricao, ordem) VALUES (?, ?)', [descricao, ordem += 10]);
  }

  // ── Interações ──────────────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS interacoes (
    id INT NOT NULL AUTO_INCREMENT,
    cliente_id INT NOT NULL,
    usuario_id INT NOT NULL,
    contato_id INT NULL,
    canal VARCHAR(30) NOT NULL,
    resultado ENUM('VENDA','SEM_VENDA','NAO_ATENDEU','ACOMPANHAMENTO') NOT NULL,
    motivo_nao_venda_id INT NULL,
    data_hora DATETIME NOT NULL,
    observacao TEXT NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_interacoes_cliente (cliente_id, data_hora),
    KEY idx_interacoes_usuario (usuario_id, data_hora),
    CONSTRAINT fk_interacoes_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id),
    CONSTRAINT fk_interacoes_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id),
    CONSTRAINT fk_interacoes_contato FOREIGN KEY (contato_id) REFERENCES contatos (id) ON DELETE SET NULL,
    CONSTRAINT fk_interacoes_canal FOREIGN KEY (canal) REFERENCES canais_contato (codigo) ON UPDATE CASCADE,
    CONSTRAINT fk_interacoes_motivo FOREIGN KEY (motivo_nao_venda_id) REFERENCES motivos_nao_venda (id)
  ) ${T}`);

  // ── Agenda de retornos ──────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS retornos (
    id INT NOT NULL AUTO_INCREMENT,
    cliente_id INT NOT NULL,
    responsavel_id INT NOT NULL,
    data DATE NOT NULL,
    hora TIME NULL,
    canal VARCHAR(30) NOT NULL,
    descricao VARCHAR(255) NULL,
    status ENUM('PENDENTE','CONCLUIDO','CANCELADO') NOT NULL DEFAULT 'PENDENTE',
    interacao_origem_id INT NULL,
    interacao_conclusao_id INT NULL,
    reagendamentos INT NOT NULL DEFAULT 0,
    motivo_cancelamento VARCHAR(255) NULL,
    criado_por INT NOT NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    concluido_em DATETIME NULL,
    cancelado_em DATETIME NULL,
    PRIMARY KEY (id),
    KEY idx_retornos_cliente (cliente_id, status, data),
    KEY idx_retornos_responsavel (responsavel_id, status, data),
    CONSTRAINT fk_retornos_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id),
    CONSTRAINT fk_retornos_responsavel FOREIGN KEY (responsavel_id) REFERENCES usuarios (id),
    CONSTRAINT fk_retornos_criado_por FOREIGN KEY (criado_por) REFERENCES usuarios (id),
    CONSTRAINT fk_retornos_canal FOREIGN KEY (canal) REFERENCES canais_contato (codigo) ON UPDATE CASCADE,
    CONSTRAINT fk_retornos_origem FOREIGN KEY (interacao_origem_id) REFERENCES interacoes (id),
    CONSTRAINT fk_retornos_conclusao FOREIGN KEY (interacao_conclusao_id) REFERENCES interacoes (id)
  ) ${T}`);

  await db.query(`CREATE TABLE IF NOT EXISTS retornos_eventos (
    id INT NOT NULL AUTO_INCREMENT,
    retorno_id INT NOT NULL,
    usuario_id INT NOT NULL,
    acao ENUM('CRIADO','REAGENDADO','CONCLUIDO','CANCELADO') NOT NULL,
    data_anterior DATE NULL,
    hora_anterior TIME NULL,
    data_nova DATE NULL,
    hora_nova TIME NULL,
    observacao VARCHAR(255) NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_retornos_eventos_retorno (retorno_id),
    CONSTRAINT fk_retornos_eventos_retorno FOREIGN KEY (retorno_id) REFERENCES retornos (id) ON DELETE CASCADE,
    CONSTRAINT fk_retornos_eventos_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id)
  ) ${T}`);

  // ── Chaves SAP dos cadastros ────────────────────────────────────────────────
  await db.ensureColumn('tabelas_preco', 'codigo_sap', 'VARCHAR(40) NULL AFTER id');
  if (!(await db.indexExists('tabelas_preco', 'uk_tabelas_preco_codigo_sap'))) {
    await db.query('ALTER TABLE tabelas_preco ADD UNIQUE KEY uk_tabelas_preco_codigo_sap (codigo_sap)');
  }
  await db.ensureColumn('condicoes_pagamento', 'codigo_sap', 'VARCHAR(40) NULL AFTER id');
  if (!(await db.indexExists('condicoes_pagamento', 'uk_condicoes_codigo_sap'))) {
    await db.query('ALTER TABLE condicoes_pagamento ADD UNIQUE KEY uk_condicoes_codigo_sap (codigo_sap)');
  }
  await db.ensureColumn('tabela_preco_itens', 'ativo', 'TINYINT(1) NOT NULL DEFAULT 1 AFTER desconto_max_pct');

  await db.ensureColumn('clientes', 'representante_sap', 'VARCHAR(30) NULL');
  await db.ensureColumn('clientes', 'ultima_compra_sap', 'DATE NULL');
  await db.ensureColumn('clientes', 'historico_compras_sap_em', 'DATETIME NULL');
  await db.ensureColumn('clientes', 'sincronizado_sap_em', 'DATETIME NULL');
  await db.ensureColumn('produtos', 'sincronizado_sap_em', 'DATETIME NULL');

  // ── Registro das cargas ─────────────────────────────────────────────────────
  await db.query(`CREATE TABLE IF NOT EXISTS sap_cargas (
    id INT NOT NULL AUTO_INCREMENT,
    tipo ENUM('CONDICOES_PAGAMENTO','PRODUTOS','TABELAS_PRECO','PRECOS','CLIENTES') NOT NULL,
    arquivo VARCHAR(200) NOT NULL,
    arquivo_guardado VARCHAR(260) NULL,
    hash_sha256 CHAR(64) NULL,
    origem ENUM('PASTA','ENVIO_MANUAL','REPROCESSAMENTO') NOT NULL,
    reprocessa_carga_id INT NULL,
    status ENUM('PROCESSANDO','SUCESSO','PARCIAL','FALHA') NOT NULL DEFAULT 'PROCESSANDO',
    lidos INT NOT NULL DEFAULT 0,
    inseridos INT NOT NULL DEFAULT 0,
    atualizados INT NOT NULL DEFAULT 0,
    inalterados INT NOT NULL DEFAULT 0,
    rejeitados INT NOT NULL DEFAULT 0,
    avisos INT NOT NULL DEFAULT 0,
    mensagem VARCHAR(500) NULL,
    usuario_id INT NULL,
    iniciado_em DATETIME NOT NULL,
    concluido_em DATETIME NULL,
    PRIMARY KEY (id),
    KEY idx_sap_cargas_tipo (tipo, iniciado_em),
    CONSTRAINT fk_sap_cargas_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE SET NULL
  ) ${T}`);

  await db.query(`CREATE TABLE IF NOT EXISTS sap_carga_ocorrencias (
    id INT NOT NULL AUTO_INCREMENT,
    carga_id INT NOT NULL,
    linha INT NULL,
    chave VARCHAR(120) NULL,
    nivel ENUM('ERRO','AVISO') NOT NULL,
    mensagem VARCHAR(500) NOT NULL,
    conteudo VARCHAR(1000) NULL,
    PRIMARY KEY (id),
    KEY idx_ocorrencias_carga (carga_id),
    CONSTRAINT fk_ocorrencias_carga FOREIGN KEY (carga_id) REFERENCES sap_cargas (id) ON DELETE CASCADE
  ) ${T}`);
}
