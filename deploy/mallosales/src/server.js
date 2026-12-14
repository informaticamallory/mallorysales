import { DB_CONFIG, PORT } from './config.js';
import { criarServidor, verificarBanco } from './app.js';
import { iniciarLeituraAutomatica, intervaloRetornoSeg } from './services/sapService.js';
import { iniciarProcessamentoAutomatico } from './services/notificacaoService.js';
import { notificacaoIntervaloSeg } from './config.js';
import { aplicarMigracoes } from './db/migrator.js';
import { garantirAdminInicial } from './db/adminInicial.js';
import { pastaFrontend } from './utils/estatico.js';

const sim = (v) => ['1', 'true', 'sim', 'yes'].includes(String(v ?? '').trim().toLowerCase());

try {
  // Hospedagem sem terminal (ex.: Hostinger Business): MIGRAR_AO_INICIAR=sim aplica as migrações pendentes ao subir.
  // As migrações são idempotentes; o banco precisa já existir (criado no painel da hospedagem).
  if (sim(process.env.MIGRAR_AO_INICIAR)) await aplicarMigracoes(DB_CONFIG);
  await verificarBanco();
  await garantirAdminInicial();
} catch (error) {
  console.error(`ERRO: ${error.message}`);
  process.exit(1);
}

criarServidor().listen(PORT, () => {
  console.log(`API rodando na porta ${PORT} (banco ${DB_CONFIG.database})${pastaFrontend() ? ' — servindo também as telas' : ''}`);
  // Leitura automática da pasta de retorno do SAP (SAP_RETORNO_INTERVALO_SEG; 0 desliga).
  if (iniciarLeituraAutomatica()) console.log(`Retornos do SAP lidos automaticamente a cada ${intervaloRetornoSeg()} s.`);
  // Etapa 2: fila de notificações por e-mail (NOTIFICACAO_INTERVALO_SEG; 0 desliga).
  if (iniciarProcessamentoAutomatico()) console.log(`Fila de notificações processada a cada ${notificacaoIntervaloSeg()} s.`);
});
