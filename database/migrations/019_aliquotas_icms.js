// 019 — Alíquotas de ICMS por UF de origem e UF de destino, com vigência (como no SAP: emissor × receptor × válido desde).
//
// Só cria a tabela; não altera nem apaga dados. O cadastro é feito no Admin (aba ICMS), com as mesmas regras do IPI e
// do CBS/IBS: períodos da mesma origem/destino não se sobrepõem, vigência que já começou só é encerrada.
// Por enquanto o pedido continua com ICMS 12% fixo; o uso da tabela no pedido entra depois.

export const descricao = 'Aliquotas de ICMS por UF de origem e destino, com vigencia';

export async function up(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS aliquotas_icms (
      id INT NOT NULL AUTO_INCREMENT,
      uf_origem CHAR(2) NOT NULL,
      uf_destino CHAR(2) NOT NULL,
      aliquota DECIMAL(7,4) NOT NULL,
      vigencia_inicio DATE NOT NULL,
      vigencia_fim DATE NULL,
      observacao VARCHAR(255) NULL,
      criado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_por INT NULL,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_icms_rota_inicio (uf_origem, uf_destino, vigencia_inicio)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}
