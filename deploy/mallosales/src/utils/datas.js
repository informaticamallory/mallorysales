import { fusoOperacao } from '../config.js';

// Datas da operação comercial, sempre no fuso configurado (OPERACAO_FUSO), nunca no fuso do servidor.
function partes(data = new Date()) {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone: fusoOperacao(), year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  });
  return Object.fromEntries(fmt.formatToParts(data).map((p) => [p.type, p.value]));
}

// 'AAAA-MM-DD' de hoje no fuso da operação.
export function hojeOperacao(data = new Date()) {
  const p = partes(data);
  return `${p.year}-${p.month}-${p.day}`;
}

// 'AAAA-MM-DD HH:MM:SS' agora no fuso da operação.
export function agoraOperacao(data = new Date()) {
  const p = partes(data);
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`;
}

export const DATA_RE = /^\d{4}-\d{2}-\d{2}$/;
export const HORA_RE = /^([01]\d|2[0-3]):[0-5]\d(:[0-5]\d)?$/;

export function dataValida(valor) {
  if (!DATA_RE.test(String(valor ?? ''))) return false;
  const [a, m, d] = String(valor).split('-').map(Number);
  const dt = new Date(Date.UTC(a, m - 1, d));
  return dt.getUTCFullYear() === a && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

// Diferença em dias entre duas datas 'AAAA-MM-DD' (b - a).
export function diasEntre(a, b) {
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
}
