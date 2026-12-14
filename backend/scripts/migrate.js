// Uso:
//   npm run db:migrate            aplica as migrações pendentes no banco de DB_NAME
//   npm run db:migrate -- --status   só lista o que está pendente
//   npm run db:migrate -- --criar    cria o banco se ele não existir (instalação nova)
import { DB_CONFIG } from '../src/config.js';
import { aplicarMigracoes, statusMigracoes } from '../src/db/migrator.js';

const args = new Set(process.argv.slice(2));

try {
  if (args.has('--status')) {
    const { todas, pendentes } = await statusMigracoes(DB_CONFIG);
    console.log(`Banco ${DB_CONFIG.database}: ${todas.length - pendentes.length}/${todas.length} migrações aplicadas.`);
    for (const m of pendentes) console.log(`  pendente: ${m.arquivo}`);
  } else {
    if (DB_CONFIG.database === 'db_crm' && process.env.MIGRAR_BASE_PRINCIPAL !== 'sim') {
      throw new Error('Recusando migrar db_crm (base principal). Migre uma cópia (ver database/README.md) ' +
        'ou, com autorização e backup, defina MIGRAR_BASE_PRINCIPAL=sim.');
    }
    console.log(`Banco alvo: ${DB_CONFIG.database} em ${DB_CONFIG.host}:${DB_CONFIG.port}`);
    await aplicarMigracoes(DB_CONFIG, { criarBanco: args.has('--criar') });
  }
} catch (error) {
  console.error(`ERRO: ${error.message}`);
  process.exitCode = 1;
}
