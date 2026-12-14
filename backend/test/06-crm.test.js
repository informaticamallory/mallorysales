// Fase 1 — carteira, ficha, interações e agenda (critérios 1, 2, 3, 4 e 9).
import { after, before, describe, test } from 'node:test';
// Etapa 1: Agenda e Roteiro saíram do fluxo (rotas respondem 410). Estes testes cobrem o mecanismo preservado.
process.env.AGENDA = 'ativa';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('crm');
let api;
let ids;
let tokA;
let tokB;
let tokAdm;
let motivoId;

const hojeSP = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
const somarDias = (iso, dias) => {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + dias);
  return d.toISOString().slice(0, 10);
};

async function sql(query, params) {
  const conn = await conexaoBanco(banco);
  const [rows] = await conn.query(query, params);
  await conn.end();
  return rows;
}

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  await sql("UPDATE clientes SET nome_fantasia = 'Mercadinho São José', cidade = 'Curitiba', cnpj = '12.345.678/0001-90' WHERE id = ?", [ids.cliA1]);
  await sql("UPDATE clientes SET nome_fantasia = 'Loja Beta', cidade = 'Londrina' WHERE id = ?", [ids.cliB1]);
  api = await subirApi(banco);
  [tokA, tokB, tokAdm] = [await api.login('rep_a'), await api.login('rep_b'), await api.login('adm')];
  const listas = await api.api('GET', '/api/crm/listas', { token: tokA });
  motivoId = listas.data.motivos.find((m) => m.descricao === 'Comprou de concorrente').id;
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Listas do CRM', () => {
  test('canais, resultados e motivos iniciais; só o admin edita', async () => {
    const r = await api.api('GET', '/api/crm/listas', { token: tokA });
    assert.deepEqual(r.data.canais.map((c) => c.codigo), ['LIGACAO', 'WHATSAPP', 'VISITA', 'EMAIL', 'OUTRO']);
    assert.ok(r.data.motivos.length >= 7);
    assert.equal(r.data.hoje, hojeSP());
    assert.equal((await api.api('POST', '/api/crm/motivos', { token: tokA, body: { descricao: 'X' } })).status, 403);
    const novo = await api.api('POST', '/api/crm/motivos', { token: tokAdm, body: { descricao: 'Mudou de ramo' } });
    assert.equal(novo.status, 201);
    const inativo = await api.api('PATCH', `/api/crm/motivos/${novo.data.motivo.id}`, { token: tokAdm, body: { ativo: false } });
    assert.equal(inativo.data.motivo.ativo, false);
    const depois = await api.api('GET', '/api/crm/listas', { token: tokA });
    assert.ok(!depois.data.motivos.some((m) => m.descricao === 'Mudou de ramo'));
  });
});

