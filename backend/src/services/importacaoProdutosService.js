// Importação da planilha "Portal Vendas - CADASTRO DE PRODUTOS" (só Admin). Modo "previa" não grava nada;
// "aplicar" grava numa transação. Cód. SAP é a chave: código novo cria o produto (ativo), código existente
// atualiza só as colunas preenchidas — célula em branco mantém o valor que já está no cadastro.
// O cabeçalho é a linha com "Cód. SAP". Colunas de UM que se repetem (UM Peso, UM Dimensões, UM Volume)
// são da caixa individual até "Cód. EAN/GTIN 128"; depois disso, da caixa master.
// O mesmo Cód. SAP em várias linhas (um por centro/planta) vira um produto só: Centro guarda todos os centros
// ("B102, B112") e Fabricado guarda os centros marcados como fabricados. Se outra coluna divergir, é erro.
// Arquivo com várias abas: vale a aba cujo cabeçalho "Cód. SAP" tem mais colunas do modelo (ex.: "Cadastro produtos").
// NCM: precisa estar cadastrado (Admin → NCM e IPI); se não estiver, o produto entra sem NCM e a prévia avisa.
import { getPool } from '../db/pool.js';
import { badRequest, HttpError } from '../utils/http.js';
import { lerAbasPlanilha } from '../utils/planilhaLeitor.js';
import { igualCampoProduto, normalizarNcm, registrarEvento } from './adminCadastrosService.js';
import { exigirAdmin } from './acesso.js';
import { CAMPOS_MEDIDAS, valorMedida } from './produtoMedidas.js';

const TAMANHO_MAX = 5 * 1024 * 1024;
const LINHAS_MAX = 5000;
const texto = (v) => (v == null ? '' : String(v).trim());
const chave = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const COLUNAS = {
  CODSAP: 'codigo', PRODUTO: 'descricao', CODGRUPO: 'grupo_mercadoria_codigo', GRUPODEMERCADORIAS: 'categoria', CENTRO: 'centro',
  UMPRODUTO: 'unidade', LINHADEPRODUTOS: 'linha_produto', FAMILIADEPRODUTOS: 'familia_produto', CURVAABC: 'curva_abc',
  DESCCURVAABC: 'curva_abc_descricao', FABRICADO: 'fabricado', NCM: 'ncm_codigo', CODEANGTIN13: 'codigo_barras',
  PESOLIQUNIT: 'peso_liquido', PESOBRUTOUNIT: 'peso_bruto', COMPRIMENTOUNIT: 'comprimento', LARGURAUNIT: 'largura',
  ALTURAUNIT: 'altura', VOLUMEUNIT: 'volume',
  CODEANGTIN128: 'gtin_master', CODEANGTIN14: 'gtin_master', UNIDPORCAIXA: 'unidades_caixa_master',
  PESOLIQCXMASTER: 'master_peso_liquido', PESOBRUTOCXMASTER: 'master_peso_bruto', COMPRIMENTOCXMASTER: 'master_comprimento',
  LARGURACXMASTER: 'master_largura', ALTURACXMASTER: 'master_altura', VOLUMECXMASTER: 'master_volume',
};
const UNIDADES = { UMPESO: 'unidade_peso', UMDIMENSOES: 'unidade_dimensao', UMVOLUME: 'unidade_volume' };
const MEDIDA = new Map(CAMPOS_MEDIDAS.map((m) => [m.c, m]));
const ROTULO = {
  codigo: 'Cód. SAP', descricao: 'Produto', categoria: 'Grupo de mercadorias', unidade: 'UM produto', ncm_codigo: 'NCM',
  ...Object.fromEntries(CAMPOS_MEDIDAS.map((m) => [m.c, m.rotulo])),
};
const GERAIS = [['descricao', 180], ['categoria', 100]];

function decodificar(body) {
  const b64 = texto(body?.conteudo_base64).replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!b64) throw badRequest('Envie a planilha (.xlsx ou .csv).');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw badRequest('A planilha está vazia.');
  if (buf.length > TAMANHO_MAX) throw new HttpError(413, 'Planilha acima de 5 MB.');
  return buf;
}

