// 006 — Fase 3: roteiro de visitas e registro do atendimento em campo.
//
// Só acrescenta colunas e índices; não altera nem apaga dados existentes.
//   - Uma visita é um retorno da agenda com canal VISITA (a agenda e o roteiro mostram o mesmo registro).
//     retornos.ordem_roteiro guarda a ordem manual das paradas do dia (NULL = fim da lista).
//   - retornos.chave_idempotencia e interacoes.chave_idempotencia: o mesmo envio repetido
//     (clique duplo, nova tentativa depois de falha de rede) devolve o registro já gravado.

export const descricao = 'Fase 3: roteiro de visitas (ordem das paradas) e idempotencia de retornos e interacoes';

export async function up(db) {
  await db.ensureColumn('retornos', 'ordem_roteiro', 'INT NULL AFTER hora');
  await db.ensureColumn('retornos', 'chave_idempotencia', 'VARCHAR(64) NULL');
  if (!(await db.indexExists('retornos', 'uk_retornos_chave_idempotencia'))) {
    await db.query('ALTER TABLE retornos ADD UNIQUE KEY uk_retornos_chave_idempotencia (chave_idempotencia)');
  }
  if (!(await db.indexExists('retornos', 'idx_retornos_roteiro'))) {
    await db.query('ALTER TABLE retornos ADD KEY idx_retornos_roteiro (responsavel_id, data, canal)');
  }
  await db.ensureColumn('interacoes', 'chave_idempotencia', 'VARCHAR(64) NULL');
  if (!(await db.indexExists('interacoes', 'uk_interacoes_chave_idempotencia'))) {
    await db.query('ALTER TABLE interacoes ADD UNIQUE KEY uk_interacoes_chave_idempotencia (chave_idempotencia)');
  }
}
