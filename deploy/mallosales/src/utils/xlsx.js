// Gerador mínimo de planilha Excel (.xlsx), sem dependências: SpreadsheetML dentro de um ZIP montado à mão
// (node:zlib deflateRawSync + crc32). Uma planilha, textos como inlineStr, números como número, datas como número de
// série com formato de data, negrito no cabeçalho e no total.
//
// Uso:
//   gerarXlsx({
//     aba: 'Pedidos',
//     cabecalho: ['Relatório de pedidos — 01/12/2026 a 14/12/2026', 'Filtros: ...'],   // linhas de texto no topo
//     colunas: [{ titulo: 'Nº', tipo: 'texto', largura: 12 }, { titulo: 'Valor', tipo: 'moeda' }, ...],
//     linhas: [[...], ...],          // valores na ordem das colunas (null = célula vazia)
//     total: ['TOTAL', null, 123.45], // opcional, em negrito
//     rodape: ['Margem: indisponível ...'],
//   }) → Buffer
// Tipos de coluna: texto | inteiro | numero (até 3 casas) | moeda (2 casas) | percentual (número já em %, 1 casa) | data ('AAAA-MM-DD').
import { crc32, deflateRawSync } from 'node:zlib';

// ─── XML ────────────────────────────────────────────────────────────────────

// Remove caracteres proibidos no XML 1.0 e escapa os especiais.
export function escaparXml(valor) {
  return String(valor ?? '')
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]/g, '')
    .replace(/[\uD800-\uDFFF]/g, (c, i, s) => {
      // mantém pares substitutos válidos (emoji etc.); remove os soltos
      const code = c.charCodeAt(0);
      if (code <= 0xDBFF) { const prox = s.charCodeAt(i + 1); return prox >= 0xDC00 && prox <= 0xDFFF ? c : ''; }
      const ant = s.charCodeAt(i - 1); return ant >= 0xD800 && ant <= 0xDBFF ? c : '';
    })
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function colunaLetra(indice) {
  let n = indice + 1;
  let s = '';
  while (n > 0) {
    const r = (n - 1) % 26;
    s = String.fromCharCode(65 + r) + s;
    n = Math.floor((n - 1) / 26);
  }
  return s;
}

// Número de série do Excel (sistema 1900): dias desde 1899-12-30.
export function serialData(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  if (Number.isNaN(t)) return null;
  return Math.round((t - Date.UTC(1899, 11, 30)) / 86400000);
}

// Estilos (índices de cellXfs em styles.xml)
const ESTILO = { padrao: 0, negrito: 1, inteiro: 2, numero: 3, moeda: 4, percentual: 5, data: 6, titulo: 7,
  inteiroN: 8, numeroN: 9, moedaN: 10, percentualN: 11 };

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0.###"/><numFmt numFmtId="165" formatCode="0.0"/><numFmt numFmtId="166" formatCode="dd/mm/yyyy"/></numFmts>
<fonts count="3"><font><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="11"/><name val="Calibri"/><family val="2"/></font><font><b/><sz val="13"/><name val="Calibri"/><family val="2"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="12">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="4" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="165" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="166" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="3" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="4" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
<xf numFmtId="165" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/>
</cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const NUMERICOS = { inteiro: 'inteiro', numero: 'numero', moeda: 'moeda', percentual: 'percentual' };

function celula(ref, valor, tipo, negrito) {
  if (valor === null || valor === undefined || valor === '') return '';
  if (NUMERICOS[tipo] && typeof valor === 'number' && Number.isFinite(valor)) {
    const s = ESTILO[`${tipo}${negrito ? 'N' : ''}`];
    return `<c r="${ref}" s="${s}"><v>${valor}</v></c>`;
  }
  if (tipo === 'data') {
    const serial = serialData(valor);
    if (serial != null) return `<c r="${ref}" s="${ESTILO.data}"><v>${serial}</v></c>`;
  }
  const s = negrito === 'titulo' ? ESTILO.titulo : negrito ? ESTILO.negrito : ESTILO.padrao;
  const t = escaparXml(String(valor).slice(0, 32767));
  return `<c r="${ref}" t="inlineStr"${s ? ` s="${s}"` : ''}><is><t xml:space="preserve">${t}</t></is></c>`;
}

function nomeAba(nome) {
  const limpo = String(nome ?? 'Planilha').replace(/[[\]:*?/\\]/g, ' ').trim().slice(0, 31);
  return limpo || 'Planilha';
}

