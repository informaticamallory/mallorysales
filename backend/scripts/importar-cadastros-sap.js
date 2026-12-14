// Processa os arquivos de cadastros do SAP que estiverem em <SAP_DIR>/cadastros/entrada.
// Uso: npm run sap:cadastros   (pode ser agendado no Agendador de Tarefas do Windows)
import { closePool } from '../src/db/pool.js';
import { verificarBanco } from '../src/app.js';
import { cadastrosDir, processarPastaEntrada } from '../src/services/sapCadastrosService.js';

try {
  await verificarBanco();
  const { cargas, ignorados } = await processarPastaEntrada();
  if (!cargas.length) console.log(`Nenhum arquivo de cadastro em ${cadastrosDir()}\\entrada.`);
  for (const c of cargas) {
    console.log(`Carga ${c.id} ${c.tipo} ${c.arquivo}: ${c.status} — lidos ${c.lidos}, inseridos ${c.inseridos}, `
      + `atualizados ${c.atualizados}, inalterados ${c.inalterados}, rejeitados ${c.rejeitados}, avisos ${c.avisos}`
      + `${c.mensagem ? ` — ${c.mensagem}` : ''}`);
  }
  for (const nome of ignorados) console.log(`Ignorado (nome sem tipo conhecido): ${nome}`);
  if (cargas.some((c) => c.status !== 'SUCESSO')) process.exitCode = 2;
} catch (error) {
  console.error(`ERRO: ${error.message}`);
  process.exitCode = 1;
} finally {
  await closePool();
}
