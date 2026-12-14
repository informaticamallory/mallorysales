// Critério 3: dois representantes com carteiras diferentes só veem e alteram o que é deles.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('carteira');
let api;
let ids;
let tokA;
let tokB;
let tokAdm;
let pedidoA;
let pedidoB;

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  [tokA, tokB, tokAdm] = [await api.login('rep_a'), await api.login('rep_b'), await api.login('adm')];
  pedidoA = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids) })).data.pedido;
  pedidoB = (await api.api('POST', '/api/pedidos', { token: tokB, body: pedidoValido(ids, { cliente_id: ids.cliB1 }) })).data.pedido;
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Critério 3 — acesso por carteira', () => {
  test('listagem de clientes: cada representante vê só a própria carteira; admin vê todas', async () => {
    const a = (await api.api('GET', '/api/clientes', { token: tokA })).data.clientes.map((c) => c.id).sort();
    const b = (await api.api('GET', '/api/clientes', { token: tokB })).data.clientes.map((c) => c.id).sort();
    const adm = (await api.api('GET', '/api/clientes', { token: tokAdm })).data.clientes.map((c) => c.id);
    assert.deepEqual(a, [ids.cliA1, ids.cliA2, ids.cliASemTabela].sort());
    assert.deepEqual(b, [ids.cliB1]);
    assert.equal(adm.length, 5);
  });

  test('filtro por id de cliente de outra carteira não retorna nada', async () => {
    const r = await api.api('GET', `/api/clientes?id=${ids.cliB1}`, { token: tokA });
    assert.deepEqual(r.data.clientes, []);
    const r2 = await api.api('GET', `/api/clientes?vendedor_id=${ids.repB}`, { token: tokA });
    assert.deepEqual(r2.data.clientes, []);
  });

  test('alterar ou excluir cliente de outra carteira: 404 e nada muda', async () => {
    assert.equal((await api.api('PATCH', `/api/clientes/${ids.cliB1}`, { token: tokA, body: { razao_social: 'Invadido' } })).status, 404);
    assert.equal((await api.api('DELETE', `/api/clientes/${ids.cliB1}`, { token: tokA })).status, 404);
    const b = (await api.api('GET', `/api/clientes?id=${ids.cliB1}`, { token: tokB })).data.clientes[0];
    assert.equal(b.razao_social, 'Cliente B1');
  });

  test('representante não muda a carteira do cliente nem cria cliente em outra carteira', async () => {
    const r = await api.api('PATCH', `/api/clientes/${ids.cliA2}`, { token: tokA, body: { vendedor_id: ids.repB, tabela_preco_id: null } });
    assert.equal(r.status, 200);
    assert.equal(r.data.item.vendedor_id, ids.repA);
    assert.equal(r.data.item.tabela_preco_id, ids.tabela);
    const novo = await api.api('POST', '/api/clientes', { token: tokA, body: { razao_social: 'Novo Cliente', nome_fantasia: 'Novo', cnpj: '00.000.000/0001-00', vendedor_id: ids.repB, user_id: ids.repB } });
    assert.equal(novo.status, 201);
    assert.equal(novo.data.data.vendedor_id, ids.repA);
    assert.equal(novo.data.data.user_id, ids.repA);
    assert.equal(novo.data.data.codigo_sap, null);
  });

  test('criação de cliente exige razão social, nome fantasia e CNPJ (mesmas regras da tela)', async () => {
    const semCnpj = await api.api('POST', '/api/clientes', { token: tokA, body: { razao_social: 'X', nome_fantasia: 'X' } });
    assert.equal(semCnpj.status, 400);
    assert.match(semCnpj.data.message, /CNPJ/);
    const semFantasia = await api.api('POST', '/api/clientes', { token: tokA, body: { razao_social: 'X', cnpj: '1' } });
    assert.match(semFantasia.data.message, /Nome fantasia/);
  });

  test('pedidos: listagem só da própria carteira', async () => {
    const a = (await api.api('GET', '/api/pedidos', { token: tokA })).data.pedidos.map((p) => p.id);
    const b = (await api.api('GET', '/api/pedidos', { token: tokB })).data.pedidos.map((p) => p.id);
    assert.deepEqual(a, [pedidoA.id]);
    assert.deepEqual(b, [pedidoB.id]);
    const adm = (await api.api('GET', '/api/pedidos', { token: tokAdm })).data.pedidos.map((p) => p.id).sort();
    assert.deepEqual(adm, [pedidoA.id, pedidoB.id].sort());
    const itensA = (await api.api('GET', '/api/pedido_itens', { token: tokA })).data.pedido_itens;
    assert.ok(itensA.length > 0 && itensA.every((i) => i.pedido_id === pedidoA.id));
  });

  test('acesso direto a pedido de outra carteira é bloqueado (ver, editar, excluir, carga, anexo)', async () => {
    const id = pedidoB.id;
    assert.equal((await api.api('GET', `/api/pedidos/${id}`, { token: tokA })).status, 404);
    assert.equal((await api.api('PUT', `/api/pedidos/${id}`, { token: tokA, body: pedidoValido(ids, { cliente_id: ids.cliB1 }) })).status, 404);
    assert.equal((await api.api('DELETE', `/api/pedidos/${id}`, { token: tokA })).status, 403);
    assert.equal((await api.api('POST', `/api/pedidos/${id}/gerar-carga`, { token: tokA })).status, 404);
    assert.equal((await api.api('POST', `/api/pedidos/${id}/anexar-pdf`, { token: tokA, body: { fileName: 'a.pdf', contentBase64: Buffer.from('%PDF-1').toString('base64') } })).status, 404);
    const intacto = await api.api('GET', `/api/pedidos/${id}`, { token: tokB });
    assert.equal(intacto.data.pedido.status, 'PENDENTE_TXT');
  });

  test('não cria pedido nem consulta dados comerciais de cliente de outra carteira', async () => {
    const r = await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { cliente_id: ids.cliB1 }) });
    assert.equal(r.status, 404);
    assert.equal((await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliB1}`, { token: tokA })).status, 404);
  });

  test('vendedor do pedido vem da sessão, não do corpo enviado', async () => {
    const r = await api.api('POST', '/api/pedidos', {
      token: tokA, body: pedidoValido(ids, { vendedor_id: ids.repB, user_id: ids.repB, vendedor: 'Outro', codigo_representante_sap: 'RB1' }),
    });
    assert.equal(r.status, 201);
    assert.equal(r.data.pedido.vendedor_id, ids.repA);
    assert.equal(r.data.pedido.user_id, ids.repA);
    assert.equal(r.data.pedido.codigo_representante_sap, 'RA1');
    assert.equal(r.data.pedido.vendedor, 'RA1 - Rep A');
  });

  test('contato não pode ser vinculado a cliente de outra carteira', async () => {
    const r = await api.api('POST', '/api/contatos', { token: tokA, body: { nome: 'Fulano', cliente_id: ids.cliB1 } });
    assert.equal(r.status, 404);
    const ok = await api.api('POST', '/api/contatos', { token: tokA, body: { nome: 'Fulano', cliente_id: ids.cliA1 } });
    assert.equal(ok.status, 201);
    assert.equal((await api.api('GET', '/api/contatos', { token: tokB })).data.contatos.length, 0);
  });

  test('admin cria pedido para cliente de uma carteira: vendedor = dono da carteira', async () => {
    const r = await api.api('POST', '/api/pedidos', { token: tokAdm, body: pedidoValido(ids, { cliente_id: ids.cliB1 }) });
    assert.equal(r.status, 201);
    assert.equal(r.data.pedido.vendedor_id, ids.repB);
    assert.equal(r.data.pedido.user_id, ids.admin);
    const visto = await api.api('GET', `/api/pedidos/${r.data.pedido.id}`, { token: tokB });
    assert.equal(visto.status, 200);
  });

  test('produtos: representante lê, só admin altera', async () => {
    assert.equal((await api.api('GET', '/api/produtos', { token: tokA })).status, 200);
    assert.equal((await api.api('PATCH', `/api/produtos/${ids.p1}`, { token: tokA, body: { descricao: 'x' } })).status, 403);
    assert.equal((await api.api('POST', '/api/produtos', { token: tokA, body: { nome: 'x', sku: 'X' } })).status, 403);
  });
});
