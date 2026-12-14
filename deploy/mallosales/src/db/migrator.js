import mysql from 'mysql2/promise';
import { existsSync } from 'node:fs';
import { readdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { hashSenha } from '../auth/senha.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
// Fonte única da estrutura do banco: database/migrations/NNN_nome.js (na raiz do projeto). No pacote de
// publicação (scripts/empacotar-hostinger.mjs) as migrações vão dentro do app: <app>/database/migrations.
const NO_PACOTE = join(__dirname, '..', '..', 'database', 'migrations');
export const MIGRATIONS_DIR = existsSync(NO_PACOTE) ? NO_PACOTE : join(__dirname, '..', '..', '..', 'database', 'migrations');

async function listarMigracoes() {
  const arquivos = (await readdir(MIGRATIONS_DIR)).filter((nome) => /^\d{3}_.+\.js$/.test(nome)).sort();
  return arquivos.map((arquivo) => ({ versao: arquivo.slice(0, 3), arquivo }));
}

function criarContexto(conn, schema, log) {
  const query = (sql, params) => conn.query(sql, params);
  return {
    query,
    log,
    hashSenha,
    async tableExists(tabela) {
      const [rows] = await query('SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ?', [schema, tabela]);
      return rows.length > 0;
    },
    async columnExists(tabela, coluna) {
      const [rows] = await query(
        'SELECT 1 FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND COLUMN_NAME = ?',
        [schema, tabela, coluna],
      );
      return rows.length > 0;
    },
    async indexExists(tabela, indice) {
      const [rows] = await query(
        'SELECT 1 FROM information_schema.STATISTICS WHERE TABLE_SCHEMA = ? AND TABLE_NAME = ? AND INDEX_NAME = ?',
        [schema, tabela, indice],
      );
      return rows.length > 0;
    },
    async ensureColumn(tabela, coluna, definicao) {
      if (await this.columnExists(tabela, coluna)) return false;
      await query(`ALTER TABLE \`${tabela}\` ADD COLUMN \`${coluna}\` ${definicao}`);
      log(`  + coluna ${tabela}.${coluna}`);
      return true;
    },
  };
}

async function conectar(config) {
  const conn = await mysql.createConnection({ ...config, decimalNumbers: true, dateStrings: true });
  await conn.query("SET SESSION sql_mode = 'STRICT_TRANS_TABLES,NO_ENGINE_SUBSTITUTION'");
  return conn;
}

async function garantirTabelaControle(conn) {
  await conn.query(`CREATE TABLE IF NOT EXISTS schema_migrations (
    versao CHAR(3) NOT NULL,
    arquivo VARCHAR(160) NOT NULL,
    aplicada_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (versao)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci`);
}

export async function statusMigracoes(config) {
  const conn = await conectar(config);
  try {
    // Só consulta: não cria nada num banco que ainda não foi migrado.
    const [controle] = await conn.query(
      "SELECT 1 FROM information_schema.TABLES WHERE TABLE_SCHEMA = ? AND TABLE_NAME = 'schema_migrations'", [config.database]);
    const [aplicadas] = controle.length ? await conn.query('SELECT versao FROM schema_migrations') : [[]];
    const feitas = new Set(aplicadas.map((row) => row.versao));
    const todas = await listarMigracoes();
    return { todas, pendentes: todas.filter((m) => !feitas.has(m.versao)) };
  } finally {
    await conn.end();
  }
}

// Aplica as migrações pendentes em ordem. Cada migração é idempotente:
// se falhar no meio (DDL no MySQL não volta atrás), corrija a causa e rode de novo.
export async function aplicarMigracoes(config, { log = console.log, criarBanco = false } = {}) {
  if (criarBanco) {
    const admin = await mysql.createConnection({ ...config, database: undefined });
    await admin.query(`CREATE DATABASE IF NOT EXISTS \`${config.database}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await admin.end();
  }
  const conn = await conectar(config);
  try {
    await garantirTabelaControle(conn);
    const [aplicadas] = await conn.query('SELECT versao FROM schema_migrations');
    const feitas = new Set(aplicadas.map((row) => row.versao));
    const ctx = criarContexto(conn, config.database, log);
    const executadas = [];
    for (const { versao, arquivo } of await listarMigracoes()) {
      if (feitas.has(versao)) continue;
      const modulo = await import(pathToFileURL(join(MIGRATIONS_DIR, arquivo)).href);
      log(`Aplicando ${arquivo} — ${modulo.descricao ?? ''}`);
      await modulo.up(ctx);
      await conn.query('INSERT INTO schema_migrations (versao, arquivo) VALUES (?, ?)', [versao, arquivo]);
      executadas.push(arquivo);
    }
    log(executadas.length ? `${executadas.length} migração(ões) aplicada(s).` : 'Banco já está atualizado.');
    return executadas;
  } finally {
    await conn.end();
  }
}
