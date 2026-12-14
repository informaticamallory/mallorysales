// Gerador de PDF mínimo, sem dependências: páginas A4 (retrato ou paisagem) com texto em Helvetica (WinAnsi).
// Suficiente para o espelho do pedido e para os relatórios (texto, linhas e tabelas simples).

const A4 = { w: 595.28, h: 841.89 };
const LARGURA_MEDIA = { normal: 0.5, negrito: 0.55 }; // aproximação da largura média por pt de fonte

// Converte para bytes WinAnsi (Latin-1 cobre os acentos do português); fora disso vira "?".
function winAnsi(texto) {
  const s = String(texto ?? '').replace(/[–—]/g, '-').replace(/[‘’]/g, "'").replace(/[“”]/g, '"');
  const bytes = [];
  for (const ch of s) {
    const c = ch.codePointAt(0);
    bytes.push(c < 256 && c >= 32 ? c : c === 9 ? 32 : 63);
  }
  return Buffer.from(bytes);
}

function escapar(buf) {
  const out = [];
  for (const b of buf) {
    if (b === 0x28 || b === 0x29 || b === 0x5c) out.push(0x5c);
    out.push(b);
  }
  return Buffer.from(out).toString('latin1');
}

export class DocumentoPdf {
  // paisagem (Etapa 5): A4 deitado, para relatórios com muitas colunas.
  // aoNovaPagina: chamado depois de abrir cada página nova (ex.: repetir o cabeçalho da tabela).
  constructor({ paisagem = false } = {}) {
    this.largura = paisagem ? A4.h : A4.w;
    this.altura = paisagem ? A4.w : A4.h;
    this.aoNovaPagina = null;
    this.paginas = [];
    this.novaPagina();
  }

  novaPagina() {
    this.atual = [];
    this.paginas.push(this.atual);
    this.y = this.altura - 50;
    if (this.aoNovaPagina) this.aoNovaPagina(this);
  }

  garantir(altura) {
    if (this.y - altura < 50) this.novaPagina();
  }

  texto(x, y, conteudo, { tamanho = 10, negrito = false } = {}) {
    this.atual.push(`BT /${negrito ? 'F2' : 'F1'} ${tamanho} Tf ${x.toFixed(2)} ${y.toFixed(2)} Td (${escapar(winAnsi(conteudo))}) Tj ET`);
  }

  linha(x1, y1, x2, y2, espessura = 0.5) {
    this.atual.push(`${espessura} w ${x1.toFixed(2)} ${y1.toFixed(2)} m ${x2.toFixed(2)} ${y2.toFixed(2)} l S`);
  }

  // Corta o texto para caber na largura (em pt).
  static caber(conteudo, largura, { tamanho = 10, negrito = false } = {}) {
    const s = String(conteudo ?? '');
    const max = Math.floor(largura / (tamanho * LARGURA_MEDIA[negrito ? 'negrito' : 'normal']));
    return s.length > max ? `${s.slice(0, Math.max(0, max - 1))}…`.replace('…', '.') : s;
  }

  // Parágrafo com quebra de linha por palavra.
  paragrafo(x, conteudo, largura, opcoes = {}) {
    const tamanho = opcoes.tamanho ?? 10;
    const max = Math.max(10, Math.floor(largura / (tamanho * LARGURA_MEDIA[opcoes.negrito ? 'negrito' : 'normal'])));
    const linhas = [];
    for (const bloco of String(conteudo ?? '').split(/\r?\n/)) {
      let atual = '';
      for (const palavra of bloco.split(/\s+/)) {
        if ((`${atual} ${palavra}`).trim().length > max) {
          if (atual) linhas.push(atual);
          atual = palavra.length > max ? palavra.slice(0, max) : palavra;
        } else atual = `${atual} ${palavra}`.trim();
      }
      linhas.push(atual);
    }
    for (const l of linhas) {
      this.garantir(tamanho + 4);
      this.texto(x, this.y, l, opcoes);
      this.y -= tamanho + 4;
    }
  }

  toBuffer() {
    const objetos = [];
    const add = (conteudo) => { objetos.push(conteudo); return objetos.length; };
    const catalogo = add(null);
    const paginasId = add(null);
    const f1 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
    const f2 = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
    const kids = [];
    this.paginas.forEach((cmds, i) => {
      const rodape = `BT /F1 8 Tf ${(this.largura - 90).toFixed(2)} 25 Td (${escapar(winAnsi(`Página ${i + 1} de ${this.paginas.length}`))}) Tj ET`;
      const stream = Buffer.from([...cmds, rodape].join('\n'), 'latin1');
      const conteudo = add(`<< /Length ${stream.length} >>\nstream\n${stream.toString('latin1')}\nendstream`);
      kids.push(add(`<< /Type /Page /Parent ${paginasId} 0 R /MediaBox [0 0 ${this.largura} ${this.altura}] /Resources << /Font << /F1 ${f1} 0 R /F2 ${f2} 0 R >> >> /Contents ${conteudo} 0 R >>`));
    });
    objetos[catalogo - 1] = `<< /Type /Catalog /Pages ${paginasId} 0 R >>`;
    objetos[paginasId - 1] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;

    let saida = '%PDF-1.4\n%\xE2\xE3\xCF\xD3\n';
    const offsets = [];
    objetos.forEach((obj, i) => {
      offsets.push(Buffer.byteLength(saida, 'latin1'));
      saida += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    });
    const xref = Buffer.byteLength(saida, 'latin1');
    saida += `xref\n0 ${objetos.length + 1}\n0000000000 65535 f \n`;
    saida += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
    saida += `trailer\n<< /Size ${objetos.length + 1} /Root ${catalogo} 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(saida, 'latin1');
  }
}

export const A4_PAGINA = A4;
