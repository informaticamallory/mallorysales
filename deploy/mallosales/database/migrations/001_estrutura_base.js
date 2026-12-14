// 001 — Estrutura base do db_crm.
//
// Representa a estrutura que estava em uso em 10/12/2026 (database/schema.sql
// mais as colunas adicionadas manualmente depois). É idempotente:
//   - banco vazio: cria todas as tabelas;
//   - base criada por database/schema.sql: adiciona as colunas que faltam;
//   - base em uso (híbrida): não altera nada.
// A tabela itens_pedido NÃO é criada aqui: ela é consolidada em pedido_itens pela 002.

export const descricao = 'Estrutura base (usuarios, clientes, produtos, precos, pedidos, logs, contatos, negocios)';

const T = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

const TABELAS = {
  usuarios: `CREATE TABLE IF NOT EXISTS usuarios (
    id INT NOT NULL AUTO_INCREMENT,
    login VARCHAR(80) NOT NULL,
    codigo_representante_sap VARCHAR(30) NULL,
    nome VARCHAR(120) NOT NULL,
    email VARCHAR(160) NULL,
    senha_hash VARCHAR(255) NOT NULL,
    perfil ENUM('VENDEDOR','GERENTE','ADMIN') NOT NULL DEFAULT 'VENDEDOR',
    ativo TINYINT(1) NOT NULL DEFAULT 1,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY login (login),
    UNIQUE KEY codigo_representante_sap (codigo_representante_sap),
    UNIQUE KEY email (email)
  ) ${T}`,

  tabelas_preco: `CREATE TABLE IF NOT EXISTS tabelas_preco (
    id INT NOT NULL AUTO_INCREMENT,
    nome VARCHAR(120) NOT NULL,
    vigencia_inicio DATE NOT NULL,
    vigencia_fim DATE NULL,
    ativa TINYINT(1) NOT NULL DEFAULT 1,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ${T}`,

  clientes: `CREATE TABLE IF NOT EXISTS clientes (
    id INT NOT NULL AUTO_INCREMENT,
    codigo_sap VARCHAR(40) NOT NULL,
    razao_social VARCHAR(160) NOT NULL,
    nome_fantasia VARCHAR(160) NULL,
    cnpj VARCHAR(20) NULL,
    endereco VARCHAR(255) NULL,
    cidade VARCHAR(120) NULL,
    uf CHAR(2) NULL,
    telefone VARCHAR(30) NULL,
    vendedor_id INT NULL,
    tabela_preco_id INT NULL,
    limite_credito DECIMAL(12,2) NULL,
    ativo TINYINT(1) NOT NULL DEFAULT 1,
    bloqueado TINYINT(1) NOT NULL DEFAULT 0,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY codigo_sap (codigo_sap),
    KEY fk_clientes_vendedor (vendedor_id),
    KEY fk_clientes_tabela_preco (tabela_preco_id),
    CONSTRAINT fk_clientes_tabela_preco FOREIGN KEY (tabela_preco_id) REFERENCES tabelas_preco (id),
    CONSTRAINT fk_clientes_vendedor FOREIGN KEY (vendedor_id) REFERENCES usuarios (id)
  ) ${T}`,

  produtos: `CREATE TABLE IF NOT EXISTS produtos (
    id INT NOT NULL AUTO_INCREMENT,
    codigo_sap VARCHAR(40) NOT NULL,
    descricao VARCHAR(180) NOT NULL,
    unidade VARCHAR(10) NOT NULL DEFAULT 'UN',
    codigo_barras VARCHAR(80) NULL,
    categoria VARCHAR(100) NULL,
    imagem_url VARCHAR(255) NULL,
    estoque_atual DECIMAL(12,3) NOT NULL DEFAULT 0,
    estoque_minimo DECIMAL(12,3) NOT NULL DEFAULT 0,
    ativo TINYINT(1) NOT NULL DEFAULT 1,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY codigo_sap (codigo_sap)
  ) ${T}`,

  tabela_preco_itens: `CREATE TABLE IF NOT EXISTS tabela_preco_itens (
    id INT NOT NULL AUTO_INCREMENT,
    tabela_preco_id INT NOT NULL,
    produto_id INT NOT NULL,
    preco_base DECIMAL(12,2) NOT NULL,
    desconto_max_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    UNIQUE KEY uk_tabela_produto (tabela_preco_id, produto_id),
    KEY fk_tpi_produto (produto_id),
    CONSTRAINT fk_tpi_produto FOREIGN KEY (produto_id) REFERENCES produtos (id),
    CONSTRAINT fk_tpi_tabela FOREIGN KEY (tabela_preco_id) REFERENCES tabelas_preco (id)
  ) ${T}`,

  pedidos: `CREATE TABLE IF NOT EXISTS pedidos (
    id INT NOT NULL AUTO_INCREMENT,
    numero_interno VARCHAR(30) NOT NULL,
    numero_sap VARCHAR(40) NULL,
    cliente_id INT NOT NULL,
    vendedor_id INT NOT NULL,
    codigo_representante_sap VARCHAR(30) NULL,
    tabela_preco_id INT NOT NULL,
    status ENUM('RASCUNHO','PENDENTE_TXT','TXT_GERADO','ENVIADO_SAP','IMPORTADO','ERRO_SAP','CANCELADO') NOT NULL DEFAULT 'RASCUNHO',
    origem ENUM('WEB','OFFLINE','IMPORTADO') NOT NULL DEFAULT 'WEB',
    condicao_pagamento VARCHAR(80) NULL,
    data_entrega DATE NULL,
    observacao TEXT NULL,
    valor_total DECIMAL(12,2) NOT NULL DEFAULT 0,
    erro_mensagem TEXT NULL,
    enviado_sap_em TIMESTAMP NULL DEFAULT NULL,
    processado_sap_em TIMESTAMP NULL DEFAULT NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY fk_pedidos_cliente (cliente_id),
    KEY fk_pedidos_tabela (tabela_preco_id),
    KEY idx_pedidos_vendedor (vendedor_id),
    KEY idx_pedidos_status (status),
    KEY idx_pedidos_data_entrega (data_entrega),
    CONSTRAINT fk_pedidos_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id),
    CONSTRAINT fk_pedidos_tabela FOREIGN KEY (tabela_preco_id) REFERENCES tabelas_preco (id),
    CONSTRAINT fk_pedidos_vendedor FOREIGN KEY (vendedor_id) REFERENCES usuarios (id)
  ) ${T}`,

  pedido_itens: `CREATE TABLE IF NOT EXISTS pedido_itens (
    id INT NOT NULL AUTO_INCREMENT,
    pedido_id INT NOT NULL,
    produto_id INT NOT NULL,
    quantidade DECIMAL(12,3) NOT NULL,
    preco_tabela DECIMAL(12,2) NOT NULL,
    preco_unitario DECIMAL(12,2) NOT NULL,
    desconto_pct DECIMAL(5,2) NOT NULL DEFAULT 0,
    desconto_valor DECIMAL(12,2) NOT NULL DEFAULT 0,
    valor_total DECIMAL(12,2) NOT NULL,
    observacao_item VARCHAR(255) NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY fk_pedido_itens_produto (produto_id),
    KEY idx_pedido_itens_pedido (pedido_id),
    CONSTRAINT fk_pedido_itens_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE CASCADE,
    CONSTRAINT fk_pedido_itens_produto FOREIGN KEY (produto_id) REFERENCES produtos (id)
  ) ${T}`,

  integracao_logs: `CREATE TABLE IF NOT EXISTS integracao_logs (
    id INT NOT NULL AUTO_INCREMENT,
    pedido_id INT NULL,
    usuario_id INT NULL,
    direcao ENUM('ENVIO','RETORNO') NOT NULL,
    tipo ENUM('PEDIDO_TXT','RETORNO_SAP') NOT NULL,
    arquivo_nome VARCHAR(180) NULL,
    caminho_arquivo VARCHAR(255) NULL,
    payload_txt MEDIUMTEXT NULL,
    resposta_sap TEXT NULL,
    numero_sap VARCHAR(40) NULL,
    resultado ENUM('AGUARDANDO','SUCESSO','ERRO') NOT NULL DEFAULT 'AGUARDANDO',
    status_anterior VARCHAR(40) NULL,
    status_novo VARCHAR(40) NULL,
    criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY fk_integracao_usuario (usuario_id),
    KEY idx_integracao_pedido (pedido_id),
    KEY idx_integracao_criado_em (criado_em),
    CONSTRAINT fk_integracao_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE SET NULL,
    CONSTRAINT fk_integracao_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE SET NULL
  ) ${T}`,

  contatos: `CREATE TABLE IF NOT EXISTS contatos (
    id INT NOT NULL AUTO_INCREMENT,
    user_id INT NULL,
    cliente_id INT NULL,
    nome VARCHAR(180) NOT NULL,
    cargo VARCHAR(120) NULL,
    email VARCHAR(160) NULL,
    telefone VARCHAR(40) NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ${T}`,

  negocios: `CREATE TABLE IF NOT EXISTS negocios (
    id INT NOT NULL AUTO_INCREMENT,
    user_id INT NULL,
    cliente_id INT NULL,
    titulo VARCHAR(180) NOT NULL,
    valor DECIMAL(12,2) NOT NULL DEFAULT 0,
    estagio VARCHAR(40) NOT NULL DEFAULT 'prospeccao',
    probabilidade INT NOT NULL DEFAULT 20,
    proxima_acao VARCHAR(255) NULL,
    data_fechamento DATE NULL,
    observacoes TEXT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id)
  ) ${T}`,
};