describe('Critério 1 — carteira isolada (clientes, contadores, histórico, tarefas)', () => {
  test('cada representante vê só os próprios clientes e contadores', async () => {
    const a = await api.api('GET', '/api/carteira', { token: tokA });
    const b = await api.api('GET', '/api/carteira', { token: tokB });
    assert.equal(a.status, 200);
    assert.deepEqual(a.data.clientes.map((c) => c.id).sort(), [ids.cliA1, ids.cliA2, ids.cliASemTabela].sort());
    assert.deepEqual(b.data.clientes.map((c) => c.id), [ids.cliB1]);
    assert.equal(a.data.contadores.total, 3);
    assert.equal(b.data.contadores.total, 1);
    const adm = await api.api('GET', '/api/carteira', { token: tokAdm });
    assert.equal(adm.data.contadores.total, 5);
    const admFiltrado = await api.api('GET', `/api/carteira?vendedor_id=${ids.repB}`, { token: tokAdm });
    assert.deepEqual(admFiltrado.data.clientes.map((c) => c.id), [ids.cliB1]);
    // representante não usa o filtro de vendedor para ver outra carteira
    const tentativa = await api.api('GET', `/api/carteira?vendedor_id=${ids.repB}`, { token: tokA });
    assert.ok(tentativa.data.clientes.every((c) => c.vendedor_id === ids.repA));
  });

  test('acesso direto à ficha, contato e tarefas da outra carteira é bloqueado', async () => {
    const r = await api.api('POST', `/api/carteira/clientes/${ids.cliA1}/interacoes`, {
      token: tokA, body: { canal: 'LIGACAO', resultado: 'ACOMPANHAMENTO', proxima_acao: { data: hojeSP(), canal: 'LIGACAO' } },
    });
    assert.equal(r.status, 201);
    const retornoA = r.data.retorno.id;

    assert.equal((await api.api('GET', `/api/carteira/clientes/${ids.cliA1}`, { token: tokB })).status, 404);
    assert.equal((await api.api('POST', `/api/carteira/clientes/${ids.cliA1}/interacoes`, {
      token: tokB, body: { canal: 'LIGACAO', resultado: 'ACOMPANHAMENTO' } })).status, 404);
    assert.equal((await api.api('POST', '/api/agenda', { token: tokB, body: { cliente_id: ids.cliA1, data: hojeSP(), canal: 'VISITA' } })).status, 404);
    assert.equal((await api.api('POST', `/api/agenda/${retornoA}/reagendar`, { token: tokB, body: { data: somarDias(hojeSP(), 3) } })).status, 404);
    assert.equal((await api.api('POST', `/api/agenda/${retornoA}/concluir`, { token: tokB, body: {} })).status, 404);
    assert.equal((await api.api('POST', `/api/agenda/${retornoA}/cancelar`, { token: tokB, body: { motivo: 'invasão' } })).status, 404);
    assert.equal((await api.api('GET', `/api/agenda?cliente_id=${ids.cliA1}`, { token: tokB })).status, 404);

    const agendaB = await api.api('GET', '/api/agenda', { token: tokB });
    assert.deepEqual(agendaB.data.retornos, []);
    assert.deepEqual(agendaB.data.contadores, { atrasados: 0, hoje: 0, proximos: 0 });
    const [linha] = await sql('SELECT status, data FROM retornos WHERE id = ?', [retornoA]);
    assert.equal(linha.status, 'PENDENTE');
    // admin vê e o representante B não tem contadores da carteira A
    const b = await api.api('GET', '/api/carteira', { token: tokB });
    assert.equal(b.data.contadores.hoje, 0);
    const adm = await api.api('GET', `/api/carteira/clientes/${ids.cliA1}`, { token: tokAdm });
    assert.equal(adm.status, 200);
  });

  test('responsável do retorno não pode ser de fora da carteira', async () => {
    const r = await api.api('POST', '/api/agenda', {
      token: tokAdm, body: { cliente_id: ids.cliA2, data: hojeSP(), canal: 'VISITA', responsavel_id: ids.repB },
    });
    assert.equal(r.status, 400);
    const ok = await api.api('POST', '/api/agenda', {
      token: tokAdm, body: { cliente_id: ids.cliA2, data: somarDias(hojeSP(), 5), canal: 'VISITA', responsavel_id: ids.repA },
    });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.retorno.responsavel_id, ids.repA);
    const a = await api.api('GET', '/api/agenda?situacao=proximos', { token: tokA });
    assert.ok(a.data.retornos.some((x) => x.id === ok.data.retorno.id));
    await api.api('POST', `/api/agenda/${ok.data.retorno.id}/cancelar`, { token: tokAdm, body: { motivo: 'limpeza do teste' } });
  });

  test('contatos de um cliente seguem a carteira do cliente', async () => {
    const r = await api.api('POST', '/api/contatos', { token: tokAdm, body: { nome: 'Compradora Ana', cliente_id: ids.cliA1, telefone: '41999990000' } });
    assert.equal(r.status, 201);
    const a = await api.api('GET', '/api/contatos', { token: tokA });
    assert.ok(a.data.contatos.some((c) => c.nome === 'Compradora Ana'));
    const b = await api.api('GET', '/api/contatos', { token: tokB });
    assert.ok(!b.data.contatos.some((c) => c.nome === 'Compradora Ana'));
    const ficha = await api.api('GET', `/api/carteira/clientes/${ids.cliA1}`, { token: tokA });
    assert.ok(ficha.data.contatos.some((c) => c.nome === 'Compradora Ana'));
  });
});

