// Lê uma vez a pasta de retorno do SAP (para agendador do sistema operacional ou teste manual).
// Uso: npm run sap:retornos
import { closePool } from '../src/db/pool.js';
import { processarRetornos } from '../src/services/sapService.js';

try {
  const { arquivos } = await processarRetornos({ usuarioId: null });
  if (!arquivos.length) console.log('Nenhum arquivo de retorno na pasta.');
  for (const a of arquivos) {
    console.log(a.arquivo);
    for (const l of a.linhas) console.log(`  linha ${l.linha}: ${l.situacao}${l.pedidoId ? ` (pedido ${l.pedidoId})` : ''}${l.observacao ? ` - ${l.observacao}` : ''}`);
  }
} catch (error) {
  console.error(`Falha ao processar retornos: ${error.message}`);
  process.exitCode = 1;
} finally {
  await closePool?.();
}