// Colunas acrescentadas à mão na base em uso (não existiam em database/schema.sql).
const COLUNAS_EXTRAS = {
  clientes: [
    ['user_id', 'INT NULL'], ['nome', 'VARCHAR(180) NULL'], ['documento', 'VARCHAR(40) NULL'],
    ['email', 'VARCHAR(160) NULL'], ['status', "VARCHAR(20) NOT NULL DEFAULT 'ativo'"], ['observacoes', 'TEXT NULL'],
    ['created_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
    ['updated_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
    ['inscricao_estadual', 'VARCHAR(60) NULL'], ['inscricao_suframa', 'VARCHAR(10) NULL'],
    ['contribuinte_icms', 'VARCHAR(10) NULL'], ['tipo_tributacao', 'VARCHAR(60) NULL'], ['data_fundacao', 'DATE NULL'],
    ['cep', 'VARCHAR(20) NULL'], ['rua', 'VARCHAR(220) NULL'], ['numero', 'VARCHAR(40) NULL'],
    ['complemento', 'VARCHAR(120) NULL'], ['bairro', 'VARCHAR(120) NULL'], ['capital_interior', 'VARCHAR(30) NULL'],
    ['regime_especial', 'VARCHAR(10) NULL'], ['substituicao_tributaria', 'VARCHAR(10) NULL'],
    ['atividade_cliente', 'VARCHAR(80) NULL'], ['cnae_primario', 'VARCHAR(40) NULL'], ['cnae_secundario', 'VARCHAR(40) NULL'],
    ['contato_nome', 'VARCHAR(180) NULL'], ['email_xml', 'VARCHAR(180) NULL'], ['responsavel_financeiro', 'VARCHAR(180) NULL'],
    ['email_financeiro', 'VARCHAR(180) NULL'], ['condicao_pagamento', 'VARCHAR(80) NULL'], ['observacoes_financeiro', 'TEXT NULL'],
    ['forma_pagamento', 'VARCHAR(80) NULL'], ['linha_credito', 'VARCHAR(80) NULL'], ['telefone_financeiro', 'VARCHAR(40) NULL'],
    ['responsavel_agendamento', 'VARCHAR(180) NULL'], ['email_agendamento', 'VARCHAR(180) NULL'],
    ['telefone_agendamento', 'VARCHAR(40) NULL'], ['tipo_agendamento', 'VARCHAR(80) NULL'], ['paletizado', 'VARCHAR(10) NULL'],
    ['mesmo_endereco_entrega', 'VARCHAR(10) NULL'], ['entrega_cep', 'VARCHAR(20) NULL'], ['entrega_rua', 'VARCHAR(220) NULL'],
    ['entrega_numero', 'VARCHAR(40) NULL'], ['entrega_complemento', 'VARCHAR(120) NULL'], ['entrega_bairro', 'VARCHAR(120) NULL'],
    ['entrega_cidade', 'VARCHAR(120) NULL'], ['entrega_uf', 'CHAR(2) NULL'], ['entrega_capital_interior', 'VARCHAR(30) NULL'],
    ['data_cadastro', 'DATE NULL'], ['vpc', 'DECIMAL(8,2) NULL'], ['referencia_empresa', 'VARCHAR(180) NULL'],
    ['referencia_contato', 'VARCHAR(180) NULL'], ['copiar_destinatarios_email', 'VARCHAR(10) NULL'],
  ],
  produtos: [
    ['user_id', 'INT NULL'], ['sku', 'VARCHAR(80) NULL'], ['nome', 'VARCHAR(180) NULL'],
    ['preco', 'DECIMAL(12,2) NOT NULL DEFAULT 0'], ['estoque', 'INT NOT NULL DEFAULT 0'],
    ['created_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
    ['updated_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
  ],
  pedidos: [
    ['user_id', 'INT NULL'], ['total', 'DECIMAL(12,2) NOT NULL DEFAULT 0'], ['observacoes', 'TEXT NULL'],
    ['created_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP'],
    ['updated_at', 'TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP'],
    ['data_pedido', 'VARCHAR(40) NULL'], ['data_faturamento', 'DATE NULL'], ['vendedor', 'VARCHAR(160) NULL'],
    ['tipo_pedido', 'VARCHAR(80) NULL'], ['tipo_frete', 'VARCHAR(20) NULL'], ['tabela_preco', 'VARCHAR(120) NULL'],
    ['pedido_orcamento', 'TINYINT(1) NOT NULL DEFAULT 0'],
  ],
};

export async function up(db) {
  // Bases criadas por backend/schema.mysql.sql têm outra estrutura (clientes sem codigo_sap,
  // pedidos sem numero_interno). Converter exige decisão de negócio; não fazemos às cegas.
  if (await db.tableExists('clientes') && !(await db.columnExists('clientes', 'codigo_sap'))) {
    throw new Error(
      'Base criada a partir de backend/schema.mysql.sql detectada (clientes sem codigo_sap). ' +
      'A conversão automática não é suportada: veja database/README.md, seção "Bases antigas".',
    );
  }

  for (const ddl of Object.values(TABELAS)) await db.query(ddl);

  for (const [tabela, colunas] of Object.entries(COLUNAS_EXTRAS)) {
    for (const [coluna, definicao] of colunas) await db.ensureColumn(tabela, coluna, definicao);
  }

  // Na base em uso a unicidade do número do pedido é por cliente.
  if (await db.indexExists('pedidos', 'numero_interno')) {
    await db.query('ALTER TABLE pedidos DROP INDEX numero_interno');
  }
  if (!(await db.indexExists('pedidos', 'uk_pedidos_cliente_numero'))) {
    await db.query('ALTER TABLE pedidos ADD UNIQUE KEY uk_pedidos_cliente_numero (cliente_id, numero_interno)');
  }
}
