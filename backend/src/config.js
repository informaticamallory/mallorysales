// Configuração lida das variáveis de ambiente (lidas no momento do uso).
// Os scripts do package.json carregam backend/.env automaticamente (--env-file-if-exists).

const env = (nome, padrao) => process.env[nome] ?? padrao;

export const PORT = Number(env('PORT', 3333));

export const DB_CONFIG = Object.defineProperties({}, {
  host: { enumerable: true, get: () => env('DB_HOST', 'localhost') },
  port: { enumerable: true, get: () => Number(env('DB_PORT', 3306)) },
  user: { enumerable: true, get: () => env('DB_USER', 'root') },
  password: { enumerable: true, get: () => env('DB_PASSWORD', '') },
  database: { enumerable: true, get: () => env('DB_NAME', 'db_crm') },
});

// Fuso das datas gravadas pelo banco (NOW/CURRENT_TIMESTAMP). Padrão: Brasília, sem horário de verão.
// Só aceita o formato ±HH:MM; outro valor cai no padrão.
export const dbFuso = () => { const v = String(env('DB_FUSO', '-03:00')).trim(); return /^[+-]\d{2}:\d{2}$/.test(v) ? v : '-03:00'; };

// Duração do token de acesso, em horas.
export const sessaoTtlHoras = () => Number(env('SESSAO_TTL_HORAS', 12));

// Origens do frontend autorizadas (separadas por vírgula).
export const corsOrigens = () => String(env('CORS_ORIGENS', 'http://localhost:5173,http://127.0.0.1:5173'))
  .split(',')
  .map((origem) => origem.trim())
  .filter(Boolean);

// Pasta dos arquivos de integração SAP (padrão: <raiz do projeto>/sap-files).
export const sapDirConfigurado = () => env('SAP_DIR', null);

// Integração em JSON (layout 1.0): organização de vendas, canal e setor fixos por enquanto (decisão de 2026-12-28).
export const sapAreaVendas = () => ({
  org_vendas: String(env('SAP_ORG_VENDAS', 'B100')),
  canal: String(env('SAP_CANAL', '10')),
  setor: String(env('SAP_SETOR', '10')),
});

// Fuso horário da operação comercial (agenda: atrasados / hoje / próximos).
export const fusoOperacao = () => env('OPERACAO_FUSO', 'America/Sao_Paulo');

// Etapa 1: carga de cadastros do SAP adiada (padrão: suspensa). SAP_CADASTROS=ativo reativa.
export const sapCadastrosAtivo = () => String(env('SAP_CADASTROS', 'suspenso')).toLowerCase() === 'ativo';

// Etapa 1: Agenda e Roteiro saíram do fluxo. As rotas de gravação e consulta respondem 410 e o atendimento
// não agenda próximo contato, salvo AGENDA=ativa (usado pelos testes de regressão das Fases 1 e 3).
export const agendaAtiva = () => String(env('AGENDA', 'inativa')).toLowerCase() === 'ativa';

// Etapa 2: e-mail (SMTP) das notificações internas. Credenciais só no .env, nunca no código nem em logs.
//   SMTP_HOST, SMTP_PORTA (587), SMTP_SEGURO=sim (TLS direto, porta 465), SMTP_STARTTLS (auto|sempre|nunca),
//   SMTP_USUARIO, SMTP_SENHA, SMTP_REMETENTE (ex.: crm@empresa.com.br).
const sim = (v) => ['1', 'true', 'sim', 'yes'].includes(String(v ?? '').trim().toLowerCase());
export const smtpConfig = () => ({
  host: env('SMTP_HOST', '') || null,
  port: Number(env('SMTP_PORTA', env('SMTP_PORT', 587))),
  seguro: sim(env('SMTP_SEGURO', '')),
  starttls: String(env('SMTP_STARTTLS', 'auto')).toLowerCase(),
  usuario: env('SMTP_USUARIO', '') || null,
  senha: env('SMTP_SENHA', '') || null,
  remetente: env('SMTP_REMETENTE', '') || null,
  timeoutMs: Number(env('SMTP_TIMEOUT_SEG', 20)) * 1000,
});

// Endereço do frontend usado nos links dos e-mails (ex.: https://crm-homolog.empresa.com.br).
export const appUrl = () => String(env('APP_URL', 'http://localhost:5173')).replace(/\/+$/, '');

// Fila de notificações: intervalo do processamento automático (0 desliga) e espera antes do 1º envio,
// para o aviso já listar os anexos enviados junto com o cadastro.
export const notificacaoIntervaloSeg = () => Number(env('NOTIFICACAO_INTERVALO_SEG', 30));
export const notificacaoAtrasoSeg = () => Number(env('NOTIFICACAO_ATRASO_SEG', 30));
