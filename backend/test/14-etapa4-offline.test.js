// Etapa 4 — PWA e pedidos offline: pacote de dados restrito à carteira e sincronização idempotente
// com revisão quando o CRM mudou depois do lançamento no aparelho.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';

const banco = nomeBancoTeste('etapa4');
let api;
let ids;
let db;
let comercialId;
const tok = {};

const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];
const contar = async (q, p) => Number((await sql(q, p))[0].n);
const numero = () => `N${Math.random().toString(36).slice(2, 10)}`.slice(0, 12);

// Corpo como o aparelho monta a partir do pacote (preço de tabela capturado em cada item).
function pedidoOffline(extra = {}) {
  return {
    chave_idempotencia: randomUUID(),
    criado_por: ids.repA,
    lancado_em: '2026-12-10T14:30:00.000Z',
    acao: 'confirmar',
    numero_interno: numero(),
    cliente_id: ids.cliA1,
    condicao_pagamento: 'À VISTA',
    tipo_pedido: '1-Nac Normal',
    tipo_frete: 'CIF',
    data_faturamento: '2026-12-20',
    data_entrega: '2026-12-28',
    tabela_preco_id: ids.tabela,
    itens: [
      { produto_id: ids.p1, quantidade: 2, preco_unitario: 95, preco_tabela: 100 },
      { produto_id: ids.p2, quantidade: 3, preco_unitario: 50, preco_tabela: 50 },
    ],
    ...extra,
  };
}
const sync = (quem, body) => req('POST', '/api/offline/pedidos', quem, body);
const pedidosDaChave = (chave) => contar('SELECT COUNT(*) n FROM pedidos WHERE chave_idempotencia = ?', [chave]);
const precoP1 = (valor) => sql('UPDATE tabela_preco_itens SET preco_base = ? WHERE tabela_preco_id = ? AND produto_id = ?', [valor, ids.tabela, ids.p1]);

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  db = await conexaoBanco(banco);
  tok.adm = await api.login('adm');
  tok.rep_a = await api.login('rep_a');
  tok.rep_b = await api.login('rep_b');
  const c = await req('POST', '/api/users', 'adm', { login: 'comercial4', password: SENHA_TESTE, nome: 'Comercial Quatro', perfil: 'GERENTE' });
  comercialId = c.data.user.id;
  await req('PATCH', `/api/users/${ids.repA}`, 'adm', { gerenteId: comercialId });
  tok.com = await api.login('comercial4');
  const [g] = await db.query("INSERT INTO grupos_clientes (nome) VALUES ('Grupo Offline')");
  await sql("UPDATE clientes SET grupo_id = ?, nome_fantasia = 'Polo Centro', cidade = 'Fortaleza', uf = 'CE' WHERE id = ?", [g.insertId, ids.cliA1]);
  await sql("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id, tabela_preco_id, ativo) VALUES ('CAX', 'Cliente A Inativo', 'X', ?, ?, 0)", [ids.repA, ids.tabela]);
});

