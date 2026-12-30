// Etapa 5 — metas, indicadores do Dashboard e relatórios (tela + exportação Excel/PDF).
// Amostra conhecida em outubro/2026 (datas fixas): pedidos que contam, um CANCELADO, um ORCAMENTO, um RASCUNHO,
// um AGUARDANDO_APROVACAO, um ERRO_SAP e pedidos fora do período que NÃO contam.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';
import { lerZip } from '../src/utils/xlsx.js';

const banco = nomeBancoTeste('etapa5');
let api;
let ids;
let db;
const tok = {};
let comercialId;
let grupoA;
const ped = {}; // pedidos da amostra por apelido

const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];
const baixar = async (caminho, quem) => {
  const r = await fetch(`${api.url}${caminho}`, { headers: { Authorization: `Bearer ${tok[quem]}` } });
  const corpo = Buffer.from(await r.arrayBuffer());
  return { status: r.status, corpo, tipo: r.headers.get('content-type'), disposicao: r.headers.get('content-disposition') };
};
const OUT = 'de=2026-10-01&ate=2026-10-31';
let seq = 0;

// Insere pedido direto no banco (datas e situações controladas). itens: [produto_id, quantidade, valor_total]
async function inserirPedido(apelido, { cliente, vendedor, status, orcamento = 0, data, itens }) {
  seq += 1;
  const total = itens.reduce((s, [, , v]) => s + v, 0);
  const [r] = await db.query(
    `INSERT INTO pedidos (numero_interno, cliente_id, vendedor_id, tabela_preco_id, status, pedido_orcamento, valor_total, total, criado_em, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [`E5-${String(seq).padStart(3, '0')}`, cliente, vendedor, ids.tabela, status, orcamento, total, total, `${data} 10:00:00`, `${data} 10:00:00`]);
  for (const [produto, qtd, valor] of itens) {
    await db.query(
      `INSERT INTO pedido_itens (pedido_id, produto_id, descricao, codigo, quantidade, preco_tabela, preco_unitario, valor_total)
       VALUES (?, ?, 'Item', 'X', ?, ?, ?, ?)`, [r.insertId, produto, qtd, valor / qtd, valor / qtd, valor]);
  }
  ped[apelido] = { id: r.insertId, numero: `E5-${String(seq).padStart(3, '0')}`, total };
  return r.insertId;
}

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  db = await conexaoBanco(banco);
  tok.adm = await api.login('adm');
  tok.rep_a = await api.login('rep_a');
  tok.rep_b = await api.login('rep_b');
  const c = await req('POST', '/api/users', 'adm', { login: 'comercial', password: SENHA_TESTE, nome: 'Comercial Um', perfil: 'GERENTE' });
  comercialId = c.data.user.id;
  await req('PATCH', `/api/users/${ids.repA}`, 'adm', { gerenteId: comercialId });
  tok.com = await api.login('comercial');
  const [g] = await db.query("INSERT INTO grupos_clientes (nome) VALUES ('Grupo Etapa 5')");
  grupoA = g.insertId;
  await sql("UPDATE clientes SET grupo_id = ?, nome_fantasia = 'Polo Fortaleza' WHERE id = ?", [grupoA, ids.cliA1]);

  const { cliA1, cliA2, cliB1, repA, repB, p1, p2, p3 } = ids;
  // Contam (cliA1 / repA): q 5+1+4 = 10, v 340+95+80 = 515
  await inserirPedido('P1', { cliente: cliA1, vendedor: repA, status: 'PENDENTE_TXT', data: '2026-10-05', itens: [[p1, 2, 190], [p2, 3, 150]] });
  await inserirPedido('P2', { cliente: cliA1, vendedor: repA, status: 'IMPORTADO', data: '2026-10-31', itens: [[p1, 1, 95]] });
  await inserirPedido('P3', { cliente: cliA1, vendedor: repA, status: 'TXT_GERADO', data: '2026-10-01', itens: [[p3, 4, 80]] });
  // NÃO contam
  await inserirPedido('CANC', { cliente: cliA1, vendedor: repA, status: 'CANCELADO', data: '2026-10-10', itens: [[p1, 10, 1000]] });
  await inserirPedido('ORC', { cliente: cliA1, vendedor: repA, status: 'ORCAMENTO', orcamento: 1, data: '2026-10-11', itens: [[p1, 10, 1000]] });
  await inserirPedido('RASC', { cliente: cliA1, vendedor: repA, status: 'RASCUNHO', data: '2026-10-12', itens: [[p1, 10, 1000]] });
  await inserirPedido('AGU', { cliente: cliA1, vendedor: repA, status: 'AGUARDANDO_APROVACAO', data: '2026-10-13', itens: [[p1, 10, 1000]] });
  await inserirPedido('ERRO', { cliente: cliA1, vendedor: repA, status: 'ERRO_SAP', data: '2026-10-14', itens: [[p1, 10, 1000]] });
  await inserirPedido('FORA1', { cliente: cliA1, vendedor: repA, status: 'PENDENTE_TXT', data: '2026-11-01', itens: [[p1, 10, 1000]] });
  await inserirPedido('FORA2', { cliente: cliA1, vendedor: repA, status: 'IMPORTADO', data: '2026-09-30', itens: [[p1, 10, 1000]] });
  // Outro polo do repA (conta): p1 q5 v475
  await inserirPedido('A2', { cliente: cliA2, vendedor: repA, status: 'PENDENTE_TXT', data: '2026-10-15', itens: [[p1, 5, 475]] });
  // Carteira do repB (conta só para ele): p1 q7 v700
  await inserirPedido('B1', { cliente: cliB1, vendedor: repB, status: 'IMPORTADO', data: '2026-10-20', itens: [[p1, 7, 700]] });
});

after(async () => {
  await db?.end();
  await api?.encerrar();
  await apagarBanco(banco);
});

const metaCliente = (extra = {}) => ({ tipo: 'CLIENTE', cliente_id: ids.cliA1, data_inicio: '2026-10-01', data_fim: '2026-10-31', meta_quantidade: 25, meta_valor: 1000, ...extra });
const metaProduto = (extra = {}) => ({ tipo: 'PRODUTO', produto_id: ids.p1, vendedor_id: ids.repA, data_inicio: '2026-10-01', data_fim: '2026-10-31', meta_quantidade: 20, meta_valor: 2000, meta_margem_pct: 12.5, ...extra });
const metasIds = {};

describe('Etapa 5 — cadastro de metas e permissões', () => {
  test('Comercial cria meta de CLIENTE e de PRODUTO; meta duplicada ativa → 409', async () => {
    const c = await req('POST', '/api/metas', 'com', metaCliente());
    assert.equal(c.status, 201, JSON.stringify(c.data));
    assert.equal(c.data.meta.tipo, 'CLIENTE');
    assert.equal(c.data.meta.representante, 'Rep A');
    metasIds.cliA1 = c.data.meta.id;
    const p = await req('POST', '/api/metas', 'com', metaProduto());
    assert.equal(p.status, 201, JSON.stringify(p.data));
    assert.equal(p.data.meta.vendedor_id, ids.repA);
    metasIds.prodA = p.data.meta.id;
    const dup = await req('POST', '/api/metas', 'com', metaCliente());
    assert.equal(dup.status, 409);
    // Comercial pode ter meta de produto para ele mesmo
    const proprio = await req('POST', '/api/metas', 'com', metaProduto({ vendedor_id: comercialId, meta_margem_pct: null }));
    assert.equal(proprio.status, 201, JSON.stringify(proprio.data));
    assert.equal(Number(( await sql('SELECT COUNT(*) n FROM meta_eventos WHERE meta_id = ?', [metasIds.cliA1]))[0].n), 1);
  });

  test('validações: objetivo, período, tipo e alvo', async () => {
    assert.equal((await req('POST', '/api/metas', 'com', metaCliente({ meta_quantidade: null, meta_valor: 0 }))).status, 400);
    assert.equal((await req('POST', '/api/metas', 'com', metaCliente({ data_inicio: '2026-11-01', data_fim: '2026-10-01' }))).status, 400);
    assert.equal((await req('POST', '/api/metas', 'com', metaCliente({ tipo: 'OUTRO' }))).status, 400);
    assert.equal((await req('POST', '/api/metas', 'com', metaProduto({ vendedor_id: null }))).status, 400);
    assert.equal((await req('POST', '/api/metas', 'com', metaCliente({ meta_valor: -5 }))).status, 400);
  });

  test('Representante não cadastra, altera nem desativa meta (403)', async () => {
    assert.equal((await req('POST', '/api/metas', 'rep_a', metaCliente({ data_fim: '2026-10-30' }))).status, 403);
    assert.equal((await req('PUT', `/api/metas/${metasIds.cliA1}`, 'rep_a', { meta_valor: 1 })).status, 403);
    assert.equal((await req('DELETE', `/api/metas/${metasIds.cliA1}`, 'rep_a')).status, 403);
  });

  test('Comercial não cria meta para cliente fora da carteira (404) nem para representante fora da equipe (403)', async () => {
    assert.equal((await req('POST', '/api/metas', 'com', metaCliente({ cliente_id: ids.cliB1 }))).status, 404);
    assert.equal((await req('POST', '/api/metas', 'com', metaProduto({ vendedor_id: ids.repB }))).status, 403);
  });

  test('Admin cria metas para a carteira B; Representante A não as vê (lista e GET → 404)', async () => {
    const b1 = await req('POST', '/api/metas', 'adm', metaCliente({ cliente_id: ids.cliB1, meta_valor: 500, meta_quantidade: null }));
    assert.equal(b1.status, 201, JSON.stringify(b1.data));
    metasIds.cliB1 = b1.data.meta.id;
    const b2 = await req('POST', '/api/metas', 'adm', metaProduto({ vendedor_id: ids.repB, meta_quantidade: 10 }));
    assert.equal(b2.status, 201);
    metasIds.prodB = b2.data.meta.id;

    const listaA = await req('GET', `/api/metas?${OUT}`, 'rep_a');
    assert.equal(listaA.status, 200);
    const vistasA = listaA.data.metas.map((m) => m.id);
    assert.ok(vistasA.includes(metasIds.cliA1) && vistasA.includes(metasIds.prodA));
    assert.ok(!vistasA.includes(metasIds.cliB1) && !vistasA.includes(metasIds.prodB));
    assert.ok(listaA.data.metas.every((m) => m.tipo === 'CLIENTE' || m.vendedor_id === ids.repA), 'Rep A só vê metas de produto dele');
    assert.equal((await req('GET', `/api/metas/${metasIds.cliB1}`, 'rep_a')).status, 404);
    assert.equal((await req('GET', `/api/metas/${metasIds.prodB}`, 'rep_a')).status, 404);
    assert.equal((await req('GET', `/api/metas/${metasIds.cliA1}`, 'rep_a')).status, 200);

    const listaB = (await req('GET', `/api/metas?${OUT}`, 'rep_b')).data.metas.map((m) => m.id);
    assert.deepEqual(listaB.sort(), [metasIds.cliB1, metasIds.prodB].sort());
    // Comercial não vê nem altera as metas da carteira B
    assert.equal((await req('GET', `/api/metas/${metasIds.cliB1}`, 'com')).status, 404);
    assert.equal((await req('PUT', `/api/metas/${metasIds.cliB1}`, 'com', { meta_valor: 1 })).status, 404);
    const listaAdm = (await req('GET', `/api/metas?${OUT}`, 'adm')).data.metas.map((m) => m.id);
    for (const id of Object.values(metasIds)) assert.ok(listaAdm.includes(id));
  });
});

describe('Etapa 5 — realizado, saldo e margem', () => {
  test('meta de CLIENTE: só pedidos que contam, dentro da vigência (inclusive as pontas)', async () => {
    const r = await req('GET', `/api/metas/${metasIds.cliA1}`, 'com');
    assert.equal(r.status, 200);
    const m = r.data.meta;
    assert.equal(m.realizado.quantidade, 10);
    assert.equal(m.realizado.valor, 515);
    assert.equal(m.realizado.pedidos, 3);
    assert.equal(m.saldo.quantidade, 15);
    assert.equal(m.saldo.valor, 485);
    assert.equal(m.atingido_pct.quantidade, 40);
    assert.equal(m.atingido_pct.valor, 51.5);
  });

  test('meta de PRODUTO: produto nos pedidos do representante (outro representante não conta)', async () => {
    const m = (await req('GET', `/api/metas/${metasIds.prodA}`, 'rep_a')).data.meta;
    // p1 do repA: P1 (2; 190) + P2 (1; 95) + A2 (5; 475) — B1 (repB) fora
    assert.equal(m.realizado.quantidade, 8);
    assert.equal(m.realizado.valor, 760);
    assert.equal(m.saldo.quantidade, 12);
    assert.equal(m.saldo.valor, 1240);
    const mb = (await req('GET', `/api/metas/${metasIds.prodB}`, 'rep_b')).data.meta;
    assert.equal(mb.realizado.quantidade, 7);
  });

  test('margem: meta cadastrada, realizado null e indisponível (nunca 0)', async () => {
    const m = (await req('GET', `/api/metas/${metasIds.prodA}`, 'com')).data.meta;
    assert.equal(m.meta.margem_pct, 12.5);
    assert.equal(m.realizado.margem, null);
    assert.equal(m.saldo.margem, null);
    assert.equal(m.atingido_pct.margem, null);
    assert.equal(m.margem.disponivel, false);
    assert.match(m.margem.motivo, /custo de produto/);
    const lista = (await req('GET', `/api/metas?${OUT}`, 'com')).data;
    assert.equal(lista.totais.margem.realizado, null);
    assert.equal(lista.margem.disponivel, false);
  });

  test('editar e desativar meta (trilha registrada); desativada sai da lista padrão', async () => {
    const e = await req('PUT', `/api/metas/${metasIds.cliA1}`, 'com', { meta_valor: 1030, observacao: 'ajuste' });
    assert.equal(e.status, 200, JSON.stringify(e.data));
    assert.equal(e.data.meta.saldo.valor, 515);
    assert.equal((await req('PUT', `/api/metas/${metasIds.cliA1}`, 'com', { tipo: 'PRODUTO' })).status, 400);
    const extra = await req('POST', '/api/metas', 'com', metaCliente({ cliente_id: ids.cliA2, meta_valor: 100 }));
    assert.equal(extra.status, 201);
    const d = await req('DELETE', `/api/metas/${extra.data.meta.id}`, 'com');
    assert.equal(d.status, 200);
    assert.equal(d.data.meta.ativo, false);
    const ativas = (await req('GET', `/api/metas?${OUT}`, 'com')).data.metas.map((m) => m.id);
    assert.ok(!ativas.includes(extra.data.meta.id));
    const todas = (await req('GET', `/api/metas?${OUT}&situacao=todas`, 'com')).data.metas.map((m) => m.id);
    assert.ok(todas.includes(extra.data.meta.id));
    const ev = await sql('SELECT acao FROM meta_eventos WHERE meta_id = ? ORDER BY id', [extra.data.meta.id]);
    assert.deepEqual(ev.map((x) => x.acao), ['CRIADA', 'DESATIVADA']);
    // Depois de desativada, uma igual pode ser criada de novo
    assert.equal((await req('POST', '/api/metas', 'com', metaCliente({ cliente_id: ids.cliA2, meta_valor: 100 }))).status, 201);
  });

  test('filtro de período intercepta a vigência', async () => {
    const nov = (await req('GET', '/api/metas?de=2026-11-01&ate=2026-11-30', 'com')).data.metas;
    assert.equal(nov.length, 0);
    const pedaco = (await req('GET', '/api/metas?de=2026-10-31&ate=2026-11-30', 'com')).data.metas;
    assert.ok(pedaco.some((m) => m.id === metasIds.cliA1));
  });
});

describe('Etapa 5 — indicadores do Dashboard', () => {
  test('resumo de dois representantes distintos, do Comercial (equipe) e do Admin', async () => {
    const a = await req('GET', `/api/indicadores/resumo?${OUT}`, 'rep_a');
    assert.equal(a.status, 200, JSON.stringify(a.data));
    assert.equal(a.data.cards.valor, 990);
    assert.equal(a.data.cards.pedidos, 4);
    assert.equal(a.data.cards.quantidade, 15);
    assert.equal(a.data.cards.clientes_compradores, 2);
    assert.equal(a.data.cards.ticket_medio, 247.5);
    assert.equal(a.data.valor_faturado.disponivel, false);
    assert.equal(a.data.pedidos_fora_do_realizado, 3); // rascunho, aguardando aprovação, erro SAP
    assert.equal(a.data.evolucao.granularidade, 'dia');
    assert.equal(a.data.evolucao.pontos.length, 31);
    assert.equal(a.data.evolucao.pontos.reduce((s, p) => s + p.valor, 0), 990);

    const b = await req('GET', `/api/indicadores/resumo?${OUT}`, 'rep_b');
    assert.equal(b.data.cards.valor, 700);
    assert.equal(b.data.cards.pedidos, 1);
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}`, 'com')).data.cards.valor, 990);
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}`, 'adm')).data.cards.valor, 1690);
    // Filtros: polo, grupo, produto e representante (Admin)
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}&cliente_id=${ids.cliA1}`, 'rep_a')).data.cards.valor, 515);
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}&grupo_id=${grupoA}`, 'rep_a')).data.cards.valor, 515);
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}&grupo_id=sem`, 'rep_a')).data.cards.valor, 475);
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}&produto_id=${ids.p1}`, 'rep_a')).data.cards.valor, 760);
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}&vendedor_id=${ids.repB}`, 'adm')).data.cards.valor, 700);
    // Período de 3 meses → semana; de 1 ano → mês
    assert.equal((await req('GET', '/api/indicadores/resumo?de=2026-09-01&ate=2026-11-30', 'rep_a')).data.evolucao.granularidade, 'semana');
    assert.equal((await req('GET', '/api/indicadores/resumo?de=2026-01-01&ate=2026-12-31', 'rep_a')).data.evolucao.granularidade, 'mes');
  });

  test('pedidos por situação: todas as situações, com o que conta no realizado', async () => {
    const r = await req('GET', `/api/indicadores/pedidos?${OUT}&produto_id=${ids.p2}`, 'rep_a');
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.filtros.ignorados, ['produto_id']);
    const s = Object.fromEntries(r.data.situacoes.map((x) => [x.chave, x]));
    assert.equal(s.CANCELADO.documentos, 1);
    assert.equal(s.CANCELADO.conta_no_realizado, false);
    assert.equal(s.ORCAMENTO.documentos, 1);
    assert.equal(s.RASCUNHO.documentos, 1);
    assert.equal(s.AGUARDANDO_APROVACAO.documentos, 1);
    assert.equal(s.ERRO_SAP.documentos, 1);
    assert.equal(s.PENDENTE_TXT.documentos, 2);
    assert.equal(s.PENDENTE_TXT.conta_no_realizado, true);
    assert.deepEqual(s.ENVIADO_SAP.status, ['TXT_GERADO', 'ENVIADO_SAP']);
    assert.equal(r.data.totais.documentos, 9);
    assert.equal(r.data.totais.valor_que_conta, 990);
    assert.equal(r.data.totais.documentos_que_contam, 4);
  });

  test('clientes (grupo → polo) e produtos (ranking por quantidade e por valor)', async () => {
    const c = (await req('GET', `/api/indicadores/clientes?${OUT}`, 'rep_a')).data;
    assert.equal(c.polos.length, 2);
    assert.equal(c.polos.find((p) => p.polo_id === ids.cliA1).valor, 515);
    assert.equal(c.grupos.find((g) => g.grupo_id === grupoA).valor, 515);
    assert.equal(c.grupos.find((g) => g.grupo_id === null).valor, 475);
    assert.equal(c.totais.valor, 990);
    const pq = (await req('GET', `/api/indicadores/produtos?${OUT}`, 'rep_a')).data;
    assert.equal(pq.ranking[0].produto_id, ids.p1);
    assert.equal(pq.ranking[0].quantidade, 8);
    assert.equal(pq.totais.valor, 990);
    const pv = (await req('GET', `/api/indicadores/produtos?${OUT}&ordem=valor`, 'rep_a')).data;
    assert.deepEqual(pv.ranking.map((x) => x.produto_id), [ids.p1, ids.p2, ids.p3]);
    assert.equal((await req('GET', `/api/indicadores/produtos?${OUT}&ordem=xyz`, 'rep_a')).status, 400);
  });

  test('opções de filtro restritas ao escopo', async () => {
    const a = (await req('GET', '/api/indicadores/filtros', 'rep_a')).data;
    assert.equal(a.pode_filtrar_representante, false);
    assert.equal(a.pode_gerir_metas, false);
    assert.deepEqual(a.representantes, []);
    assert.ok(a.polos.every((p) => p.vendedor_id === ids.repA));
    assert.ok(a.grupos.some((g) => g.id === grupoA));
    const c = (await req('GET', '/api/indicadores/filtros', 'com')).data;
    assert.deepEqual(c.representantes.map((r) => r.id).sort((x, y) => x - y), [ids.repA, comercialId].sort((x, y) => x - y));
    assert.equal(c.pode_gerir_metas, true);
    const b = (await req('GET', '/api/indicadores/filtros', 'rep_b')).data;
    assert.ok(!b.grupos.some((g) => g.id === grupoA), 'grupo sem polo da carteira B não aparece');
  });

  test('filtros de outra carteira: 404 (cliente/grupo) e 403 (representante) em indicadores, metas e relatórios', async () => {
    const rotas = ['/api/indicadores/resumo', '/api/indicadores/pedidos', '/api/indicadores/clientes', '/api/indicadores/produtos', '/api/metas', '/api/relatorios/pedidos', '/api/relatorios/metas'];
    for (const r of rotas) {
      assert.equal((await req('GET', `${r}?${OUT}&cliente_id=${ids.cliB1}`, 'rep_a')).status, 404, `${r} cliente`);
      assert.equal((await req('GET', `${r}?${OUT}&vendedor_id=${ids.repB}`, 'rep_a')).status, 403, `${r} vendedor rep`);
      assert.equal((await req('GET', `${r}?${OUT}&vendedor_id=${ids.repB}`, 'com')).status, 403, `${r} vendedor comercial`);
      assert.equal((await req('GET', `${r}?${OUT}&cliente_id=${ids.cliB1}`, 'com')).status, 404, `${r} cliente comercial`);
      assert.equal((await req('GET', `${r}?${OUT}&grupo_id=${grupoA}`, 'rep_b')).status, 404, `${r} grupo`);
    }
    for (const ext of ['xlsx', 'pdf']) {
      assert.equal((await baixar(`/api/relatorios/pedidos.${ext}?${OUT}&cliente_id=${ids.cliB1}`, 'rep_a')).status, 404);
      assert.equal((await baixar(`/api/relatorios/clientes.${ext}?${OUT}&vendedor_id=${ids.repB}`, 'rep_a')).status, 403);
    }
    // Representante filtrando por ele mesmo: permitido
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}&vendedor_id=${ids.repA}`, 'rep_a')).data.cards.valor, 990);
    // Parâmetros inválidos
    assert.equal((await req('GET', '/api/indicadores/resumo?de=2026-10-31&ate=2026-10-01', 'rep_a')).status, 400);
    assert.equal((await req('GET', '/api/indicadores/resumo?cliente_id=abc', 'rep_a')).status, 400);
    assert.equal((await req('GET', '/api/indicadores/resumo?produto_id=999999', 'rep_a')).status, 404);
  });
});

describe('Etapa 5 — relatórios e exportação', () => {
  test('relatório de pedidos paginado no servidor, com totais do resultado completo', async () => {
    const p1 = await req('GET', `/api/relatorios/pedidos?${OUT}&por_pagina=4&pagina=1`, 'rep_a');
    assert.equal(p1.status, 200, JSON.stringify(p1.data));
    assert.equal(p1.data.total_registros, 9);
    assert.equal(p1.data.linhas.length, 4);
    assert.equal(p1.data.paginas, 3);
    assert.equal(p1.data.totais.valor_que_conta, 990);
    assert.equal(p1.data.totais.valor, 990 + 5000);
    assert.equal(p1.data.linha_total.valor, 5990);
    const p3 = await req('GET', `/api/relatorios/pedidos?${OUT}&por_pagina=4&pagina=3`, 'rep_a');
    assert.equal(p3.data.linhas.length, 1);
    assert.equal(p3.data.totais.valor, 5990);
    const canc = p1.data.linhas.concat((await req('GET', `/api/relatorios/pedidos?${OUT}&por_pagina=4&pagina=2`, 'rep_a')).data.linhas, p3.data.linhas)
      .find((l) => l.numero === ped.CANC.numero);
    assert.equal(canc.conta, 'N');
    assert.match(p1.data.cabecalho.gerado, /Rep A/);
    assert.equal((await req('GET', `/api/relatorios/pedidos?${OUT}&por_pagina=500`, 'rep_a')).status, 400);
    assert.equal((await req('GET', '/api/relatorios/inexistente', 'rep_a')).status, 404);
  });

  test('exportação Excel: estrutura do pacote, todas as linhas (além da 1ª página) e totais', async () => {
    const r = await baixar(`/api/relatorios/pedidos.xlsx?${OUT}&por_pagina=4`, 'rep_a');
    assert.equal(r.status, 200);
    assert.match(r.tipo, /spreadsheetml/);
    assert.match(r.disposicao, /relatorio-pedidos_2026-10-01_a_2026-10-31\.xlsx/);
    assert.equal(r.corpo.subarray(0, 2).toString(), 'PK');
    const arq = await lerZip(r.corpo);
    for (const n of ['[Content_Types].xml', '_rels/.rels', 'xl/workbook.xml', 'xl/_rels/workbook.xml.rels', 'xl/worksheets/sheet1.xml', 'xl/styles.xml']) {
      assert.ok(arq[n], `falta ${n}`);
    }
    const xml = arq['xl/worksheets/sheet1.xml'].toString('utf8');
    const numeros = ['P1', 'P2', 'P3', 'CANC', 'ORC', 'RASC', 'AGU', 'ERRO', 'A2'].map((k) => ped[k].numero);
    for (const n of numeros) assert.ok(xml.includes(`>${n}<`), `linha ${n} no Excel`);
    assert.ok(!xml.includes(`>${ped.FORA1.numero}<`) && !xml.includes(`>${ped.B1.numero}<`));
    assert.ok(xml.includes('<v>5990</v>'), 'total geral no Excel');
    assert.match(xml, /Relatório de pedidos — período 01\/10\/2026 a 31\/10\/2026/);
    assert.match(xml, /Gerado por Rep A/);
    // Escape de XML: nome com caracteres especiais
    await sql("UPDATE clientes SET nome_fantasia = 'Polo <A&B> \"X\"' WHERE id = ?", [ids.cliA2]);
    const r2 = await baixar(`/api/relatorios/clientes.xlsx?${OUT}`, 'rep_a');
    const xml2 = (await lerZip(r2.corpo))['xl/worksheets/sheet1.xml'].toString('utf8');
    assert.ok(xml2.includes('Polo &lt;A&amp;B&gt; &quot;X&quot;'));
    assert.ok(xml2.includes('<v>990</v>'));
    // ?formato= também funciona
    assert.equal((await baixar(`/api/relatorios/produtos?${OUT}&formato=xlsx`, 'rep_a')).status, 200);
  });

  test('exportação PDF: cabeçalho %PDF, texto com o total e margem indisponível nas metas', async () => {
    const r = await baixar(`/api/relatorios/pedidos.pdf?${OUT}`, 'rep_a');
    assert.equal(r.status, 200);
    assert.equal(r.corpo.subarray(0, 4).toString(), '%PDF');
    const txt = r.corpo.toString('latin1');
    assert.ok(txt.includes('5.990,00'), 'total no PDF');
    assert.ok(txt.includes('Relatório de pedidos'.normalize()) || txt.includes('Relat\xf3rio de pedidos'));
    const m = await baixar(`/api/relatorios/metas.pdf?${OUT}`, 'com');
    assert.equal(m.status, 200);
    assert.ok(m.corpo.toString('latin1').includes('Indispon\xedvel'));
    const mx = await baixar(`/api/relatorios/metas.xlsx?${OUT}`, 'com');
    const xml = (await lerZip(mx.corpo))['xl/worksheets/sheet1.xml'].toString('utf8');
    assert.ok(xml.includes('Indisponível'));
    // Relatório de metas na tela: margem nunca 0
    const tela = (await req('GET', `/api/relatorios/metas?${OUT}`, 'com')).data;
    assert.ok(tela.linhas.length >= 2);
    assert.ok(tela.linhas.every((l) => l.margem === 'Indisponível'));
  });

  test('relatório vazio: tela sem linhas e exportação recusada com mensagem (sem arquivo vazio)', async () => {
    const r = await req('GET', '/api/relatorios/pedidos?de=2020-01-01&ate=2020-01-31', 'rep_a');
    assert.equal(r.status, 200);
    assert.equal(r.data.total_registros, 0);
    assert.deepEqual(r.data.linhas, []);
    for (const ext of ['xlsx', 'pdf']) {
      const x = await req('GET', `/api/relatorios/pedidos.${ext}?de=2020-01-01&ate=2020-01-31`, 'rep_a');
      assert.equal(x.status, 422);
      assert.equal(x.data.codigo, 'RELATORIO_VAZIO');
    }
  });
});

describe('Etapa 5 — cálculo ao vivo', () => {
  test('pedido cancelado depois sai do realizado da meta, do Dashboard e dos relatórios', async () => {
    const c = await req('POST', `/api/pedidos/${ped.P1.id}/cancelar`, 'rep_a', { motivo: 'cliente desistiu' });
    assert.equal(c.status, 200, JSON.stringify(c.data));
    const m = (await req('GET', `/api/metas/${metasIds.cliA1}`, 'com')).data.meta;
    assert.equal(m.realizado.quantidade, 5);
    assert.equal(m.realizado.valor, 175);
    assert.equal((await req('GET', `/api/indicadores/resumo?${OUT}`, 'rep_a')).data.cards.valor, 650);
    const rel = (await req('GET', `/api/relatorios/pedidos?${OUT}`, 'rep_a')).data;
    assert.equal(rel.totais.valor_que_conta, 650);
    assert.equal(rel.linhas.find((l) => l.numero === ped.P1.numero).conta, 'N');
  });
});

describe('Metas — cliente/produto e nome da meta (2026-12-30)', () => {
  const metaCliProd = (extra = {}) => ({ tipo: 'CLIENTE_PRODUTO', cliente_id: ids.cliA1, produto_id: ids.p1, data_inicio: '2026-10-01', data_fim: '2026-10-31', meta_quantidade: 10, ...extra });

  test('meta de CLIENTE_PRODUTO: produto nos pedidos do cliente (outro cliente não conta); exige cliente e produto', async () => {
    const c = await req('POST', '/api/metas', 'com', metaCliProd());
    assert.equal(c.status, 201, JSON.stringify(c.data));
    const m = c.data.meta;
    assert.equal(m.tipo, 'CLIENTE_PRODUTO');
    assert.equal(m.nome, null);
    assert.equal(m.representante, 'Rep A');
    // P1 foi cancelado no teste anterior: sobra P2 (p1: 1; 95). A2 (outro cliente) e B1 (repB) fora.
    assert.equal(m.realizado.quantidade, 1);
    assert.equal(m.realizado.valor, 95);
    assert.equal((await req('GET', `/api/metas/${m.id}`, 'rep_a')).status, 200);
    assert.equal((await req('GET', `/api/metas/${m.id}`, 'rep_b')).status, 404);
    assert.equal((await req('POST', '/api/metas', 'com', metaCliProd({ produto_id: null }))).status, 400);
    assert.equal((await req('POST', '/api/metas', 'com', metaCliProd({ cliente_id: null }))).status, 400);
    assert.equal((await req('POST', '/api/metas', 'com', metaCliProd({ cliente_id: ids.cliB1 }))).status, 404);
  });

  test('nome: metas de nomes diferentes coexistem no mesmo alvo e período; mesmo nome → 409; filtro por nome', async () => {
    const bf = await req('POST', '/api/metas', 'com', metaCliProd({ nome: '  Black   Friday ' }));
    assert.equal(bf.status, 201, JSON.stringify(bf.data));
    assert.equal(bf.data.meta.nome, 'Black Friday');
    assert.equal(bf.data.meta.realizado.quantidade, 1); // a mesma venda conta nas duas metas
    assert.equal((await req('POST', '/api/metas', 'com', metaCliProd({ nome: 'black friday' }))).status, 409);
    assert.equal((await req('POST', '/api/metas', 'com', metaCliProd({ nome: 'x'.repeat(81) }))).status, 400);
    const lista = (await req('GET', '/api/metas?de=2026-10-01&ate=2026-10-31&nome=Black%20Friday', 'com')).data;
    assert.ok(lista.nomes_metas.includes('Black Friday'));
    assert.deepEqual(lista.metas.map((x) => x.id), [bf.data.meta.id]);
    const semNome = (await req('GET', '/api/metas?de=2026-10-01&ate=2026-10-31&nome=-', 'com')).data;
    assert.ok(semNome.metas.length > 0 && semNome.metas.every((x) => x.nome == null));
    const rel = (await req('GET', '/api/relatorios/metas?de=2026-10-01&ate=2026-10-31&nome=Black%20Friday', 'com')).data;
    assert.equal(rel.linhas.length, 1);
    assert.equal(rel.linhas[0].nome, 'Black Friday');
    assert.equal(rel.linhas[0].tipo, 'Cliente/produto');
  });
});

describe('Metas — cadastro em lote (2026-12-30)', () => {
  const lote = (extra = {}) => ({
    tipo: 'CLIENTE_PRODUTO', nome: 'Lote Dez', cliente_id: ids.cliA1, data_inicio: '2026-12-01', data_fim: '2026-12-31',
    itens: [{ produto_id: ids.p1, meta_quantidade: 10, meta_valor: 1000 }, { produto_id: ids.p2, meta_valor: 500, meta_margem_pct: 20 }],
    meta_cliente: { meta_valor: 3000 }, ...extra,
  });
  const doLote = async () => (await req('GET', '/api/metas?de=2026-12-01&ate=2026-12-31&nome=Lote%20Dez', 'com')).data.metas;

  test('cria produtos + meta do cliente numa vez; conflito desfaz tudo; representante → 403', async () => {
    const r = await req('POST', '/api/metas/lote', 'com', lote());
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.criadas, 3);
    const metas = await doLote();
    assert.deepEqual(metas.map((m) => m.tipo).sort(), ['CLIENTE', 'CLIENTE_PRODUTO', 'CLIENTE_PRODUTO']);
    assert.ok(metas.every((m) => m.nome === 'Lote Dez' && m.data_inicio === '2026-12-01'));
    // Repetir: p1 já existe → 409 com a lista; p3 (novo) não pode ter sido gravado.
    const dup = await req('POST', '/api/metas/lote', 'com', lote({ meta_cliente: null, itens: [{ produto_id: ids.p3, meta_quantidade: 1 }, { produto_id: ids.p1, meta_quantidade: 1 }] }));
    assert.equal(dup.status, 409);
    assert.match(dup.data.message, /Produto .* Nada foi gravado/);
    assert.equal((await doLote()).length, 3);
    assert.equal((await req('POST', '/api/metas/lote', 'rep_a', lote({ nome: 'Outro' }))).status, 403);
    assert.equal((await req('POST', '/api/metas/lote', 'com', lote({ nome: 'Outro', cliente_id: ids.cliB1 }))).status, 404);
    assert.equal((await req('POST', '/api/metas/lote', 'com', lote({ nome: 'Outro', itens: [{ produto_id: ids.p1, meta_quantidade: 1 }, { produto_id: ids.p1, meta_quantidade: 2 }] }))).status, 400);
    const semObj = await req('POST', '/api/metas/lote', 'com', lote({ nome: 'Outro', itens: [{ produto_id: ids.p1 }] }));
    assert.equal(semObj.status, 400);
    assert.match(semObj.data.message, /^Produto /);
  });

  test('editar lote: muda período e valores, inclui produto, tira outro (desativa) e a meta do cliente', async () => {
    const atuais = await doLote();
    const m1 = atuais.find((m) => m.produto_id === ids.p1);
    const m2 = atuais.find((m) => m.produto_id === ids.p2);
    const mc = atuais.find((m) => m.tipo === 'CLIENTE');
    const r = await req('POST', '/api/metas/lote', 'com', lote({
      data_fim: '2026-12-30',
      itens: [{ id: m1.id, produto_id: ids.p1, meta_quantidade: 12 }, { produto_id: ids.p3, meta_quantidade: 5 }],
      meta_cliente: null, remover_ids: [m2.id, mc.id],
    }));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual([r.data.criadas, r.data.alteradas, r.data.desativadas], [1, 1, 2]); // p1 mudou (qtd e fim)
    const depois = await doLote();
    assert.deepEqual(depois.map((m) => m.produto_id).sort(), [ids.p1, ids.p3].sort());
    assert.ok(depois.every((m) => m.data_fim === '2026-12-30'));
    assert.equal(depois.find((m) => m.id === m1.id).meta.quantidade, 12);
    const m2Agora = (await req('GET', `/api/metas/${m2.id}`, 'com')).data.meta;
    assert.equal(m2Agora.ativo, false);
  });

  test('lote de produto do representante; opções trazem o grupo do produto', async () => {
    const r = await req('POST', '/api/metas/lote', 'com', {
      tipo: 'PRODUTO', nome: 'Lote Rep', vendedor_id: ids.repA, data_inicio: '2026-12-01', data_fim: '2026-12-31',
      itens: [{ produto_id: ids.p1, meta_quantidade: 3 }, { produto_id: ids.p2, meta_quantidade: 4 }],
    });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.criadas, 2);
    assert.equal((await req('POST', '/api/metas/lote', 'com', { tipo: 'PRODUTO', vendedor_id: ids.repB, data_inicio: '2026-12-01', data_fim: '2026-12-31', itens: [{ produto_id: ids.p1, meta_quantidade: 1 }] })).status, 403);
    const op = (await req('GET', '/api/indicadores/filtros', 'com')).data;
    assert.ok('categoria' in op.produtos[0]);
  });
});
