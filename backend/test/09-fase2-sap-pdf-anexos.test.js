// Fase 2 — TXT, retorno automático, falhas de comunicação, PDF e anexos (critérios 5, 6, 7 e 8).
// O "SAP" aqui é simulado: os arquivos de retorno são escritos pelo teste na pasta inbound.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { access, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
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
const ref = (id) => `CRM${String(id).padStart(9, '0')}`;
async function retorno(nome, conteudo) {
  await mkdir(join(api.sapDir, 'inbound'), { recursive: true });
  await writeFile(join(api.sapDir, 'inbound', nome), conteudo);
  return post('/api/sap/retornos/processar', 'adm');
}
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

describe('Critério 5 — TXT com códigos SAP vinculados', () => {
  test('cabeçalho traz o código SAP do representante e do cliente vindos dos cadastros, sem acento', async () => {
    await sql("UPDATE clientes SET razao_social = 'Açougue São João' WHERE id = ?", [ids.cliA1]);
    const p = await novoPedido({ numero_interno: 'AÇ1' });
    const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const bruto = await readFile(join(api.sapDir, 'outbound', `PED_${ref(p.id)}.txt`));
    assert.ok([...bruto].every((b) => b < 128), 'arquivo deve ser ASCII');
    const [h, ...itens] = bruto.toString('ascii').trimEnd().split('\n');
    const campos = h.split('|');
    assert.deepEqual(campos.map((c) => c.length), [1, 12, 20, 30, 30, 10, 12, 15]);
    assert.deepEqual(campos.map((c) => c.trim()), ['H', 'AC1', 'CA1', 'RA1', 'AV', '2026-12-15', '000000038000', ref(p.id)]);
    assert.equal(itens.length, 3);
    assert.deepEqual(itens[0].split('|').map((c) => c.length), [1, 3, 20, 10, 12, 12]);
    assert.equal(r.data.pedido.referencia_sap, ref(p.id));
    assert.equal(r.data.pedido.envios[0].status, 'ENVIADO');
  });

  test('código obrigatório ausente bloqueia o envio, mostra o motivo e mantém o pedido para correção', async () => {
    const p = await novoPedido({ cliente_id: ids.cliA2 });
    await sql('UPDATE clientes SET codigo_sap = NULL WHERE id = ?', [ids.cliA2]);
    await sql("UPDATE usuarios SET codigo_representante_sap = NULL WHERE id = ?", [ids.repA]);
    try {
      const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
      assert.equal(r.status, 400);
      assert.equal(r.data.codigo, 'DADOS_INVALIDOS');
      assert.ok(r.data.problemas.includes('Código SAP do cliente não informado.'));
      assert.ok(r.data.problemas.includes('Código SAP do representante não informado.'));
      const [row] = await sql('SELECT status FROM pedidos WHERE id = ?', [p.id]);
      assert.equal(row.status, 'PENDENTE_TXT');
      assert.equal((await sql('SELECT COUNT(*) n FROM pedido_envios WHERE pedido_id = ?', [p.id]))[0].n, 0);
      assert.ok(!(await existe(join(api.sapDir, 'outbound', `PED_${ref(p.id)}.txt`))));
    } finally {
      await sql("UPDATE clientes SET codigo_sap = 'CA2' WHERE id = ?", [ids.cliA2]);
      await sql("UPDATE usuarios SET codigo_representante_sap = 'RA1' WHERE id = ?", [ids.repA]);
    }
    // condição sem código SAP também bloqueia
    await sql("UPDATE condicoes_pagamento SET codigo_sap = NULL WHERE descricao = 'À VISTA'");
    const r2 = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    await sql("UPDATE condicoes_pagamento SET codigo_sap = 'AV' WHERE descricao = 'À VISTA'");
    assert.equal(r2.status, 400);
    assert.match(r2.data.message, /Código SAP da condição de pagamento "À VISTA" não informado/);
    // corrigido, envia
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 200);
  });

  test('campo maior que o layout não é cortado: bloqueia', async () => {
    await sql("UPDATE produtos SET codigo_sap = 'P003-CODIGO-MUITO-LONGO-XX' WHERE id = ?", [ids.p3]);
    try {
      const p = await novoPedido();
      const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
      assert.equal(r.status, 400);
      assert.match(r.data.message, /Código SAP do produto no item 3 \(Produto Tres\) "P003-CODIGO-MUITO-LONGO-XX" tem 26 caracteres; o layout aceita 20/);
    } finally {
      await sql("UPDATE produtos SET codigo_sap = 'P003' WHERE id = ?", [ids.p3]);
    }
  });

  test('envios simultâneos geram um único arquivo e uma única tentativa', async () => {
    const p = await novoPedido();
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(`/api/pedidos/${p.id}/enviar`, 'rep_a')));
    assert.equal(rs.filter((r) => r.status === 200).length, 1);
    assert.equal((await sql('SELECT COUNT(*) n FROM pedido_envios WHERE pedido_id = ?', [p.id]))[0].n, 1);
    const arquivos = (await readdir(join(api.sapDir, 'outbound'))).filter((n) => n.includes(ref(p.id)));
    assert.deepEqual(arquivos, [`PED_${ref(p.id)}.txt`]);
  });
});

