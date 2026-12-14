// Critérios 6, 7, 8, 9 e 10: gravação completa, transação, idempotência, cadastros do banco e preço histórico.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('pedidos');
let api;
let ids;
let tokA;
let tokAdm;

async function contar(sql, params) {
  const conn = await conexaoBanco(banco);
  const [[row]] = await conn.query(sql, params);
  await conn.end();
  return Number(row.n);
}

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  tokA = await api.login('rep_a');
  tokAdm = await api.login('adm');
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Critério 6 — pedido com vários itens salvo por completo', () => {
  test('cabeçalho, itens, vendedor e dados comerciais corretos', async () => {
    const corpo = pedidoValido(ids, { observacao: 'Entregar pela manhã', data_entrega: '2026-12-20', pedido_orcamento: true });
    const r = await api.api('POST', '/api/pedidos', { token: tokA, body: corpo });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const p = r.data.pedido;
    assert.equal(p.numero_interno, corpo.numero_interno);
    assert.equal(p.status, 'ORCAMENTO'); // Fase 2: orçamento tem status próprio
    assert.equal(p.vendedor_id, ids.repA);
    assert.equal(p.codigo_representante_sap, 'RA1');
    assert.equal(p.tabela_preco_id, ids.tabela);
    assert.equal(p.tabela_preco, 'Tabela Teste');
    assert.equal(p.condicao_pagamento, 'À VISTA');
    assert.equal(p.data_entrega, '2026-12-20');
    assert.equal(p.pedido_orcamento, true);
    assert.equal(p.observacao, 'Entregar pela manhã');
    assert.equal(p.itens.length, 3);
    const [i1, i2, i3] = p.itens;
    assert.deepEqual([i1.codigo, i1.preco_tabela, i1.preco_unitario, i1.desconto_pct, i1.valor_total], ['P001', 100, 95, 5, 190]);
    assert.deepEqual([i2.codigo, i2.preco_unitario, i2.valor_total], ['P002', 50, 150]); // sem preço informado = preço de tabela
    assert.deepEqual([i3.quantidade, i3.valor_total], [2, 40]);
    assert.equal(p.total, 380);
    assert.equal(p.valor_total, 380);
  });

  test('edição substitui os itens e recalcula o total', async () => {
    const criado = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids) })).data.pedido;
    const r = await api.api('PUT', `/api/pedidos/${criado.id}`, {
      token: tokA, body: pedidoValido(ids, { numero_interno: criado.numero_interno, itens: [{ produto_id: ids.p3, quantidade: 4 }] }),
    });
    assert.equal(r.status, 200);
    assert.equal(r.data.pedido.itens.length, 1);
    assert.equal(r.data.pedido.total, 80);
  });

  test('validações do backend (regras já existentes)', async () => {
    const casos = [
      [{ itens: [{ produto_id: ids.pFora, quantidade: 1 }] }, /não tem preço na tabela/],
      [{ itens: [] }, /ao menos um produto/],
      [{ itens: [{ produto_id: ids.p1, quantidade: 0 }] }, /ao menos um produto/],
      [{ itens: [{ produto_id: ids.p1, quantidade: -1 }] }, /Quantidade inválida/],
      [{ itens: [{ produto_id: ids.p1, quantidade: 2.5 }] }, /número inteiro/],
      [{ itens: [{ produto_id: ids.p1, quantidade: 1 }, { produto_id: ids.p1, quantidade: 2 }] }, /mais de uma vez/],
      [{ numero_interno: '  ' }, /número do pedido/],
      [{ condicao_pagamento: '999 DIAS' }, /não está cadastrada/],
      [{ tipo_pedido: 'Inventado' }, /não está cadastrado/],
      [{ tipo_frete: 'XYZ' }, /frete/],
      [{ data_faturamento: '31/12/2026' }, /Data de faturamento inválida/],
    ];
    const antes = await contar('SELECT COUNT(*) n FROM pedidos');
    for (const [extra, msg] of casos) {
      const r = await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, extra) });
      assert.equal(r.status, 400, `${JSON.stringify(extra)} -> ${r.status}`);
      assert.match(r.data.message, msg);
    }
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos'), antes);
    // Etapa 3: desconto acima do máximo não bloqueia nem pede aprovação (decisão do dono do produto, migração 009):
    // o pedido é gravado e o aviso fica registrado nele.
    const desc = await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { itens: [{ produto_id: ids.p1, quantidade: 1, preco_unitario: 89.99 }] }) });
    assert.equal(desc.status, 201);
    assert.equal(desc.data.pedido.status, 'PENDENTE_TXT');
    assert.ok(desc.data.pedido.regras_resultado.ocorrencias.some((o) => o.regra === 'DESCONTO_ACIMA_MAXIMO' && o.efeito === 'AVISO' && /mínimo 90,00 \(desconto máx\. 10%\)/.test(o.mensagem)));
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos'), antes + 1);
  });

  test('número de pedido repetido para o mesmo cliente: 409', async () => {
    const corpo = pedidoValido(ids);
    assert.equal((await api.api('POST', '/api/pedidos', { token: tokA, body: corpo })).status, 201);
    const r = await api.api('POST', '/api/pedidos', { token: tokA, body: { ...corpo } });
    assert.equal(r.status, 409);
    assert.match(r.data.message, /já foi usado para este cliente/);
    // mesmo número para outro cliente é permitido (regra da base em uso)
    assert.equal((await api.api('POST', '/api/pedidos', { token: tokA, body: { ...corpo, cliente_id: ids.cliA2 } })).status, 201);
  });

  test('pedido com carga gerada: ninguém edita (Fase 2: nem o admin)', async () => {
    const p = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids) })).data.pedido;
    assert.equal((await api.api('POST', `/api/pedidos/${p.id}/gerar-carga`, { token: tokA })).status, 200);
    const r = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tokA, body: pedidoValido(ids, { numero_interno: p.numero_interno }) });
    assert.equal(r.status, 403);
    const adm = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tokAdm, body: pedidoValido(ids, { numero_interno: p.numero_interno }) });
    assert.equal(adm.status, 403);
  });
});

