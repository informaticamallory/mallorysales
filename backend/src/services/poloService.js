// Visão 360° do polo (Etapa 2): histórico comercial da unidade e ranking dos produtos mais comprados.
//
//   - O mesmo período (de/ate, pela data do pedido) vale para o ranking e para o histórico.
//   - Ranking: só COMPRAS (pedidos liberados no CRM), por quantidade (padrão) ou valor, com a última compra do produto.
//   - Histórico: compras, pedidos pendentes e orçamentos, cada um com a sua classe e situação; cancelados e
//     reprovados não entram. Com produto_id, mostra só os documentos do polo em que o produto apareceu.
//   - Acesso: o polo precisa estar na carteira (404 fora dela) e os pedidos seguem a regra de carteira dos pedidos.
//   - Compras anteriores ao CRM: origem ainda não definida; a resposta informa isso para a tela.
import { getPool } from '../db/pool.js';
import { badRequest } from '../utils/http.js';
import { clienteDaCarteira, filtroCarteiraPedidos } from './acesso.js';
import { SQL_CLASSE, SQL_COMPRA, SQL_DATA, periodo } from './grupoService.js';

const LIMITE_DOCUMENTOS = 300;

export async function visaoPolo(usuario, poloId, searchParams) {
  const pool = getPool();
  const polo = await clienteDaCarteira(pool, usuario, poloId);
  const { de, ate } = periodo(searchParams);
  const ordem = searchParams?.get?.('ordem') === 'valor' ? 'valor' : 'quantidade';
  const produtoParam = searchParams?.get?.('produto_id');
  const produtoId = produtoParam ? Number(produtoParam) : null;
  if (produtoParam && (!Number.isInteger(produtoId) || produtoId <= 0)) throw badRequest('Produto inválido.');

  const escopo = filtroCarteiraPedidos(usuario, 'p');
  const extra = escopo.sql ? `AND ${escopo.sql}` : '';

  const [ranking] = await pool.query(
    `SELECT i.produto_id, MAX(i.codigo) AS codigo, MAX(i.descricao) AS descricao, SUM(i.quantidade) AS quantidade,
            SUM(i.valor_total) AS valor, COUNT(DISTINCT p.id) AS compras, MAX(${SQL_DATA}) AS ultima_compra_periodo
       FROM pedidos p JOIN pedido_itens i ON i.pedido_id = p.id
      WHERE p.cliente_id = ? AND ${SQL_COMPRA} AND ${SQL_DATA} BETWEEN ? AND ? ${extra}
      GROUP BY i.produto_id
      ORDER BY ${ordem === 'valor' ? 'valor DESC, quantidade DESC' : 'quantidade DESC, valor DESC'}, descricao`,
    [polo.id, de, ate, ...escopo.params]);
  const ultimas = new Map();
  if (ranking.length) {
    const [u] = await pool.query(
      `SELECT i.produto_id, MAX(${SQL_DATA}) AS ultima FROM pedidos p JOIN pedido_itens i ON i.pedido_id = p.id
        WHERE p.cliente_id = ? AND ${SQL_COMPRA} AND i.produto_id IN (?) ${extra} GROUP BY i.produto_id`,
      [polo.id, ranking.map((r) => r.produto_id), ...escopo.params]);
    for (const r of u) ultimas.set(r.produto_id, r.ultima);
  }

  const [docs] = await pool.query(
    `SELECT p.id, p.numero_interno, p.numero_sap, p.status, p.pedido_orcamento, p.valor_total, p.condicao_pagamento,
            p.data_faturamento, ${SQL_DATA} AS data, ${SQL_CLASSE} AS classe, u.nome AS representante
       FROM pedidos p LEFT JOIN usuarios u ON u.id = p.vendedor_id
      WHERE p.cliente_id = ? AND ${SQL_DATA} BETWEEN ? AND ? ${extra}
        AND (${SQL_CLASSE}) IS NOT NULL
        ${produtoId ? 'AND EXISTS (SELECT 1 FROM pedido_itens ix WHERE ix.pedido_id = p.id AND ix.produto_id = ?)' : ''}
      ORDER BY data DESC, p.id DESC LIMIT ?`,
    [polo.id, de, ate, ...escopo.params, ...(produtoId ? [produtoId] : []), LIMITE_DOCUMENTOS + 1]);
  const truncado = docs.length > LIMITE_DOCUMENTOS;
  const documentos = docs.slice(0, LIMITE_DOCUMENTOS);
  const itensPorPedido = new Map();
  if (documentos.length) {
    const [itens] = await pool.query(
      `SELECT pedido_id, produto_id, codigo, descricao, quantidade, preco_unitario, valor_total FROM pedido_itens
        WHERE pedido_id IN (?) ORDER BY pedido_id, id`, [documentos.map((d) => d.id)]);
    for (const i of itens) {
      const l = itensPorPedido.get(i.pedido_id) ?? [];
      l.push({ produto_id: i.produto_id, codigo: i.codigo, descricao: i.descricao, quantidade: Number(i.quantidade),
        preco_unitario: Number(i.preco_unitario), valor: Number(i.valor_total), destaque: produtoId ? i.produto_id === produtoId : false });
      itensPorPedido.set(i.pedido_id, l);
    }
  }

  const [tot] = await pool.query(
    `SELECT ${SQL_CLASSE} AS classe, COUNT(*) AS documentos, COALESCE(SUM(p.valor_total), 0) AS valor
       FROM pedidos p WHERE p.cliente_id = ? AND ${SQL_DATA} BETWEEN ? AND ? ${extra} GROUP BY classe`,
    [polo.id, de, ate, ...escopo.params]);
  const totais = { COMPRA: { documentos: 0, valor: 0 }, PENDENTE: { documentos: 0, valor: 0 }, ORCAMENTO: { documentos: 0, valor: 0 } };
  for (const t of tot) if (t.classe) totais[t.classe] = { documentos: Number(t.documentos), valor: Number(t.valor) };

  const [[fonte]] = await pool.query(
    `SELECT MIN(${SQL_DATA}) AS primeiro, MAX(CASE WHEN ${SQL_COMPRA} THEN ${SQL_DATA} END) AS ultima_compra
       FROM pedidos p WHERE p.cliente_id = ? ${extra}`, [polo.id, ...escopo.params]);
  const [[grupo]] = polo.grupo_id ? await pool.query('SELECT id, nome FROM grupos_clientes WHERE id = ?', [polo.grupo_id]) : [[null]];
  const produtoSel = produtoId ? (ranking.find((r) => r.produto_id === produtoId) ?? null) : null;
  let produtoInfo = null;
  if (produtoId) {
    const [[p]] = await pool.query('SELECT id, codigo_sap AS codigo, COALESCE(descricao, nome) AS descricao FROM produtos WHERE id = ?', [produtoId]);
    produtoInfo = p ? { produto_id: p.id, codigo: p.codigo, descricao: p.descricao, no_ranking: Boolean(produtoSel) } : null;
  }

  return {
    polo: {
      id: polo.id, nome: polo.nome_fantasia || polo.razao_social, razao_social: polo.razao_social,
      cnpj: polo.cnpj || polo.documento || null, cidade: polo.cidade, uf: polo.uf,
      grupo: grupo ? { id: grupo.id, nome: grupo.nome } : null,
    },
    periodo: { de, ate },
    ordem,
    ranking: ranking.map((r, i) => ({
      posicao: i + 1, produto_id: r.produto_id, codigo: r.codigo, descricao: r.descricao,
      quantidade: Number(r.quantidade), valor: Number(r.valor), compras: Number(r.compras),
      ultima_compra: ultimas.get(r.produto_id) ?? r.ultima_compra_periodo,
    })),
    produto: produtoInfo,
    historico: documentos.map((d) => ({
      id: d.id, numero: d.numero_interno ?? d.numero_sap ?? null, numero_sap: d.numero_sap, data: d.data,
      classe: d.classe, status: d.status, orcamento: Boolean(d.pedido_orcamento), total: Number(d.valor_total),
      condicao_pagamento: d.condicao_pagamento, data_faturamento: d.data_faturamento, representante: d.representante,
      itens: itensPorPedido.get(d.id) ?? [],
    })),
    historico_truncado: truncado,
    totais,
    fontes: {
      crm_primeiro_registro: fonte.primeiro ?? null,
      ultima_compra_crm: fonte.ultima_compra ?? null,
      ultima_compra_sap: polo.ultima_compra_sap ?? null,
      historico_anterior: 'NAO_DEFINIDO',
      mensagem: fonte.primeiro
        ? `O CRM tem registros deste cliente desde ${String(fonte.primeiro).split('-').reverse().join('/')}. Compras anteriores, feitas fora do CRM, ainda não têm origem definida e não aparecem aqui.`
        : 'Nenhum pedido deste cliente foi registrado no CRM. Compras feitas fora do CRM ainda não têm origem definida e não aparecem aqui.',
    },
  };
}
