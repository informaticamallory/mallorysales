// Fase 2 — JSON do pedido, status de retorno, falhas de comunicação, PDF e anexos (critérios 5, 6, 7 e 8).
// O "SAP" aqui é simulado: os arquivos de status são escritos pelo teste na pasta retorno (layout 1.0).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { access, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('f2sap');
let api;
let ids;
const tok = {};

async function sql(query, params) {
  const conn = await conexaoBanco(banco);
  const [rows] = await conn.query(query, params);
  await conn.end();
  return rows;
}
const existe = async (p) => access(p).then(() => true, () => false);
const post = (caminho, token, body) => api.api('POST', caminho, { token: tok[token], body });
const get = (caminho, token) => api.api('GET', caminho, { token: tok[token] });
let relogio = 0;
// Evento do status (cada chamada tem um momento diferente, salvo se informado).
const ev = (idPortal, evento, status, extra = {}) => ({
  id_portal: idPortal, evento, status, data_hora_evento: `2026-12-21T15:${String(Math.floor(relogio / 60) % 60).padStart(2, '0')}:${String(relogio++ % 60).padStart(2, '0')}-03:00`, ...extra,
});
const arquivoStatus = (...eventos) => JSON.stringify({ versao_layout: '1.0', gerado_em: '2026-12-21T15:00:00-03:00', pedidos: eventos });
async function retorno(nome, conteudo) {
  await writeFile(join(api.sapDir, 'retorno', nome), typeof conteudo === 'string' ? conteudo : arquivoStatus(...[].concat(conteudo)));
  return post('/api/sap/retornos/processar', 'adm');
}
const enviar = async (p) => {
  const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
  assert.equal(r.status, 200, JSON.stringify(r.data));
  return r.data.pedido.referencia_sap;
};
async function binario(caminho, token) {
  const r = await fetch(`${api.url}${caminho}`, { headers: { Authorization: `Bearer ${tok[token]}` } });
  return { status: r.status, tipo: r.headers.get('content-type'), disp: r.headers.get('content-disposition'), corpo: Buffer.from(await r.arrayBuffer()) };
}
const novoPedido = async (extra = {}, token = 'rep_a') => {
  const r = await post('/api/pedidos', token, pedidoValido(ids, extra));
  assert.equal(r.status, 201, JSON.stringify(r.data));
  return r.data.pedido;
};

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  for (const login of ['rep_a', 'rep_b', 'adm']) tok[login] = await api.login(login);
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Critério 5 — JSON com códigos SAP vinculados', () => {
  test('pedido traz os códigos SAP do representante, cliente, tipo e condição; UTF-8 com acento', async () => {
    await sql("UPDATE clientes SET razao_social = 'Açougue São João' WHERE id = ?", [ids.cliA1]);
    const p = await novoPedido({ numero_interno: 'AÇ1', observacao: 'Atenção: doca 2' });
    const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const idPortal = r.data.pedido.referencia_sap;
    const json = JSON.parse(await readFile(join(api.sapDir, 'pendentes', `pedido_RA1_${idPortal}.json`), 'utf8'));
    assert.deepEqual([json.representante, json.cliente, json.tipo_ordem, json.cond_pagamento, json.num_pedido_cliente, json.obs_nf],
      ['RA1', 'CA1', 'ZBNA', 'AV', 'AÇ1', 'Atenção: doca 2']);
    assert.equal(json.data_entrega_desejada, '2026-12-20'); // data de entrega é obrigatória para confirmar
    assert.equal(json.itens.length, 3);
    assert.deepEqual(json.itens.map((i) => i.seq_item), ['001', '002', '003']);
    assert.equal(r.data.pedido.envios[0].status, 'ENVIADO');
  });

  test('código obrigatório ausente bloqueia o envio, mostra o motivo e mantém o pedido para correção', async () => {
    const p = await novoPedido({ cliente_id: ids.cliA2 });
    await sql('UPDATE clientes SET codigo_sap = NULL WHERE id = ?', [ids.cliA2]);
    await sql("UPDATE usuarios SET codigo_representante_sap = NULL WHERE id = ?", [ids.repA]);
    await sql('UPDATE pedidos SET codigo_representante_sap = NULL WHERE id = ?', [p.id]);
    try {
      const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
      assert.equal(r.status, 400);
      assert.equal(r.data.codigo, 'DADOS_INVALIDOS');
      assert.ok(r.data.problemas.includes('Cliente sem código SAP.'));
      assert.ok(r.data.problemas.includes('Representante sem código SAP.'));
      const [row] = await sql('SELECT status, referencia_sap FROM pedidos WHERE id = ?', [p.id]);
      assert.deepEqual([row.status, row.referencia_sap], ['PENDENTE_TXT', null]);
      assert.equal((await sql('SELECT COUNT(*) n FROM pedido_envios WHERE pedido_id = ?', [p.id]))[0].n, 0);
    } finally {
      await sql("UPDATE clientes SET codigo_sap = 'CA2' WHERE id = ?", [ids.cliA2]);
      await sql("UPDATE usuarios SET codigo_representante_sap = 'RA1' WHERE id = ?", [ids.repA]);
      await sql("UPDATE pedidos SET codigo_representante_sap = 'RA1' WHERE id = ?", [p.id]);
    }
    // condição e tipo de pedido sem código SAP também bloqueiam
    await sql("UPDATE condicoes_pagamento SET codigo_sap = NULL WHERE descricao = 'À VISTA'");
    await sql("UPDATE tipos_pedido SET codigo_sap = NULL WHERE descricao = '1-Nac Normal'");
    const r2 = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    await sql("UPDATE condicoes_pagamento SET codigo_sap = 'AV' WHERE descricao = 'À VISTA'");
    assert.equal(r2.status, 400);
    assert.match(r2.data.message, /Condição de pagamento "À VISTA" sem código SAP/);
    assert.match(r2.data.message, /Tipo de pedido "1-Nac Normal" sem código SAP/);
    // Admin corrige o código do tipo de pedido (com trilha) e o pedido envia
    const tipos = (await get('/api/admin/tipos-pedido', 'adm')).data.tipos;
    const nac = tipos.find((t) => t.descricao === '1-Nac Normal');
    assert.equal((await api.api('PUT', `/api/admin/tipos-pedido/${nac.id}`, { token: tok.rep_a, body: { codigo_sap: 'ZBNA' } })).status, 403);
    assert.equal((await api.api('PUT', `/api/admin/tipos-pedido/${nac.id}`, { token: tok.adm, body: { codigo_sap: 'ZBNA1' } })).status, 400);
    assert.equal((await api.api('PUT', `/api/admin/tipos-pedido/${nac.id}`, { token: tok.adm, body: { codigo_sap: 'zbna' } })).status, 200);
    assert.equal((await sql("SELECT COUNT(*) n FROM cadastro_eventos WHERE entidade = 'tipo_pedido' AND entidade_id = ?", [String(nac.id)]))[0].n, 1);
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 200);
  });

  test('campo maior que o layout não é cortado: bloqueia', async () => {
    await sql("UPDATE produtos SET codigo_sap = 'P003-CODIGO-MUITO-LONGO-XX' WHERE id = ?", [ids.p3]);
    try {
      const p = await novoPedido();
      const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
      assert.equal(r.status, 400);
      assert.match(r.data.message, /Código SAP do produto no item 3 \(Produto Tres\) "P003-CODIGO-MUITO-LONGO-XX" tem 26 caracteres; o SAP aceita 18/);
    } finally {
      await sql("UPDATE produtos SET codigo_sap = 'P003' WHERE id = ?", [ids.p3]);
    }
  });

  test('envios simultâneos geram um único arquivo e uma única tentativa; id_portal único por dia', async () => {
    const p = await novoPedido();
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(`/api/pedidos/${p.id}/enviar`, 'rep_a')));
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.equal((await sql('SELECT COUNT(*) n FROM pedido_envios WHERE pedido_id = ?', [p.id]))[0].n, 1);
    const idPortal = (await sql('SELECT referencia_sap FROM pedidos WHERE id = ?', [p.id]))[0].referencia_sap;
    assert.deepEqual((await readdir(join(api.sapDir, 'pendentes'))).filter((n) => n.includes(idPortal)), [`pedido_RA1_${idPortal}.json`]);
    const refs = (await sql('SELECT referencia_sap r FROM pedidos WHERE referencia_sap IS NOT NULL')).map((x) => x.r);
    assert.equal(new Set(refs).size, refs.length);
  });
});