describe('Critério 7 — falha em um item desfaz o pedido inteiro', () => {
  before(async () => {
    // Falha real no MySQL ao gravar um item com quantidade 7777 (só neste banco de teste).
    const conn = await conexaoBanco(banco);
    await conn.query(`CREATE TRIGGER trg_falha_teste BEFORE INSERT ON pedido_itens FOR EACH ROW
      BEGIN IF NEW.quantidade = 7777 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falha simulada'; END IF; END`);
    await conn.end();
  });
  after(async () => {
    const conn = await conexaoBanco(banco);
    await conn.query('DROP TRIGGER IF EXISTS trg_falha_teste');
    await conn.end();
  });

  test('criação: terceiro item falha -> nenhum cabeçalho nem item fica gravado', async () => {
    const pedidosAntes = await contar('SELECT COUNT(*) n FROM pedidos');
    const itensAntes = await contar('SELECT COUNT(*) n FROM pedido_itens');
    const corpo = pedidoValido(ids, {
      itens: [
        { produto_id: ids.p1, quantidade: 1 },
        { produto_id: ids.p2, quantidade: 1 },
        { produto_id: ids.p3, quantidade: 7777 },
      ],
    });
    const r = await api.api('POST', '/api/pedidos', { token: tokA, body: corpo });
    assert.equal(r.status, 500);
    assert.equal(r.data.message, 'Erro interno no servidor. Tente novamente.');
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos'), pedidosAntes);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedido_itens'), itensAntes);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos WHERE numero_interno = ?', [corpo.numero_interno]), 0);
  });

  test('edição: falha no item mantém o pedido e os itens anteriores', async () => {
    const p = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids) })).data.pedido;
    const r = await api.api('PUT', `/api/pedidos/${p.id}`, {
      token: tokA,
      body: pedidoValido(ids, { numero_interno: p.numero_interno, observacao: 'mudou', itens: [{ produto_id: ids.p1, quantidade: 1 }, { produto_id: ids.p3, quantidade: 7777 }] }),
    });
    assert.equal(r.status, 500);
    const depois = (await api.api('GET', `/api/pedidos/${p.id}`, { token: tokA })).data.pedido;
    assert.equal(depois.itens.length, 3);
    assert.equal(depois.total, p.total);
    assert.equal(depois.observacao, null);
  });
});

