// Regressão da integração com o SAP (JSON do pedido e status de retorno, layout 1.0).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('sap');
let api;
let ids;
let tokA;
let tokAdm;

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

const status = (idPortal, extra) => JSON.stringify({ versao_layout: '1.0', gerado_em: '2026-12-21T14:32:05-03:00',
  pedidos: [{ id_portal: idPortal, evento: 'CRIACAO', data_hora_evento: '2026-12-21T14:32:05-03:00', ...extra }] });

describe('Integração SAP mantida', () => {
  test('enviar grava o JSON do layout 1.0 em pendentes e registra log', async () => {
    const p = (await api.api('POST', '/api/pedidos', {
      token: tokA,
      body: pedidoValido(ids, { numero_interno: '777', data_entrega: '2027-01-05', local_frete: 'EUSEBIO/CE', observacao: 'Entregar pela manhã\nNão aceitar parcial', observacao_interna: 'só no CRM',
        itens: [{ produto_id: ids.p1, quantidade: 2, preco_unitario: 95 }, { produto_id: ids.p2, quantidade: 3, data_entrega: '2027-01-10' }] }),
    })).data.pedido;
    const r = await api.api('POST', `/api/pedidos/${p.id}/gerar-carga`, { token: tokA });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const idPortal = r.data.pedido.referencia_sap;
    assert.match(idPortal, /^PVM\d{8}\d{6}$/);
    assert.equal(r.data.fileName, `pedido_RA1_${idPortal}.json`);
    const json = JSON.parse(await readFile(join(api.sapDir, 'pendentes', r.data.fileName), 'utf8'));
    assert.match(json.data_hora_envio, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}-03:00$/);
    delete json.data_hora_envio;
    assert.deepEqual(json, {
      versao_layout: '1.0', id_portal: idPortal, representante: 'RA1', tipo_ordem: 'ZBNA', org_vendas: 'B100', canal: '10', setor: '10',
      cliente: 'CA1', recebedor: null, num_pedido_cliente: '777', data_pedido_cliente: null, data_entrega_desejada: '2027-01-05', moeda: null,
      incoterms1: 'CIF', incoterms2: 'EUSEBIO/CE', cond_pagamento: 'AV', obs_interna: 'só no CRM', obs_nf: 'Entregar pela manhã\nNão aceitar parcial', obs_aprovacao: null,
      itens: [
        { seq_item: '001', material: 'P001', quantidade: 2, unidade: null, preco_unitario: 95, por: null, unidade_preco: null, data_entrega: null, centro: null },
        { seq_item: '002', material: 'P002', quantidade: 3, unidade: null, preco_unitario: 50, por: null, unidade_preco: null, data_entrega: '2027-01-10', centro: null },
      ],
    });
    assert.equal(r.data.pedido.status, 'TXT_GERADO');
    const pedidoLido = (await api.api('GET', `/api/pedidos/${p.id}`, { token: tokA })).data.pedido;
    assert.equal(pedidoLido.referencia_sap, idPortal);
    assert.deepEqual(pedidoLido.itens.map((i) => String(i.data_entrega).slice(0, 10)), ['2027-01-05', '2027-01-10']);
    const achou = (await api.api('GET', `/api/pedidos?busca=${idPortal}`, { token: tokA })).data;
    assert.ok((achou.pedidos ?? achou).some((x) => x.id === p.id), 'busca pelo ID portal');

    const conn = await conexaoBanco(banco);
    const [[log]] = await conn.query("SELECT * FROM integracao_logs WHERE pedido_id = ? AND tipo = 'PEDIDO_TXT'", [p.id]);
    await conn.end();
    assert.equal(log.resultado, 'SUCESSO');
    assert.equal(log.usuario_id, ids.repA);

    const de_novo = await api.api('POST', `/api/pedidos/${p.id}/gerar-carga`, { token: tokA });
    assert.equal(de_novo.status, 409);
  });

  test('cliques simultâneos em gerar carga geram uma única carga', async () => {
    const p = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids) })).data.pedido;
    const rs = await Promise.all(Array.from({ length: 5 }, () => api.api('POST', `/api/pedidos/${p.id}/gerar-carga`, { token: tokA })));
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    const conn = await conexaoBanco(banco);
    const [[n]] = await conn.query("SELECT COUNT(*) n FROM integracao_logs WHERE pedido_id = ? AND tipo = 'PEDIDO_TXT'", [p.id]);
    await conn.end();
    assert.equal(n.n, 1);
  });

  test('status CRIADO e ERRO atualizam o pedido; só admin importa; nome de arquivo é validado', async () => {
    const p = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { numero_interno: '888' }) })).data.pedido;
    const idPortal = (await api.api('POST', `/api/pedidos/${p.id}/gerar-carga`, { token: tokA })).data.pedido.referencia_sap;
    await writeFile(join(api.sapDir, 'retorno', 'status_1_ok.json'), status(idPortal, { status: 'CRIADO', ordem_sap: '4500012341', data_hora_evento: '2026-12-21T14:40:00-03:00' }));
    await writeFile(join(api.sapDir, 'retorno', 'status_0_erro.json'), status(idPortal, { status: 'ERRO', mensagens: [{ tipo: 'E', codigo: 'V1/320', texto: 'Preço divergente no SAP' }] }));

    assert.equal((await api.api('POST', '/api/sap/import-return', { token: tokA, body: { fileName: 'status_1_ok.json' } })).status, 403);
    assert.equal((await api.api('POST', '/api/sap/import-return', { token: tokAdm, body: { fileName: '../pendentes/x.json' } })).status, 400);

    const erro = await api.api('POST', '/api/sap/import-return', { token: tokAdm, body: { fileName: 'status_0_erro.json' } });
    assert.equal(erro.status, 200);
    assert.equal(erro.data.pedido.status, 'ERRO_SAP');
    assert.equal(erro.data.pedido.erro_mensagem, 'Preço divergente no SAP');

    const ok = await api.api('POST', '/api/sap/import-return', { token: tokAdm, body: { fileName: 'status_1_ok.json' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.pedido.status, 'IMPORTADO');
    assert.equal(ok.data.pedido.numero_sap, '4500012341');
    assert.equal(ok.data.pedido.situacao_sap, 'CRIADO');
  });

  test('anexo de PDF grava o arquivo e registra log (antes falhava em silêncio)', async () => {
    const p = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids) })).data.pedido;
    const pdf = Buffer.from('%PDF-1.4\n%teste\n').toString('base64');
    const r = await api.api('POST', `/api/pedidos/${p.id}/anexar-pdf`, { token: tokA, body: { fileName: 'pedido.pdf', contentBase64: pdf } });
    assert.equal(r.status, 200);
    const invalido = await api.api('POST', `/api/pedidos/${p.id}/anexar-pdf`, { token: tokA, body: { fileName: 'x.pdf', contentBase64: Buffer.from('oi').toString('base64') } });
    assert.equal(invalido.status, 400);
    const conn = await conexaoBanco(banco);
    const [[n]] = await conn.query("SELECT COUNT(*) n FROM integracao_logs WHERE pedido_id = ? AND tipo = 'PEDIDO_PDF'", [p.id]);
    await conn.end();
    assert.equal(n.n, 1);
  });
});