describe('Critério 2 — busca e ficha', () => {
  test('busca por nome (sem acento), fantasia, código, cidade e CNPJ', async () => {
    const casos = [['mercadinho sao jose', ids.cliA1], ['CA2', ids.cliA2], ['curitiba', ids.cliA1], ['345678', ids.cliA1], ['sem tabela', ids.cliASemTabela]];
    for (const [busca, esperado] of casos) {
      const r = await api.api('GET', `/api/carteira?busca=${encodeURIComponent(busca)}`, { token: tokA });
      assert.deepEqual(r.data.clientes.map((c) => c.id), [esperado], busca);
    }
    const outro = await api.api('GET', `/api/carteira?busca=${encodeURIComponent('Loja Beta')}`, { token: tokA });
    assert.deepEqual(outro.data.clientes, []);
  });

  test('ficha mostra dados, histórico de pedidos e a situação de compra', async () => {
    const semPedido = await api.api('GET', `/api/carteira/clientes/${ids.cliA2}`, { token: tokA });
    assert.equal(semPedido.status, 200);
    assert.equal(semPedido.data.cliente.razao_social, 'Cliente A2');
    assert.equal(semPedido.data.cliente.tabela_nome, 'Tabela Teste');
    assert.equal(semPedido.data.cliente.vendedor, 'RA1 - Rep A');
    assert.equal(semPedido.data.compra.situacao, 'INDISPONIVEL');
    assert.deepEqual(semPedido.data.pedidos, []);

    const pedido = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { cliente_id: ids.cliA2 }) })).data.pedido;
    const comPedido = await api.api('GET', `/api/carteira/clientes/${ids.cliA2}`, { token: tokA });
    assert.equal(comPedido.data.compra.situacao, 'COM_COMPRA');
    assert.equal(comPedido.data.compra.origem, 'CRM');
    assert.equal(comPedido.data.compra.ultima_compra, hojeSP());
    assert.equal(comPedido.data.pedidos[0].id, pedido.id);
    assert.equal(comPedido.data.pedidos[0].valor_total, pedido.total);

    // SAP confirmou que não há compras: "sem compra" (diferente de indisponível)
    await sql('UPDATE clientes SET historico_compras_sap_em = NOW(), ultima_compra_sap = NULL WHERE id = ?', [ids.cliASemTabela]);
    const semCompra = await api.api('GET', `/api/carteira/clientes/${ids.cliASemTabela}`, { token: tokA });
    assert.equal(semCompra.data.compra.situacao, 'SEM_COMPRA');
  });

  test('filtros sem compra recente (período ajustável), indisponível e orçamentos', async () => {
    await sql('UPDATE clientes SET ultima_compra_sap = ?, historico_compras_sap_em = NOW() WHERE id = ?', [somarDias(hojeSP(), -40), ids.cliA1]);
    const d30 = await api.api('GET', '/api/carteira?filtro=sem_compra&dias=30', { token: tokA });
    assert.deepEqual(d30.data.clientes.map((c) => c.id).sort(), [ids.cliA1, ids.cliASemTabela].sort());
    const d60 = await api.api('GET', '/api/carteira?filtro=sem_compra&dias=60', { token: tokA });
    assert.deepEqual(d60.data.clientes.map((c) => c.id), [ids.cliASemTabela]);
    const cA1 = d30.data.clientes.find((c) => c.id === ids.cliA1);
    assert.equal(cA1.compra.origem, 'SAP');
    assert.equal(cA1.compra.dias_sem_compra, 40);

    await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { cliente_id: ids.cliA1, pedido_orcamento: true }) });
    const orc = await api.api('GET', '/api/carteira?filtro=orcamentos', { token: tokA });
    assert.deepEqual(orc.data.clientes.map((c) => c.id), [ids.cliA1]);
    assert.equal(orc.data.contadores.orcamentos, 1);
    // orçamento não conta como compra
    const ficha = await api.api('GET', `/api/carteira/clientes/${ids.cliA1}`, { token: tokA });
    assert.equal(ficha.data.compra.origem, 'SAP');
  });
});