describe('Critério 8 — reenvio do mesmo pedido mantém um único registro', () => {
  test('10 envios simultâneos com a mesma chave: 1 pedido', async () => {
    const corpo = pedidoValido(ids, { chave_idempotencia: randomUUID() });
    const respostas = await Promise.all(Array.from({ length: 10 }, () => api.api('POST', '/api/pedidos', { token: tokA, body: corpo })));
    const idsCriados = new Set(respostas.map((r) => r.data.pedido?.id));
    assert.deepEqual(respostas.map((r) => r.status).filter((s) => ![200, 201].includes(s)), []);
    assert.equal(idsCriados.size, 1);
    assert.equal(respostas.filter((r) => r.status === 201).length, 1);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos WHERE chave_idempotencia = ?', [corpo.chave_idempotencia]), 1);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedido_itens WHERE pedido_id = ?', [[...idsCriados][0]]), 3);
  });

  test('reenvio depois de concluído devolve o mesmo pedido (repetido=true)', async () => {
    const corpo = pedidoValido(ids, { chave_idempotencia: randomUUID() });
    const r1 = await api.api('POST', '/api/pedidos', { token: tokA, body: corpo });
    const r2 = await api.api('POST', '/api/pedidos', { token: tokA, body: corpo });
    assert.equal(r1.status, 201);
    assert.equal(r2.status, 200);
    assert.equal(r2.data.repetido, true);
    assert.equal(r2.data.pedido.id, r1.data.pedido.id);
  });

  test('mesma chave usada por outro usuário: 409', async () => {
    const corpo = pedidoValido(ids, { chave_idempotencia: randomUUID() });
    await api.api('POST', '/api/pedidos', { token: tokA, body: corpo });
    const r = await api.api('POST', '/api/pedidos', { token: tokAdm, body: corpo });
    assert.equal(r.status, 409);
  });
});

