// 008 — Etapa 2: grupos de clientes, polos, situação do cadastro de novo cliente e notificações por e-mail.
//
// Só cria tabelas e acrescenta colunas; não altera nem apaga dados existentes.
//   - grupos_clientes: grupo econômico/cliente que reúne polos. Cada cadastro de cliente atual é um polo
//     (filial/unidade, com CNPJ e pedidos próprios); clientes.grupo_id liga o polo ao grupo (NULL = sem grupo).
//   - clientes.cadastro_*: situação do cadastro de cliente novo (EM_ANALISE, PENDENCIA, CONCLUIDO). Clientes que já
//     existiam ficam com NULL (não passaram pelo fluxo). clientes.chave_cadastro evita duplicar o mesmo envio.
//   - notificacao_destinatarios: e-mails da Administração de Vendas e do Financeiro, mantidos pelo Admin.
//   - notificacoes: um aviso por evento (UNIQUE tipo + entidade): o mesmo cliente nunca gera dois avisos.
//   - notificacao_envios: resultado por grupo de destinatários, com tentativas e próxima tentativa.
//   - notificacao_tentativas: registro de cada tentativa de envio (sucesso ou erro).

export const descricao = 'Etapa 2: grupos de clientes e polos, situacao do cadastro de cliente novo, notificacoes por e-mail';

const TABELA = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export async function up(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS grupos_clientes (
      id INT NOT NULL AUTO_INCREMENT,
      nome VARCHAR(160) NOT NULL,
      observacao VARCHAR(500) NULL,
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      criado_por INT NULL,
      atualizado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_grupos_clientes_nome (nome)
    ) ${TABELA}`);

  await db.ensureColumn('clientes', 'grupo_id', 'INT NULL');
  if (!(await db.indexExists('clientes', 'fk_clientes_grupo'))) {
    await db.query('ALTER TABLE clientes ADD CONSTRAINT fk_clientes_grupo FOREIGN KEY (grupo_id) REFERENCES grupos_clientes (id)');
  }
  await db.ensureColumn('clientes', 'cadastro_situacao', 'VARCHAR(20) NULL');
  await db.ensureColumn('clientes', 'cadastro_observacao', 'VARCHAR(500) NULL');
  await db.ensureColumn('clientes', 'cadastro_situacao_em', 'DATETIME NULL');
  await db.ensureColumn('clientes', 'cadastro_situacao_por', 'INT NULL');
  await db.ensureColumn('clientes', 'chave_cadastro', 'VARCHAR(64) NULL');
  if (!(await db.indexExists('clientes', 'uk_clientes_chave_cadastro'))) {
    await db.query('ALTER TABLE clientes ADD UNIQUE KEY uk_clientes_chave_cadastro (chave_cadastro)');
  }
  if (!(await db.indexExists('clientes', 'idx_clientes_cadastro_situacao'))) {
    await db.query('ALTER TABLE clientes ADD KEY idx_clientes_cadastro_situacao (cadastro_situacao)');
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS notificacao_destinatarios (
      id INT NOT NULL AUTO_INCREMENT,
      grupo ENUM('ADM_VENDAS','FINANCEIRO') NOT NULL,
      email VARCHAR(180) NOT NULL,
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      criado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_notificacao_destinatario (grupo, email)
    ) ${TABELA}`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS notificacoes (
      id INT NOT NULL AUTO_INCREMENT,
      tipo VARCHAR(40) NOT NULL,
      entidade_id INT NOT NULL,
      criado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_notificacao_evento (tipo, entidade_id)
    ) ${TABELA}`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS notificacao_envios (
      id INT NOT NULL AUTO_INCREMENT,
      notificacao_id INT NOT NULL,
      grupo ENUM('ADM_VENDAS','FINANCEIRO') NOT NULL,
      situacao ENUM('PENDENTE','ENVIANDO','ENVIADO','FALHA') NOT NULL DEFAULT 'PENDENTE',
      tentativas INT NOT NULL DEFAULT 0,
      proxima_tentativa_em DATETIME NULL,
      em_envio_ate DATETIME NULL,
      destinatarios VARCHAR(2000) NULL,
      assunto VARCHAR(255) NULL,
      ultimo_erro VARCHAR(500) NULL,
      smtp_resposta VARCHAR(255) NULL,
      enviado_em DATETIME NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_notificacao_envio_grupo (notificacao_id, grupo),
      KEY idx_notificacao_envios_fila (situacao, proxima_tentativa_em),
      CONSTRAINT fk_notificacao_envios_notificacao FOREIGN KEY (notificacao_id) REFERENCES notificacoes (id)
    ) ${TABELA}`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS notificacao_tentativas (
      id INT NOT NULL AUTO_INCREMENT,
      envio_id INT NOT NULL,
      resultado ENUM('ENVIADO','ERRO_TEMPORARIO','ERRO_PERMANENTE','SEM_DESTINATARIO') NOT NULL,
      destinatarios VARCHAR(2000) NULL,
      detalhe VARCHAR(500) NULL,
      usuario_id INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_notificacao_tentativas_envio (envio_id),
      CONSTRAINT fk_notificacao_tentativas_envio FOREIGN KEY (envio_id) REFERENCES notificacao_envios (id)
    ) ${TABELA}`);
}
