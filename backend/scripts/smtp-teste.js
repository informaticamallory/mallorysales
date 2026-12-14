// Servidor SMTP de TESTE (Etapa 2): recebe as mensagens e as guarda, sem entregar nada a ninguém.
// Uso em homologação:  node scripts/smtp-teste.js --porta 2525 --pasta ./arquivos/emails-teste
//   e no .env da API:   SMTP_HOST=127.0.0.1  SMTP_PORTA=2525  SMTP_STARTTLS=nunca  SMTP_REMETENTE=crm@homolog.local
// Simulações de falha:
//   - endereço que começa com "rejeitar" (ex.: rejeitar@homolog.test): recusa definitiva (550) do destinatário;
//   - endereço que começa com "ocupado": recusa temporária (451);
//   - servidor parado: a API não conecta (falha temporária, nova tentativa automática).
// Também é usado pelos testes automáticos (import { iniciarSmtpTeste }).
import net from 'node:net';
import { mkdir, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

function decodificarMensagem(bruto) {
  const [cab] = bruto.split('\r\n\r\n');
  const assuntoBruto = (cab.match(/^Subject: (.*)$/m) ?? [])[1] ?? '';
  const assunto = assuntoBruto.replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, b) => Buffer.from(b, 'base64').toString('utf8'));
  const partes = [...bruto.matchAll(/Content-Type: text\/plain; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)];
  const texto = partes.length ? Buffer.from(partes[0][1].replace(/\r\n/g, ''), 'base64').toString('utf8') : '';
  // Anexos (Etapa 3): nome, tipo e conteúdo decodificado, para conferir o PDF enviado.
  const anexos = [...bruto.matchAll(/Content-Type: ([^;\r\n]+); name="([^"]*)"\r\nContent-Transfer-Encoding: base64\r\nContent-Disposition: attachment;[^\r\n]*\r\n\r\n([A-Za-z0-9+/=\r\n]+?)\r\n--/g)]
    .map(([, tipo, nome, dados]) => ({
      tipo, nome: nome.replace(/=\?UTF-8\?B\?([^?]+)\?=/gi, (_, b) => Buffer.from(b, 'base64').toString('utf8')),
      conteudo: Buffer.from(dados.replace(/\r\n/g, ''), 'base64'),
    }));
  return { assunto, texto, anexos };
}

