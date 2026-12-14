// 009 — Etapa 3: operação de pedidos.
//
//   - regras_comerciais: decisão do dono do produto (Etapa 3) — nenhum pedido para em aprovação. Cada representante
//     terá a própria tabela de preços com os descontos, e estoque, crédito e títulos são conferidos pelo Comercial.
//     As regras que estavam em APROVACAO passam a AVISO (aparecem na tela e ficam gravadas no pedido); o Admin
//     pode mudar o efeito de novo pela rota /api/regras-comerciais. Nova coluna "responsavel" diz quem confere o aviso.
//     Regras já alteradas pelo Admin para BLOQUEIO ou AVISO não são tocadas.
//   - pedido_emails: cada envio do orçamento/pedido por e-mail (destinatários, assunto, PDF anexado, resultado).
//     chave_idempotencia única: repetir o mesmo envio não manda o e-mail de novo.

export const descricao = 'Etapa 3: regras comerciais como aviso (sem aprovacao) e envio do documento por e-mail';

const TABELA = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export async function up(db) {
  await db.ensureColumn('regras_comerciais', 'responsavel',
    "VARCHAR(20) NOT NULL DEFAULT 'REPRESENTANTE' AFTER efeito");
  await db.query(`UPDATE regras_comerciais SET responsavel = 'COMERCIAL'
    WHERE codigo IN ('ESTOQUE_INSUFICIENTE','ESTOQUE_INDISPONIVEL','CREDITO_EXCEDIDO','CREDITO_INDISPONIVEL','TITULOS_VENCIDOS','TITULOS_INDISPONIVEL')`);
  await db.query("UPDATE regras_comerciais SET efeito = 'AVISO' WHERE efeito = 'APROVACAO'");

  await db.query(`
    CREATE TABLE IF NOT EXISTS pedido_emails (
      id INT NOT NULL AUTO_INCREMENT,
      pedido_id INT NOT NULL,
      versao INT NULL,
      tipo_documento VARCHAR(20) NOT NULL,
      status_documento VARCHAR(40) NULL,
      destinatarios VARCHAR(2000) NOT NULL,
      assunto VARCHAR(300) NOT NULL,
      mensagem TEXT NULL,
      arquivo_nome VARCHAR(200) NULL,
      arquivo_sha256 CHAR(64) NULL,
      arquivo_bytes INT NULL,
      situacao ENUM('ENVIANDO','ENVIADO','FALHA') NOT NULL DEFAULT 'ENVIANDO',
      erro VARCHAR(1000) NULL,
      smtp_resposta VARCHAR(500) NULL,
      chave_idempotencia VARCHAR(64) NULL,
      usuario_id INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      concluido_em TIMESTAMP NULL,
      PRIMARY KEY (id),
      UNIQUE KEY uk_pedido_emails_chave (chave_idempotencia),
      KEY idx_pedido_emails_pedido (pedido_id),
      CONSTRAINT fk_pedido_emails_pedido FOREIGN KEY (pedido_id) REFERENCES pedidos (id) ON DELETE CASCADE
    ) ${TABELA}`);
}
