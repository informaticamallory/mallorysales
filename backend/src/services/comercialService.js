import { getPool } from '../db/pool.js';
import { clienteDaCarteira } from './acesso.js';
import { hojeOperacao } from '../utils/datas.js';

export const TIPOS_FRETE = ['CIF', 'FOB'];
export const SEM_GRUPO = 'SEM GRUPO';

export function rotuloVendedor(vendedor) {
  return [vendedor.codigo_representante_sap, vendedor.nome].filter(Boolean).join(' - ');
}

export async function listasComerciais(conn = getPool()) {
  const [condicoes] = await conn.query('SELECT id, descricao, prazo_medio_dias FROM condicoes_pagamento WHERE ativa = 1 ORDER BY ordem, descricao');
  const [tiposPedido] = await conn.query('SELECT id, descricao FROM tipos_pedido WHERE ativo = 1 ORDER BY ordem, descricao');
  return { condicoesPagamento: condicoes, tiposPedido, tiposFrete: TIPOS_FRETE };
}

// Determina o representante do pedido: o próprio usuário (VENDEDOR) ou o dono da carteira do cliente.
export async function vendedorDoPedido(conn, usuario, cliente) {
  // O representante do pedido é sempre o dono da carteira do cliente (já conferida pelo chamador).
  const vendedorId = cliente.vendedor_id;
  if (!vendedorId) return { vendedor: null, problema: 'Cliente sem representante vinculado. Vincule o cliente a uma carteira.' };
  const [[vendedor]] = await conn.query('SELECT id, nome, codigo_representante_sap, perfil, ativo FROM usuarios WHERE id = ? LIMIT 1', [vendedorId]);
  if (!vendedor || !vendedor.ativo) return { vendedor: null, problema: 'Representante do cliente não encontrado ou inativo.' };
  if (!vendedor.codigo_representante_sap) {
    return { vendedor, problema: `Representante ${vendedor.nome} sem código SAP cadastrado. Corrija o cadastro do usuário.` };
  }
  return { vendedor, problema: null };
}

export async function tabelaDoCliente(conn, cliente) {
  if (!cliente.tabela_preco_id) return { tabela: null, problema: 'Cliente sem tabela de preço vinculada. Corrija o cadastro do cliente.' };
  const [[tabela]] = await conn.query('SELECT * FROM tabelas_preco WHERE id = ? LIMIT 1', [cliente.tabela_preco_id]);
  if (!tabela) return { tabela: null, problema: 'Tabela de preço do cliente não encontrada.' };
  if (!tabela.ativa) return { tabela, problema: `A tabela de preço "${tabela.nome}" está inativa.` };
  return { tabela, problema: null };
}

// Desconto máximo com vigência (migração 018): fora de desconto_inicio..desconto_fim o desconto máximo vale 0%.
// Sem datas, vale sempre. desconto_vigente = há desconto (> 0%) valendo hoje para o produto.
export function descontoNaData(row, hoje = hojeOperacao()) {
  const inicio = row.desconto_inicio ? String(row.desconto_inicio).slice(0, 10) : null;
  const fim = row.desconto_fim ? String(row.desconto_fim).slice(0, 10) : null;
  const cadastrado = Number(row.desconto_max_pct ?? 0);
  const dentro = (!inicio || inicio <= hoje) && (!fim || fim >= hoje);
  return {
    desconto_inicio: inicio, desconto_fim: fim, desconto_cadastrado_pct: cadastrado,
    desconto_max_pct: dentro ? cadastrado : 0, desconto_vigente: dentro && cadastrado > 0,
  };
}

// Tabelas em que o preço do cliente é procurado, em ordem (migração 020: A925 → PL → GS → demais).
// Sem a lista, vale só a tabela do cadastro do cliente (como antes).
export async function tabelasDeBusca(conn, cliente) {
  const [rows] = await conn.query('SELECT tabela_preco_id FROM cliente_tabelas_preco WHERE cliente_id = ? ORDER BY ordem', [cliente.id ?? 0]);
  const ids = rows.map((r) => Number(r.tabela_preco_id));
  if (!ids.length && cliente.tabela_preco_id) ids.push(Number(cliente.tabela_preco_id));
  return ids;
}

// Data que escolhe o preço com vigência: a de faturamento do pedido; sem ela, hoje.
// (Ponto único: para usar outra data, mude só aqui e em quem chama.)
export const dataDoPreco = (dataFaturamento) => (dataFaturamento ? String(dataFaturamento).slice(0, 10) : hojeOperacao());