const reconhecida = (c) => Boolean(COLUNAS[chave(c)] || UNIDADES[chave(c)]);
function lerLinhas(body) {
  let abas;
  try {
    abas = lerAbasPlanilha(decodificar(body), texto(body?.nome_arquivo));
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw badRequest(e.message || 'Não foi possível ler a planilha.');
  }
  // A aba do cadastro: a que tem o cabeçalho "Cód. SAP" com mais colunas do modelo.
  let matriz = null;
  let iCab = -1;
  let melhor = 0;
  for (const { linhas } of abas) {
    const i = linhas.slice(0, 20).findIndex((l) => l.some((c) => chave(c) === 'CODSAP'));
    const n = i < 0 ? 0 : linhas[i].filter(reconhecida).length;
    if (n > melhor) { matriz = linhas; iCab = i; melhor = n; }
  }
  if (iCab < 0) throw badRequest('Cabeçalho não encontrado: a planilha precisa da coluna "Cód. SAP" (modelo CADASTRO DE PRODUTOS).');
  const mapa = [];
  let master = false;
  matriz[iCab].forEach((c, i) => {
    const k = chave(c);
    if (k === 'CODEANGTIN128' || k === 'CODEANGTIN14' || k === 'UNIDPORCAIXA') master = true;
    const campo = COLUNAS[k] ?? (UNIDADES[k] ? `${master ? 'master_' : ''}${UNIDADES[k]}` : null);
    if (campo && !mapa.some((m) => m.campo === campo)) mapa.push({ i, campo });
  });
  if (!mapa.some((m) => m.campo === 'descricao')) throw badRequest('Coluna "Produto" não encontrada.');
  const linhas = [];
  for (let n = iCab + 1; n < matriz.length; n += 1) {
    const r = { linha: n + 1 };
    for (const { i, campo } of mapa) r[campo] = texto(matriz[n][i]);
    if (mapa.every(({ campo }) => !r[campo])) continue;
    linhas.push(r);
  }
  if (linhas.length > LINHAS_MAX) throw badRequest(`A planilha tem ${linhas.length} linhas; o limite é ${LINHAS_MAX}.`);
  return juntarCentros(linhas);
}

const POR_CENTRO = new Set(['centro', 'fabricado']);
function juntarCentros(linhas) {
  const saida = [];
  const porCodigo = new Map();
  for (const r of linhas) {
    // Fabricado marcado (X, S, Sim) num centro: guarda o centro; sem centro, guarda a marca.
    r.fabricado = r.fabricado ? (r.centro || r.fabricado) : '';
    const k = r.codigo.toUpperCase();
    const prim = k ? porCodigo.get(k) : null;
    if (!prim) { if (k) porCodigo.set(k, r); r.linhas = [r.linha]; saida.push(r); continue; }
    const diferentes = Object.keys(r).filter((c) => !POR_CENTRO.has(c) && c !== 'linha' && c !== 'linhas' && chave(r[c]) !== chave(prim[c]));
    if (diferentes.length) {
      r.divergente = { linha: prim.linha, colunas: diferentes.map((c) => ROTULO[c] ?? c) };
      saida.push(r);
      continue;
    }
    const junta = (a, b) => [...new Set([...a.split(', '), b].filter(Boolean))].join(', ');
    prim.centro = junta(prim.centro, r.centro);
    prim.fabricado = junta(prim.fabricado, r.fabricado);
    prim.linhas.push(r.linha);
  }
  return saida;
}

