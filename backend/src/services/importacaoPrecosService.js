// Importação da tabela de preços do SAP (condição ZBTA, chave País dest./RegiãoCent/Cliente/Material) — migração 020.
//
// 1) Preços (layout do portal: tabela, cliente, material, valido_de, valido_ate, montante...):
//    - "tabela" A924 = hierarquia (cliente = PL-..., GS-..., numérico) ou A925 = cliente (código do cliente);
//    - cada chave (cliente) é uma tabela de preço do CRM com código de referência = chave; chave nova cria a tabela;
//    - cada linha é o preço do material com vigência (de/até). Preço com mesma data de início é atualizado; preço que
//      começa depois encerra o anterior no dia anterior (como o SAP). Preço já em vigor não muda de valor.
//    - o desconto máximo não vem da planilha: produto novo na tabela entra com 0%.
// 2) Cliente × tabelas (COD CLIENTE, TABELA = A925 + código ou A924 + hierarquia): monta a ordem de busca do cliente:
//    A925 (cliente) → PL → GS → demais; a primeira vira a tabela do cadastro do cliente.
// Primeiro a prévia (nada é gravado); depois "aplicar" grava as linhas sem erro, numa transação.
import { getPool } from '../db/pool.js';
import { badRequest, HttpError } from '../utils/http.js';
import { lerAbasPlanilha } from '../utils/planilhaLeitor.js';
import { hojeOperacao } from '../utils/datas.js';
import { registrarEvento } from './adminCadastrosService.js';
import { exigirAdmin } from './acesso.js';

const TAMANHO_MAX = 10 * 1024 * 1024;
const LINHAS_MAX = 60000;
const LINHAS_NA_PREVIA = 300;
export const texto = (v) => (v == null ? '' : String(v).trim());
const chave = (v) => texto(v).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const dataBr = (d) => (d ? d.split('-').reverse().join('/') : 'sem fim');
const reais = (n) => Number(n).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

// Código da tabela (chave do SAP): numérico sem zeros à esquerda (0000003116 = 3116), texto em maiúsculas.
export const codigoTabela = (v) => { const s = texto(v); return /^\d+$/.test(s) ? String(Number(s)) : s.toUpperCase(); };
// Ordem de busca: A925 (cliente) → hierarquia PL → hierarquia GS → demais.
const rank = (tipo, codigo) => (tipo === 'A925' ? 0 : codigo.startsWith('PL-') ? 1 : codigo.startsWith('GS-') ? 2 : 3);

function diaAnterior(d) {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

// Data da célula: número de série do Excel, DD/MM/AAAA ou AAAA-MM-DD.
export function dataCelula(v) {
  const s = texto(v);
  if (!s) return null;
  let iso = null;
  if (/^\d+(\.\d+)?$/.test(s)) iso = new Date(Date.UTC(1899, 11, 30) + Math.floor(Number(s)) * 86400000).toISOString().slice(0, 10);
  else if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) iso = s.split('/').reverse().join('-');
  else if (/^\d{4}-\d{2}-\d{2}/.test(s)) iso = s.slice(0, 10);
  if (!iso || Number.isNaN(Date.parse(`${iso}T00:00:00Z`)) || new Date(`${iso}T00:00:00Z`).toISOString().slice(0, 10) !== iso) return undefined;
  return iso;
}

export function lerMatriz(body, colunasObrigatorias, nomeModelo) {
  const b64 = texto(body?.conteudo_base64).replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!b64) throw badRequest('Envie a planilha (.xlsx ou .csv).');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw badRequest('A planilha está vazia.');
  if (buf.length > TAMANHO_MAX) throw new HttpError(413, 'Planilha acima de 10 MB.');
  let abas;
  try {
    abas = lerAbasPlanilha(buf, texto(body?.nome_arquivo));
  } catch (e) {
    throw badRequest(e.message || 'Não foi possível ler a planilha.');
  }
  for (const { linhas } of abas) {
    const i = linhas.slice(0, 20).findIndex((l) => colunasObrigatorias.every((c) => l.some((x) => chave(x) === c)));
    if (i < 0) continue;
    const idx = Object.fromEntries(linhas[i].map((c, j) => [chave(c), j]).reverse());
    const dados = linhas.slice(i + 1).map((l, j) => ({ linha: i + j + 2, l })).filter(({ l }) => l.some((c) => texto(c)));
    if (dados.length > LINHAS_MAX) throw badRequest(`Planilha com mais de ${LINHAS_MAX} linhas.`);
    return { idx, dados };
  }
  throw badRequest(`Cabeçalho não encontrado: a planilha precisa das colunas ${nomeModelo}.`);
}