describe('Critério 3 — contato com motivo de não venda e próxima ação', () => {
  test('sem venda exige motivo', async () => {
    const r = await api.api('POST', `/api/carteira/clientes/${ids.cliA2}/interacoes`, { token: tokA, body: { canal: 'WHATSAPP', resultado: 'SEM_VENDA' } });
    assert.equal(r.status, 400);
    assert.match(r.data.message, /motivo/);
  });

  test('registra contato, agenda a próxima ação e ambos aparecem no histórico e na agenda', async () => {
    const amanha = somarDias(hojeSP(), 1);
    const r = await api.api('POST', `/api/carteira/clientes/${ids.cliA2}/interacoes`, {
      token: tokA,
      body: {
        canal: 'WHATSAPP', resultado: 'SEM_VENDA', motivo_nao_venda_id: motivoId, observacao: 'Fechou com outro fornecedor',
        proxima_acao: { data: amanha, hora: '10:30', canal: 'LIGACAO', descricao: 'Oferecer condição especial' },
      },
    });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.interacao.usuario_id, ids.repA);
    assert.equal(r.data.interacao.motivo_descricao, 'Comprou de concorrente');
    assert.equal(r.data.retorno.data, amanha);
    assert.equal(r.data.retorno.hora, '10:30');
    assert.equal(r.data.retorno.situacao, 'PROXIMO');
    assert.equal(r.data.retorno.responsavel_id, ids.repA);

    const ficha = await api.api('GET', `/api/carteira/clientes/${ids.cliA2}`, { token: tokA });
    const hist = ficha.data.interacoes[0];
    assert.equal(hist.id, r.data.interacao.id);
    assert.equal(hist.canal_descricao, 'WhatsApp');
    assert.equal(hist.observacao, 'Fechou com outro fornecedor');
    assert.equal(hist.retorno_gerado_id, r.data.retorno.id);
    assert.ok(ficha.data.retornos.some((x) => x.id === r.data.retorno.id && x.status === 'PENDENTE'));

    const agenda = await api.api('GET', '/api/agenda?situacao=proximos', { token: tokA });
    const item = agenda.data.retornos.find((x) => x.id === r.data.retorno.id);
    assert.equal(item.cliente_nome, 'Cliente A2');
    assert.equal(item.descricao, 'Oferecer condição especial');

    const carteira = await api.api('GET', `/api/carteira?busca=CA2`, { token: tokA });
    assert.equal(carteira.data.clientes[0].proxima_acao.id, r.data.retorno.id);
  });

  test('contato com data futura, canal inválido ou retorno no passado é recusado sem gravar', async () => {
    const antes = (await sql('SELECT COUNT(*) n FROM interacoes'))[0].n;
    const casos = [
      { canal: 'LIGACAO', resultado: 'VENDA', data_hora: `${somarDias(hojeSP(), 2)}T10:00` },
      { canal: 'TELEPATIA', resultado: 'VENDA' },
      { canal: 'LIGACAO', resultado: 'VENDA', proxima_acao: { data: somarDias(hojeSP(), -1), canal: 'LIGACAO' } },
      { canal: 'LIGACAO', resultado: 'VENDA', proxima_acao: { data: hojeSP(), hora: '25:00', canal: 'LIGACAO' } },
    ];
    for (const body of casos) {
      const r = await api.api('POST', `/api/carteira/clientes/${ids.cliA2}/interacoes`, { token: tokA, body });
      assert.equal(r.status, 400, JSON.stringify(body));
    }
    assert.equal((await sql('SELECT COUNT(*) n FROM interacoes'))[0].n, antes);
  });

  test('registrar o contato pode concluir o retorno que o motivou', async () => {
    const criado = await api.api('POST', '/api/agenda', { token: tokA, body: { cliente_id: ids.cliA2, data: hojeSP(), canal: 'LIGACAO' } });
    const r = await api.api('POST', `/api/carteira/clientes/${ids.cliA2}/interacoes`, {
      token: tokA, body: { canal: 'LIGACAO', resultado: 'VENDA', concluir_retorno_id: criado.data.retorno.id },
    });
    assert.equal(r.status, 201);
    const [ret] = await sql('SELECT status, interacao_conclusao_id FROM retornos WHERE id = ?', [criado.data.retorno.id]);
    assert.equal(ret.status, 'CONCLUIDO');
    assert.equal(ret.interacao_conclusao_id, r.data.interacao.id);
  });
});

