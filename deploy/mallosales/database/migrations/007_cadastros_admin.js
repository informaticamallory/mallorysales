// 007 — Etapa 1: cadastros exclusivos do Admin.
//
// Só cria tabelas e acrescenta colunas; não altera nem apaga dados existentes.
//   - usuarios.referencia_landix: referência do representante no LANDIX (opcional, única quando informada).
//   - ncm: cadastro de NCM (8 dígitos). produtos.ncm_codigo liga o produto ao NCM.
//   - ncm_ipi_vigencias: alíquota de IPI por NCM com início e fim de vigência (histórico preservado).
//   - aliquotas_cbs_ibs: alíquotas de CBS e IBS com vigência; ncm_codigo NULL = vale para todos os produtos.
//   - cadastro_eventos: trilha de alterações dos cadastros administrativos (quem, quando, antes/depois).

export const descricao = 'Etapa 1: referencia LANDIX, NCM, IPI e CBS/IBS por vigencia, trilha dos cadastros do Admin';

export async function up(db) {
  await db.ensureColumn('usuarios', 'referencia_landix', 'VARCHAR(40) NULL AFTER codigo_representante_sap');
  if (!(await db.indexExists('usuarios', 'uk_usuarios_referencia_landix'))) {
    await db.query('ALTER TABLE usuarios ADD UNIQUE KEY uk_usuarios_referencia_landix (referencia_landix)');
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS ncm (
      codigo CHAR(8) NOT NULL,
      descricao VARCHAR(255) NOT NULL,
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (codigo)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await db.ensureColumn('produtos', 'ncm_codigo', 'CHAR(8) NULL');
  if (!(await db.indexExists('produtos', 'fk_produtos_ncm'))) {
    await db.query('ALTER TABLE produtos ADD CONSTRAINT fk_produtos_ncm FOREIGN KEY (ncm_codigo) REFERENCES ncm (codigo)');
  }

  await db.query(`
    CREATE TABLE IF NOT EXISTS ncm_ipi_vigencias (
      id INT NOT NULL AUTO_INCREMENT,
      ncm_codigo CHAR(8) NOT NULL,
      aliquota DECIMAL(7,4) NOT NULL,
      vigencia_inicio DATE NOT NULL,
      vigencia_fim DATE NULL,
      observacao VARCHAR(255) NULL,
      criado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_por INT NULL,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_ipi_ncm_inicio (ncm_codigo, vigencia_inicio),
      CONSTRAINT fk_ipi_ncm FOREIGN KEY (ncm_codigo) REFERENCES ncm (codigo)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS aliquotas_cbs_ibs (
      id INT NOT NULL AUTO_INCREMENT,
      tributo ENUM('CBS','IBS') NOT NULL,
      ncm_codigo CHAR(8) NULL,
      aliquota DECIMAL(7,4) NOT NULL,
      vigencia_inicio DATE NOT NULL,
      vigencia_fim DATE NULL,
      observacao VARCHAR(255) NULL,
      criado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_por INT NULL,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_cbs_ibs_chave (tributo, ncm_codigo, vigencia_inicio),
      CONSTRAINT fk_cbs_ibs_ncm FOREIGN KEY (ncm_codigo) REFERENCES ncm (codigo)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS cadastro_eventos (
      id INT NOT NULL AUTO_INCREMENT,
      entidade VARCHAR(40) NOT NULL,
      entidade_id VARCHAR(40) NOT NULL,
      acao VARCHAR(30) NOT NULL,
      antes JSON NULL,
      depois JSON NULL,
      usuario_id INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_cadastro_eventos_entidade (entidade, entidade_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}
