// Copia estrutura (com chaves estrangeiras) e dados de um banco para outro no mesmo servidor.
// Uso: npm run db:clonar -- <origem> <destino> [--substituir]
// Ex.:  npm run db:clonar -- db_crm db_crm_homolog
// Serve para validar a migração numa cópia antes de aplicá-la na base real.
import mysql from 'mysql2/promise';
import { DB_CONFIG } from '../src/config.js';

export async function clonarBanco(origem, destino, { substituir = false, config = DB_CONFIG } = {}) {
  if (!/^[A-Za-z0-9_]+$/.test(origem) || !/^[A-Za-z0-9_]+$/.test(destino)) throw new Error('Nome de banco inválido.');
  if (origem === destino) throw new Error('Origem e destino não podem ser o mesmo banco.');

  const conn = await mysql.createConnection({ ...config, database: undefined, multipleStatements: false });
  try {
    const [[existe]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.SCHEMATA WHERE SCHEMA_NAME = ?', [destino]);
    if (existe.n > 0) {
      if (!substituir) throw new Error(`O banco ${destino} já existe. Use --substituir para recriá-lo.`);
      await conn.query(`DROP DATABASE \`${destino}\``);
    }
    await conn.query(`CREATE DATABASE \`${destino}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await conn.query('SET FOREIGN_KEY_CHECKS = 0');
    const [tabelas] = await conn.query(
      "SELECT TABLE_NAME AS nome FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_TYPE = 'BASE TABLE'",
      [origem],
    );
    for (const { nome } of tabelas) {
      const [[criacao]] = await conn.query(`SHOW CREATE TABLE \`${origem}\`.\`${nome}\``);
      await conn.query(`USE \`${destino}\``);
      await conn.query(criacao['Create Table']);
      await conn.query(`INSERT INTO \`${destino}\`.\`${nome}\` SELECT * FROM \`${origem}\`.\`${nome}\``);
    }
    await conn.query('SET FOREIGN_KEY_CHECKS = 1');
    return tabelas.map((t) => t.nome);
  } finally {
    await conn.end();
  }
}

if (import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}` || process.argv[1]?.endsWith('clonar-banco.js')) {
  const [origem, destino] = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  if (!origem || !destino) {
    console.error('Uso: npm run db:clonar -- <origem> <destino> [--substituir]');
    process.exit(1);
  }
  try {
    const tabelas = await clonarBanco(origem, destino, { substituir: process.argv.includes('--substituir') });
    console.log(`${tabelas.length} tabela(s) copiada(s) de ${origem} para ${destino}.`);
  } catch (error) {
    console.error(`ERRO: ${error.message}`);
    process.exitCode = 1;
  }
}