// Produtos com preço para uma tabela (id) ou uma lista de tabelas em ordem de busca.
// Em cada tabela, o preço do item é o da vigência que vale em dataPreco; item sem nenhuma vigência usa preco_base.
// Com várias tabelas, vale a primeira (na ordem) que tiver preço para o produto. Tabela inativa é pulada.
// O desconto máximo continua sendo o do item da tabela escolhida, pela vigência do desconto em "hoje".
export async function produtosDaTabela(conn, tabelas, hoje = hojeOperacao(), dataPreco = hoje) {
  const ids = (Array.isArray(tabelas) ? tabelas : [tabelas]).map(Number).filter((n) => n > 0);
  if (!ids.length) return [];
  const [rows] = await conn.query(
    `SELECT p.id, p.codigo_sap, COALESCE(p.descricao, p.nome) AS descricao, p.unidade, p.ncm_codigo,
            COALESCE(NULLIF(TRIM(p.categoria), ''), ?) AS grupo,
            tpi.tabela_preco_id, t.codigo_sap AS tabela_codigo, t.nome AS tabela_nome,
            tpi.preco_base, tpi.desconto_max_pct, tpi.desconto_inicio, tpi.desconto_fim,
            EXISTS (SELECT 1 FROM tabela_preco_vigencias x WHERE x.item_id = tpi.id) AS com_vigencia,
            pv.preco AS preco_vigente, pv.vigencia_inicio AS preco_inicio, pv.vigencia_fim AS preco_fim
       FROM tabela_preco_itens tpi
       JOIN produtos p ON p.id = tpi.produto_id
       JOIN tabelas_preco t ON t.id = tpi.tabela_preco_id
       LEFT JOIN tabela_preco_vigencias pv ON pv.item_id = tpi.id AND pv.vigencia_inicio <= ? AND (pv.vigencia_fim IS NULL OR pv.vigencia_fim >= ?)
      WHERE tpi.tabela_preco_id IN (?) AND tpi.ativo = 1 AND p.ativo = 1 AND (t.ativa = 1 OR t.id = ?)
      ORDER BY grupo, descricao`,
    [SEM_GRUPO, dataPreco, dataPreco, ids, ids[0]],
  );
  const ordem = new Map(ids.map((id, i) => [id, i]));
  const escolhido = new Map();
  for (const row of rows) {
    const preco = Number(row.com_vigencia) ? (row.preco_vigente == null ? null : Number(row.preco_vigente)) : Number(row.preco_base);
    if (preco == null) continue; // tem preço com vigência, mas nenhum vale na data
    const atual = escolhido.get(row.id);
    if (atual && ordem.get(atual.row.tabela_preco_id) <= ordem.get(row.tabela_preco_id)) continue;
    escolhido.set(row.id, { row, preco });
  }
  return rows.filter((r) => escolhido.get(r.id)?.row === r).map((row) => {
    const { preco } = escolhido.get(row.id);
    const desconto = descontoNaData(row, hoje);
    const { com_vigencia: comVigencia, preco_vigente: _pv, ...resto } = row;
    return {
      ...resto,
      ...desconto,
      preco_base: preco,
      preco_minimo: precoMinimo(preco, desconto.desconto_max_pct),
      tabela_origem: row.tabela_codigo || row.tabela_nome,
      preco_inicio: Number(comVigencia) && row.preco_inicio ? String(row.preco_inicio).slice(0, 10) : null,
      preco_fim: Number(comVigencia) && row.preco_fim ? String(row.preco_fim).slice(0, 10) : null,
    };
  });
}

// Alíquotas de CBS/IBS (em %) ainda em vigor ou futuras, gerais (ncm_codigo NULL) e dos NCMs dos produtos.
// A tela escolhe a vigente na data de faturamento: a do NCM do produto vale antes da geral.
// Só serve para a estimativa na tela; o cálculo oficial é o do SAP.
export async function aliquotasCbsIbs(conn, produtos, hoje) {
  const ncms = [...new Set(produtos.map((p) => p.ncm_codigo).filter(Boolean))];
  const [rows] = await conn.query(
    `SELECT tributo, ncm_codigo, aliquota, vigencia_inicio, vigencia_fim
       FROM aliquotas_cbs_ibs
      WHERE (vigencia_fim IS NULL OR vigencia_fim >= ?)
        AND (ncm_codigo IS NULL${ncms.length ? ' OR ncm_codigo IN (?)' : ''})
      ORDER BY tributo, vigencia_inicio`,
    ncms.length ? [hoje, ncms] : [hoje],
  );
  return rows.map((r) => ({ ...r, aliquota: Number(r.aliquota) }));
}

