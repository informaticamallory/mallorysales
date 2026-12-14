// Regressão da integração existente (TXT de saída e retorno), que a Fase 0 não pode quebrar.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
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

describe('Integração SAP mantida', () => {
  test('gerar carga produz o TXT no layout provisório da Fase 2 e registra log', async () => {
    const p = (await api.api('POST', '/api/pedidos', {
      token: tokA,
      body: pedidoValido(ids, { numero_interno: '777', itens: [{ produto_id: ids.p1, quantidade: 2, preco_unitario: 95 }, { produto_id: ids.p2, quantidade: 3 }] }),
    })).data.pedido;
    const r = await api.api('POST', `/api/pedidos/${p.id}/gerar-carga`, { token: tokA });
    assert.equal(r.status, 200);
    const ref = `CRM${String(p.id).padStart(9, '0')}`;
    assert.equal(r.data.fileName, `PED_${ref}.txt`);
    const txt = await readFile(join(api.sapDir, 'outbound', `PED_${ref}.txt`), 'utf8');
    // Fase 2: representante e condição vão só com o código SAP; referência estável no fim do cabeçalho.
    const esperado = [
      ['H', '777'.padEnd(12), 'CA1'.padEnd(20), 'RA1'.padEnd(30), 'AV'.padEnd(30), '2026-12-15', '000000034000', ref.padEnd(15)].join('|'),
      ['I', '001', 'P001'.padEnd(20), '0000000002', '000000009500', '000000019000'].join('|'),
      ['I', '002', 'P002'.padEnd(20), '0000000003', '000000005000', '000000015000'].join('|'),
    ].join('\n') + '\n';
    assert.equal(txt, esperado);
    assert.equal(r.data.pedido.status, 'TXT_GERADO');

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

  test('retorno OK e ERRO atualizam o pedido; só admin importa; nome de arquivo é validado', async () => {
    const p = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { numero_interno: '888' }) })).data.pedido;
    await api.api('POST', `/api/pedidos/${p.id}/gerar-carga`, { token: tokA });
    await mkdir(join(api.sapDir, 'inbound'), { recursive: true });
    await writeFile(join(api.sapDir, 'inbound', '888_ok.txt'), '888|OK|4500012341');
    await writeFile(join(api.sapDir, 'inbound', '888_erro.txt'), '888|ERRO||Preço divergente no SAP');

    assert.equal((await api.api('POST', '/api/sap/import-return', { token: tokA, body: { fileName: '888_ok.txt' } })).status, 403);
    assert.equal((await api.api('POST', '/api/sap/import-return', { token: tokAdm, body: { fileName: '../outbound/PED_888.txt' } })).status, 400);

    const erro = await api.api('POST', '/api/sap/import-return', { token: tokAdm, body: { fileName: '888_erro.txt' } });
    assert.equal(erro.status, 200);
    assert.equal(erro.data.pedido.status, 'ERRO_SAP');
    assert.equal(erro.data.pedido.erro_mensagem, 'Preço divergente no SAP');

    const ok = await api.api('POST', '/api/sap/import-return', { token: tokAdm, body: { fileName: '888_ok.txt' } });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.pedido.status, 'IMPORTADO');
    assert.equal(ok.data.pedido.numero_sap, '4500012341');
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
