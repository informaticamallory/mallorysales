// Leitura de planilhas sem dependência: .xlsx (ZIP + SpreadsheetML) e .csv (separador ; , ou tab).
// Devolve a primeira aba como matriz de textos: [[celula, ...], ...]. Fórmulas valem pelo último valor salvo.
import { inflateRawSync } from 'node:zlib';

const LIMITE_DESCOMPACTADO = 50 * 1024 * 1024;

function erro(msg) {
  const e = new Error(msg);
  e.planilha = true;
  return e;
}

// Lê as entradas do ZIP pelo diretório central (os tamanhos no cabeçalho local podem vir zerados).
function lerZip(buf) {
  let fim = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  }
  if (fim < 0) throw erro('Arquivo .xlsx inválido (não é um ZIP).');
  const total = buf.readUInt16LE(fim + 10);
  let p = buf.readUInt32LE(fim + 16);
  const entradas = new Map();
  for (let n = 0; n < total; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02014b50) throw erro('Arquivo .xlsx corrompido.');
    const metodo = buf.readUInt16LE(p + 10);
    const comprimido = buf.readUInt32LE(p + 20);
    const tamanho = buf.readUInt32LE(p + 24);
    const lenNome = buf.readUInt16LE(p + 28);
    const lenExtra = buf.readUInt16LE(p + 30);
    const lenComent = buf.readUInt16LE(p + 32);
    const local = buf.readUInt32LE(p + 42);
    const nome = buf.toString('utf8', p + 46, p + 46 + lenNome);
    entradas.set(nome, { metodo, comprimido, tamanho, local });
    p += 46 + lenNome + lenExtra + lenComent;
  }
  return (nome) => {
    const e = entradas.get(nome);
    if (!e) return null;
    if (e.tamanho > LIMITE_DESCOMPACTADO) throw erro('Planilha grande demais.');
    const ini = e.local + 30 + buf.readUInt16LE(e.local + 26) + buf.readUInt16LE(e.local + 28);
    const dados = buf.subarray(ini, ini + e.comprimido);
    if (e.metodo === 0) return dados.toString('utf8');
    if (e.metodo === 8) return inflateRawSync(dados, { maxOutputLength: LIMITE_DESCOMPACTADO }).toString('utf8');
    throw erro('Compactação do .xlsx não suportada.');
  };
}

const ENTIDADES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
function desescapar(s) {
  return s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, c) => {
    if (c[0] === '#') return String.fromCodePoint(c[1] === 'x' || c[1] === 'X' ? parseInt(c.slice(2), 16) : Number(c.slice(1)));
    return ENTIDADES[c] ?? m;
  });
}
// Texto de um <si> ou <is>: junta todos os <t> (texto com formatação vem em vários pedaços).
const textoRico = (xml) => desescapar([...xml.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)].map((m) => m[1]).join(''));

function colunaIndice(ref) {
  const letras = /^([A-Z]+)/.exec(ref)?.[1] ?? 'A';
  let n = 0;
  for (const ch of letras) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// Todas as abas do workbook, na ordem das abas: [{ nome, linhas }]. Sem workbook.xml, só sheet1.xml.
// opcoes.mescladas: célula mesclada (ex.: faixa RESP. A2:A7) vale para todas as linhas/colunas da mescla.
function lerAbasXlsx(buf, opcoes = {}) {
  const ler = lerZip(buf);
  const compartilhados = [];
  const ss = ler('xl/sharedStrings.xml');
  if (ss) for (const m of ss.matchAll(/<si>([\s\S]*?)<\/si>/g)) compartilhados.push(textoRico(m[1]));
  const wb = ler('xl/workbook.xml');
  const rels = ler('xl/_rels/workbook.xml.rels') ?? '';
  const abas = [];
  for (const m of (wb ?? '').matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const nome = desescapar(/\bname="([^"]*)"/.exec(m[1])?.[1] ?? '');
    const rid = /\br:id="([^"]+)"/.exec(m[1])?.[1];
    const alvo = rid && (new RegExp(`<Relationship\\b[^>]*Id="${rid}"[^>]*Target="([^"]+)"`).exec(rels)?.[1]
      ?? new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${rid}"`).exec(rels)?.[1]);
    if (alvo) abas.push({ nome, caminho: alvo.startsWith('/') ? alvo.slice(1) : `xl/${alvo.replace(/^\.\//, '')}` });
  }
  if (!abas.length) abas.push({ nome: '', caminho: 'xl/worksheets/sheet1.xml' });
  const lidas = abas.map((a) => ({ nome: a.nome, xml: ler(a.caminho) })).filter((a) => a.xml);
  if (!lidas.length) throw erro('Não encontrei a primeira aba da planilha.');
  return lidas.map((a) => {
    const linhas = linhasDaAba(a.xml, compartilhados);
    if (opcoes.mescladas) preencherMescladas(a.xml, linhas);
    return { nome: a.nome, linhas };
  });
}