// exigirAuth: { usuario, senha } faz o servidor anunciar e exigir AUTH PLAIN/LOGIN (só para testar a autenticação).
export async function iniciarSmtpTeste({ porta = 0, host = '127.0.0.1', pasta = null, exigirAuth = null } = {}) {
  const mensagens = [];
  const sockets = new Set();
  const servidor = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
    socket.on('error', () => {});
    socket.setEncoding('utf8');
    let buffer = '';
    let emDados = false;
    let atual = { de: null, para: [] };
    let autenticado = !exigirAuth;
    let loginPasso = null;
    let loginUsuario = null;
    const confere = (u, s) => u === exigirAuth?.usuario && s === exigirAuth?.senha;
    const responder = (l) => socket.write(`${l}\r\n`);
    responder('220 smtp-teste CRM pronto');
    socket.on('data', async (d) => {
      buffer += d;
      while (true) {
        if (emDados) {
          const fim = buffer.indexOf('\r\n.\r\n');
          if (fim < 0) return;
          const corpo = buffer.slice(0, fim).split('\r\n').map((l) => (l.startsWith('..') ? l.slice(1) : l)).join('\r\n');
          buffer = buffer.slice(fim + 5);
          emDados = false;
          const msg = { id: mensagens.length + 1, de: atual.de, para: [...atual.para], bruto: corpo, recebida_em: new Date().toISOString(), ...decodificarMensagem(corpo) };
          mensagens.push(msg);
          if (pasta) {
            await mkdir(pasta, { recursive: true });
            await writeFile(join(pasta, `${String(msg.id).padStart(4, '0')}-${Date.now()}.eml`), corpo);
            console.log(`Mensagem ${msg.id} recebida para ${msg.para.join(', ')}: ${msg.assunto}`);
          }
          atual = { de: null, para: [] };
          responder(`250 OK mensagem ${msg.id} aceita`);
          continue;
        }
        const i = buffer.indexOf('\r\n');
        if (i < 0) return;
        const linha = buffer.slice(0, i);
        buffer = buffer.slice(i + 2);
        if (loginPasso) {
          const valor = Buffer.from(linha, 'base64').toString('utf8');
          if (loginPasso === 'usuario') { loginUsuario = valor; loginPasso = 'senha'; responder('334 UGFzc3dvcmQ6'); continue; }
          loginPasso = null;
          autenticado = confere(loginUsuario, valor);
          responder(autenticado ? '235 Autenticado' : '535 5.7.8 Usuário ou senha inválidos');
          continue;
        }
        const cmd = linha.slice(0, 4).toUpperCase();
        if (cmd === 'EHLO' || cmd === 'HELO') responder(exigirAuth ? '250-smtp-teste\r\n250-AUTH PLAIN LOGIN\r\n250 SIZE 26214400' : '250-smtp-teste\r\n250 SIZE 26214400');
        else if (cmd === 'AUTH') {
          const [, mecanismo, dado] = linha.split(' ');
          if (/^PLAIN$/i.test(mecanismo)) {
            const [, u, s] = Buffer.from(dado ?? '', 'base64').toString('utf8').split('\u0000');
            autenticado = confere(u, s);
            responder(autenticado ? '235 Autenticado' : '535 5.7.8 Usuário ou senha inválidos');
          } else if (/^LOGIN$/i.test(mecanismo)) { loginPasso = 'usuario'; responder('334 VXNlcm5hbWU6'); }
          else responder('504 Mecanismo não suportado');
        } else if (!autenticado && ['MAIL', 'RCPT', 'DATA'].includes(cmd)) responder('530 5.7.0 Autenticação exigida')
        else if (cmd === 'MAIL') { atual = { de: (linha.match(/<([^>]*)>/) ?? [])[1] ?? null, para: [] }; responder('250 OK'); }
        else if (cmd === 'RCPT') {
          const end = ((linha.match(/<([^>]*)>/) ?? [])[1] ?? '').toLowerCase();
          if (end.startsWith('rejeitar')) responder(`550 5.1.1 <${end}>: caixa inexistente (simulação)`);
          else if (end.startsWith('ocupado')) responder(`451 4.3.0 <${end}>: tente mais tarde (simulação)`);
          else { atual.para.push(end); responder('250 OK'); }
        } else if (cmd === 'DATA') { emDados = true; responder('354 Envie a mensagem; termine com <CRLF>.<CRLF>'); }
        else if (cmd === 'RSET') { atual = { de: null, para: [] }; responder('250 OK'); }
        else if (cmd === 'NOOP') responder('250 OK');
        else if (cmd === 'QUIT') { responder('221 Até logo'); socket.end(); return; }
        else responder('502 Comando não implementado');
      }
    });
  });
  await new Promise((ok, erro) => { servidor.once('error', erro); servidor.listen(porta, host, ok); });
  return {
    porta: servidor.address().port,
    mensagens,
    encerrar: () => new Promise((ok) => { for (const s of sockets) s.destroy(); servidor.close(() => ok()); }),
  };
}

// Execução direta pela linha de comando.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const arg = (nome, padrao) => { const i = process.argv.indexOf(`--${nome}`); return i >= 0 ? process.argv[i + 1] : padrao; };
  const pasta = resolve(arg('pasta', join(process.cwd(), 'emails-teste')));
  const s = await iniciarSmtpTeste({ porta: Number(arg('porta', 2525)), pasta });
  console.log(`Servidor SMTP de teste em 127.0.0.1:${s.porta}. Mensagens em ${pasta}. Nada é entregue a ninguém.`);
}
