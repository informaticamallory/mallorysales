// Etapa 4 — gera os ícones PNG do PWA (sem dependências: PNG montado à mão com node:zlib).
// Uso: node scripts/gerar-icones.mjs   (grava em public/icons/)
// Desenho: quadrado âmbar (cor primária do app, #f59e0b) com um "M" branco.
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const destino = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'icons');
const AMBAR = [0xf5, 0x9e, 0x0b];
const BRANCO = [0xff, 0xff, 0xff];

// ── PNG ──────────────────────────────────────────────────────────────────
const TABELA_CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const b of buf) c = TABELA_CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function bloco(tipo, dados) {
  const tam = Buffer.alloc(4);
  tam.writeUInt32BE(dados.length);
  const corpo = Buffer.concat([Buffer.from(tipo, 'ascii'), dados]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(corpo));
  return Buffer.concat([tam, corpo, crc]);
}
function png(largura, altura, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(largura, 0);
  ihdr.writeUInt32BE(altura, 4);
  ihdr[8] = 8; // bits por canal
  ihdr[9] = 6; // RGBA
  const linhas = Buffer.alloc((largura * 4 + 1) * altura);
  for (let y = 0; y < altura; y += 1) {
    linhas[y * (largura * 4 + 1)] = 0; // filtro "nenhum"
    rgba.copy(linhas, y * (largura * 4 + 1) + 1, y * largura * 4, (y + 1) * largura * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    bloco('IHDR', ihdr),
    bloco('IDAT', deflateSync(linhas, { level: 9 })),
    bloco('IEND', Buffer.alloc(0)),
  ]);
}

// ── Desenho ──────────────────────────────────────────────────────────────
// "M" em coordenadas 0..1 (x para a direita, y para baixo).
const M = [[0, 1], [0, 0], [0.22, 0], [0.5, 0.48], [0.78, 0], [1, 0], [1, 1], [0.8, 1], [0.8, 0.36], [0.56, 0.76], [0.44, 0.76], [0.2, 0.36], [0.2, 1]];

function dentroPoligono(x, y, pts) {
  let dentro = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i, i += 1) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

function dentroRetanguloArredondado(x, y, s, r) {
  if (r <= 0) return x >= 0 && y >= 0 && x <= s && y <= s;
  const cx = Math.min(Math.max(x, r), s - r);
  const cy = Math.min(Math.max(y, r), s - r);
  return (x - cx) ** 2 + (y - cy) ** 2 <= r * r;
}

// raio: arredondamento do fundo (fração do tamanho); glifo: largura do "M" (fração do tamanho).
function desenhar(tamanho, { raio, glifo }) {
  const rgba = Buffer.alloc(tamanho * tamanho * 4);
  const larg = tamanho * glifo;
  const alt = larg * 0.84;
  const ox = (tamanho - larg) / 2;
  const oy = (tamanho - alt) / 2;
  const pontos = M.map(([x, y]) => [ox + x * larg, oy + y * alt]);
  const AMOSTRAS = 4; // 4x4 por pixel (antisserrilhado)
  for (let py = 0; py < tamanho; py += 1) {
    for (let px = 0; px < tamanho; px += 1) {
      let fundo = 0;
      let letra = 0;
      for (let sy = 0; sy < AMOSTRAS; sy += 1) {
        for (let sx = 0; sx < AMOSTRAS; sx += 1) {
          const x = px + (sx + 0.5) / AMOSTRAS;
          const y = py + (sy + 0.5) / AMOSTRAS;
          if (dentroRetanguloArredondado(x, y, tamanho, raio * tamanho)) {
            fundo += 1;
            if (dentroPoligono(x, y, pontos)) letra += 1;
          }
        }
      }
      const total = AMOSTRAS * AMOSTRAS;
      const a = fundo / total;
      const t = fundo ? letra / fundo : 0;
      const i = (py * tamanho + px) * 4;
      for (let c = 0; c < 3; c += 1) rgba[i + c] = Math.round(AMBAR[c] * (1 - t) + BRANCO[c] * t);
      rgba[i + 3] = Math.round(a * 255);
    }
  }
  return png(tamanho, tamanho, rgba);
}

mkdirSync(destino, { recursive: true });
const arquivos = {
  'icon-192.png': desenhar(192, { raio: 0.22, glifo: 0.56 }),
  'icon-512.png': desenhar(512, { raio: 0.22, glifo: 0.56 }),
  // maskable: fundo cheio e o "M" dentro da zona segura (círculo central de 80%).
  'icon-maskable-512.png': desenhar(512, { raio: 0, glifo: 0.46 }),
  // iOS aplica a própria máscara: fundo cheio, sem transparência.
  'apple-touch-icon.png': desenhar(180, { raio: 0, glifo: 0.56 }),
};
for (const [nome, conteudo] of Object.entries(arquivos)) {
  writeFileSync(join(destino, nome), conteudo);
  console.log(`${nome}: ${conteudo.length} bytes`);
}
