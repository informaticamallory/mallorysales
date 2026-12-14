// Etapa 5: a coluna CONTATO da planilha de representantes pode trazer vários telefones na mesma célula.
//   - usuarios.telefone: VARCHAR(60) -> VARCHAR(255).
export const descricao = 'Telefone do usuario com ate 255 caracteres (varios contatos na planilha)';

export async function up(db) {
  const [[col]] = await db.query(
    "SELECT CHARACTER_MAXIMUM_LENGTH AS tam FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'usuarios' AND COLUMN_NAME = 'telefone'");
  if (col && Number(col.tam) < 255) {
    await db.query('ALTER TABLE usuarios MODIFY telefone VARCHAR(255) NULL');
    db.log?.('  ~ usuarios.telefone VARCHAR(255)');
  }
}