describe('Critério 6 — retorno automático confirma ou rejeita', () => {
  test('retorno OK confirma com o número SAP; arquivo sai da pasta', async () => {
    const p = await novoPedido();
    await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    const r = await retorno('ret_ok_1.txt', `${ref(p.id)}|OK|4500099001|Pedido criado\r\n`);
    assert.equal(r.status, 200);
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'APLICADO');
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.deepEqual([pd.status, pd.numero_sap], ['IMPORTADO', '4500099001']);
    assert.equal(pd.envios[0].status, 'CONFIRMADO');
    assert.ok(!(await existe(join(api.sapDir, 'inbound', 'ret_ok_1.txt'))));
    assert.equal((await readdir(join(api.sapDir, 'inbound', 'processados'))).filter((n) => n.endsWith('ret_ok_1.txt')).length, 1);
  });

  test('retorno OK sem número SAP não confirma: fica inválido para conferência', async () => {
    const p = await novoPedido();
    await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    const r = await retorno('ret_ok_sem_numero.txt', `${ref(p.id)}|OK||Pedido criado\n`);
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'INVALIDO');
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.deepEqual([pd.status, pd.numero_sap], ['TXT_GERADO', null]);
  });

  test('retorno de rejeição mostra motivo amigável e detalhe técnico; correção e reenvio mantêm histórico', async () => {
    const p = await novoPedido();
    await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    await retorno('ret_erro_1.txt', `${ref(p.id)}|ERRO||Limite de credito excedido no SAP\n`);
    const pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(pd.status, 'ERRO_SAP');
    assert.equal(pd.erro_mensagem, 'Limite de credito excedido no SAP');
    assert.match(pd.erro_detalhe, /ret_erro_1\.txt: CRM\d+\|ERRO\|\|Limite/);
    assert.equal(pd.pode_editar, true);
    // corrige (menos itens) e reenvia: nova tentativa, novo arquivo, mesma referência
    const ed = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: pedidoValido(ids, { numero_interno: p.numero_interno, itens: [{ produto_id: ids.p3, quantidade: 1 }] }) });
    assert.equal(ed.status, 200, JSON.stringify(ed.data));
    assert.equal(ed.data.pedido.status, 'PENDENTE_TXT');
    const env2 = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(env2.status, 200);
    assert.equal(env2.data.fileName, `PED_${ref(p.id)}_T2.txt`);
    await retorno('ret_ok_2.txt', `${ref(p.id)}|OK|4500099002|ok\n`);
    const fim = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(fim.status, 'IMPORTADO');
    assert.deepEqual(fim.envios.map((e) => e.status), ['CONFIRMADO', 'REJEITADO']);
    assert.ok(['ENVIADO', 'REJEITADO_SAP', 'CONFIRMADO_SAP'].every((ev) => fim.eventos.some((e) => e.evento === ev)));
  });

  test('retorno de rejeição antigo lido de novo após o reenvio não rejeita a nova tentativa sozinho', async () => {
    const p = await novoPedido();
    await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    const linhaErro = `${ref(p.id)}|ERRO||Cliente sem limite\n`;
    await retorno('ret_velho_1.txt', linhaErro);
    await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: pedidoValido(ids, { numero_interno: p.numero_interno }) });
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 200);
    const r = await retorno('ret_velho_2.txt', linhaErro);
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'CONFLITO');
    let pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(pd.status, 'TXT_GERADO');
    assert.equal(pd.envios[0].status, 'ENVIADO');
    // admin conferiu no SAP que é resposta nova: aplica
    const painel = (await api.api('GET', '/api/sap/integracao?pendencias=1', { token: tok.adm })).data;
    const id = painel.retornos.find((x) => x.arquivo === 'ret_velho_2.txt').id;
    assert.equal((await post(`/api/sap/retornos/${id}/conferir`, 'rep_a', { aplicar: true })).status, 403);
    assert.equal((await post(`/api/sap/retornos/${id}/conferir`, 'adm', { aplicar: true, observacao: 'SAP rejeitou de novo' })).status, 200);
    pd = (await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido;
    assert.equal(pd.status, 'ERRO_SAP');
    assert.deepEqual(pd.envios.map((e) => e.status), ['REJEITADO', 'REJEITADO']);
    assert.equal((await post(`/api/sap/retornos/${id}/conferir`, 'adm', { aplicar: true })).status, 409);
  });

  test('retorno no formato antigo (número do pedido) ainda é aceito', async () => {
    const p = await novoPedido({ numero_interno: 'LEG123' });
    await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    await retorno('LEG123_ok.txt', 'LEG123|OK|4500012341|Pedido importado com sucesso\r\n');
    assert.equal((await get(`/api/pedidos/${p.id}`, 'rep_a')).data.pedido.status, 'IMPORTADO');
  });
});

