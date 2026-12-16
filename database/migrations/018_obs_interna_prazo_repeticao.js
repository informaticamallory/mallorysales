// 018 — Pedido: observação interna, prazo médio das condições de pagamento, desconto com vigência e validade do
// repetir pedido.
//
// Só acrescenta; não apaga dados.
//   - pedidos.observacao_interna: fica só no CRM (não sai no PDF, no e-mail nem no SAP). O campo "observacao" que já
//     existia passa a ser "Observações para NF-e" (continua saindo no PDF).
//   - condicoes_pagamento.prazo_medio_dias: preenchido pela média dos números da descrição (30/60/90 → 60; sem número
//     → 0, ex.: À VISTA). O Admin pode corrigir.
//   - tabela_preco_itens.desconto_inicio / desconto_fim: vigência do desconto máximo do produto na tabela. Fora das
//     datas o desconto máximo vale 0%. Sem datas, vale sempre (os descontos já cadastrados continuam como estão).
//   - configuracoes: parâmetros simples (chave → valor). repetir_validade_dias = até quantos dias um pedido pode ser
//     repetido (preço, desconto e condição de pagamento).
//   - regras_comerciais: DESCONTO_FORA_VIGENCIA com efeito APROVACAO (decisão do dono do produto): desconto dado sem
//     desconto vigente para o produto naquele dia vai para aprovação do gerente, em qualquer pedido.

export const descricao = 'Observacao interna, prazo medio da condicao, desconto com vigencia e validade do repetir pedido';

const TABELA = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';

// Mesmo cálculo de backend/src/services/condicaoService.js (migração não importa código do backend).
function prazoMedio(descricao) {
  const numeros = String(descricao ?? '').match(/\d+/g)?.map(Number).filter((n) => n <= 720) ?? [];
  return numeros.length ? Math.round(numeros.reduce((s, n) => s + n, 0) / numeros.length) : 0;
}

export async function up(db) {
  await db.ensureColumn('pedidos', 'observacao_interna', 'TEXT NULL');
  await db.ensureColumn('condicoes_pagamento', 'prazo_medio_dias', 'INT NULL');
  const [condicoes] = await db.query('SELECT id, descricao FROM condicoes_pagamento WHERE prazo_medio_dias IS NULL');
  for (const c of condicoes) await db.query('UPDATE condicoes_pagamento SET prazo_medio_dias = ? WHERE id = ?', [prazoMedio(c.descricao), c.id]);
  await db.ensureColumn('tabela_preco_itens', 'desconto_inicio', 'DATE NULL AFTER desconto_max_pct');
  await db.ensureColumn('tabela_preco_itens', 'desconto_fim', 'DATE NULL AFTER desconto_inicio');

  await db.query(`
    CREATE TABLE IF NOT EXISTS configuracoes (
      chave VARCHAR(60) NOT NULL,
      valor VARCHAR(255) NOT NULL,
      atualizado_por INT NULL,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (chave)
    ) ${TABELA}`);
  await db.query("INSERT IGNORE INTO configuracoes (chave, valor) VALUES ('repetir_validade_dias', '60')");

  await db.query(
    `INSERT IGNORE INTO regras_comerciais (codigo, descricao, efeito, responsavel, validade_horas, ordem)
     VALUES ('DESCONTO_FORA_VIGENCIA', 'Desconto fora da vigência', 'APROVACAO', 'COMERCIAL', NULL, 35)`);
  db.log?.(`  ~ pedidos.observacao_interna; condicoes_pagamento.prazo_medio_dias (${condicoes.length} preenchida(s)); vigência do desconto; configuracoes; regra DESCONTO_FORA_VIGENCIA`);
}