describe('Critério 4 — reagendar, concluir e cancelar refletem nos filtros', () => {
  test('hoje -> próximos -> atrasado -> concluído; outro cancelado', async () => {
    const contar = async () => (await api.api('GET', `/api/agenda?cliente_id=${ids.cliA1}`, { token: tokA })).data.contadores;
    const base = await contar();
    // Fase 3: retorno do tipo VISITA só se conclui registrando o atendimento (teste 10); aqui, ligação.
    const r = await api.api('POST', '/api/agenda', { token: tokA, body: { cliente_id: ids.cliA1, data: hojeSP(), canal: 'LIGACAO', descricao: 'Ligar' } });
    assert.equal(r.status, 201);
    const id = r.data.retorno.id;
    assert.equal((await contar()).hoje, base.hoje + 1);
    let hoje = await api.api('GET', '/api/agenda?situacao=hoje', { token: tokA });
    assert.ok(hoje.data.retornos.some((x) => x.id === id));

    const re = await api.api('POST', `/api/agenda/${id}/reagendar`, { token: tokA, body: { data: somarDias(hojeSP(), 7), hora: '14:00', observacao: 'cliente viajando' } });
    assert.equal(re.status, 200);
    assert.equal(re.data.retorno.situacao, 'PROXIMO');
    assert.equal(re.data.retorno.reagendamentos, 1);
    const c2 = await contar();
    assert.equal(c2.hoje, base.hoje);
    assert.equal(c2.proximos, base.proximos + 1);
    hoje = await api.api('GET', '/api/agenda?situacao=hoje', { token: tokA });
    assert.ok(!hoje.data.retornos.some((x) => x.id === id));

    // o tempo passou: vira atrasado
    await sql('UPDATE retornos SET data = ? WHERE id = ?', [somarDias(hojeSP(), -2), id]);
    const atrasados = await api.api('GET', '/api/agenda?situacao=atrasados', { token: tokA });
    assert.ok(atrasados.data.retornos.some((x) => x.id === id && x.situacao === 'ATRASADO'));
    const carteira = await api.api('GET', '/api/carteira?filtro=atrasados', { token: tokA });
    assert.deepEqual(carteira.data.clientes.map((c) => c.id), [ids.cliA1]);
    assert.equal(carteira.data.contadores.atrasados, 1);
    assert.equal(carteira.data.clientes[0].proxima_acao.situacao, 'ATRASADO');

    // reagendar para o passado é recusado
    assert.equal((await api.api('POST', `/api/agenda/${id}/reagendar`, { token: tokA, body: { data: somarDias(hojeSP(), -1) } })).status, 400);

    const conc = await api.api('POST', `/api/agenda/${id}/concluir`, { token: tokA, body: { observacao: 'feito' } });
    assert.equal(conc.status, 200);
    assert.equal(conc.data.retorno.status, 'CONCLUIDO');
    assert.equal((await contar()).atrasados, base.atrasados);
    const concluidos = await api.api('GET', '/api/agenda?situacao=concluidos', { token: tokA });
    assert.ok(concluidos.data.retornos.some((x) => x.id === id));
    assert.equal((await api.api('POST', `/api/agenda/${id}/reagendar`, { token: tokA, body: { data: hojeSP() } })).status, 409);
    assert.equal((await api.api('POST', `/api/agenda/${id}/cancelar`, { token: tokA, body: { motivo: 'xx tarde' } })).status, 409);

    const outro = await api.api('POST', '/api/agenda', { token: tokA, body: { cliente_id: ids.cliA1, data: somarDias(hojeSP(), 1), canal: 'EMAIL' } });
    assert.equal((await api.api('POST', `/api/agenda/${outro.data.retorno.id}/cancelar`, { token: tokA, body: {} })).status, 400);
    const canc = await api.api('POST', `/api/agenda/${outro.data.retorno.id}/cancelar`, { token: tokA, body: { motivo: 'Cliente pediu para não ligar' } });
    assert.equal(canc.data.retorno.status, 'CANCELADO');
    assert.equal((await contar()).proximos, base.proximos);
    const cancelados = await api.api('GET', '/api/agenda?situacao=cancelados', { token: tokA });
    assert.ok(cancelados.data.retornos.some((x) => x.id === outro.data.retorno.id && x.motivo_cancelamento === 'Cliente pediu para não ligar'));

    const eventos = await sql('SELECT acao FROM retornos_eventos WHERE retorno_id = ? ORDER BY id', [id]);
    assert.deepEqual(eventos.map((e) => e.acao), ['CRIADO', 'REAGENDADO', 'CONCLUIDO']);
  });
});
