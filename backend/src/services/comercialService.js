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

export async function produtosDaTabela(conn, tabelaId, hoje = hojeOperacao()) {
  const [rows] = await conn.query(
    `SELECT p.id, p.codigo_sap, COALESCE(p.descricao, p.nome) AS descricao, p.unidade, p.ncm_codigo,
            COALESCE(NULLIF(TRIM(p.categoria), ''), ?) AS grupo,
            tpi.preco_base, tpi.desconto_max_pct, tpi.desconto_inicio, tpi.desconto_fim
       FROM tabela_preco_itens tpi
       JOIN produtos p ON p.id = tpi.produto_id
      WHERE tpi.tabela_preco_id = ? AND tpi.ativo = 1 AND p.ativo = 1
      ORDER BY grupo, descricao`,
    [SEM_GRUPO, tabelaId],
  );
  return rows.map((row) => {
    const desconto = descontoNaData(row, hoje);
    return {
      ...row,
      ...desconto,
      preco_base: Number(row.preco_base),
      preco_minimo: precoMinimo(row.preco_base, desconto.desconto_max_pct),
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
export async function opcoesDoPedido(usuario, clienteId) {
  const conn = getPool();
  const cliente = await clienteDaCarteira(conn, usuario, clienteId);
  const problemas = [];
  if (!cliente.ativo) problemas.push('Cliente inativo.');

  const { vendedor, problema: problemaVendedor } = await vendedorDoPedido(conn, usuario, cliente);
  if (problemaVendedor) problemas.push(problemaVendedor);

  const { tabela, problema: problemaTabela } = await tabelaDoCliente(conn, cliente);
  if (problemaTabela) problemas.push(problemaTabela);

  const produtos = tabela && !problemaTabela ? await produtosDaTabela(conn, tabela.id) : [];
  if (tabela && !problemaTabela && produtos.length === 0) problemas.push(`A tabela "${tabela.nome}" não tem produtos ativos com preço.`);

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