after(async () => {
  await db?.end();
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Etapa 4 — pacote offline', () => {
  test('Representante recebe só a própria carteira, com clientes ativos', async () => {
    const r = await req('GET', '/api/offline/pacote', 'rep_a');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const nomes = r.data.clientes.map((c) => c.razao_social);
    assert.ok(nomes.includes('Cliente A1') && nomes.includes('Cliente A2') && nomes.includes('Cliente A Sem Tabela'), nomes.join());
    assert.ok(!nomes.includes('Cliente B1'));
    assert.ok(!nomes.includes('Cliente A Inativo'));
    assert.ok(r.data.clientes.every((c) => c.vendedor_id === ids.repA));
    assert.equal(r.data.usuario.id, ids.repA);
    assert.equal(r.data.usuario.login, 'rep_a');
    assert.ok(!Number.isNaN(Date.parse(r.data.gerado_em)));

    const b = await req('GET', '/api/offline/pacote', 'rep_b');
    assert.deepEqual(b.data.clientes.map((c) => c.razao_social), ['Cliente B1']);
  });

  test('Comercial recebe os clientes da equipe e não os de fora', async () => {
    const r = await req('GET', '/api/offline/pacote', 'com');
    assert.equal(r.status, 200);
    const nomes = r.data.clientes.map((c) => c.razao_social);
    assert.ok(nomes.includes('Cliente A1'));
    assert.ok(!nomes.includes('Cliente B1'));
  });

  test('traz produtos com preço, condições, tipos, grupos e representante', async () => {
    const { data } = await req('GET', '/api/offline/pacote', 'rep_a');
    assert.equal(data.tabelas.length, 1, 'tabela deduplicada');
    const t = data.tabelas[0];
    assert.equal(t.id, ids.tabela);
    assert.equal(t.produtos.length, 3);
    const p1 = t.produtos.find((p) => p.id === ids.p1);
    assert.equal(p1.preco_base, 100);
    assert.equal(p1.preco_minimo, 90);
    assert.equal(p1.codigo_sap, 'P001');
    assert.ok(data.condicoesPagamento.some((c) => c.descricao === 'À VISTA'));
    assert.ok(data.tiposPedido.some((c) => c.descricao === '1-Nac Normal'));
    assert.deepEqual(data.tiposFrete, ['CIF', 'FOB']);
    assert.deepEqual(data.grupos.map((g) => g.nome), ['Grupo Offline']);
    assert.deepEqual(data.vendedores.map((v) => v.codigo), ['RA1']);
    assert.equal(data.resumo.tabelas, 1);
    assert.equal(data.resumo.produtos, 3);
    assert.equal(data.resumo.clientes, 3);
    assert.equal(data.resumo.clientes_aptos, 2);
    const a1 = data.clientes.find((c) => c.id === ids.cliA1);
    assert.equal(a1.nome_fantasia, 'Polo Centro');
    assert.deepEqual(a1.problemas, []);
  });

  test('aponta cliente sem tabela e representante sem código SAP; pendências agregadas', async () => {
    const { data } = await req('GET', '/api/offline/pacote', 'rep_a');
    const semTabela = data.clientes.find((c) => c.id === ids.cliASemTabela);
    assert.ok(semTabela.problemas.some((p) => /sem tabela de preço/.test(p)), JSON.stringify(semTabela));
    assert.ok(data.pendencias.some((p) => /^1 cliente\(s\) sem tabela de preço: Cliente A Sem Tabela/.test(p)), JSON.stringify(data.pendencias));

    const adm = await req('GET', '/api/offline/pacote', 'adm');
    const semCodigo = adm.data.clientes.find((c) => c.id === ids.cliSemCodigoRep);
    assert.ok(semCodigo.problemas.some((p) => /sem código SAP/.test(p)));
    assert.ok(adm.data.pendencias.some((p) => /representante sem código SAP/.test(p)));
  });

  test('sem condição de pagamento ativa: pendência no pacote', async () => {
    const ativas = (await sql('SELECT id FROM condicoes_pagamento WHERE ativa = 1')).map((c) => c.id);
    await sql('UPDATE condicoes_pagamento SET ativa = 0');
    try {
      const { data } = await req('GET', '/api/offline/pacote', 'rep_a');
      assert.ok(data.pendencias.includes('Nenhuma condição de pagamento ativa.'), JSON.stringify(data.pendencias));
      assert.equal(data.resumo.condicoes, 0);
    } finally {
      await sql('UPDATE condicoes_pagamento SET ativa = 1 WHERE id IN (?)', [ativas]);
    }
  });

  test('sem token: 401', async () => {
    assert.equal((await api.api('GET', '/api/offline/pacote')).status, 401);
  });
});

