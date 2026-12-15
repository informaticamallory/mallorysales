// Campos do cadastro completo de produto (planilha "Portal Vendas - CADASTRO DE PRODUTOS"), em três grupos:
// geral, caixa individual e caixa master. Fonte única para o cadastro (Admin), a importação e a migração 015.
// Pesos, medidas e volumes são guardados como vieram, com a unidade ao lado (KG, CM, L...). Nenhum cálculo os usa ainda.

const N = 'numero';
const T = 'texto';
const U = 'unidade';

export const CAMPOS_MEDIDAS = [
  // Geral
  { c: 'grupo_mercadoria_codigo', tipo: T, max: 20, rotulo: 'Cód. grupo', grupo: 'geral' },
  { c: 'centro', tipo: T, max: 60, rotulo: 'Centros', grupo: 'geral' },
  { c: 'linha_produto', tipo: T, max: 100, rotulo: 'Linha de produtos', grupo: 'geral' },
  { c: 'familia_produto', tipo: T, max: 100, rotulo: 'Família de produtos', grupo: 'geral' },
  { c: 'curva_abc', tipo: T, max: 5, rotulo: 'Curva ABC', grupo: 'geral' },
  { c: 'curva_abc_descricao', tipo: T, max: 100, rotulo: 'Desc. curva ABC', grupo: 'geral' },
  { c: 'fabricado', tipo: T, max: 60, rotulo: 'Fabricado em', grupo: 'geral' },
  // Caixa individual
  { c: 'codigo_barras', tipo: T, max: 20, rotulo: 'EAN/GTIN 13', grupo: 'individual' },
  { c: 'peso_liquido', tipo: N, rotulo: 'Peso líquido', grupo: 'individual' },
  { c: 'peso_bruto', tipo: N, rotulo: 'Peso bruto', grupo: 'individual' },
  { c: 'unidade_peso', tipo: U, rotulo: 'UM peso', grupo: 'individual' },
  { c: 'comprimento', tipo: N, rotulo: 'Comprimento', grupo: 'individual' },
  { c: 'largura', tipo: N, rotulo: 'Largura', grupo: 'individual' },
  { c: 'altura', tipo: N, rotulo: 'Altura', grupo: 'individual' },
  { c: 'unidade_dimensao', tipo: U, rotulo: 'UM dimensões', grupo: 'individual' },
  { c: 'volume', tipo: N, rotulo: 'Volume', grupo: 'individual' },
  { c: 'unidade_volume', tipo: U, rotulo: 'UM volume', grupo: 'individual' },
  // Caixa master (coletiva)
  { c: 'gtin_master', tipo: T, max: 20, rotulo: 'GTIN 14 (caixa master)', grupo: 'master' },
  { c: 'unidades_caixa_master', tipo: 'inteiro', rotulo: 'Unid. por caixa', grupo: 'master' },
  { c: 'master_peso_liquido', tipo: N, rotulo: 'Peso líquido (master)', grupo: 'master' },
  { c: 'master_peso_bruto', tipo: N, rotulo: 'Peso bruto (master)', grupo: 'master' },
  { c: 'master_unidade_peso', tipo: U, rotulo: 'UM peso (master)', grupo: 'master' },
  { c: 'master_comprimento', tipo: N, rotulo: 'Comprimento (master)', grupo: 'master' },
  { c: 'master_largura', tipo: N, rotulo: 'Largura (master)', grupo: 'master' },
  { c: 'master_altura', tipo: N, rotulo: 'Altura (master)', grupo: 'master' },
  { c: 'master_unidade_dimensao', tipo: U, rotulo: 'UM dimensões (master)', grupo: 'master' },
  { c: 'master_volume', tipo: N, rotulo: 'Volume (master)', grupo: 'master' },
  { c: 'master_unidade_volume', tipo: U, rotulo: 'UM volume (master)', grupo: 'master' },
];



// Converte um valor de entrada; lança Error com mensagem para o usuário. undefined = campo não enviado.
export function valorMedida(f, v) {
  if (v === undefined) return undefined;
  const t = v == null ? '' : String(v).trim();
  if (!t) return null;
  if (f.tipo === T) {
    if (t.length > f.max) throw new Error(`${f.rotulo} com no máximo ${f.max} caracteres.`);
    return t;
  }
  if (f.tipo === U) {
    if (t.length > 10) throw new Error(`${f.rotulo} com no máximo 10 caracteres.`);
    return t.toUpperCase();
  }
  const n = Number(t.replace(/\s/g, '').replace(',', '.'));
  if (!Number.isFinite(n) || n < 0) throw new Error(`${f.rotulo} inválido: ${t}.`);
  if (f.tipo === 'inteiro') {
    if (!Number.isInteger(n)) throw new Error(`${f.rotulo} precisa ser um número inteiro.`);
    return n;
  }
  if (n >= 1e10) throw new Error(`${f.rotulo} muito grande: ${t}.`);
  return Math.round(n * 10000) / 10000; // a planilha traz ruído de ponto flutuante (6.4459999999999997)
}

// Comparação para saber se mudou: números pelo valor (o banco devolve "0.6800").
export function igualMedida(f, a, b) {
  if (a == null || a === '' || b == null || b === '') return (a == null || a === '') && (b == null || b === '');
  if (f.tipo === N || f.tipo === 'inteiro') return Number(a) === Number(b);
  return String(a) === String(b);
}

export const saidaMedida = (f, v) => (v == null ? null : f.tipo === N || f.tipo === 'inteiro' ? Number(v) : v);