describe('Critério 6 — status de retorno confirma, rejeita e acompanha', () => {
  test('CRIADO confirma com o número da ordem; arquivo vai para retorno/processados', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const r = await retorno('status_ok_1.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '4500099001', valor_liquido: 380, moeda: 'BRL',
      itens: [{ seq_item: '001', item_sap: '10', material: 'P001', qtd_pedida: 2, qtd_confirmada: 2, unidade: 'UN', preco_aplicado: 95 }] }));
    assert.equal(r.status, 200);
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'APLICADO');
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.deepEqual([pd.status, pd.numero_sap, pd.situacao_sap], ['IMPORTADO', '4500099001', 'CRIADO']);
    assert.equal(pd.envios[0].status, 'CONFIRMADO');
    assert.equal(pd.acompanhamento_sap.itens['001'].qtd_confirmada, 2);
    assert.ok(!(await existe(join(api.sapDir, 'retorno', 'status_ok_1.json'))));
    assert.equal((await readdir(join(api.sapDir, 'retorno', 'processados'))).filter((n) => n.endsWith('status_ok_1.json')).length, 1);
  });

  test('criação sem número da ordem não confirma: fica inválido para conferência', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const r = await retorno('status_sem_numero.json', ev(idPortal, 'CRIACAO', 'CRIADO'));
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'INVALIDO');
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.deepEqual([pd.status, pd.numero_sap], ['TXT_GERADO', null]);
  });

  test('ERRO mostra o motivo e o detalhe técnico; correção e reenvio usam o mesmo id_portal', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    await retorno('status_erro_1.json', ev(idPortal, 'CRIACAO', 'ERRO', { mensagens: [{ seq_item: '001', tipo: 'E', codigo: 'ZPORTAL/101', texto: 'Material P001 não liberado para B100/10' }] }));
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(pd.status, 'ERRO_SAP');
    assert.equal(pd.erro_mensagem, 'Material P001 não liberado para B100/10');
    assert.match(pd.erro_detalhe, /status_erro_1\.json: \{"id_portal":"PVM/);
    assert.equal(pd.pode_editar, true);
    const ed = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: pedidoValido(ids, { numero_interno: p.numero_interno, itens: [{ produto_id: ids.p3, quantidade: 1 }] }) });
    assert.equal(ed.status, 200, JSON.stringify(ed.data));
    assert.equal(ed.data.pedido.status, 'PENDENTE_TXT');
    // o PO já tirou o primeiro arquivo da pasta
    await rename(join(api.sapDir, 'pendentes', `pedido_RA1_${idPortal}.json`), join(api.sapDir, 'processados', `pedido_RA1_${idPortal}.json`));
    const env2 = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(env2.status, 200);
    assert.equal(env2.data.fileName, `pedido_RA1_${idPortal}.json`);
    assert.equal(env2.data.pedido.referencia_sap, idPortal);
    await retorno('status_ok_2.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '4500099002' }));
    const fim = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(fim.status, 'IMPORTADO');
    assert.deepEqual(fim.envios.map((e) => e.status), ['CONFIRMADO', 'REJEITADO']);
    assert.ok(['ENVIADO', 'REJEITADO_SAP', 'CONFIRMADO_SAP'].every((e) => fim.eventos.some((x) => x.evento === e)));
  });

  test('status antigo lido de novo após o reenvio não rejeita a nova tentativa; DUPLICADO confirma', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const erro = ev(idPortal, 'CRIACAO', 'ERRO', { mensagens: [{ tipo: 'E', texto: 'Cliente sem limite' }] });
    await retorno('status_velho_1.json', erro);
    await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: pedidoValido(ids, { numero_interno: p.numero_interno }) });
    await rename(join(api.sapDir, 'pendentes', `pedido_RA1_${idPortal}.json`), join(api.sapDir, 'processados', `pedido_RA1_${idPortal}.json`));
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 200);
    const r = await retorno('status_velho_2.json', erro);
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'JA_APLICADO');
    let pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.deepEqual([pd.status, pd.envios[0].status], ['TXT_GERADO', 'ENVIADO']);
    // o SAP já tinha a ordem desse id_portal: DUPLICADO devolve o número existente e confirma
    await retorno('status_dup.json', ev(idPortal, 'CRIACAO', 'DUPLICADO', { ordem_sap: '8111061332', bloqueio_credito: true,
      mensagens: [{ tipo: 'I', codigo: 'ZPORTAL/015', texto: 'Pedido já integrado na ordem 8111061332' }] }));
    pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.deepEqual([pd.status, pd.numero_sap, pd.situacao_sap], ['IMPORTADO', '8111061332', 'EM_ANALISE']);
  });

  test('acompanhamento: bloqueio, liberação, remessa, saída, faturamento, estornos e cancelamento', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const itens = [{ seq_item: '001', item_sap: '10', material: 'P001', qtd_pedida: 2, qtd_confirmada: 2, preco_aplicado: 95 },
      { seq_item: '002', item_sap: '20', material: 'P002', qtd_pedida: 3, qtd_confirmada: 1, preco_aplicado: 50 }];
    await retorno('status_a1.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '123456', bloqueio_credito: true, valor_liquido: 380, itens }));
    const sit = async () => (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal((await sit()).situacao_sap, 'EM_ANALISE');
    await retorno('status_a2.json', ev(idPortal, 'LIBERACAO', 'OK', { ordem_sap: '123456' }));
    assert.equal((await sit()).situacao_sap, 'LIBERADO');
    await retorno('status_a3.json', [
      ev(idPortal, 'REMESSA', 'OK', { ordem_sap: '123456', documento: '80000001', data_documento: '2026-12-22', itens: [{ seq_item: '001', quantidade: 2 }] }),
      ev(idPortal, 'SAIDA_MERCADORIA', 'OK', { ordem_sap: '123456', documento: '80000001', data_documento: '2026-12-23', itens: [{ seq_item: '001', quantidade: 2 }] }),
    ]);
    let pd = await sit();
    assert.equal(pd.situacao_sap, 'EM_FATURAMENTO'); // saída da mercadoria: em faturamento
    assert.equal(pd.acompanhamento_sap.itens['001'].qtd_entregue, 2);
    await retorno('status_a4.json', ev(idPortal, 'SAIDA_MERCADORIA_ESTORNO', 'OK', { ordem_sap: '123456', documento: '80000001', itens: [{ seq_item: '001', quantidade: 2 }] }));
    pd = await sit();
    assert.equal(pd.acompanhamento_sap.itens['001'].qtd_entregue, 0);
    assert.equal(pd.situacao_sap, 'EM_ENTREGA'); // estorno da saída: volta a "Remessa criada"
    await retorno('status_a5.json', [
      ev(idPortal, 'SAIDA_MERCADORIA', 'OK', { ordem_sap: '123456', documento: '80000001', data_documento: '2026-12-24', itens: [{ seq_item: '001', quantidade: 2 }] }),
      ev(idPortal, 'FATURAMENTO', 'OK', { ordem_sap: '123456', documento: '90000001', data_documento: '2026-12-24', nf_numero: '45678', nf_serie: '1',
        nf_chave: '35261212345678000190550010000456781123456780', valor_liquido: 190, valor_nf: 228, itens: [{ seq_item: '001', quantidade: 2, valor_liquido: 190 }] }),
    ]);
    pd = await sit();
    assert.equal(pd.situacao_sap, 'FATURADO_PARCIAL'); // item 002 (3 un.) ainda sem nota
    assert.equal(Number(pd.valor_faturado_sap), 190);
    assert.deepEqual(pd.acompanhamento_sap.remessas.map((r) => [r.documento, r.status, r.notas.map((n) => n.nf_numero)]), [['80000001', 'FATURADA', ['45678']]]);
    assert.deepEqual(pd.acompanhamento_sap.notas.map((n) => [n.nf_numero, n.estornada]), [['45678', false]]);
    // refaturamento: estorno da fatura + nova fatura com outro documento
    await retorno('status_a6.json', [
      ev(idPortal, 'FATURAMENTO_ESTORNO', 'OK', { ordem_sap: '123456', documento: '90000001' }),
      ev(idPortal, 'FATURAMENTO', 'OK', { ordem_sap: '123456', documento: '90000002', nf_numero: '45679', nf_serie: '1', valor_liquido: 185, itens: [{ seq_item: '001', quantidade: 2 }] }),
    ]);
    pd = await sit();
    assert.equal(Number(pd.valor_faturado_sap), 185);
    assert.deepEqual(pd.acompanhamento_sap.notas.map((n) => [n.nf_numero, n.estornada]), [['45678', true], ['45679', false]]);
    // o mesmo arquivo lido de novo não duplica nada
    const antes = (await sql('SELECT COUNT(*) n FROM sap_eventos WHERE pedido_id = ?', [p.id]))[0].n;
    const de_novo = await readdir(join(api.sapDir, 'retorno', 'processados')).then((l) => l.find((n) => n.endsWith('status_a6.json')));
    await writeFile(join(api.sapDir, 'retorno', 'status_a6_bis.json'), await readFile(join(api.sapDir, 'retorno', 'processados', de_novo)));
    const rb = await post('/api/sap/retornos/processar', 'adm');
    assert.deepEqual(rb.data.arquivos[0].linhas.map((l) => l.situacao), ['JA_APLICADO', 'JA_APLICADO']);
    assert.equal((await sql('SELECT COUNT(*) n FROM sap_eventos WHERE pedido_id = ?', [p.id]))[0].n, antes);
    // cancelamento tira o pedido do realizado
    await retorno('status_a7.json', ev(idPortal, 'CANCELAMENTO', 'OK', { ordem_sap: '123456' }));
    pd = await sit();
    assert.deepEqual([pd.status, pd.situacao_sap], ['CANCELADO', 'CANCELADO']);
  });

  test('formato atual do SAP: qtd_remessa e nomes cortados sem ambiguidade são aceitos; SAIDA_MERCADORI não', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    await retorno('status_real_1.json', ev(idPortal, 'CRIACAO', 'DUPLICADO', { ordem_sap: '8111061332', bloqueio_credito: true,
      itens: [{ seq_item: '001', item_sap: '10', qtd_pedida: 2, preco_aplicado: 95 }] }));
    await retorno('status_real_2.json', [
      ev(idPortal, 'REMESSA', 'OK', { ordem_sap: '8111061332', documento: '8120588999', data_documento: '2026-12-28', itens: [{ seq_item: '001', qtd_remessa: 2 }] }),
      ev(idPortal, 'FATURAMENTO', 'OK', { ordem_sap: '8111061332', documento: '90000777', nf_numero: '1', valor_liquido: 190, itens: [{ seq_item: '001', quantidade: 2 }] }),
    ]);
    const cortado = await retorno('status_real_3.json', [
      ev(idPortal, 'SAIDA_MERCADORI', 'OK', { ordem_sap: '8111061332', documento: '8120588999', itens: [{ seq_item: '001', qtd_remessa: 2 }] }),
      ev(idPortal, 'FATURAMENTO_EST', 'OK', { ordem_sap: '8111061332', documento: '90000777' }),
      ev(idPortal, 'REMESSA_ELIMINA', 'OK', { ordem_sap: '8111061332', documento: '8120588999' }),
    ]);
    assert.deepEqual(cortado.data.arquivos[0].linhas.map((l) => l.situacao), ['INVALIDO', 'APLICADO', 'APLICADO']);
    const eventos = await sql('SELECT evento FROM sap_eventos WHERE pedido_id = ? ORDER BY id', [p.id]);
    assert.deepEqual(eventos.map((e) => e.evento), ['CRIACAO', 'REMESSA', 'FATURAMENTO', 'FATURAMENTO_ESTORNO', 'REMESSA_ELIMINADA']);
    const [item] = await sql('SELECT itens FROM sap_eventos WHERE pedido_id = ? AND evento = ?', [p.id, 'REMESSA']);
    assert.equal((typeof item.itens === 'string' ? JSON.parse(item.itens) : item.itens)[0].quantidade, 2);
    assert.equal(Number((await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido.valor_faturado_sap), 0);
  });

  test('layout revisado: qtd_faturada, eventos da mesma execução na ordem da lista e dias diferentes em ordem', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const quinta = '2027-01-07T17:00:00-03:00'; // quinta antes de sexta: em texto, "Thu" vinha depois de "Fri"
    const sexta = '2027-01-08T08:00:00-03:00';
    await retorno('status_rev_1.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '777', bloqueio_credito: true, data_hora_evento: quinta,
      itens: [{ seq_item: '001', qtd_pedida: 2, qtd_confirmada: 2 }] }));
    // mesma execução: tudo com o mesmo data_hora_evento; vale a ordem da lista
    await retorno('status_rev_2.json', [
      ev(idPortal, 'LIBERACAO', 'OK', { ordem_sap: '777', data_hora_evento: sexta }),
      ev(idPortal, 'SAIDA_MERCADORIA', 'OK', { ordem_sap: '777', documento: '81', data_hora_evento: sexta, itens: [{ seq_item: '001', qtd_remessa: 2 }] }),
      ev(idPortal, 'SAIDA_MERCADORIA_ESTORNO', 'OK', { ordem_sap: '777', documento: '81', data_hora_evento: sexta, itens: [{ seq_item: '001', qtd_remessa: 2 }] }),
      ev(idPortal, 'FATURAMENTO', 'OK', { ordem_sap: '777', documento: '91', data_hora_evento: sexta, valor_liquido: 190, itens: [{ seq_item: '001', qtd_faturada: 2 }] }),
    ]);
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(pd.acompanhamento_sap.itens['001'].qtd_entregue, 0);
    assert.equal(pd.acompanhamento_sap.itens['001'].qtd_faturada, 2);
    assert.equal(pd.situacao_sap, 'FATURADO');
    assert.deepEqual(pd.acompanhamento_sap.eventos.map((e) => e.evento), ['CRIACAO', 'LIBERACAO', 'SAIDA_MERCADORIA', 'SAIDA_MERCADORIA_ESTORNO', 'FATURAMENTO']);
  });

  test('confirmada: remessa não altera; vale a que o SAP mandou', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const conf = async () => (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido.acompanhamento_sap.itens;
    await retorno('status_rem_1.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '779',
      itens: [{ seq_item: '001', qtd_pedida: 100, qtd_confirmada: 0 }, { seq_item: '002', qtd_pedida: 100 }] }));
    assert.equal((await conf())['001'].qtd_confirmada, 0);
    await retorno('status_rem_2.json', ev(idPortal, 'REMESSA', 'OK', { ordem_sap: '779', documento: '812',
      itens: [{ seq_item: '001', qtd_remessa: 4.0 }, { seq_item: '002', qtd_remessa: 8.0 }] }));
    const it = await conf();
    assert.deepEqual([it['001'].qtd_confirmada, it['002'].qtd_confirmada], [0, null]);
  });

  test('entregas parciais: nota ligada à remessa pelo campo do SAP ou pela ordem da saída; status geral', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const o = { ordem_sap: '780' };
    const conf = async () => (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    await retorno('status_par_1.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ...o, itens: [{ seq_item: '001', qtd_pedida: 100 }, { seq_item: '002', qtd_pedida: 100 }] }));
    const rem = (doc, a, b) => ev(idPortal, 'REMESSA', 'OK', { ...o, documento: doc, itens: [{ seq_item: '001', qtd_remessa: a }, { seq_item: '002', qtd_remessa: b }] });
    const sai = (doc, a, b) => ev(idPortal, 'SAIDA_MERCADORIA', 'OK', { ...o, documento: doc, itens: [{ seq_item: '001', qtd_remessa: a }, { seq_item: '002', qtd_remessa: b }] });
    await retorno('status_par_2.json', [rem('R1', 6, 12), sai('R1', 6, 12), rem('R2', 14, 8), sai('R2', 14, 8), rem('R3', 30, 30), sai('R3', 30, 30), rem('R4', 10, 10)]);
    // uma nota para R1 + R2 sem o campo remessa: deduzida pela ordem da saída
    await retorno('status_par_3.json', ev(idPortal, 'FATURAMENTO', 'OK', { ...o, documento: 'F1', nf_numero: '45678',
      itens: [{ seq_item: '001', qtd_faturada: 20, valor_liquido: 2000 }, { seq_item: '002', qtd_faturada: 20, valor_liquido: 1000 }] }));
    let pd = await conf();
    let a = pd.acompanhamento_sap;
    assert.equal(pd.situacao_sap, 'FATURADO_PARCIAL');
    assert.deepEqual(a.remessas.map((r) => [r.documento, r.status]), [['R1', 'FATURADA'], ['R2', 'FATURADA'], ['R3', 'EXPEDIDA'], ['R4', 'EM_SEPARACAO']]);
    assert.deepEqual(a.remessas[0].notas.map((n) => [n.seq_item, n.quantidade, n.valor, n.deduzido]), [['001', 6, 600, true], ['002', 12, 600, true]]);
    assert.deepEqual([a.resumo.faturado, a.resumo.a_faturar, a.resumo.em_separacao, a.resumo.sem_remessa, a.resumo.itens_com_saldo], [40, 60, 20, 80, 2]);
    // nota com o campo remessa do SAP: vale o informado, mesmo fora da ordem
    await retorno('status_par_4.json', [sai('R4', 10, 10), ev(idPortal, 'FATURAMENTO', 'OK', { ...o, documento: 'F2', nf_numero: '45690',
      itens: [{ seq_item: '001', remessa: 'R4', qtd_faturada: 10 }, { seq_item: '002', remessa: 'R4', qtd_faturada: 10 }] })]);
    a = (await conf()).acompanhamento_sap;
    assert.deepEqual(a.remessas.map((r) => r.status), ['FATURADA', 'FATURADA', 'EXPEDIDA', 'FATURADA']);
    assert.equal(a.remessas[3].notas[0].deduzido, false);
    // restante faturado: pedido completo
    await retorno('status_par_5.json', [rem('R5', 40, 40), sai('R5', 40, 40), ev(idPortal, 'FATURAMENTO', 'OK', { ...o, documento: 'F3', nf_numero: '45700',
      itens: [{ seq_item: '001', qtd_faturada: 70 }, { seq_item: '002', qtd_faturada: 70 }] })]);
    pd = await conf();
    assert.equal(pd.situacao_sap, 'FATURADO');
    assert.deepEqual(pd.acompanhamento_sap.remessas.map((r) => r.status), ['FATURADA', 'FATURADA', 'FATURADA', 'FATURADA', 'FATURADA']);
  });

  test('ordem criada com bloqueio: a confirmação que vem na LIBERACAO substitui a da criação', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    await retorno('status_lib_1.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '778', bloqueio_credito: true,
      itens: [{ seq_item: '001', qtd_pedida: 2, preco_aplicado: 95 }] }));
    let it = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido.acompanhamento_sap.itens['001'];
    assert.equal(it.qtd_confirmada, null);
    await retorno('status_lib_2.json', ev(idPortal, 'LIBERACAO', 'OK', { ordem_sap: '778',
      itens: [{ seq_item: '001', qtd_pedida: 2, qtd_confirmada: 1, data_confirmada: '2027-01-12' }] }));
    it = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido.acompanhamento_sap.itens['001'];
    assert.equal(it.qtd_confirmada, 1);
    assert.equal(it.data_confirmada, '2027-01-12');
    assert.equal(it.preco_aplicado, 95);
    assert.equal(it.qtd_pedida, 2);
  });

  test('evento posterior antes da criação fica em conflito para conferência', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const r = await retorno('status_cedo.json', ev(idPortal, 'LIBERACAO', 'OK', { ordem_sap: '999' }));
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'CONFLITO');
    assert.equal((await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido.status, 'TXT_GERADO');
  });

  test('arquivo tirado de pendentes = Recebido pelo SAP; arquivo em com_erro = volta para correção', async () => {
    const p1 = await novoPedido();
    const id1 = await enviar(p1);
    const p2 = await novoPedido();
    const id2 = await enviar(p2);
    await rename(join(api.sapDir, 'pendentes', `pedido_RA1_${id1}.json`), join(api.sapDir, 'processados', `pedido_RA1_${id1}.json`));
    await rename(join(api.sapDir, 'pendentes', `pedido_RA1_${id2}.json`), join(api.sapDir, 'com_erro', `pedido_RA1_${id2}.json`));
    await post('/api/sap/retornos/processar', 'adm');
    const a = (await get(`/api/pedidos/${p1.id}`, 'rep_a')).data.pedido;
    const b = (await get(`/api/pedidos/${p2.id}`, 'rep_a')).data.pedido;
    assert.deepEqual([a.status, a.situacao_sap], ['TXT_GERADO', 'RECEBIDO']);
    assert.equal(b.status, 'ERRO_SAP');
    assert.match(b.erro_mensagem, /não conseguiu ler o arquivo/);
    const painel = (await get('/api/sap/integracao', 'adm')).data;
    assert.ok(painel.arquivos_com_erro.some((x) => x.pasta === 'com_erro' && x.arquivo === `pedido_RA1_${id2}.json`));
    assert.deepEqual(painel.area_vendas, { org_vendas: 'B100', canal: '10', setor: '10' });
  });
});