describe('Etapa 4 — sincronização de pedido offline', () => {
  let gravado;
  let corpo;

  test('cria pedido com origem OFFLINE, itens e valores calculados no servidor', async () => {
    corpo = pedidoOffline();
    const r = await sync('rep_a', corpo);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.repetido, false);
    gravado = r.data.pedido;
    assert.equal(gravado.origem, 'OFFLINE');
    assert.equal(gravado.status, 'PENDENTE_TXT');
    assert.equal(gravado.vendedor_id, ids.repA);
    assert.equal(gravado.user_id, ids.repA);
    assert.equal(gravado.total, 340); // 2×95 + 3×50
    assert.equal(gravado.itens.length, 2);
    const i1 = gravado.itens.find((i) => i.produto_id === ids.p1);
    assert.equal(i1.preco_tabela, 100);
    assert.equal(i1.preco_unitario, 95);
    assert.equal(i1.desconto_pct, 5);
    const ev = gravado.eventos.find((e) => e.evento === 'CRIADO');
    assert.match(ev.detalhe, /Lançado offline em 10\/12\/2026.*sincronizado/);
  });

  test('reenvio da mesma chave devolve o mesmo pedido (200) e não duplica', async () => {
    const r = await sync('rep_a', corpo);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.repetido, true);
    assert.equal(r.data.pedido.id, gravado.id);
    assert.equal(await pedidosDaChave(corpo.chave_idempotencia), 1);
  });

  test('reenvio da mesma chave depois de mudar o preço continua 200 repetido (não vira revisão)', async () => {
    await precoP1(130);
    try {
      const r = await sync('rep_a', corpo);
      assert.equal(r.status, 200, JSON.stringify(r.data));
      assert.equal(r.data.repetido, true);
      assert.equal(r.data.pedido.id, gravado.id);
      assert.equal(r.data.pedido.total, 340);
      assert.equal(await pedidosDaChave(corpo.chave_idempotencia), 1);
    } finally {
      await precoP1(100);
    }
  });

  test('chave usada por outro usuário: 409', async () => {
    const r = await sync('rep_b', { ...corpo, criado_por: ids.repB, cliente_id: ids.cliB1 });
    assert.equal(r.status, 409);
  });

  test('chave inválida: 400; ação rascunho não é aceita offline', async () => {
    assert.equal((await sync('rep_a', pedidoOffline({ chave_idempotencia: 'x' }))).status, 400);
    assert.equal((await sync('rep_a', pedidoOffline({ acao: 'rascunho' }))).status, 400);
  });

  test('pedido lançado por outra conta no aparelho: 403 OUTRA_CONTA, nada gravado', async () => {
    const body = pedidoOffline({ criado_por: ids.repB });
    const r = await sync('rep_a', body);
    assert.equal(r.status, 403);
    assert.equal(r.data.codigo, 'OUTRA_CONTA');
    assert.match(r.data.message, /outra conta/);
    assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);
  });

  test('cliente de outro representante: 403 ACESSO_REVOGADO', async () => {
    const body = pedidoOffline({ cliente_id: ids.cliB1 });
    const r = await sync('rep_a', body);
    assert.equal(r.status, 403);
    assert.equal(r.data.codigo, 'ACESSO_REVOGADO');
    assert.match(r.data.message, /não tem mais acesso/);
    assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);
  });

  test('acesso revogado por transferência de carteira depois do lançamento: 403', async () => {
    const [c] = await db.query("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id, tabela_preco_id) VALUES ('CT1', 'Cliente Transferido', 'T', ?, ?)", [ids.repA, ids.tabela]);
    const body = pedidoOffline({ cliente_id: c.insertId });
    await sql('UPDATE clientes SET vendedor_id = ? WHERE id = ?', [ids.repB, c.insertId]);
    const r = await sync('rep_a', body);
    assert.equal(r.status, 403);
    assert.equal(r.data.codigo, 'ACESSO_REVOGADO');
    assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);
  });

  test('cadastro impeditivo (cliente sem tabela): 422 NAO_SINCRONIZAVEL', async () => {
    const body = pedidoOffline({ cliente_id: ids.cliASemTabela });
    const r = await sync('rep_a', body);
    assert.equal(r.status, 422);
    assert.equal(r.data.codigo, 'NAO_SINCRONIZAVEL');
    assert.ok(r.data.problemas.some((p) => /sem tabela/.test(p)));
    assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);
  });

  test('preço de tabela alterado: 409 REVISAO_NECESSARIA sem gravar; reenvio revisado grava', async () => {
    await precoP1(110);
    try {
      const body = pedidoOffline();
      const r = await sync('rep_a', body);
      assert.equal(r.status, 409, JSON.stringify(r.data));
      assert.equal(r.data.codigo, 'REVISAO_NECESSARIA');
      const d = r.data.diferencas.find((x) => x.tipo === 'PRECO_TABELA');
      assert.equal(d.produto_id, ids.p1);
      assert.equal(d.preco_tabela_capturado, 100);
      assert.equal(d.preco_tabela_atual, 110);
      assert.equal(d.preco_unitario, 95);
      assert.equal(r.data.diferencas.length, 1, JSON.stringify(r.data.diferencas));
      assert.equal(r.data.atual.tabela.id, ids.tabela);
      assert.equal(r.data.atual.produtos.find((p) => p.id === ids.p1).preco_base, 110);
      assert.ok(r.data.atual.condicoesPagamento.length > 0);
      assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);

      // O representante revisou e manteve o preço digitado: o app reenvia com o preço de tabela atual.
      const revisado = { ...body, itens: body.itens.map((i) => (i.produto_id === ids.p1 ? { ...i, preco_tabela: 110 } : i)) };
      const ok = await sync('rep_a', revisado);
      assert.equal(ok.status, 201, JSON.stringify(ok.data));
      const i1 = ok.data.pedido.itens.find((i) => i.produto_id === ids.p1);
      assert.equal(i1.preco_tabela, 110);
      assert.equal(i1.preco_unitario, 95);
      assert.equal(await pedidosDaChave(body.chave_idempotencia), 1);
    } finally {
      await precoP1(100);
    }
  });

  test('produto retirado da tabela: 409 PRODUTO_INDISPONIVEL', async () => {
    await sql('UPDATE tabela_preco_itens SET ativo = 0 WHERE tabela_preco_id = ? AND produto_id = ?', [ids.tabela, ids.p3]);
    try {
      const body = pedidoOffline({ itens: [...pedidoOffline().itens, { produto_id: ids.p3, quantidade: 1, preco_unitario: 20, preco_tabela: 20 }] });
      const r = await sync('rep_a', body);
      assert.equal(r.status, 409);
      assert.equal(r.data.codigo, 'REVISAO_NECESSARIA');
      const d = r.data.diferencas.find((x) => x.tipo === 'PRODUTO_INDISPONIVEL');
      assert.equal(d.produto_id, ids.p3);
      assert.equal(d.descricao, 'Produto Tres');
      assert.ok(!r.data.atual.produtos.some((p) => p.id === ids.p3));
      assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);
    } finally {
      await sql('UPDATE tabela_preco_itens SET ativo = 1 WHERE tabela_preco_id = ? AND produto_id = ?', [ids.tabela, ids.p3]);
    }
  });

  test('condição de pagamento inativada: 409 CONDICAO_INATIVA', async () => {
    await sql("INSERT INTO condicoes_pagamento (descricao, ordem, ativa) VALUES ('28 DIAS OFFLINE', 99, 1)");
    const body = pedidoOffline({ condicao_pagamento: '28 DIAS OFFLINE' });
    await sql("UPDATE condicoes_pagamento SET ativa = 0 WHERE descricao = '28 DIAS OFFLINE'");
    const r = await sync('rep_a', body);
    assert.equal(r.status, 409);
    assert.ok(r.data.diferencas.some((x) => x.tipo === 'CONDICAO_INATIVA' && x.condicao_pagamento === '28 DIAS OFFLINE'));
    assert.ok(!r.data.atual.condicoesPagamento.some((c) => c.descricao === '28 DIAS OFFLINE'));
    assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);
  });

  test('tipo de pedido inativado: 409 TIPO_PEDIDO_INATIVO', async () => {
    await sql("INSERT INTO tipos_pedido (descricao, ordem, ativo) VALUES ('9-Teste Offline', 99, 0)");
    const r = await sync('rep_a', pedidoOffline({ tipo_pedido: '9-Teste Offline' }));
    assert.equal(r.status, 409);
    assert.ok(r.data.diferencas.some((x) => x.tipo === 'TIPO_PEDIDO_INATIVO'));
  });

  test('tabela do cliente trocada: 409 TABELA_ALTERADA', async () => {
    const [t] = await db.query("INSERT INTO tabelas_preco (nome, vigencia_inicio, ativa) VALUES ('Tabela Nova', '2026-01-01', 1)");
    await sql('INSERT INTO tabela_preco_itens (tabela_preco_id, produto_id, preco_base, desconto_max_pct) VALUES (?, ?, 100, 10), (?, ?, 50, 5)', [t.insertId, ids.p1, t.insertId, ids.p2]);
    await sql('UPDATE clientes SET tabela_preco_id = ? WHERE id = ?', [t.insertId, ids.cliA2]);
    try {
      const r = await sync('rep_a', pedidoOffline({ cliente_id: ids.cliA2 }));
      assert.equal(r.status, 409);
      const d = r.data.diferencas.find((x) => x.tipo === 'TABELA_ALTERADA');
      assert.equal(d.tabela_atual_id, t.insertId);
      assert.equal(r.data.atual.tabela.nome, 'Tabela Nova');
    } finally {
      await sql('UPDATE clientes SET tabela_preco_id = ? WHERE id = ?', [ids.tabela, ids.cliA2]);
    }
  });

  test('número do pedido já usado para o cliente: 409 NUMERO_DUPLICADO', async () => {
    const r = await sync('rep_a', pedidoOffline({ numero_interno: gravado.numero_interno }));
    assert.equal(r.status, 409);
    assert.ok(r.data.diferencas.some((x) => x.tipo === 'NUMERO_DUPLICADO'));
  });

  test('pedido confirmado sem número: 409 com o que corrigir', async () => {
    const r = await sync('rep_a', pedidoOffline({ numero_interno: '' }));
    assert.equal(r.status, 409);
    assert.ok(r.data.diferencas.some((x) => x.tipo === 'VALIDACAO' && /número/.test(x.mensagem)));
  });

  test('orçamento offline: status ORCAMENTO, origem OFFLINE', async () => {
    const r = await sync('rep_a', pedidoOffline({ acao: 'orcamento', numero_interno: '', validade_orcamento: '2026-12-31' }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.pedido.status, 'ORCAMENTO');
    assert.equal(r.data.pedido.pedido_orcamento, true);
    assert.equal(r.data.pedido.origem, 'OFFLINE');
    assert.ok(r.data.pedido.eventos.some((e) => e.evento === 'ORCAMENTO_CRIADO' && /Lançado offline/.test(e.detalhe)));
  });

  test('Comercial sincroniza pedido de cliente da equipe; representante é o dono da carteira', async () => {
    const r = await sync('com', pedidoOffline({ criado_por: comercialId }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.pedido.vendedor_id, ids.repA);
    assert.equal(r.data.pedido.user_id, comercialId);
  });

  test('rota /api/pedidos continua gravando com origem WEB', async () => {
    const r = await req('POST', '/api/pedidos', 'rep_a', { ...pedidoOffline(), criado_por: undefined, origem: 'OFFLINE' });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.pedido.origem, 'WEB');
  });

  test('sem token: 401; sessão expirada: 401 (nada gravado)', async () => {
    const body = pedidoOffline();
    assert.equal((await api.api('POST', '/api/offline/pedidos', { body })).status, 401);
    const token = await api.login('rep_a');
    await sql('UPDATE sessoes SET expira_em = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE usuario_id = ?', [ids.repA]);
    const r = await api.api('POST', '/api/offline/pedidos', { token, body });
    assert.equal(r.status, 401);
    assert.equal(await pedidosDaChave(body.chave_idempotencia), 0);
  });
});