describe('Critério 9 — dados comerciais vêm do banco', () => {
  test('opções do pedido refletem o cadastro (vendedor, tabela, preços, grupos, condições)', async () => {
    const r = await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, { token: tokA });
    assert.equal(r.status, 200);
    assert.equal(r.data.vendedor.rotulo, 'RA1 - Rep A');
    assert.equal(r.data.tabela.nome, 'Tabela Teste');
    assert.deepEqual(r.data.grupos, ['GRUPO A', 'GRUPO B']);
    assert.deepEqual(r.data.produtos.map((p) => p.codigo_sap), ['P002', 'P001', 'P003']);
    assert.equal(r.data.produtos.find((p) => p.codigo_sap === 'P001').preco_minimo, 90);
    assert.deepEqual(r.data.condicoesPagamento.map((c) => c.descricao), ['À VISTA', '30 DIAS', '30/60 DIAS', '30/60/90 DIAS']);
    assert.deepEqual(r.data.problemas, []);
  });

  test('alteração de cadastro aparece sem mudar código', async () => {
    const conn = await conexaoBanco(banco);
    await conn.query("INSERT INTO condicoes_pagamento (descricao, ordem) VALUES ('45 DIAS', 15)");
    await conn.query("UPDATE condicoes_pagamento SET ativa = 0 WHERE descricao = '30/60/90 DIAS'");
    await conn.query('UPDATE tabela_preco_itens SET preco_base = 120, desconto_max_pct = 20 WHERE produto_id = ?', [ids.p1]);
    await conn.query("UPDATE produtos SET categoria = 'GRUPO C' WHERE id = ?", [ids.p3]);
    await conn.end();

    const r = await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, { token: tokA });
    const cond = r.data.condicoesPagamento.map((c) => c.descricao);
    assert.ok(cond.includes('45 DIAS'));
    assert.ok(!cond.includes('30/60/90 DIAS'));
    const p1 = r.data.produtos.find((p) => p.id === ids.p1);
    assert.equal(p1.preco_base, 120);
    assert.equal(p1.preco_minimo, 96);
    assert.ok(r.data.grupos.includes('GRUPO C'));

    // a nova condição é aceita; a inativada é recusada
    const soP2 = [{ produto_id: ids.p2, quantidade: 1 }];
    assert.equal((await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { condicao_pagamento: '45 DIAS', itens: soP2 }) })).status, 201);
    const recusada = await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { condicao_pagamento: '30/60/90 DIAS', itens: soP2 }) });
    assert.equal(recusada.status, 400);
    assert.match(recusada.data.message, /não está cadastrada ou está inativa/);
    // preço que era válido (95) ficou abaixo do novo mínimo (96)
    const abaixo = await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { itens: [{ produto_id: ids.p1, quantidade: 1, preco_unitario: 95 }] }) });
    assert.equal(abaixo.status, 201); // Etapa 3: abaixo do mínimo vira aviso, sem aprovação
    assert.ok(abaixo.data.pedido.regras_resultado.ocorrencias.some((o) => o.regra === 'DESCONTO_ACIMA_MAXIMO' && o.efeito === 'AVISO'));
    // novo preço mínimo vale na gravação
    const desc = await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { itens: [{ produto_id: ids.p1, quantidade: 1, preco_unitario: 97 }] }) });
    assert.equal(desc.status, 201);
    assert.equal(desc.data.pedido.itens[0].preco_tabela, 120);
  });

  test('cliente sem tabela de preço: mensagem clara e pedido bloqueado', async () => {
    const r = await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliASemTabela}`, { token: tokA });
    assert.equal(r.status, 200);
    assert.deepEqual(r.data.problemas, ['Cliente sem tabela de preço vinculada. Corrija o cadastro do cliente.']);
    const p = await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { cliente_id: ids.cliASemTabela }) });
    assert.equal(p.status, 400);
    assert.match(p.data.message, /sem tabela de preço/);
  });

  test('representante sem código SAP: mensagem clara e pedido bloqueado', async () => {
    const r = await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliSemCodigoRep}`, { token: tokAdm });
    assert.match(r.data.problemas.join(' '), /sem código SAP/);
    const p = await api.api('POST', '/api/pedidos', { token: tokAdm, body: pedidoValido(ids, { cliente_id: ids.cliSemCodigoRep }) });
    assert.equal(p.status, 400);
    assert.match(p.data.message, /sem código SAP/);
  });

  test('tabela inativa e cliente inativo bloqueiam com mensagem', async () => {
    const conn = await conexaoBanco(banco);
    await conn.query('UPDATE clientes SET ativo = 0 WHERE id = ?', [ids.cliA2]);
    await conn.end();
    const r = await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA2}`, { token: tokA });
    assert.ok(r.data.problemas.includes('Cliente inativo.'));
    assert.equal((await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { cliente_id: ids.cliA2 }) })).status, 400);
    const c2 = await conexaoBanco(banco);
    await c2.query('UPDATE clientes SET ativo = 1 WHERE id = ?', [ids.cliA2]);
    await c2.end();
  });
});

describe('Critério 10 — preço alterado no cadastro não muda pedido gravado', () => {
  test('valores do pedido permanecem após mudança de preço e de descrição do produto', async () => {
    const p = (await api.api('POST', '/api/pedidos', {
      token: tokA, body: pedidoValido(ids, { itens: [{ produto_id: ids.p2, quantidade: 2 }] }),
    })).data.pedido;
    const conn = await conexaoBanco(banco);
    await conn.query('UPDATE tabela_preco_itens SET preco_base = 999 WHERE produto_id = ?', [ids.p2]);
    await conn.query("UPDATE produtos SET descricao = 'Nome Novo' WHERE id = ?", [ids.p2]);
    await conn.end();
    const depois = (await api.api('GET', `/api/pedidos/${p.id}`, { token: tokA })).data.pedido;
    assert.equal(depois.total, p.total);
    assert.equal(depois.itens[0].preco_tabela, 50);
    assert.equal(depois.itens[0].preco_unitario, 50);
    assert.equal(depois.itens[0].valor_total, 100);
    assert.equal(depois.itens[0].descricao, 'Produto Dois');
  });
});
