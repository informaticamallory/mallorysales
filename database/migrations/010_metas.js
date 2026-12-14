// 010 — Etapa 5: metas comerciais.
//
// Só cria tabelas; não altera nem apaga dados existentes.
//   - metas: meta de CLIENTE (polo: cliente_id obrigatório, produto_id e vendedor_id NULL) ou de PRODUTO
//     (produto_id + vendedor_id obrigatórios: a meta é do representante e conta as vendas da carteira dele).
//     Objetivos: quantidade, valor (R$, líquido de desconto, sem impostos) e margem (%; o realizado de margem fica
//     indisponível enquanto não houver custo de produto). Pelo menos um objetivo > 0 e data_fim >= data_inicio
//     (conferidos no serviço). "Desativar" = ativo 0 (a meta não é apagada).
//     chave_ativa (coluna gerada) + índice único impedem duas metas ATIVAS idênticas (mesmo tipo, alvo, representante
//     e período), inclusive com dois envios simultâneos.
//   - meta_eventos: trilha de criação, alteração e desativação (quem, quando, antes/depois).

export const descricao = 'Etapa 5: metas por cliente (polo) e por produto/representante, com trilha de alteracoes';

const TABELA = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

export async function up(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS metas (
      id INT NOT NULL AUTO_INCREMENT,
      tipo ENUM('CLIENTE','PRODUTO') NOT NULL,
      cliente_id INT NULL,
      produto_id INT NULL,
      vendedor_id INT NULL,
      data_inicio DATE NOT NULL,
      data_fim DATE NOT NULL,
      meta_quantidade DECIMAL(14,3) NULL,
      meta_valor DECIMAL(14,2) NULL,
      meta_margem_pct DECIMAL(6,2) NULL,
      observacao VARCHAR(500) NULL,
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      chave_ativa VARCHAR(120) GENERATED ALWAYS AS (
        IF(ativo = 1, CONCAT_WS('|', tipo, IFNULL(cliente_id, 0), IFNULL(produto_id, 0), IFNULL(vendedor_id, 0), data_inicio, data_fim), NULL)
      ) STORED,
      criado_por INT NULL,
      atualizado_por INT NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_metas_chave_ativa (chave_ativa),
      KEY idx_metas_periodo (data_inicio, data_fim),
      KEY idx_metas_cliente (cliente_id),
      KEY idx_metas_produto (produto_id),
      KEY idx_metas_vendedor (vendedor_id),
      CONSTRAINT fk_metas_cliente FOREIGN KEY (cliente_id) REFERENCES clientes (id),
      CONSTRAINT fk_metas_produto FOREIGN KEY (produto_id) REFERENCES produtos (id),
      CONSTRAINT fk_metas_vendedor FOREIGN KEY (vendedor_id) REFERENCES usuarios (id)
    ) ${TABELA}`);

  await db.query(`
    CREATE TABLE IF NOT EXISTS meta_eventos (
      id INT NOT NULL AUTO_INCREMENT,
      meta_id INT NOT NULL,
      usuario_id INT NULL,
      acao VARCHAR(20) NOT NULL,
      antes JSON NULL,
      depois JSON NULL,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      KEY idx_meta_eventos_meta (meta_id),
      CONSTRAINT fk_meta_eventos_meta FOREIGN KEY (meta_id) REFERENCES metas (id)
    ) ${TABELA}`);
}
