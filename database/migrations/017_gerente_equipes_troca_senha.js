// 017 — Gerente com vários códigos vira um usuário só, com "equipes" (um código SAP cada), e troca de senha obrigatória.
//
// Só cria tabela/colunas; não apaga nem altera dados existentes.
//   - gerente_equipes: cada código de gerente da planilha (ex.: BH2 Nordeste 1, BG6 Norte 1) ligado a um usuário Gerente.
//   - usuarios.equipe_sap: código da equipe do representante (o gerente da linha de cima na planilha).
//   - usuarios.trocar_senha: 1 = senha provisória; o usuário precisa trocá-la antes de usar o sistema.

export const descricao = 'Equipes do gerente (varios codigos) e troca de senha obrigatoria';

const TABELA = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export async function up(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS gerente_equipes (
      id INT NOT NULL AUTO_INCREMENT,
      gerente_id INT NOT NULL,
      codigo_sap VARCHAR(30) NOT NULL,
      nome VARCHAR(120) NULL,
      regiao VARCHAR(120) NULL,
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_gerente_equipes_codigo (codigo_sap),
      KEY idx_gerente_equipes_gerente (gerente_id)
    ) ${TABELA}`);
  await db.ensureColumn('usuarios', 'equipe_sap', 'VARCHAR(30) NULL');
  await db.ensureColumn('usuarios', 'trocar_senha', 'TINYINT(1) NOT NULL DEFAULT 0');
  db.log?.('  ~ gerente_equipes; usuarios.equipe_sap e usuarios.trocar_senha');
}
