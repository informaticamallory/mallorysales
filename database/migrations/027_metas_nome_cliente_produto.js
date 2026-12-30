// 027 — Metas: tipo CLIENTE_PRODUTO (cliente + produto) e nome da meta (opcional, para metas pontuais como
// "Meta anual" ou "Black Friday"), aprovados em 2026-12-30.
//
// Não apaga nem altera dados: metas existentes ficam sem nome e com o mesmo tipo.
//   - tipo ganha 'CLIENTE_PRODUTO' (cliente_id + produto_id; vendedor_id NULL, como a meta de cliente).
//   - nome VARCHAR(80) NULL.
//   - chave_ativa (coluna gerada do índice único) passa a incluir o nome: metas ativas do mesmo alvo e mesmo
//     período coexistem se tiverem nomes diferentes; iguais (mesmo nome, sem diferença de maiúsculas) seguem barradas.

export const descricao = 'Metas: tipo cliente/produto e nome da meta';

const CHAVE = `IF(ativo = 1, CONCAT_WS('|', tipo, IFNULL(cliente_id, 0), IFNULL(produto_id, 0), IFNULL(vendedor_id, 0), data_inicio, data_fim, LOWER(IFNULL(nome, ''))), NULL)`;

export async function up(db) {
  await db.query("ALTER TABLE metas MODIFY tipo ENUM('CLIENTE','PRODUTO','CLIENTE_PRODUTO') NOT NULL");
  await db.ensureColumn('metas', 'nome', 'VARCHAR(80) NULL AFTER tipo');

  const [[col]] = await db.query(
    "SELECT GENERATION_EXPRESSION AS expr FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'metas' AND COLUMN_NAME = 'chave_ativa'");
  if (col && /nome/i.test(col.expr ?? '')) return;
  if (await db.indexExists('metas', 'uk_metas_chave_ativa')) await db.query('ALTER TABLE metas DROP INDEX uk_metas_chave_ativa');
  if (col) await db.query('ALTER TABLE metas DROP COLUMN chave_ativa');
  await db.query(`ALTER TABLE metas ADD COLUMN chave_ativa VARCHAR(255) GENERATED ALWAYS AS (${CHAVE}) STORED AFTER ativo`);
  await db.query('ALTER TABLE metas ADD UNIQUE KEY uk_metas_chave_ativa (chave_ativa)');
  db.log('  ~ metas.chave_ativa inclui o nome da meta');
}
