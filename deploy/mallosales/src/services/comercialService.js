import { getPool } from '../db/pool.js';
import { clienteDaCarteira } from './acesso.js';

export const TIPOS_FRETE = ['CIF', 'FOB'];
export const SEM_GRUPO = 'SEM GRUPO';

export function rotuloVendedor(vendedor) {
  return [vendedor.codigo_representante_sap, vendedor.nome].filter(Boolean).join(' - ');
}

export async function listasComerciais(conn = getPool()) {
  const [condicoes] = await conn.query('SELECT id, descricao FROM condicoes_pagamento WHERE ativa = 1 ORDER BY ordem, descricao');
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

export async function produtosDaTabela(conn, tabelaId) {
  const [rows] = await conn.query(
    `SELECT p.id, p.codigo_sap, COALESCE(p.descricao, p.nome) AS descricao, p.unidade,
            COALESCE(NULLIF(TRIM(p.categoria), ''), ?) AS grupo,
            tpi.preco_base, tpi.desconto_max_pct
       FROM tabela_preco_itens tpi
       JOIN produtos p ON p.id = tpi.produto_id
      WHERE tpi.tabela_preco_id = ? AND tpi.ativo = 1 AND p.ativo = 1
      ORDER BY grupo, descricao`,
    [SEM_GRUPO, tabelaId],
  );
  return rows.map((row) => ({
    ...row,
    preco_base: Number(row.preco_base),
    desconto_max_pct: Number(row.desconto_max_pct),
    preco_minimo: precoMinimo(row.preco_base, row.desconto_max_pct),
  }));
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
    grupos: [...new Set(produtos.map((p) => p.grupo))],
    ...listas,
    condicaoPadrao: condicaoCliente?.descricao ?? listas.condicoesPagamento[0]?.descricao ?? null,
    problemas,
  };
}