export function montarPlanilhaXml({ cabecalho = [], colunas, linhas, total = null, rodape = [] }) {
  const out = [];
  let r = 0;
  const linha = (celulas) => { r += 1; out.push(`<row r="${r}">${celulas.join('')}</row>`); };
  cabecalho.forEach((texto, i) => linha([celula(`A${r + 1}`, texto, 'texto', i === 0 ? 'titulo' : false)]));
  if (cabecalho.length) { r += 1; } // linha em branco
  const linhaCabecalho = r + 1;
  linha(colunas.map((c, i) => celula(`${colunaLetra(i)}${r + 1}`, c.titulo, 'texto', true)));
  for (const valores of linhas) {
    linha(colunas.map((c, i) => celula(`${colunaLetra(i)}${r + 1}`, valores[i], c.tipo ?? 'texto', false)));
  }
  if (total) linha(colunas.map((c, i) => celula(`${colunaLetra(i)}${r + 1}`, total[i], c.tipo ?? 'texto', true)));
  if (rodape.length) r += 1;
  rodape.forEach((texto) => linha([celula(`A${r + 1}`, texto, 'texto', false)]));

  const ultimaCol = colunaLetra(Math.max(colunas.length, 1) - 1);
  const cols = colunas.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${Number(c.largura ?? 16)}" customWidth="1"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<dimension ref="A1:${ultimaCol}${Math.max(r, 1)}"/>
<sheetViews><sheetView workbookViewId="0"><pane ySplit="${linhaCabecalho}" topLeftCell="A${linhaCabecalho + 1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData>${out.join('')}</sheetData>
<pageMargins left="0.5" right="0.5" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>
</worksheet>`;
}

// ─── ZIP ────────────────────────────────────────────────────────────────────

function dataDos(d = new Date()) {
  const hora = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const data = ((Math.max(d.getFullYear(), 1980) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  return { hora, data };
}

export function montarZip(arquivos) {
  const { hora, data } = dataDos();
  const locais = [];
  const centrais = [];
  let offset = 0;
  for (const { nome, conteudo } of arquivos) {
    const bruto = Buffer.isBuffer(conteudo) ? conteudo : Buffer.from(conteudo, 'utf8');
    const comprimido = deflateRawSync(bruto, { level: 6 });
    const nomeBuf = Buffer.from(nome, 'utf8');
    const crc = crc32(bruto) >>> 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // versão necessária
    local.writeUInt16LE(0x0800, 6); // nomes em UTF-8
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(hora, 10);
    local.writeUInt16LE(data, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comprimido.length, 18);
    local.writeUInt32LE(bruto.length, 22);
    local.writeUInt16LE(nomeBuf.length, 26);
    local.writeUInt16LE(0, 28);
    locais.push(local, nomeBuf, comprimido);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4); // versão que gerou
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(hora, 12);
    central.writeUInt16LE(data, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comprimido.length, 20);
    central.writeUInt32LE(bruto.length, 24);
    central.writeUInt16LE(nomeBuf.length, 28);
    central.writeUInt16LE(0, 30); // extra
    central.writeUInt16LE(0, 32); // comentário
    central.writeUInt16LE(0, 34); // disco
    central.writeUInt16LE(0, 36); // atributos internos
    central.writeUInt32LE(0, 38); // atributos externos
    central.writeUInt32LE(offset, 42);
    centrais.push(central, nomeBuf);
    offset += local.length + nomeBuf.length + comprimido.length;
  }
  const diretorio = Buffer.concat(centrais);
  const fim = Buffer.alloc(22);
  fim.writeUInt32LE(0x06054b50, 0);
  fim.writeUInt16LE(0, 4);
  fim.writeUInt16LE(0, 6);
  fim.writeUInt16LE(arquivos.length, 8);
  fim.writeUInt16LE(arquivos.length, 10);
  fim.writeUInt32LE(diretorio.length, 12);
  fim.writeUInt32LE(offset, 16);
  fim.writeUInt16LE(0, 20);
  return Buffer.concat([...locais, diretorio, fim]);
}

// Lê um ZIP gerado por montarZip (usado nos testes para conferir o conteúdo).
export async function lerZip(buf) {
  const { inflateRawSync } = await import('node:zlib');
  const arquivos = {};
  let p = 0;
  while (buf.readUInt32LE(p) === 0x04034b50) {
    const metodo = buf.readUInt16LE(p + 8);
    const tam = buf.readUInt32LE(p + 18);
    const nLen = buf.readUInt16LE(p + 26);
    const xLen = buf.readUInt16LE(p + 28);
    const nome = buf.subarray(p + 30, p + 30 + nLen).toString('utf8');
    const dados = buf.subarray(p + 30 + nLen + xLen, p + 30 + nLen + xLen + tam);
    arquivos[nome] = metodo === 8 ? inflateRawSync(dados) : Buffer.from(dados);
    p += 30 + nLen + xLen + tam;
  }
  return arquivos;
}

// ─── Pacote .xlsx ───────────────────────────────────────────────────────────

export function gerarXlsx({ aba = 'Planilha', titulo = '', autor = 'MalloSales CRM', ...planilha }) {
  const nome = nomeAba(aba);
  const agora = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const arquivos = [
    { nome: '[Content_Types].xml', conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>` },
    { nome: '_rels/.rels', conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>` },
    { nome: 'docProps/core.xml', conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:dcmitype="http://purl.org/dc/dcmitype/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
<dc:title>${escaparXml(titulo || nome)}</dc:title><dc:creator>${escaparXml(autor)}</dc:creator>
<dcterms:created xsi:type="dcterms:W3CDTF">${agora}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${agora}</dcterms:modified>
</cp:coreProperties>` },
    { nome: 'docProps/app.xml', conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>MalloSales CRM</Application></Properties>` },
    { nome: 'xl/workbook.xml', conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<bookViews><workbookView/></bookViews>
<sheets><sheet name="${escaparXml(nome)}" sheetId="1" r:id="rId1"/></sheets>
</workbook>` },
    { nome: 'xl/_rels/workbook.xml.rels', conteudo: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>` },
    { nome: 'xl/styles.xml', conteudo: STYLES },
    { nome: 'xl/worksheets/sheet1.xml', conteudo: montarPlanilhaXml(planilha) },
  ];
  return montarZip(arquivos);
}

export const TIPO_XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