async function analisar(conn, body) {
  const linhas = lerLinhas(body);
  const [produtos] = await conn.query('SELECT * FROM produtos');
  const [ncms] = await conn.query('SELECT codigo FROM ncm');
  const ncmCadastrado = new Set(ncms.map((n) => n.codigo));
  const porCodigo = new Map(produtos.map((p) => [String(p.codigo_sap).toUpperCase(), p]));
  const vistos = new Map();
  const resultado = [];
  for (const r of linhas) {
    const erros = [];
    const codigo = r.codigo.toUpperCase();
    if (!codigo) erros.push('Cód. SAP vazio.');
    else if (codigo.length > 40) erros.push('Cód. SAP com mais de 40 caracteres.');
    if (r.divergente) erros.push(`Cód. SAP repetido (linha ${r.divergente.linha}) com dados diferentes em: ${r.divergente.colunas.join(', ')}.`);
    else if (codigo && vistos.has(codigo)) erros.push(`Cód. SAP repetido (já está na linha ${vistos.get(codigo)}).`);
    else if (codigo) vistos.set(codigo, r.linha);
    const existente = codigo ? porCodigo.get(codigo) : null;

    // Só entram as células preenchidas: em branco = manter o que já existe.
    const dados = {};
    for (const [c, max] of GERAIS) {
      if (!r[c]) continue;
      if (r[c].length > max) erros.push(`${ROTULO[c]} com mais de ${max} caracteres.`);
      else dados[c] = r[c];
    }
    if (r.unidade) {
      if (r.unidade.length > 10) erros.push('UM produto com mais de 10 caracteres.');
      else dados.unidade = r.unidade.toUpperCase();
    }
    for (const [c, v] of Object.entries(r)) {
      const m = MEDIDA.get(c);
      if (!m || !v) continue;
      try { dados[c] = valorMedida(m, v); } catch (e) { erros.push(e.message); }
    }
    if (!existente && !dados.descricao) erros.push('Produto (descrição) vazio para um código novo.');
    const avisos = r.linhas?.length > 1 ? [`Mesmo produto nas linhas ${r.linhas.join(', ')} (um por centro): centros ${r.centro}.`] : [];
    if (r.ncm_codigo) {
      let ncm = null;
      try { ncm = normalizarNcm(r.ncm_codigo); } catch { erros.push(`NCM inválido: "${r.ncm_codigo}" (precisa de 8 dígitos).`); }
      if (ncm && ncmCadastrado.has(ncm)) dados.ncm_codigo = ncm;
      else if (ncm) avisos.push(`NCM ${r.ncm_codigo} não está cadastrado: ${existente ? 'o NCM do produto não muda' : 'o produto entra sem NCM'}. Cadastre-o em NCM e IPI e importe de novo.`);
    }

    let acao = 'ERRO';
    let mudancas = [];
    if (!erros.length) {
      if (existente) {
        mudancas = Object.keys(dados).filter((c) => !igualCampoProduto(c, dados[c], existente[c]));
        acao = mudancas.length ? 'ATUALIZAR' : 'SEM_MUDANCA';
      } else {
        acao = 'CRIAR';
      }
    }
    resultado.push({ linha: r.linha, codigo, avisos, descricao: dados.descricao ?? existente?.descricao ?? '', acao, mudancas, erros, dados, existente });
  }
  const conta = (a) => resultado.filter((x) => x.acao === a).length;
  const resumo = { total: resultado.length, criar: conta('CRIAR'), atualizar: conta('ATUALIZAR'), sem_mudanca: conta('SEM_MUDANCA'), erro: conta('ERRO') };
  return { resultado, resumo };
}

const publico = (x) => ({
  linha: x.linha, codigo: x.codigo, descricao: x.descricao, acao: x.acao,
  mudancas: x.mudancas.map((c) => ROTULO[c] ?? c), erros: x.erros, avisos: x.avisos,
});

export async function importarProdutos(usuario, body = {}, modo = 'previa') {
  exigirAdmin(usuario);
  const conn = await getPool().getConnection();
  try {
    const { resultado, resumo } = await analisar(conn, body);
    if (modo !== 'aplicar') return { modo: 'previa', resumo, linhas: resultado.map(publico) };
    await conn.beginTransaction();
    try {
      for (const x of resultado) {
        if (x.acao === 'CRIAR') {
          const row = { codigo_sap: x.codigo, nome: x.dados.descricao, ativo: 1, ...x.dados };
          const colunas = Object.keys(row);
          const [r] = await conn.query(`INSERT INTO produtos (${colunas.join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`, colunas.map((c) => row[c]));
          await registrarEvento(conn, usuario, 'produto', r.insertId, 'IMPORTADO', null, row);
        } else if (x.acao === 'ATUALIZAR') {
          const mud = Object.fromEntries(x.mudancas.map((c) => [c, x.dados[c]]));
          await conn.query(`UPDATE produtos SET ${x.mudancas.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...x.mudancas.map((c) => mud[c]), x.existente.id]);
          await registrarEvento(conn, usuario, 'produto', x.existente.id, 'IMPORTADO', Object.fromEntries(x.mudancas.map((c) => [c, x.existente[c]])), mud);
        }
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return { modo: 'aplicar', resumo, linhas: resultado.map(publico) };
  } finally {
    conn.release();
  }
}
