// Cliente SMTP mínimo (Etapa 2), só com módulos do Node: node:net e node:tls (sem dependência nova).
// Suporta TLS direto (porta 465), STARTTLS (587) e AUTH PLAIN/LOGIN. Envia texto e HTML (multipart/alternative),
// com cabeçalhos e corpo em UTF-8 (base64). A senha nunca entra em mensagens de erro nem em logs.
import { randomUUID } from 'node:crypto';
import net from 'node:net';
import tls from 'node:tls';

export class ErroSmtp extends Error {
  // permanente: o servidor recusou de forma definitiva (código 5xx); repetir não resolve sem intervenção.
  constructor(mensagem, { codigo = null, permanente = false } = {}) {
    super(mensagem);
    this.codigo = codigo;
    this.permanente = permanente;
  }
}

const b64 = (s) => Buffer.from(String(s), 'utf8').toString('base64');
const quebrar76 = (s) => s.replace(/.{1,76}/g, (l) => `${l}\r\n`);
const cabecalhoUtf8 = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`);
const enderecoValido = (e) => /^[^\s@<>(),;:"]+@[^\s@<>(),;:"]+\.[^\s@<>(),;:"]+$/.test(String(e ?? ''));
export { enderecoValido };

// anexos (Etapa 3): [{ nome, tipo, conteudo: Buffer }] → multipart/mixed com o corpo (alternative) e os arquivos.
export function montarMensagem({ de, para, assunto, texto, html, anexos = [], data = new Date() }) {
  const fronteira = `crm-${randomUUID()}`;
  const dominio = String(de).split('@')[1] || 'crm.local';
  const comAnexo = Array.isArray(anexos) && anexos.length > 0;
  const mista = `crm-m-${randomUUID()}`;
  const linhas = [
    `From: ${de}`,
    `To: ${para.join(', ')}`,
    `Subject: ${cabecalhoUtf8(assunto)}`,
    `Date: ${data.toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: <${randomUUID()}@${dominio}>`,
    'MIME-Version: 1.0',
    ...(comAnexo ? [`Content-Type: multipart/mixed; boundary="${mista}"`, '', `--${mista}`] : []),
    `Content-Type: multipart/alternative; boundary="${fronteira}"`,
    '',
    `--${fronteira}`,
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    quebrar76(b64(texto)).trimEnd(),
  ];
  if (html) {
    linhas.push(`--${fronteira}`, 'Content-Type: text/html; charset=utf-8', 'Content-Transfer-Encoding: base64', '',
      quebrar76(b64(html)).trimEnd());
  }
  linhas.push(`--${fronteira}--`, '');
  if (comAnexo) {
    for (const a of anexos) {
      const nome = String(a.nome ?? 'anexo').replace(/["\r\n]/g, '');
      linhas.push(`--${mista}`, `Content-Type: ${a.tipo ?? 'application/octet-stream'}; name="${cabecalhoUtf8(nome)}"`,
        'Content-Transfer-Encoding: base64', `Content-Disposition: attachment; filename="${cabecalhoUtf8(nome)}"`, '',
        quebrar76(Buffer.from(a.conteudo).toString('base64')).trimEnd());
    }
    linhas.push(`--${mista}--`, '');
  }
  return linhas.join('\r\n');
}

// Conversa SMTP: lê respostas (inclusive multilinha "250-...") e envia comandos.
class Conversa {
  constructor(socket, timeoutMs) {
    this.timeoutMs = timeoutMs;
    this.buffer = '';
    this.esperando = null;
    this.erro = null;
    this.ligar(socket);
  }

  ligar(socket) {
    this.socket = socket;
    socket.setEncoding('utf8');
    socket.setTimeout(this.timeoutMs);
    socket.on('data', (d) => { this.buffer += d; this.tentarEntregar(); });
    socket.on('timeout', () => this.falhar(new ErroSmtp('Tempo esgotado aguardando o servidor de e-mail.')));
    socket.on('error', (e) => this.falhar(new ErroSmtp(`Falha de conexão com o servidor de e-mail (${e.code ?? e.message}).`)));
    socket.on('close', () => this.falhar(new ErroSmtp('O servidor de e-mail encerrou a conexão.')));
  }

  falhar(erro) {
    this.erro ??= erro;
    if (this.esperando) { const { rejeitar } = this.esperando; this.esperando = null; rejeitar(this.erro); }
  }

  tentarEntregar() {
    if (!this.esperando) return;
    const linhas = this.buffer.split('\r\n');
    for (let i = 0; i < linhas.length - 1; i++) {
      if (/^\d{3} /.test(linhas[i]) || /^\d{3}$/.test(linhas[i])) {
        const bloco = linhas.slice(0, i + 1);
        this.buffer = linhas.slice(i + 1).join('\r\n');
        const { resolver } = this.esperando;
        this.esperando = null;
        resolver({ codigo: Number(bloco[i].slice(0, 3)), linhas: bloco.map((l) => l.slice(4)), texto: bloco.join(' | ').slice(0, 250) });
        return;
      }
    }
  }

  resposta() {
    if (this.erro) return Promise.reject(this.erro);
    return new Promise((resolver, rejeitar) => { this.esperando = { resolver, rejeitar }; this.tentarEntregar(); });
  }

  async comando(linha, esperado, rotulo = linha.split(' ')[0]) {
    if (linha != null) this.socket.write(`${linha}\r\n`);
    const r = await this.resposta();
    if (!esperado.includes(r.codigo)) {
      throw new ErroSmtp(`O servidor de e-mail recusou ${rotulo}: ${r.texto}`, { codigo: r.codigo, permanente: r.codigo >= 500 });
    }
    return r;
  }
}

function conectar({ host, port, seguro, timeoutMs, tlsOpcoes }) {
  return new Promise((resolver, rejeitar) => {
    const s = seguro
      ? tls.connect({ host, port, servername: host, ...tlsOpcoes })
      : net.connect({ host, port });
    const pronto = seguro ? 'secureConnect' : 'connect';
    const t = setTimeout(() => { s.destroy(); rejeitar(new ErroSmtp('Tempo esgotado ao conectar no servidor de e-mail.')); }, timeoutMs);
    s.once(pronto, () => { clearTimeout(t); resolver(s); });
    s.once('error', (e) => { clearTimeout(t); rejeitar(new ErroSmtp(`Não foi possível conectar no servidor de e-mail (${e.code ?? e.message}).`)); });
  });
}

// config: { host, port, seguro, starttls: 'auto'|'sempre'|'nunca', usuario, senha, remetente, timeoutMs, tlsOpcoes }
// Retorna { resposta } com o texto do servidor ao aceitar a mensagem.
export async function enviarEmail(config, { para, assunto, texto, html, anexos }) {
  if (!config?.host) throw new ErroSmtp('Servidor de e-mail (SMTP) não configurado.', { permanente: true });
  if (!enderecoValido(config.remetente)) throw new ErroSmtp('Remetente do e-mail (SMTP_REMETENTE) inválido ou não configurado.', { permanente: true });
  const destinos = [...new Set(para.map((e) => String(e).trim().toLowerCase()))];
  if (!destinos.length) throw new ErroSmtp('Nenhum destinatário informado.', { permanente: true });
  // Homologação: EMAIL_DESTINOS_PERMITIDOS (ex.: "@homolog.test,fulano@mallory.com.br") bloqueia qualquer outro destino.
  const permitidos = String(process.env.EMAIL_DESTINOS_PERMITIDOS ?? '').split(',').map((v) => v.trim().toLowerCase()).filter(Boolean);
  if (permitidos.length) {
    const fora = destinos.filter((d) => !permitidos.some((p) => (p.startsWith('@') ? d.endsWith(p) : d === p)));
    if (fora.length) throw new ErroSmtp(`Envio bloqueado neste ambiente: ${fora.join(', ')} fora de EMAIL_DESTINOS_PERMITIDOS.`, { permanente: true });
  }
  const timeoutMs = config.timeoutMs ?? 20000;
  const socket = await conectar({ host: config.host, port: config.port, seguro: config.seguro, timeoutMs, tlsOpcoes: config.tlsOpcoes });
  const c = new Conversa(socket, timeoutMs);
  const nomeHelo = config.helo ?? 'crm.local';
  try {
    await c.comando(null, [220], 'a conexão');
    let ehlo = await c.comando(`EHLO ${nomeHelo}`, [250]);
    const temStarttls = ehlo.linhas.some((l) => /^STARTTLS\b/i.test(l));
    const modo = config.starttls ?? 'auto';
    if (!config.seguro && (modo === 'sempre' || (modo === 'auto' && temStarttls))) {
      await c.comando('STARTTLS', [220]);
      socket.removeAllListeners('data'); // a partir daqui os bytes do socket são TLS: quem lê é o TLSSocket
      const seguro = await new Promise((resolver, rejeitar) => {
        const s = tls.connect({ socket, servername: config.host, ...config.tlsOpcoes }, () => resolver(s));
        s.once('error', (e) => rejeitar(new ErroSmtp(`Falha ao iniciar TLS com o servidor de e-mail (${e.code ?? e.message}).`)));
      });
      c.ligar(seguro);
      ehlo = await c.comando(`EHLO ${nomeHelo}`, [250]);
    }
    if (config.usuario) {
      const auth = ehlo.linhas.find((l) => /^AUTH\b/i.test(l)) ?? '';
      if (/\bPLAIN\b/i.test(auth) || !/\bLOGIN\b/i.test(auth)) {
        await c.comando(`AUTH PLAIN ${b64(`\u0000${config.usuario}\u0000${config.senha ?? ''}`)}`, [235], 'a autenticação');
      } else {
        await c.comando('AUTH LOGIN', [334], 'a autenticação');
        await c.comando(b64(config.usuario), [334], 'a autenticação');
        await c.comando(b64(config.senha ?? ''), [235], 'a autenticação');
      }
    }
    await c.comando(`MAIL FROM:<${config.remetente}>`, [250], 'o remetente');
    for (const d of destinos) {
      if (!enderecoValido(d)) throw new ErroSmtp(`Endereço de e-mail inválido: ${d}`, { permanente: true });
      await c.comando(`RCPT TO:<${d}>`, [250, 251], `o destinatário ${d}`);
    }
    await c.comando('DATA', [354]);
    const mensagem = montarMensagem({ de: config.remetente, para: destinos, assunto, texto, html, anexos })
      .split('\r\n').map((l) => (l.startsWith('.') ? `.${l}` : l)).join('\r\n');
    c.socket.write(`${mensagem}\r\n.\r\n`);
    const aceito = await c.comando(null, [250], 'a mensagem');
    c.socket.write('QUIT\r\n');
    return { resposta: aceito.texto };
  } finally {
    setTimeout(() => c.socket.destroy(), 200).unref?.();
  }
}
