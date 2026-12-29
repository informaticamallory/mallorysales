import mysql from 'mysql2/promise';
import { DB_CONFIG, dbFuso } from '../config.js';

let pool;

// Modo estrito: valor inválido gera erro em vez de ser truncado ou trocado por zero em silêncio.
const SQL_MODE = 'STRICT_TRANS_TABLES,NO_ZERO_IN_DATE,NO_ZERO_DATE,ERROR_FOR_DIVISION_BY_ZERO,NO_ENGINE_SUBSTITUTION';

export function getPool() {
  if (!pool) {
    pool = mysql.createPool({
      ...DB_CONFIG,
      waitForConnections: true,
      connectionLimit: 10,
      decimalNumbers: true,
      dateStrings: true,
      timezone: 'local',
    });
    // Cada conexão grava e lê as datas no horário de Brasília, mesmo com o MySQL do servidor em UTC.
    pool.on('connection', (conn) => {
      conn.query('SET SESSION sql_mode = ?, time_zone = ?', [SQL_MODE, dbFuso()]);
    });
  }
  return pool;
}

export async function closePool() {
  if (pool) {
    const current = pool;
    pool = undefined;
    await current.end();
  }
}

// Executa fn dentro de uma transação; desfaz tudo se fn lançar erro.
export async function withTransaction(fn) {
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback();
    throw error;
  } finally {
    conn.release();
  }
}
