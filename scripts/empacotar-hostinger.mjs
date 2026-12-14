// Monta o pacote de publicação para a Hostinger (app Node.js da hospedagem Business/Cloud).
//   node scripts/empacotar-hostinger.mjs
// Gera deploy/mallosales-hostinger.tar.gz com: src/ (API), public/ (telas, build do Vite com a API no mesmo
// endereço), database/migrations/, package.json e package-lock.json. NÃO leva .env, testes, node_modules,
// backups nem dados. As credenciais são cadastradas no painel da Hostinger (ver docs/deploy-hostinger.md).
import { execSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const saida = join(raiz, 'deploy');
const app = join(saida, 'mallosales');

console.log('1/4 Build das telas (API no mesmo endereço)...');
const env = { ...process.env };
delete env.VITE_API_URL;
execSync('npx vite build', { cwd: join(raiz, 'frontend'), stdio: 'inherit', env });

console.log('2/4 Montando a pasta do app...');
rmSync(saida, { recursive: true, force: true });
mkdirSync(app, { recursive: true });
cpSync(join(raiz, 'backend', 'src'), join(app, 'src'), { recursive: true });
cpSync(join(raiz, 'database', 'migrations'), join(app, 'database', 'migrations'), { recursive: true });
cpSync(join(raiz, 'frontend', 'dist'), join(app, 'public'), { recursive: true });
cpSync(join(raiz, 'backend', 'package-lock.json'), join(app, 'package-lock.json'));
const pkg = JSON.parse(readFileSync(join(raiz, 'backend', 'package.json'), 'utf8'));
writeFileSync(join(app, 'package.json'), JSON.stringify({
  name: 'mallosales',
  private: true,
  type: 'module',
  engines: { node: '>=22.9' },
  main: 'src/server.js',
  scripts: { start: 'node src/server.js', 'db:migrate': 'node scripts-migrar.js' },
  dependencies: pkg.dependencies,
}, null, 2));
writeFileSync(join(app, 'scripts-migrar.js'),
  "import { aplicarMigracoes } from './src/db/migrator.js';\nimport { DB_CONFIG } from './src/config.js';\nawait aplicarMigracoes(DB_CONFIG);\nprocess.exit(0);\n");

console.log('3/4 Conferindo o conteúdo...');
for (const obrigatorio of ['src/server.js', 'public/index.html', 'database/migrations/001_estrutura_base.js']) {
  if (!existsSync(join(app, obrigatorio))) throw new Error(`Faltou ${obrigatorio} no pacote.`);
}
for (const proibido of ['.env', 'src/.env', 'test', 'node_modules']) {
  if (existsSync(join(app, proibido))) throw new Error(`${proibido} não pode ir no pacote.`);
}
const assets = join(app, 'public', 'assets');
for (const arq of readdirSync(assets).filter((a) => a.endsWith('.js'))) {
  if (readFileSync(join(assets, arq), 'utf8').includes('localhost:3333')) throw new Error(`O build das telas ainda aponta para localhost:3333 (${arq}).`);
}

console.log('4/4 Compactando...');
execSync('tar -czf mallosales-hostinger.tar.gz -C mallosales .', { cwd: saida, stdio: 'inherit' });
console.log(`Pacote pronto: ${join(saida, 'mallosales-hostinger.tar.gz')}`);