describe('Critério 7 — reprocessamento e falha de comunicação', () => {
  test('o mesmo status lido de novo não duplica efeitos; outra ordem depois de confirmado é conflito', async () => {
    const p = await novoPedido();
    const idPortal = await enviar(p);
    const criado = ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '4500077001' });
    await retorno('dup_a.json', criado);
    const eventosAntes = (await sql('SELECT COUNT(*) n FROM pedido_eventos WHERE pedido_id = ?', [p.id]))[0].n;
    const logsAntes = (await sql('SELECT COUNT(*) n FROM integracao_logs WHERE pedido_id = ?', [p.id]))[0].n;
    const r = await retorno('dup_b.json', criado);
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'JA_APLICADO');
    assert.equal((await sql('SELECT COUNT(*) n FROM pedido_eventos WHERE pedido_id = ?', [p.id]))[0].n, eventosAntes);
    assert.equal((await sql('SELECT COUNT(*) n FROM integracao_logs WHERE pedido_id = ?', [p.id]))[0].n, logsAntes);
    const c = await retorno('dup_c.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '4500077999' }));
    assert.equal(c.data.arquivos[0].linhas[0].situacao, 'CONFLITO');
    assert.equal((await sql('SELECT numero_sap FROM pedidos WHERE id = ?', [p.id]))[0].numero_sap, '4500077001');
  });

  test('JSON inválido vai para retorno/com_erro e fica visível para conferência', async () => {
    const r = await retorno('status_quebrado.json', '{"pedidos": [');
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'INVALIDO');
    assert.equal((await readdir(join(api.sapDir, 'retorno', 'com_erro'))).filter((n) => n.endsWith('status_quebrado.json')).length, 1);
  });

  test('retornos inválidos ou sem pedido ficam visíveis para conferência', async () => {
    const r = await retorno('estranho.json', [ev('PVM20990101999999', 'CRIACAO', 'CRIADO', { ordem_sap: '1' }), 'texto solto', ev('PVM1', 'TALVEZ', 'OK')]);
    assert.deepEqual(r.data.arquivos[0].linhas.map((l) => l.situacao), ['SEM_PEDIDO', 'INVALIDO', 'INVALIDO']);
    const painel = (await api.api('GET', '/api/sap/integracao?pendencias=1', { token: tok.adm })).data;
    assert.ok(painel.retornos.filter((x) => x.arquivo === 'estranho.json').length === 3);
    assert.equal((await api.api('GET', '/api/sap/integracao', { token: tok.rep_a })).status, 403);
    const id = painel.retornos.find((x) => x.arquivo === 'estranho.json').id;
    assert.equal((await post(`/api/sap/retornos/${id}/conferir`, 'adm', { observacao: 'Arquivo de teste do SAP' })).status, 200);
    const depois = (await api.api('GET', '/api/sap/integracao?pendencias=1', { token: tok.adm })).data;
    assert.equal(depois.pendencias_retorno, painel.pendencias_retorno - 1);
  });

  test('falha ao gravar na pasta: nada é enviado, fica registrada e o pedido continua aguardando envio', async () => {
    const p = await novoPedido();
    const sapDirOk = process.env.SAP_DIR;
    const arquivoNoLugarDaPasta = join(api.sapDir, 'nao_e_pasta');
    await writeFile(arquivoNoLugarDaPasta, 'x');
    process.env.SAP_DIR = arquivoNoLugarDaPasta; // pendentes não existe → falha de gravação
    let r;
    try {
      r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    } finally {
      process.env.SAP_DIR = sapDirOk;
    }
    assert.equal(r.status, 502);
    assert.equal(r.data.codigo, 'FALHA_COMUNICACAO');
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(pd.status, 'PENDENTE_TXT');
    assert.equal(pd.envios[0].status, 'FALHA');
    // nova tentativa funciona e é a tentativa 2
    const r2 = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(r2.status, 200);
    assert.equal(r2.data.pedido.envios[0].tentativa, 2);
  });

  test('envio interrompido sem arquivo: resultado incerto bloqueia reenvio até conferência do admin', async () => {
    const p = await novoPedido();
    // simula queda do servidor depois de registrar a tentativa e antes de confirmar a gravação
    await sql(`INSERT INTO pedido_envios (pedido_id, referencia, tentativa, versao, arquivo, conteudo, hash_sha256, status, usuario_id)
               VALUES (?, ?, 1, 1, ?, 'x', REPEAT('0', 64), 'PREPARANDO', ?)`, [p.id, 'PVM20261228999998', 'pedido_RA1_PVM20261228999998.json', ids.repA]);
    const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(r.status, 409);
    assert.equal(r.data.codigo, 'ENVIO_INCERTO');
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 409);
    assert.equal((await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: pedidoValido(ids, { numero_interno: p.numero_interno }) })).status, 409);
    const painel = (await api.api('GET', '/api/sap/integracao', { token: tok.adm })).data;
    assert.ok(painel.envios.some((e) => e.pedido_id === p.id && e.status === 'INCERTO'));
    assert.equal((await post(`/api/pedidos/${p.id}/envio/conferir`, 'rep_a', { resultado: 'NAO_RECEBIDO' })).status, 403);
    const conf = await post(`/api/pedidos/${p.id}/envio/conferir`, 'adm', { resultado: 'NAO_RECEBIDO', observacao: 'Consultado no SAP homolog' });
    assert.equal(conf.status, 200);
    const r2 = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(r2.status, 200);
    assert.match(r2.data.fileName, /^pedido_RA1_PVM\d{14}\.json$/);
    assert.deepEqual(r2.data.pedido.envios.map((e) => e.status), ['ENVIADO', 'NAO_RECEBIDO']);
  });

  test('envio interrompido com o arquivo já na pasta: reconcilia sem gerar outro arquivo', async () => {
    const p = await novoPedido();
    const nome = 'pedido_RA1_PVM20261228999999.json';
    await sql(`INSERT INTO pedido_envios (pedido_id, referencia, tentativa, versao, arquivo, conteudo, hash_sha256, status, usuario_id)
               VALUES (?, ?, 1, 1, ?, 'x', REPEAT('0', 64), 'PREPARANDO', ?)`, [p.id, 'PVM20261228999999', nome, ids.repA]);
    await writeFile(join(api.sapDir, 'pendentes', nome), 'conteudo anterior');
    const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(r.status, 409);
    assert.equal(r.data.codigo, 'JA_ENVIADO');
    const [row] = await sql('SELECT status FROM pedidos WHERE id = ?', [p.id]);
    assert.equal(row.status, 'TXT_GERADO');
    assert.equal(await readFile(join(api.sapDir, 'pendentes', nome), 'utf8'), 'conteudo anterior');
    assert.equal((await sql('SELECT COUNT(*) n FROM pedido_envios WHERE pedido_id = ?', [p.id]))[0].n, 1);
  });
});