export const resumir = (resultado) => {
  const conta = (a) => resultado.filter((x) => x.acao === a).length;
  return { total: resultado.length, criar: conta('CRIAR'), atualizar: conta('ATUALIZAR'), sem_mudanca: conta('SEM_MUDANCA'), erro: conta('ERRO') };
};

// Prévia enxuta: todas as linhas com erro e as primeiras demais.
export function linhasPublicas(resultado, publico) {
  const erros = resultado.filter((x) => x.acao === 'ERRO');
  const outras = resultado.filter((x) => x.acao !== 'ERRO').slice(0, LINHAS_NA_PREVIA);
  const avisos = resultado.length - erros.length > outras.length
    ? [`A lista mostra as ${outras.length} primeiras linhas sem erro (de ${resultado.length - erros.length}); o resumo conta todas.`] : [];
  return { linhas: [...erros, ...outras].sort((a, b) => a.linha - b.linha).map(publico), avisos };
}

// ── 1) Preços ────────────────────────────────────────────────────────────

async function analisarPrecos(conn, body) {
  const { idx, dados } = lerMatriz(body, ['TABELA', 'CLIENTE', 'MATERIAL', 'VALIDODE', 'VALIDOATE', 'MONTANTE'],
    '"tabela", "cliente", "material", "valido_de", "valido_ate" e "montante" (exportação do portal)');
  const col = (l, nome) => (idx[nome] == null ? '' : texto(l[idx[nome]]));
  const hoje = hojeOperacao();

  const [tabelas] = await conn.query('SELECT id, codigo_sap, tipo_sap, nome, ativa FROM tabelas_preco');
  const tabelaPorCodigo = new Map(tabelas.filter((t) => t.codigo_sap).map((t) => [codigoTabela(t.codigo_sap), t]));
  const [produtos] = await conn.query('SELECT id, codigo_sap, COALESCE(descricao, nome) AS descricao, ativo FROM produtos WHERE codigo_sap IS NOT NULL');
  const produtoPorCodigo = new Map(produtos.map((p) => [String(p.codigo_sap).trim().toUpperCase(), p]));
  const [itens] = await conn.query('SELECT id, tabela_preco_id, produto_id, preco_base, ativo FROM tabela_preco_itens');
  const itemPor = new Map(itens.map((i) => [`${i.tabela_preco_id}:${i.produto_id}`, i]));
  const [vigs] = await conn.query('SELECT id, item_id, preco, vigencia_inicio, vigencia_fim FROM tabela_preco_vigencias');
  const vigsPorItem = new Map();
  for (const v of vigs) {
    if (!vigsPorItem.has(v.item_id)) vigsPorItem.set(v.item_id, []);
    vigsPorItem.get(v.item_id).push({ ...v, preco: Number(v.preco) });
  }

  // Lê e valida cada linha.
  const linhas = dados.map(({ linha, l }) => {
    const erros = [];
    const tipo = col(l, 'TABELA').toUpperCase();
    if (!['A924', 'A925'].includes(tipo)) erros.push(`Tabela "${col(l, 'TABELA')}" não é A924 (hierarquia) nem A925 (cliente).`);
    const pais = col(l, 'PAISDESTINO').toUpperCase();
    const regiao = col(l, 'REGIAOCENTRO').toUpperCase();
    if (pais && pais !== 'BR') erros.push(`País destino ${pais} (esperado BR).`);
    if (regiao && regiao !== 'CE') erros.push(`Região do centro ${regiao} (esperado CE).`);
    const moeda = col(l, 'MOEDA').toUpperCase();
    if (moeda && moeda !== 'BRL') erros.push(`Moeda ${moeda} (esperado BRL).`);
    const codigo = codigoTabela(col(l, 'CLIENTE'));
    if (!codigo) erros.push('Cliente (chave da tabela) vazio.');
    else if (codigo.length > 40) erros.push('Cliente (chave da tabela) com mais de 40 caracteres.');
    const material = col(l, 'MATERIAL').toUpperCase();
    const produto = produtoPorCodigo.get(material);
    if (!material) erros.push('Material vazio.');
    else if (!produto) erros.push(`Material ${material} não está cadastrado em Produtos.`);
    else if (!produto.ativo) erros.push(`Material ${material} está inativo em Produtos.`);
    const preco = Number(col(l, 'MONTANTE').replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
    if (!(preco > 0) || preco > 9999999999) erros.push(`Montante inválido: "${col(l, 'MONTANTE')}".`);
    const por = col(l, 'POR');
    if (por && Number(por) !== 1) erros.push(`Preço "por ${por}" unidades não é aceito (esperado por 1).`);
    const inicio = dataCelula(col(l, 'VALIDODE'));
    const fim = dataCelula(col(l, 'VALIDOATE'));
    if (!inicio) erros.push(`Válido de inválido: "${col(l, 'VALIDODE')}".`);
    if (fim === undefined) erros.push(`Válido até inválido: "${col(l, 'VALIDOATE')}".`);
    if (inicio && fim && fim < inicio) erros.push('Válido até anterior ao válido de.');
    return { linha, tipo, codigo, material, produto, preco: Math.round(preco * 100) / 100, inicio, fim: fim || null, erros, avisos: [], mudancas: [] };
  });

  // Tabelas novas (chaves que ainda não existem).
  const novas = new Map();
  for (const x of linhas) {
    if (x.erros.length || !x.codigo) continue;
    const t = tabelaPorCodigo.get(x.codigo);
    if (t) {
      if (t.tipo_sap && t.tipo_sap !== x.tipo) x.erros.push(`A tabela ${x.codigo} já está cadastrada como ${t.tipo_sap}.`);
      continue;
    }
    const n = novas.get(x.codigo) ?? { codigo: x.codigo, tipo: x.tipo, inicio: x.inicio, fim: x.fim };
    if (n.tipo !== x.tipo) x.erros.push(`A chave ${x.codigo} aparece como ${n.tipo} e como ${x.tipo}.`);
    if (x.inicio < n.inicio) n.inicio = x.inicio;
    if (!x.fim || (n.fim && x.fim > n.fim)) n.fim = x.fim;
    novas.set(x.codigo, n);
  }

  // Vigências: processa por tabela+material em ordem de início, como o SAP grava.
  const ordenadas = linhas.filter((x) => !x.erros.length).sort((a, b) =>
    a.codigo.localeCompare(b.codigo) || a.material.localeCompare(b.material) || a.inicio.localeCompare(b.inicio) || a.linha - b.linha);
  const planoItem = new Map(); // chave tabela:material → lista de vigências (existentes + planejadas)
  for (const x of ordenadas) {
    const t = tabelaPorCodigo.get(x.codigo);
    const item = t ? itemPor.get(`${t.id}:${x.produto.id}`) : null;
    const k = `${x.codigo}:${x.material}`;
    if (!planoItem.has(k)) planoItem.set(k, (item ? vigsPorItem.get(item.id) ?? [] : []).map((v) => ({ ...v })));
    const lista = planoItem.get(k);
    x.itemExistente = item ?? null;
    if (item && !item.ativo) x.avisos.push('O produto está "fora de venda" nesta tabela: o preço é gravado, mas só vale quando voltar à venda.');
    if (item && !(vigsPorItem.get(item.id) ?? []).length) x.avisos.push(`Preço sem vigência (${reais(item.preco_base)}) deixa de valer: passa a valer o preço com vigência.`);

    const mesma = lista.find((v) => v.vigencia_inicio === x.inicio);
    if (mesma) {
      if (mesma.planejada) { x.erros.push(`Repetido na planilha (linha ${mesma.planejada}) com a mesma data de início.`); continue; }
      if (mesma.preco === x.preco && (mesma.vigencia_fim ?? null) === x.fim) { x.acao = 'SEM_MUDANCA'; continue; }
      if (mesma.vigencia_inicio <= hoje && mesma.preco !== x.preco) {
        x.erros.push(`Preço em vigor desde ${dataBr(mesma.vigencia_inicio)} é ${reais(mesma.preco)}: preço já em vigor não muda. No SAP, crie uma nova vigência.`);
        continue;
      }
      if (mesma.preco !== x.preco) x.mudancas.push(`preço ${reais(mesma.preco)} → ${reais(x.preco)}`);
      if ((mesma.vigencia_fim ?? null) !== x.fim) x.mudancas.push(`fim ${dataBr(mesma.vigencia_fim)} → ${dataBr(x.fim)}`);
      x.acao = 'ATUALIZAR';
      x.atualizar = { id: mesma.id, preco: x.preco, fim: x.fim };
      Object.assign(mesma, { preco: x.preco, vigencia_fim: x.fim });
      continue;
    }
    const depois = lista.find((v) => v.vigencia_inicio > x.inicio && (!x.fim || v.vigencia_inicio <= x.fim));
    if (depois) {
      x.erros.push(`Conflita com o preço de ${dataBr(depois.vigencia_inicio)} a ${dataBr(depois.vigencia_fim)} (${reais(depois.preco)}).`);
      continue;
    }
    x.encerrar = [];
    for (const v of lista) {
      if (v.vigencia_inicio < x.inicio && (!v.vigencia_fim || v.vigencia_fim >= x.inicio)) {
        const novoFim = diaAnterior(x.inicio);
        x.mudancas.push(`encerra o preço de ${reais(v.preco)} (desde ${dataBr(v.vigencia_inicio)}) em ${dataBr(novoFim)}`);
        if (v.id) x.encerrar.push({ id: v.id, fim: novoFim }); else v.planoEncerrar = novoFim;
        v.vigencia_fim = novoFim;
      }
    }
    lista.push({ planejada: x.linha, preco: x.preco, vigencia_inicio: x.inicio, vigencia_fim: x.fim, origem: x });
    x.acao = x.mudancas.length || item ? 'ATUALIZAR' : 'CRIAR';
    if (x.acao === 'ATUALIZAR') x.mudancas.unshift(`novo preço ${reais(x.preco)} de ${dataBr(x.inicio)} a ${dataBr(x.fim)}`);
    x.criar = true;
  }
  // Vigência planejada encerrada por outra linha da mesma planilha: grava já com o fim ajustado.
  for (const lista of planoItem.values()) for (const v of lista) if (v.planejada && v.planoEncerrar) v.origem.fim = v.planoEncerrar;
  for (const x of linhas) if (x.erros.length) x.acao = 'ERRO';

  const avisos = novas.size ? [`${novas.size} tabela(s) nova(s) serão criadas: ${[...novas.keys()].slice(0, 15).join(', ')}${novas.size > 15 ? '...' : ''}.`] : [];
  return { linhas, novas, tabelaPorCodigo, avisos };
}

const publicoPreco = (x) => ({
  linha: x.linha, codigo: x.material, nome: x.produto?.descricao ?? '', acao: x.acao,
  mudancas: x.mudancas, erros: x.erros, avisos: x.avisos,
  tabela: x.codigo ? `${x.codigo}${x.tipo ? ` (${x.tipo})` : ''}` : '—',
  preco: Number.isFinite(x.preco) && x.preco > 0 ? x.preco : null,
  vigencia: x.inicio ? `${dataBr(x.inicio)} a ${dataBr(x.fim)}` : '—',
});

export async function importarPrecos(usuario, body = {}, modo = 'previa') {
  exigirAdmin(usuario);
  const conn = await getPool().getConnection();
  try {
    const { linhas, novas, tabelaPorCodigo, avisos } = await analisarPrecos(conn, body);
    const resumo = resumir(linhas);
    const vista = linhasPublicas(linhas, publicoPreco);
    if (modo !== 'aplicar') return { modo: 'previa', resumo, linhas: vista.linhas, avisos: [...avisos, ...vista.avisos] };

    await conn.beginTransaction();
    try {
      // Tabelas novas.
      for (const n of novas.values()) {
        if (!linhas.some((x) => x.codigo === n.codigo && (x.acao === 'CRIAR' || x.acao === 'ATUALIZAR'))) continue;
        const [r] = await conn.query('INSERT INTO tabelas_preco (codigo_sap, tipo_sap, nome, vigencia_inicio, vigencia_fim, ativa) VALUES (?, ?, ?, ?, ?, 1)',
          [n.codigo, n.tipo, n.codigo, n.inicio, n.fim]);
        tabelaPorCodigo.set(n.codigo, { id: r.insertId, codigo_sap: n.codigo, tipo_sap: n.tipo });
        await registrarEvento(conn, usuario, 'tabela_preco', r.insertId, 'IMPORTADO', null, { codigo_sap: n.codigo, tipo_sap: n.tipo, arquivo: texto(body.nome_arquivo) });
      }
      // Tipo nas tabelas que já existiam sem tipo.
      const semTipo = new Map();
      for (const x of linhas) {
        const t = tabelaPorCodigo.get(x.codigo);
        if (x.acao !== 'ERRO' && t && !t.tipo_sap) semTipo.set(t.id, x.tipo);
      }
      for (const [id, tipo] of semTipo) await conn.query('UPDATE tabelas_preco SET tipo_sap = ? WHERE id = ? AND tipo_sap IS NULL', [tipo, id]);

      // Itens que faltam (preço base = último preço da planilha; desconto 0%).
      const novosItens = new Map();
      for (const x of linhas) {
        if (!x.criar || x.itemExistente) continue;
        const t = tabelaPorCodigo.get(x.codigo);
        const k = `${t.id}:${x.produto.id}`;
        const atual = novosItens.get(k);
        if (!atual || x.inicio > atual.inicio) novosItens.set(k, { tabela: t.id, produto: x.produto.id, preco: x.preco, inicio: x.inicio });
      }
      const itemId = new Map();
      const lotes = [...novosItens.values()];
      for (let i = 0; i < lotes.length; i += 500) {
        const lote = lotes.slice(i, i + 500);
        await conn.query('INSERT INTO tabela_preco_itens (tabela_preco_id, produto_id, preco_base, desconto_max_pct, ativo) VALUES ?',
          [lote.map((n) => [n.tabela, n.produto, n.preco, 0, 1])]);
      }
      if (lotes.length) {
        const [ids] = await conn.query('SELECT id, tabela_preco_id, produto_id FROM tabela_preco_itens WHERE tabela_preco_id IN (?)', [[...new Set(lotes.map((n) => n.tabela))]]);
        for (const r of ids) itemId.set(`${r.tabela_preco_id}:${r.produto_id}`, r.id);
      }

      // Encerramentos, atualizações e novas vigências.
      for (const x of linhas) {
        if (x.acao === 'ERRO' || x.acao === 'SEM_MUDANCA') continue;
        for (const e of x.encerrar ?? []) await conn.query('UPDATE tabela_preco_vigencias SET vigencia_fim = ?, atualizado_por = ? WHERE id = ?', [e.fim, usuario.id, e.id]);
        if (x.atualizar) await conn.query('UPDATE tabela_preco_vigencias SET preco = ?, vigencia_fim = ?, atualizado_por = ? WHERE id = ?', [x.atualizar.preco, x.atualizar.fim, usuario.id, x.atualizar.id]);
      }
      const inserir = linhas.filter((x) => x.criar && x.acao !== 'ERRO').map((x) => {
        const t = tabelaPorCodigo.get(x.codigo);
        return [x.itemExistente?.id ?? itemId.get(`${t.id}:${x.produto.id}`), x.preco, x.inicio, x.fim, `Importado: ${texto(body.nome_arquivo).slice(0, 200)}`, usuario.id, usuario.id];
      });
      for (let i = 0; i < inserir.length; i += 500) {
        await conn.query('INSERT INTO tabela_preco_vigencias (item_id, preco, vigencia_inicio, vigencia_fim, observacao, criado_por, atualizado_por) VALUES ?',
          [inserir.slice(i, i + 500)]);
      }
      // Um registro de histórico por tabela, com o que mudou nela.
      const porTabela = new Map();
      for (const x of linhas) {
        if (x.acao !== 'CRIAR' && x.acao !== 'ATUALIZAR') continue;
        const id = tabelaPorCodigo.get(x.codigo).id;
        const r = porTabela.get(id) ?? { precos_novos: 0, precos_alterados: 0 };
        if (x.criar) r.precos_novos += 1; else r.precos_alterados += 1;
        porTabela.set(id, r);
      }
      for (const [id, r] of porTabela) await registrarEvento(conn, usuario, 'tabela_preco', id, 'IMPORTADO', null, { ...r, arquivo: texto(body.nome_arquivo) });
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return { modo: 'aplicar', resumo, linhas: vista.linhas, avisos: [...avisos, ...vista.avisos] };
  } finally {
    conn.release();
  }
}

// ── 2) Cliente × tabelas (ordem de busca) ─────────────────────────────────

async function analisarClienteTabelas(conn, body) {
  const { idx, dados } = lerMatriz(body, ['CODCLIENTE', 'TABELA'], '"COD CLIENTE" e "TABELA"');
  const col = (l, nome) => texto(l[idx[nome]]);
  const [clientes] = await conn.query('SELECT id, codigo_sap, razao_social, tabela_preco_id, tabela_pelo_grupo FROM clientes WHERE codigo_sap IS NOT NULL');
  const clientePorCodigo = new Map(clientes.map((c) => [codigoTabela(c.codigo_sap), c]));
  const [tabelas] = await conn.query('SELECT id, codigo_sap, tipo_sap FROM tabelas_preco WHERE codigo_sap IS NOT NULL');
  const tabelaPorCodigo = new Map(tabelas.map((t) => [codigoTabela(t.codigo_sap), t]));
  const [atuais] = await conn.query('SELECT cliente_id, tabela_preco_id FROM cliente_tabelas_preco ORDER BY cliente_id, ordem');
  const listaAtual = new Map();
  for (const a of atuais) listaAtual.set(a.cliente_id, [...(listaAtual.get(a.cliente_id) ?? []), a.tabela_preco_id]);

  const porCliente = new Map();
  const erros = [];
  for (const { linha, l } of dados) {
    const cod = codigoTabela(col(l, 'CODCLIENTE'));
    const bruto = col(l, 'TABELA').toUpperCase().replace(/\s/g, '');
    const m = bruto.match(/^(A92[45])(.+)$/);
    const e = [];
    if (!cod) e.push('COD CLIENTE vazio.');
    const cliente = cod ? clientePorCodigo.get(cod) : null;
    if (cod && !cliente) e.push(`Cliente ${cod} não encontrado (código SAP do cliente).`);
    if (!m) e.push(`TABELA "${col(l, 'TABELA')}" deve começar com A925 (cliente) ou A924 (hierarquia).`);
    const tipo = m?.[1];
    const codigo = m ? codigoTabela(m[2]) : '';
    if (e.length) { erros.push({ linha, cod, nome: cliente?.razao_social ?? '', e }); continue; }
    const g = porCliente.get(cliente.id) ?? { linha, cliente, entradas: [] };
    if (!g.entradas.some((x) => x.codigo === codigo)) g.entradas.push({ tipo, codigo, linha });
    porCliente.set(cliente.id, g);
  }

  const novas = new Map();
  const resultado = erros.map((x) => ({ linha: x.linha, codigo: x.cod, nome: x.nome, acao: 'ERRO', mudancas: [], erros: x.e, avisos: [] }));
  for (const g of porCliente.values()) {
    g.entradas.sort((a, b) => rank(a.tipo, a.codigo) - rank(b.tipo, b.codigo) || a.linha - b.linha);
    const avisos = [];
    const errosG = [];
    for (const en of g.entradas) {
      const t = tabelaPorCodigo.get(en.codigo);
      if (t?.tipo_sap && t.tipo_sap !== en.tipo) errosG.push(`A tabela ${en.codigo} está cadastrada como ${t.tipo_sap}, não ${en.tipo}.`);
      if (!t) { novas.set(en.codigo, en.tipo); avisos.push(`Tabela ${en.codigo} ainda não existe: será criada sem preços (importe os preços).`); }
    }
    if (g.cliente.tabela_pelo_grupo) avisos.push('A tabela vinha do grupo do cliente: passa a valer esta lista.');
    const ordem = g.entradas.map((en) => `${en.tipo} ${en.codigo}`).join(' → ');
    const atualIds = listaAtual.get(g.cliente.id) ?? [];
    const novosIds = g.entradas.map((en) => tabelaPorCodigo.get(en.codigo)?.id ?? null);
    const igual = atualIds.length === novosIds.length && atualIds.every((id, i) => id === novosIds[i]);
    resultado.push({
      linha: g.linha, codigo: g.cliente.codigo_sap, nome: g.cliente.razao_social,
      acao: errosG.length ? 'ERRO' : igual ? 'SEM_MUDANCA' : atualIds.length ? 'ATUALIZAR' : 'CRIAR',
      mudancas: igual ? [] : [`ordem: ${ordem}`], erros: errosG, avisos, cliente: g.cliente, entradas: g.entradas, ordem,
    });
  }
  resultado.sort((a, b) => a.linha - b.linha);
  return { resultado, novas, tabelaPorCodigo };
}

const publicoCliente = (x) => ({ linha: x.linha, codigo: x.codigo, nome: x.nome, acao: x.acao, mudancas: x.mudancas, erros: x.erros, avisos: x.avisos, tabela: x.ordem ?? '—' });

export async function importarClienteTabelas(usuario, body = {}, modo = 'previa') {
  exigirAdmin(usuario);
  const conn = await getPool().getConnection();
  try {
    const { resultado, novas, tabelaPorCodigo } = await analisarClienteTabelas(conn, body);
    const resumo = resumir(resultado);
    const vista = linhasPublicas(resultado, publicoCliente);
    if (modo !== 'aplicar') return { modo: 'previa', resumo, linhas: vista.linhas, avisos: vista.avisos };
    await conn.beginTransaction();
    try {
      for (const [codigo, tipo] of novas) {
        if (!resultado.some((x) => (x.acao === 'CRIAR' || x.acao === 'ATUALIZAR') && x.entradas.some((e) => e.codigo === codigo))) continue;
        const [r] = await conn.query('INSERT INTO tabelas_preco (codigo_sap, tipo_sap, nome, vigencia_inicio, ativa) VALUES (?, ?, ?, ?, 1)', [codigo, tipo, codigo, hojeOperacao()]);
        tabelaPorCodigo.set(codigo, { id: r.insertId });
        await registrarEvento(conn, usuario, 'tabela_preco', r.insertId, 'IMPORTADO', null, { codigo_sap: codigo, tipo_sap: tipo, arquivo: texto(body.nome_arquivo) });
      }
      for (const x of resultado) {
        if (x.acao !== 'CRIAR' && x.acao !== 'ATUALIZAR') continue;
        const ids = x.entradas.map((e) => tabelaPorCodigo.get(e.codigo).id);
        await conn.query('DELETE FROM cliente_tabelas_preco WHERE cliente_id = ?', [x.cliente.id]);
        await conn.query('INSERT INTO cliente_tabelas_preco (cliente_id, tabela_preco_id, ordem) VALUES ?', [ids.map((id, i) => [x.cliente.id, id, i + 1])]);
        await conn.query('UPDATE clientes SET tabela_preco_id = ?, tabela_pelo_grupo = 0 WHERE id = ?', [ids[0], x.cliente.id]);
        await registrarEvento(conn, usuario, 'cliente_cadastro', x.cliente.id, 'IMPORTADO',
          { tabela_preco_id: x.cliente.tabela_preco_id ?? null }, { tabelas_busca: x.ordem, arquivo: texto(body.nome_arquivo) });
      }
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return { modo: 'aplicar', resumo, linhas: vista.linhas, avisos: vista.avisos };
  } finally {
    conn.release();
  }
}

// Ordem de busca de um cliente (para o cadastro e a consulta).
export async function tabelasDoClienteAdmin(usuario, clienteId) {
  exigirAdmin(usuario);
  const [rows] = await getPool().query(
    `SELECT ct.ordem, t.id, t.codigo_sap AS codigo, t.tipo_sap, t.nome, t.ativa FROM cliente_tabelas_preco ct
       JOIN tabelas_preco t ON t.id = ct.tabela_preco_id WHERE ct.cliente_id = ? ORDER BY ct.ordem`, [Number(clienteId) || 0]);
  return { tabelas: rows.map((r) => ({ ...r, ativa: Boolean(r.ativa) })) };
}
