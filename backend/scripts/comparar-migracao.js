// Compara um banco antes e depois da migração (contagens, totais, vínculos e amostras de pedidos).
// Uso: npm run db:comparar -- <banco_original> <banco_migrado>
import mysql from 'mysql2/promise';
import { DB_CONFIG } from '../src/config.js';

const [origem, migrado] = process.argv.slice(2);
if (!origem || !migrado) {
  console.error('Uso: npm run db:comparar -- <banco_original> <banco_migrado>');
  process.exit(1);
}
const conn = await mysql.createConnection({ ...DB_CONFIG, database: undefined, decimalNumbers: true, dateStrings: true });
const q = async (sql) => (await conn.query(sql))[0];
const temTabela = async (db, t) => (await q(`SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA='${db}' AND TABLE_NAME='${t}'`)).length > 0;

async function resumo(db) {
  const itensAntigos = await temTabela(db, 'itens_pedido')
    ? `UNION ALL SELECT pedido_id, produto_id, quantidade, COALESCE(preco_unitario, preco) AS preco_unitario, subtotal AS valor_total FROM \`${db}\`.itens_pedido` : '';
  return {
    usuarios: (await q(`SELECT COUNT(*) n FROM \`${db}\`.usuarios`))[0].n,
    clientes: (await q(`SELECT COUNT(*) n FROM \`${db}\`.clientes`))[0].n,
    produtos: (await q(`SELECT COUNT(*) n FROM \`${db}\`.produtos`))[0].n,
    tabela_preco_itens: (await q(`SELECT COUNT(*) n FROM \`${db}\`.tabela_preco_itens`))[0].n,
    pedidos: (await q(`SELECT COUNT(*) n FROM \`${db}\`.pedidos`))[0].n,
    integracao_logs: (await q(`SELECT COUNT(*) n FROM \`${db}\`.integracao_logs`))[0].n,
    soma_pedidos: (await q(`SELECT ROUND(SUM(valor_total),2) s FROM \`${db}\`.pedidos`))[0].s,
    itens: await q(`SELECT pedido_id, produto_id, ROUND(quantidade,3) quantidade, preco_unitario, valor_total FROM (
        SELECT pedido_id, produto_id, quantidade, preco_unitario, valor_total FROM \`${db}\`.pedido_itens ${itensAntigos}) x
        ORDER BY pedido_id, produto_id, quantidade`),
    pedidos_detalhe: await q(`SELECT id, numero_interno, cliente_id, vendedor_id, tabela_preco_id, status, valor_total, numero_sap FROM \`${db}\`.pedidos ORDER BY id`),
    clientes_vinculos: await q(`SELECT id, codigo_sap, vendedor_id, tabela_preco_id FROM \`${db}\`.clientes ORDER BY id`),
  };
}

const a = await resumo(origem);
const b = await resumo(migrado);
let divergencias = 0;
for (const chave of Object.keys(a)) {
  const igual = JSON.stringify(a[chave]) === JSON.stringify(b[chave]);
  if (!igual) divergencias += 1;
  const valor = Array.isArray(a[chave]) ? `${a[chave].length} linha(s)` : a[chave];
  console.log(`${igual ? 'OK ' : 'DIF'}  ${chave.padEnd(20)} ${valor}${igual ? '' : `  ->  ${Array.isArray(b[chave]) ? `${b[chave].length} linha(s)` : b[chave]}`}`);
}
const orfaos = await q(`SELECT COUNT(*) n FROM \`${migrado}\`.pedido_itens pi LEFT JOIN \`${migrado}\`.pedidos p ON p.id = pi.pedido_id WHERE p.id IS NULL`);
console.log(`${orfaos[0].n === 0 ? 'OK ' : 'DIF'}  itens órfãos          ${orfaos[0].n}`);
const somaItens = await q(`SELECT p.id, p.valor_total, ROUND(SUM(pi.valor_total),2) soma FROM \`${migrado}\`.pedidos p
  LEFT JOIN \`${migrado}\`.pedido_itens pi ON pi.pedido_id = p.id GROUP BY p.id HAVING soma IS NULL OR soma <> p.valor_total`);
console.log(`${somaItens.length === 0 ? 'OK ' : 'DIF'}  total = soma dos itens ${somaItens.length ? JSON.stringify(somaItens) : 'em todos os pedidos'}`);
const senhas = await q(`SELECT COUNT(*) n FROM \`${migrado}\`.usuarios WHERE senha_hash NOT LIKE 'scrypt$%'`);
console.log(`${senhas[0].n === 0 ? 'OK ' : 'DIF'}  senhas sem hash        ${senhas[0].n}`);
await conn.end();
if (divergencias || orfaos[0].n || somaItens.length || senhas[0].n) process.exitCode = 1;
