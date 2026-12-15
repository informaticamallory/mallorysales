// IBS separado em Estadual (IBS_UF) e Municipal (IBS_MUN): cadastros e vigências independentes. No cálculo, o IBS é
// a soma dos dois. O valor antigo 'IBS' continua aceito no banco só para não perder registros já gravados.
export const descricao = 'Aliquotas: IBS Estadual (IBS_UF) e IBS Municipal (IBS_MUN)';

export async function up(db) {
  const [[col]] = await db.query(
    "SELECT COLUMN_TYPE AS tipo FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'aliquotas_cbs_ibs' AND COLUMN_NAME = 'tributo'");
  if (col && !String(col.tipo).includes('IBS_MUN')) {
    await db.query("ALTER TABLE aliquotas_cbs_ibs MODIFY tributo ENUM('CBS','IBS','IBS_UF','IBS_MUN') NOT NULL");
    db.log?.("  ~ aliquotas_cbs_ibs.tributo: + IBS_UF, IBS_MUN");
  }
}
