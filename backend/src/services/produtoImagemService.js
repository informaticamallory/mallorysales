// Imagem do produto (opcional). O Admin envia JPG, PNG ou WebP de até 2 MB; o arquivo fica em IMAGENS_DIR
// (padrão: pasta irmã dos anexos, ex.: /app/dados/imagens-produtos no Docker) com nome gerado pelo sistema.
// produtos.imagem_url guarda o endereço de leitura (/api/produtos/<id>/imagem?v=<versão>). A leitura é pública:
// a tag <img> não envia o token, e foto de catálogo não é dado sigiloso. O tipo vem dos bytes, não do nome.
import { randomBytes } from 'node:crypto';
import { mkdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, HttpError, notFound } from '../utils/http.js';
import { exigirAdmin } from './acesso.js';
import { registrarEvento } from './adminCadastrosService.js';
import { anexosDir } from './anexoService.js';

const TAMANHO_MAX = 2 * 1024 * 1024;
export const imagensDir = () => process.env.IMAGENS_DIR || join(dirname(anexosDir()), 'imagens-produtos');

function tipoDaImagem(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', mime: 'image/jpeg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', mime: 'image/png' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', mime: 'image/webp' };
  return null;
}
const MIME = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' };
// imagem_url = /api/produtos/<id>/imagem?v=<arquivo>; o arquivo é o "v" (nome gerado, sem caminho).
const arquivoDaUrl = (url) => {
  const v = url ? new URL(url, 'http://x').searchParams.get('v') : null;
  return v && /^[0-9]+-[a-f0-9]{16}\.(jpg|png|webp)$/.test(v) ? v : null;
};

async function apagarArquivo(nome) {
  if (nome) await unlink(join(imagensDir(), basename(nome))).catch(() => {});
}

export async function salvarImagemProduto(usuario, id, body = {}) {
  exigirAdmin(usuario);
  const produtoId = Number(id);
  const b64 = String(body.conteudo_base64 ?? '').replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!b64) throw badRequest('Escolha a imagem do produto.');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw badRequest('A imagem está vazia.');
  if (buf.length > TAMANHO_MAX) throw new HttpError(413, 'Imagem acima de 2 MB. Reduza o tamanho e envie de novo.');
  const tipo = tipoDaImagem(buf);
  if (!tipo) throw badRequest('Formato não aceito: envie JPG, PNG ou WebP.');
  const nome = `${produtoId}-${randomBytes(8).toString('hex')}.${tipo.ext}`;
  await mkdir(imagensDir(), { recursive: true });
  await writeFile(join(imagensDir(), nome), buf);
  let anterior = null;
  try {
    const url = await withTransaction(async (conn) => {
      const [[p]] = await conn.query('SELECT id, imagem_url FROM produtos WHERE id = ? FOR UPDATE', [produtoId]);
      if (!p) throw notFound('Produto não encontrado.');
      anterior = arquivoDaUrl(p.imagem_url);
      const nova = `/api/produtos/${produtoId}/imagem?v=${nome}`;
      await conn.query('UPDATE produtos SET imagem_url = ? WHERE id = ?', [nova, produtoId]);
      await registrarEvento(conn, usuario, 'produto', produtoId, 'ALTERADO', { imagem_url: p.imagem_url }, { imagem_url: nova });
      return nova;
    });
    await apagarArquivo(anterior);
    return { imagem_url: url };
  } catch (e) {
    await apagarArquivo(nome);
    throw e;
  }
}

export async function removerImagemProduto(usuario, id) {
  exigirAdmin(usuario);
  const produtoId = Number(id);
  let anterior = null;
  await withTransaction(async (conn) => {
    const [[p]] = await conn.query('SELECT id, imagem_url FROM produtos WHERE id = ? FOR UPDATE', [produtoId]);
    if (!p) throw notFound('Produto não encontrado.');
    if (!p.imagem_url) return;
    anterior = arquivoDaUrl(p.imagem_url);
    await conn.query('UPDATE produtos SET imagem_url = NULL WHERE id = ?', [produtoId]);
    await registrarEvento(conn, usuario, 'produto', produtoId, 'ALTERADO', { imagem_url: p.imagem_url }, { imagem_url: null });
  });
  await apagarArquivo(anterior);
  return { imagem_url: null };
}

// Leitura pública. Só serve o arquivo que está gravado no produto (o "v" da URL precisa bater).
export async function lerImagemProduto(id, versao) {
  const [[p]] = await getPool().query('SELECT imagem_url FROM produtos WHERE id = ?', [Number(id)]);
  const nome = arquivoDaUrl(p?.imagem_url);
  if (!nome || (versao && versao !== nome)) throw notFound('Imagem não encontrada.');
  const conteudo = await readFile(join(imagensDir(), nome)).catch(() => null);
  if (!conteudo) throw notFound('Imagem não encontrada.');
  return { __arquivo: true, conteudo, tipo: MIME[nome.split('.').pop()], nome, inline: true, cache: 'public, max-age=31536000, immutable' };
}
