import { aplicarMigracoes } from './src/db/migrator.js';
import { DB_CONFIG } from './src/config.js';
await aplicarMigracoes(DB_CONFIG);
process.exit(0);
