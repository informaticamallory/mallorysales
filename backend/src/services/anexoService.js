// Anexos do cliente (e, opcionalmente, de um pedido do cliente) e PDF do pedido (Fase 2).
//
// Permissão: a mesma da carteira (clienteDaCarteira / pedidoDaCarteira), sempre no backend.
// Tipos aceitos: PDF, JPG e PNG, conferidos pelo conteúdo (não pela extensão). Máximo 10 MB.
// Arquivos ficam em ANEXOS_DIR (padrão <projeto>/arquivos/anexos), com nome gerado pelo sistema.
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getPool } from '../db/pool.js';
import { badRequest, forbidden, HttpError, notFound } from '../utils/http.js';
import { DocumentoPdf, A4_PAGINA } from '../utils/pdf.js';
import { clienteDaCarteira, pedidoDaCarteira } from './acesso.js';
import { obterPedido } from './pedidoService.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const anexosDir = () => process.env.ANEXOS_DIR || join(__dirname, '..', '..', '..', 'arquivos', 'anexos');
export const TAMANHO_MAX = 10 * 1024 * 1024;

const TIPOS = [
  { mime: 'application/pdf', ext: 'pdf', confere: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-' },
  { mime: 'image/png', ext: 'png', confere: (b) => b.length > 8 && b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  { mime: 'image/jpeg', ext: 'jpg', confere: (b) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
];

// Resposta binária (o router envia como download).
export const arquivoResposta = (conteudo, tipo, nome, { inline = false } = {}) => ({ __arquivo: true, conteudo, tipo, nome, inline });

function nomeSeguro(nome) {
  const base = String(nome ?? '').split(/[\\/]/).pop().replace(/[\u0000-\u001f<>:"|?*]/g, '').trim();
  return base.slice(-180) || 'arquivo';
}

function decodificar(body) {
  const b64 = String(body.conteudo_base64 ?? body.contentBase64 ?? '').replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!b64) throw badRequest('Selecione um arquivo.');
  if (!/^[A-Za-z0-9+/]*={0,2}$/.test(b64)) throw badRequest('Arquivo corrompido no envio. Tente de novo.');
  if (Math.floor(b64.length * 0.75) > TAMANHO_MAX + 3) throw new HttpError(413, 'Arquivo acima de 10 MB. Reduza o arquivo e tente de novo.');
  const conteudo = Buffer.from(b64, 'base64');
  if (!conteudo.length) throw badRequest('O arquivo está vazio.');
  if (conteudo.length > TAMANHO_MAX) throw new HttpError(413, 'Arquivo acima de 10 MB. Reduza o arquivo e tente de novo.');
  const tipo = TIPOS.find((t) => t.confere(conteudo));
  if (!tipo) throw badRequest('Tipo de arquivo não aceito. Envie PDF, JPG ou PNG.');
  return { conteudo, tipo };
}

const linhaAnexo = (a) => ({
  id: a.id, cliente_id: a.cliente_id, pedido_id: a.pedido_id, numero_pedido: a.numero_pedido ?? null, nome: a.nome_original,
  tipo_mime: a.tipo_mime, tamanho: Number(a.tamanho), criado_em: a.criado_em, usuario_nome: a.usuario_nome ?? null,
});

export async function listarAnexosCliente(usuario, clienteId, { pedidoId = null } = {}) {
  const cliente = await clienteDaCarteira(getPool(), usuario, clienteId);
  const [rows] = await getPool().query(
    `SELECT a.*, u.nome AS usuario_nome, p.numero_interno AS numero_pedido
       FROM anexos a LEFT JOIN usuarios u ON u.id = a.usuario_id LEFT JOIN pedidos p ON p.id = a.pedido_id
      WHERE a.cliente_id = ? AND a.removido_em IS NULL ${pedidoId ? 'AND a.pedido_id = ?' : ''}
      ORDER BY a.id DESC`, pedidoId ? [cliente.id, pedidoId] : [cliente.id]);
  return { anexos: rows.map(linhaAnexo) };
}

export async function listarAnexosPedido(usuario, pedidoId) {
  const pedido = await pedidoDaCarteira(getPool(), usuario, pedidoId);
  return listarAnexosCliente(usuario, pedido.cliente_id, { pedidoId: pedido.id });
}

async function gravarArquivo(conteudo, ext) {
  const agora = new Date();
  const rel = join(String(agora.getFullYear()), String(agora.getMonth() + 1).padStart(2, '0'), `${randomUUID()}.${ext}`);
  const destino = join(anexosDir(), rel);
  await mkdir(dirname(destino), { recursive: true });
  const tmp = `${destino}.tmp`;
  await writeFile(tmp, conteudo);
  await rename(tmp, destino);
  return rel.replace(/\\/g, '/');
}

export async function anexarArquivo(usuario, clienteId, body, { pedidoId = null } = {}) {
  const pool = getPool();
  const cliente = await clienteDaCarteira(pool, usuario, clienteId);
  let pedido = null;
  const pid = pedidoId ?? (body.pedido_id ? Number(body.pedido_id) : null);
  if (pid) {
    pedido = await pedidoDaCarteira(pool, usuario, pid);
    if (Number(pedido.cliente_id) !== Number(cliente.id)) throw badRequest('O pedido não é deste cliente.');
  }
  const nome = nomeSeguro(body.nome ?? body.fileName);
  const { conteudo, tipo } = decodificar(body);
  let caminho;
  try {
    caminho = await gravarArquivo(conteudo, tipo.ext);
  } catch (error) {
    throw new HttpError(500, `Não foi possível guardar o arquivo (${error.code ?? 'erro'}). Tente de novo ou avise o administrador.`);
  }
  const [r] = await pool.query(
    `INSERT INTO anexos (cliente_id, pedido_id, nome_original, caminho, tipo_mime, tamanho, hash_sha256, usuario_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
    [cliente.id, pedido?.id ?? null, nome, caminho, tipo.mime, conteudo.length, createHash('sha256').update(conteudo).digest('hex'), usuario.id]);
  if (pedido && tipo.mime === 'application/pdf') {
    // Mantém o registro usado na Fase 0 para PDFs anexados a pedidos.
    await pool.query(
      `INSERT INTO integracao_logs (pedido_id, usuario_id, direcao, tipo, arquivo_nome, caminho_arquivo, resultado)
       VALUES (?, ?, 'ANEXO', 'PEDIDO_PDF', ?, ?, 'SUCESSO')`, [pedido.id, usuario.id, nome, join(anexosDir(), caminho)]);
  }
  const [[row]] = await pool.query('SELECT a.*, u.nome AS usuario_nome FROM anexos a LEFT JOIN usuarios u ON u.id = a.usuario_id WHERE a.id = ?', [r.insertId]);
  return { anexo: linhaAnexo(row) };
}

// Compatibilidade com a rota da Fase 0 (/api/pedidos/:id/anexar-pdf).
export async function anexarPdfPedido(usuario, pedidoId, body) {
  const pedido = await pedidoDaCarteira(getPool(), usuario, pedidoId);
  const { conteudo, tipo } = decodificar(body);
  if (tipo.mime !== 'application/pdf' || !conteudo.length) throw badRequest('Arquivo PDF inválido.');
  const r = await anexarArquivo(usuario, pedido.cliente_id, body, { pedidoId: pedido.id });
  return { ok: true, fileName: r.anexo.nome, anexo: r.anexo };
}

async function anexoPermitido(usuario, id) {
  const [[a]] = await getPool().query('SELECT * FROM anexos WHERE id = ? AND removido_em IS NULL', [Number(id)]);
  if (!a) throw notFound('Anexo não encontrado.');
  // 404 fora da carteira, sem revelar que o anexo existe
  await clienteDaCarteira(getPool(), usuario, a.cliente_id).catch((e) => { throw e?.statusCode === 404 ? notFound('Anexo não encontrado.') : e; });
  return a;
}

export async function baixarAnexo(usuario, id) {
  const a = await anexoPermitido(usuario, id);
  // Caminhos novos são relativos à pasta de anexos; os migrados da Fase 0 são absolutos.
  const caminho = isAbsolute(a.caminho) ? a.caminho : resolve(anexosDir(), a.caminho);
  if (!isAbsolute(a.caminho) && !caminho.startsWith(resolve(anexosDir()))) throw notFound('Anexo não encontrado.');
  let conteudo;
  try {
    conteudo = await readFile(caminho);
  } catch {
    throw notFound('O arquivo deste anexo não está mais na pasta do servidor. Avise o administrador.');
  }
  return arquivoResposta(conteudo, a.tipo_mime, a.nome_original);
}

export async function removerAnexo(usuario, id) {
  const a = await anexoPermitido(usuario, id);
  if (!usuario.isAdmin && Number(a.usuario_id) !== Number(usuario.id)) throw forbidden('Só quem anexou ou o administrador pode remover este anexo.');
  await getPool().query('UPDATE anexos SET removido_em = NOW(), removido_por = ? WHERE id = ?', [usuario.id, a.id]);
  return { ok: true };
}

// ─── PDF do pedido ─────────────────────────────────────────────────────────

export const ROTULO_STATUS = {
  RASCUNHO: 'Rascunho', AGUARDANDO_APROVACAO: 'Aguardando aprovação', REPROVADO: 'Reprovado na aprovação',
  PENDENTE_TXT: 'Aguardando envio', TXT_GERADO: 'Enviado ao SAP', ENVIADO_SAP: 'Enviado ao SAP', IMPORTADO: 'Confirmado no SAP',
  ERRO_SAP: 'Rejeitado pelo SAP', CANCELADO: 'Cancelado', ORCAMENTO: 'Orçamento em aberto', ORCAMENTO_CONVERTIDO: 'Orçamento convertido',
  ORCAMENTO_PERDIDO: 'Orçamento perdido',
};
const moeda = (n) => Number(n ?? 0).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const num = (n) => Number(n ?? 0).toLocaleString('pt-BR', { maximumFractionDigits: 3 });
const dataBr = (d) => (d ? String(d).slice(0, 10).split('-').reverse().join('/') : '—');

export async function pdfPedido(usuario, id) {
  const p = await obterPedido(usuario, id); // permissão de carteira
  const { conteudo, nome } = gerarPdfPedido(p);
  return arquivoResposta(conteudo, 'application/pdf', nome);
}

// Gera o PDF a partir do pedido já lido (dados gravados). Usado no download e no envio por e-mail (Etapa 3).
export function gerarPdfPedido(p) {
  const doc = new DocumentoPdf();
  const W = A4_PAGINA.w;
  const titulo = p.pedido_orcamento ? 'Orçamento' : 'Pedido de venda';
  doc.texto(40, doc.y, `${titulo} ${p.numero_interno ?? `(sem número, id ${p.id})`}`, { tamanho: 16, negrito: true });
  doc.y -= 22;
  doc.texto(40, doc.y, `Situação: ${ROTULO_STATUS[p.status] ?? p.status}${p.numero_sap ? `   -   Número SAP: ${p.numero_sap}` : ''}`, { tamanho: 10, negrito: true });
  doc.y -= 14;
  doc.texto(40, doc.y, `Emitido em ${new Date().toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })} a partir dos dados gravados no CRM (versão ${p.versao ?? 1}).`, { tamanho: 8 });
  doc.y -= 10;
  doc.linha(40, doc.y, W - 40, doc.y);
  doc.y -= 16;

  const campos = [
    ['Cliente', `${p.cliente?.razao_social ?? p.cliente_nome ?? ''}${p.cliente?.codigo_sap ? ` (SAP ${p.cliente.codigo_sap})` : ''}`],
    ['Cliente / Grupo', `${p.cliente?.nome_fantasia || p.cliente?.razao_social || '—'}${p.cliente?.grupo_nome ? ` / ${p.cliente.grupo_nome}` : ''}`],
    ['CNPJ / Cidade', `${p.cliente?.cnpj ?? '—'}   ${[p.cliente?.cidade, p.cliente?.uf].filter(Boolean).join('/')}`],
    ['Representante', p.vendedor ?? '—'],
    ['Tabela de preço', p.tabela_preco ?? '—'],
    ['Condição de pagamento', p.condicao_pagamento ?? '—'],
    ['Tipo / Frete', `${p.tipo_pedido ?? '—'} / ${p.tipo_frete ?? '—'}${p.local_frete ? ` (${p.local_frete})` : ''}`],
    ['Data do pedido', p.data_pedido ?? dataBr(p.created_at)],
    ['Faturamento / Entrega', `${dataBr(p.data_faturamento)} / ${dataBr(p.data_entrega)}`],
  ];
  if (p.pedido_orcamento && p.validade_orcamento) campos.push(['Validade do orçamento', dataBr(p.validade_orcamento)]);
  for (const [rotulo, valor] of campos) {
    doc.texto(40, doc.y, `${rotulo}:`, { tamanho: 9, negrito: true });
    doc.texto(170, doc.y, DocumentoPdf.caber(valor, W - 210, { tamanho: 9 }), { tamanho: 9 });
    doc.y -= 13;
  }
  doc.y -= 8;

  const col = { cod: 40, desc: 110, qtd: 330, tab: 380, unit: 440, total: 505 };
  const cabecalho = () => {
    doc.garantir(30);
    doc.texto(col.cod, doc.y, 'Código', { tamanho: 8, negrito: true });
    doc.texto(col.desc, doc.y, 'Produto', { tamanho: 8, negrito: true });
    doc.texto(col.qtd, doc.y, 'Qtd.', { tamanho: 8, negrito: true });
    doc.texto(col.tab, doc.y, 'Preço tab.', { tamanho: 8, negrito: true });
    doc.texto(col.unit, doc.y, 'Preço unit.', { tamanho: 8, negrito: true });
    doc.texto(col.total, doc.y, 'Total', { tamanho: 8, negrito: true });
    doc.y -= 5;
    doc.linha(40, doc.y, W - 40, doc.y);
    doc.y -= 12;
  };
  cabecalho();
  for (const item of p.itens) {
    if (doc.y < 70) { doc.novaPagina(); cabecalho(); }
    doc.texto(col.cod, doc.y, DocumentoPdf.caber(item.codigo ?? '', 65, { tamanho: 8 }), { tamanho: 8 });
    doc.texto(col.desc, doc.y, DocumentoPdf.caber(item.descricao ?? '', 215, { tamanho: 8 }), { tamanho: 8 });
    doc.texto(col.qtd, doc.y, num(item.quantidade), { tamanho: 8 });
    doc.texto(col.tab, doc.y, moeda(item.preco_tabela), { tamanho: 8 });
    doc.texto(col.unit, doc.y, moeda(item.preco_unitario), { tamanho: 8 });
    doc.texto(col.total, doc.y, moeda(item.valor_total), { tamanho: 8 });
    doc.y -= 12;
  }
  doc.linha(40, doc.y + 6, W - 40, doc.y + 6);
  doc.y -= 6;
  doc.texto(col.unit - 60, doc.y, `Total do pedido: ${moeda(p.valor_total)}`, { tamanho: 10, negrito: true });
  doc.y -= 20;
  if (p.observacao) {
    doc.garantir(30);
    doc.texto(40, doc.y, 'Observações:', { tamanho: 9, negrito: true });
    doc.y -= 13;
    doc.paragrafo(40, p.observacao, W - 80, { tamanho: 9 });
  }
  if (p.status === 'ERRO_SAP' && p.erro_mensagem) {
    doc.garantir(30);
    doc.y -= 6;
    doc.texto(40, doc.y, 'Motivo da rejeição do SAP:', { tamanho: 9, negrito: true });
    doc.y -= 13;
    doc.paragrafo(40, p.erro_mensagem, W - 80, { tamanho: 9 });
  }
  const nome = `${p.pedido_orcamento ? 'orcamento' : 'pedido'}_${String(p.numero_interno ?? p.id).replace(/[^A-Za-z0-9_-]/g, '_')}.pdf`;
  return { conteudo: doc.toBuffer(), nome };
}