describe('Critério 8 — PDF e anexos com permissão de carteira', () => {
  test('PDF do pedido a partir dos dados gravados; outra carteira não baixa', async () => {
    const p = await novoPedido({ observacao: 'Entrega na doca 2' });
    const idPortal = await enviar(p);
    await retorno('pdf_ok.json', ev(idPortal, 'CRIACAO', 'CRIADO', { ordem_sap: '4500055501' }));
    const r = await binario(`/api/pedidos/${p.id}/pdf`, 'rep_a');
    assert.equal(r.status, 200);
    assert.equal(r.tipo, 'application/pdf');
    assert.match(r.disp, /attachment; filename="pedido_/);
    const texto = r.corpo.toString('latin1');
    assert.ok(texto.startsWith('%PDF-1.4'));
    assert.ok(texto.trimEnd().endsWith('%%EOF'));
    for (const trecho of ['Açougue São João', 'RA1 - Rep A', 'Produto Um', 'À VISTA', 'Confirmado no SAP', '4500055501', 'Entrega na doca 2', 'R$ 380,00']) {
      assert.ok(texto.includes(Buffer.from(trecho.replace(/ /g, ' '), 'latin1').toString('latin1')) || texto.includes(trecho.replace(' ', ' ')), `PDF sem "${trecho}"`);
    }
    assert.equal((await binario(`/api/pedidos/${p.id}/pdf`, 'rep_b')).status, 404);
  });

  test('anexar, listar após recarregar e baixar; outra carteira não vê nem baixa; tipo e tamanho validados', async () => {
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('conteudo-png-de-teste')]);
    const p = await novoPedido();
    const up = await post(`/api/clientes/${ids.cliA1}/anexos`, 'rep_a', { nome: 'Ficha cadastral.png', conteudo_base64: png.toString('base64'), pedido_id: p.id });
    assert.equal(up.status, 201, JSON.stringify(up.data));
    assert.equal(up.data.anexo.tipo_mime, 'image/png');
    // "recarregar a página" = nova consulta ao servidor
    const lista = (await get(`/api/clientes/${ids.cliA1}/anexos`, 'rep_a')).data.anexos;
    const anexo = lista.find((a) => a.id === up.data.anexo.id);
    assert.deepEqual([anexo.nome, anexo.pedido_id, anexo.tamanho], ['Ficha cadastral.png', p.id, png.length]);
    assert.equal((await get(`/api/pedidos/${p.id}/anexos`, 'rep_a')).data.anexos.length, 1);
    const down = await binario(`/api/anexos/${anexo.id}/download`, 'rep_a');
    assert.equal(down.status, 200);
    assert.ok(down.corpo.equals(png));
    assert.match(down.disp, /filename\*=UTF-8''Ficha%20cadastral\.png/);
    // outra carteira
    assert.equal((await get(`/api/clientes/${ids.cliA1}/anexos`, 'rep_b')).status, 404);
    assert.equal((await binario(`/api/anexos/${anexo.id}/download`, 'rep_b')).status, 404);
    assert.equal((await post(`/api/clientes/${ids.cliA1}/anexos`, 'rep_b', { nome: 'x.png', conteudo_base64: png.toString('base64') })).status, 404);
    assert.equal((await api.api('DELETE', `/api/anexos/${anexo.id}`, { token: tok.rep_b })).status, 404);
    // tipo pelo conteúdo, não pela extensão
    const falso = await post(`/api/clientes/${ids.cliA1}/anexos`, 'rep_a', { nome: 'virus.pdf', conteudo_base64: Buffer.from('MZ executavel').toString('base64') });
    assert.equal(falso.status, 400);
    assert.match(falso.data.message, /Envie PDF, JPG ou PNG/);
    const grande = Buffer.alloc(10 * 1024 * 1024 + 10, 0x20);
    grande.write('%PDF-1.4', 0, 'latin1');
    const g = await post(`/api/clientes/${ids.cliA1}/anexos`, 'rep_a', { nome: 'grande.pdf', conteudo_base64: grande.toString('base64') });
    assert.equal(g.status, 413);
    assert.match(g.data.message, /acima de 10 MB/);
    // pedido de outro cliente não pode ser vinculado
    const pOutro = await novoPedido({ cliente_id: ids.cliA2 });
    assert.equal((await post(`/api/clientes/${ids.cliA1}/anexos`, 'rep_a', { nome: 'a.png', conteudo_base64: png.toString('base64'), pedido_id: pOutro.id })).status, 400);
    // remoção lógica
    assert.equal((await api.api('DELETE', `/api/anexos/${anexo.id}`, { token: tok.rep_a })).status, 200);
    assert.equal((await binario(`/api/anexos/${anexo.id}/download`, 'rep_a')).status, 404);
  });

  test('PDF anexado pela rota da Fase 0 continua ligado ao pedido e aparece nos anexos', async () => {
    const p = await novoPedido();
    const pdf = Buffer.from('%PDF-1.4\n%teste\n');
    const r = await post(`/api/pedidos/${p.id}/anexar-pdf`, 'rep_a', { fileName: 'pedido.pdf', contentBase64: pdf.toString('base64') });
    assert.equal(r.status, 200);
    const lista = (await get(`/api/pedidos/${p.id}/anexos`, 'rep_a')).data.anexos;
    assert.equal(lista.length, 1);
    assert.ok((await binario(`/api/anexos/${lista[0].id}/download`, 'rep_a')).corpo.equals(pdf));
  });
});