// Alíquotas de IPI (em %) dos NCMs dos produtos, ainda em vigor ou futuras (cadastro NCM e IPI do Admin).
// A tela escolhe a vigente na data de faturamento. Só serve para a estimativa; o cálculo oficial é o do SAP.
export async function aliquotasIpi(conn, produtos, hoje) {
  const ncms = [...new Set(produtos.map((p) => p.ncm_codigo).filter(Boolean))];
  if (!ncms.length) return [];
  const [rows] = await conn.query(
    `SELECT ncm_codigo, aliquota, vigencia_inicio, vigencia_fim
       FROM ncm_ipi_vigencias
      WHERE (vigencia_fim IS NULL OR vigencia_fim >= ?) AND ncm_codigo IN (?)
      ORDER BY ncm_codigo, vigencia_inicio`,
    [hoje, ncms],
  );
  return rows.map((r) => ({ ...r, aliquota: Number(r.aliquota) }));
}

export function precoMinimo(precoBase, descontoMaxPct) {
  return Math.round(Number(precoBase) * (1 - Number(descontoMaxPct) / 100) * 100) / 100;
}

// Tudo o que a tela de pedido precisa para um cliente, vindo do banco.
// "problemas" lista cadastros faltando que impedem confirmar o pedido.
export async function opcoesDoPedido(usuario, clienteId, dataFaturamento = null) {
  const conn = getPool();
  const cliente = await clienteDaCarteira(conn, usuario, clienteId);
  const problemas = [];
  if (!cliente.ativo) problemas.push('Cliente inativo.');

  const { vendedor, problema: problemaVendedor } = await vendedorDoPedido(conn, usuario, cliente);
  if (problemaVendedor) problemas.push(problemaVendedor);

  const { tabela, problema: problemaTabela } = await tabelaDoCliente(conn, cliente);
  if (problemaTabela) problemas.push(problemaTabela);

  const dataPreco = dataFaturamento && /^\d{4}-\d{2}-\d{2}$/.test(String(dataFaturamento)) ? dataDoPreco(dataFaturamento) : hojeOperacao();
  const produtos = tabela && !problemaTabela ? await produtosDaTabela(conn, await tabelasDeBusca(conn, cliente), hojeOperacao(), dataPreco) : [];
  if (tabela && !problemaTabela && produtos.length === 0) problemas.push(`A tabela "${tabela.nome}" não tem produtos ativos com preço${dataPreco !== hojeOperacao() ? ' nesta data de faturamento' : ''}.`);

  const listas = await listasComerciais(conn);
  if (listas.condicoesPagamento.length === 0) problemas.push('Nenhuma condição de pagamento ativa cadastrada.');
  if (listas.tiposPedido.length === 0) problemas.push('Nenhum tipo de pedido ativo cadastrado.');

  const condicaoCliente = listas.condicoesPagamento.find((c) => c.descricao === cliente.condicao_pagamento);

  return {
    cliente: { id: cliente.id, razao_social: cliente.razao_social, condicao_pagamento: cliente.condicao_pagamento },
    vendedor: vendedor ? { id: vendedor.id, nome: vendedor.nome, codigo: vendedor.codigo_representante_sap, rotulo: rotuloVendedor(vendedor) } : null,
    tabela: tabela ? { id: tabela.id, nome: tabela.nome, vigencia_inicio: tabela.vigencia_inicio, vigencia_fim: tabela.vigencia_fim } : null,
    produtos,
    aliquotasCbsIbs: produtos.length ? await aliquotasCbsIbs(conn, produtos, hojeOperacao()) : [],
    aliquotasIpi: produtos.length ? await aliquotasIpi(conn, produtos, hojeOperacao()) : [],
    grupos: [...new Set(produtos.map((p) => p.grupo))],
    ...listas,
    condicaoPadrao: condicaoCliente?.descricao ?? listas.condicoesPagamento[0]?.descricao ?? null,
    problemas,
  };
}