describe('Critério 7 — reprocessamento e falha de comunicação', () => {
  test('o mesmo retorno lido de novo não duplica efeitos', async () => {
    const p = await novoPedido();
    await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    const linha = `${ref(p.id)}|OK|4500077001|ok\n`;
    await retorno('dup_a.txt', linha);
    const eventosAntes = (await sql('SELECT COUNT(*) n FROM pedido_eventos WHERE pedido_id = ?', [p.id]))[0].n;
    const logsAntes = (await sql('SELECT COUNT(*) n FROM integracao_logs WHERE pedido_id = ?', [p.id]))[0].n;
    const r = await retorno('dup_b.txt', linha);
    assert.equal(r.data.arquivos[0].linhas[0].situacao, 'JA_APLICADO');
    assert.equal((await sql('SELECT COUNT(*) n FROM pedido_eventos WHERE pedido_id = ?', [p.id]))[0].n, eventosAntes);
    assert.equal((await sql('SELECT COUNT(*) n FROM integracao_logs WHERE pedido_id = ?', [p.id]))[0].n, logsAntes);
    // número SAP diferente depois de confirmado vira conflito visível, sem alterar o pedido
    const c = await retorno('dup_c.txt', `${ref(p.id)}|OK|4500077999|ok\n`);
    assert.equal(c.data.arquivos[0].linhas[0].situacao, 'CONFLITO');
    assert.equal((await sql('SELECT numero_sap FROM pedidos WHERE id = ?', [p.id]))[0].numero_sap, '4500077001');
  });

  test('retornos inválidos ou sem pedido ficam visíveis para conferência', async () => {
    const r = await retorno('estranho.txt', 'CRM999999999|OK|1|x\nlinha sem separador\nX|TALVEZ|1|\n');
    assert.deepEqual(r.data.arquivos[0].linhas.map((l) => l.situacao), ['SEM_PEDIDO', 'INVALIDO', 'INVALIDO']);
    const painel = (await api.api('GET', '/api/sap/integracao?pendencias=1', { token: tok.adm })).data;
    assert.ok(painel.retornos.filter((x) => x.arquivo === 'estranho.txt').length === 3);
    assert.equal((await api.api('GET', '/api/sap/integracao', { token: tok.rep_a })).status, 403);
    const id = painel.retornos.find((x) => x.arquivo === 'estranho.txt').id;
    assert.equal((await post(`/api/sap/retornos/${id}/conferir`, 'adm', { observacao: 'Arquivo de teste do SAP' })).status, 200);
    const depois = (await api.api('GET', '/api/sap/integracao?pendencias=1', { token: tok.adm })).data;
    assert.equal(depois.pendencias_retorno, painel.pendencias_retorno - 1);
  });

  test('falha ao gravar na pasta: nada é enviado, fica registrada e o pedido continua aguardando envio', async () => {
    const p = await novoPedido();
    const sapDirOk = process.env.SAP_DIR;
    const arquivoNoLugarDaPasta = join(api.sapDir, 'nao_e_pasta');
    await writeFile(arquivoNoLugarDaPasta, 'x');
    process.env.SAP_DIR = arquivoNoLugarDaPasta; // outbound não pode ser criada → falha de gravação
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
               VALUES (?, ?, 1, 1, ?, 'x', REPEAT('0', 64), 'PREPARANDO', ?)`, [p.id, ref(p.id), `PED_${ref(p.id)}.txt`, ids.repA]);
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
    assert.equal(r2.data.fileName, `PED_${ref(p.id)}_T2.txt`);
    assert.deepEqual(r2.data.pedido.envios.map((e) => e.status), ['ENVIADO', 'NAO_RECEBIDO']);
  });

  test('envio interrompido com o arquivo já na pasta: reconcilia sem gerar outro arquivo', async () => {
    const p = await novoPedido();
    const nome = `PED_${ref(p.id)}.txt`;
    await sql(`INSERT INTO pedido_envios (pedido_id, referencia, tentativa, versao, arquivo, conteudo, hash_sha256, status, usuario_id)
               VALUES (?, ?, 1, 1, ?, 'x', REPEAT('0', 64), 'PREPARANDO', ?)`, [p.id, ref(p.id), nome, ids.repA]);
    await writeFile(join(api.sapDir, 'outbound', nome), 'conteudo anterior');
    const r = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(r.status, 409);
    assert.equal(r.data.codigo, 'JA_ENVIADO');
    const [row] = await sql('SELECT status FROM pedidos WHERE id = ?', [p.id]);
    assert.equal(row.status, 'TXT_GERADO');
    assert.equal(await readFile(join(api.sapDir, 'outbound', nome), 'utf8'), 'conteudo anterior');
    assert.equal((await sql('SELECT COUNT(*) n FROM pedido_envios WHERE pedido_id = ?', [p.id]))[0].n, 1);
  });
});

describe('Critério 8 — PDF e anexos com permissão de carteira', () => {
  test('PDF do pedido a partir dos dados gravados; outra carteira não baixa', async () => {
    const p = await novoPedido({ observacao: 'Entrega na doca 2' });
    await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    await retorno('pdf_ok.txt', `${ref(p.id)}|OK|4500055501|ok\n`);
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