function refCelula(ref) {
  const m = /^([A-Z]+)(\d+)$/.exec(ref);
  return m ? { col: colunaIndice(m[1]), lin: Number(m[2]) - 1 } : null;
}

function preencherMescladas(xml, linhas) {
  for (const m of xml.matchAll(/<mergeCell\b[^>]*\bref="([A-Z]+\d+):([A-Z]+\d+)"/g)) {
    const a = refCelula(m[1]);
    const b = refCelula(m[2]);
    if (!a || !b || b.lin - a.lin > 5000) continue;
    const valor = linhas[a.lin]?.[a.col] ?? '';
    if (!valor) continue;
    for (let l = a.lin; l <= b.lin; l += 1) {
      linhas[l] ??= [];
      for (let c = a.col; c <= b.col; c += 1) if (!linhas[l][c]) linhas[l][c] = valor;
    }
  }
}

function linhasDaAba(sheet, compartilhados) {

  const linhas = [];
  for (const r of sheet.matchAll(/<row\b([^>]*)>([\s\S]*?)<\/row>/g)) {
    const numero = Number(/\br="(\d+)"/.exec(r[1])?.[1] ?? linhas.length + 1);
    const celulas = [];
    for (const c of r[2].matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const attrs = c[1];
      const corpo = c[2] ?? '';
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs)?.[1];
      const t = /\bt="([^"]+)"/.exec(attrs)?.[1];
      const v = /<v>([\s\S]*?)<\/v>/.exec(corpo)?.[1];
      let valor = '';
      if (t === 's') valor = compartilhados[Number(v)] ?? '';
      else if (t === 'inlineStr') valor = textoRico(corpo);
      else if (v !== undefined) valor = desescapar(v);
      celulas[ref ? colunaIndice(ref) : celulas.length] = valor;
    }
    linhas[numero - 1] = Array.from(celulas, (x) => (x ?? '').trim());
  }
  return Array.from(linhas, (l) => l ?? []);
}

function lerCsv(buf) {
  let txt = buf.toString('utf8');
  if (txt.includes('�')) txt = buf.toString('latin1'); // CSV salvo em ANSI pelo Excel
  txt = txt.replace(/^﻿/, '');
  const primeira = txt.split(/\r?\n/, 1)[0];
  const sep = [';', '\t', ','].sort((a, b) => primeira.split(b).length - primeira.split(a).length)[0];
  const linhas = [];
  let linha = [];
  let cel = '';
  let aspas = false;
  for (let i = 0; i < txt.length; i += 1) {
    const ch = txt[i];
    if (aspas) {
      if (ch === '"' && txt[i + 1] === '"') { cel += '"'; i += 1; } else if (ch === '"') aspas = false; else cel += ch;
    } else if (ch === '"') aspas = true;
    else if (ch === sep) { linha.push(cel.trim()); cel = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && txt[i + 1] === '\n') i += 1;
      linha.push(cel.trim()); linhas.push(linha); linha = []; cel = '';
    } else cel += ch;
  }
  if (cel || linha.length) { linha.push(cel.trim()); linhas.push(linha); }
  return linhas;
}

// Todas as abas ([{ nome, linhas }]); CSV vira uma aba só.
export function lerAbasPlanilha(buf, nomeArquivo = '', opcoes = {}) {
  const ehZip = buf.length > 4 && buf[0] === 0x50 && buf[1] === 0x4b;
  return ehZip ? lerAbasXlsx(buf, opcoes) : [{ nome: '', linhas: lerPlanilha(buf, nomeArquivo) }];
}

const lerXlsx = (buf, opcoes) => lerAbasXlsx(buf, opcoes)[0].linhas;

export function lerPlanilha(buf, nomeArquivo = '', opcoes = {}) {
  const ehZip = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  if (ehZip) return lerXlsx(buf, opcoes);
  if (/\.xlsx?$/i.test(nomeArquivo) && !ehZip) throw erro('Formato .xls antigo não é aceito: salve a planilha como .xlsx ou .csv.');
  return lerCsv(buf);
}
