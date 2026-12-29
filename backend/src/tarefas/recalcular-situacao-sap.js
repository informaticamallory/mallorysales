// Refaz a situação SAP e o progresso (% em separação, entregue e faturado) dos pedidos a partir dos
// retornos do SAP já gravados (sap_eventos). Não apaga nada nem lê arquivos: só atualiza no pedido
// situacao_sap, valores e percentuais — o mesmo que acontece a cada novo retorno do SAP.
// Para os pedidos que já estavam no SAP antes da migração 026 (colunas de % vazias).
// Fica em src/ para ir na imagem de produção (o Dockerfile só copia backend/src).
// Uso: npm run sap:recalcular            → só mostra o que mudaria (não grava)
//      npm run sap:recalcular -- --aplicar → grava
import { closePool, getPool } from '../db/pool.js';
import { carregarAcompanhamento, valoresDoResumo } from '../services/sapAcompanhamento.js';

const aplicar = process.argv.includes('--aplicar');
const pool = getPool();
const n = (x) => (x == null ? null : Number(x));
const fmt = (x) => (x == null ? '—' : `${n(x)}%`);
try {
  const [[{ banco }]] = await pool.query('SELECT DATABASE() AS banco');
  console.log(`Banco: ${banco} — ${aplicar ? 'GRAVANDO' : 'só prévia (use -- --aplicar para gravar)'}`);
  const [pedidos] = await pool.query(
    `SELECT p.id, p.numero_interno, p.situacao_sap, p.pct_separacao_sap, p.pct_entregue_sap, p.pct_faturado_sap
       FROM pedidos p WHERE EXISTS (SELECT 1 FROM sap_eventos e WHERE e.pedido_id = p.id) ORDER BY p.id`);
  let mudam = 0;
  for (const p of pedidos) {
    const a = await carregarAcompanhamento(pool, p.id);
    if (!a) continue;
    const v = valoresDoResumo(a);
    const igual = p.situacao_sap === v.situacao_sap && n(p.pct_separacao_sap) === v.pct_separacao_sap
      && n(p.pct_entregue_sap) === v.pct_entregue_sap && n(p.pct_faturado_sap) === v.pct_faturado_sap;
    if (igual) continue;
    mudam += 1;
    console.log(`#${p.numero_interno ?? p.id}: ${p.situacao_sap ?? '—'} → ${v.situacao_sap} | entregue ${fmt(p.pct_entregue_sap)} → ${fmt(v.pct_entregue_sap)} | faturado ${fmt(p.pct_faturado_sap)} → ${fmt(v.pct_faturado_sap)} | em separação ${fmt(p.pct_separacao_sap)} → ${fmt(v.pct_separacao_sap)}`);
    if (aplicar) {
      await pool.query(
        `UPDATE pedidos SET situacao_sap = ?, valor_liquido_sap = ?, valor_faturado_sap = ?,
           pct_separacao_sap = ?, pct_entregue_sap = ?, pct_faturado_sap = ? WHERE id = ?`,
        [v.situacao_sap, v.valor_liquido_sap, v.valor_faturado_sap, v.pct_separacao_sap, v.pct_entregue_sap, v.pct_faturado_sap, p.id]);
    }
  }
  console.log(`${pedidos.length} pedido(s) com retorno do SAP; ${mudam} ${aplicar ? 'atualizado(s)' : 'mudariam'}.`);
} catch (error) {
  console.error(`Falha ao recalcular: ${error.message}`);
  process.exitCode = 1;
} finally {
  await closePool?.();
}
