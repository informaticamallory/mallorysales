// Fase 2 — orçamentos, regras comerciais, aprovação do gerente e repetição de pedido
// (critérios 1, 2, 3 e 4). Cenário: dois representantes com carteiras diferentes (rep_a, rep_b),
// um gerente com equipe (ger → rep_a), um segundo gerente sem equipe e o admin.
import { after, before, describe, test } from 'node:test';
// Etapa 1: a carga de cadastros do SAP fica suspensa por padrão; estes testes cobrem o mecanismo existente.
process.env.SAP_CADASTROS = 'ativo';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, SENHA_TESTE, semearCenario, subirApi } from './helpers.js';
import { agoraOperacao, hojeOperacao } from '../src/utils/datas.js';

const banco = nomeBancoTeste('f2ped');
let api;
let ids;
let tok = {};

async function sql(query, params) {
  const conn = await conexaoBanco(banco);
  const [rows] = await conn.query(query, params);
  await conn.end();
  return rows;
}
const horasAtras = (h) => agoraOperacao(new Date(Date.now() - h * 3600e3));
const diasAtras = (d) => hojeOperacao(new Date(Date.now() - d * 86400e3));

// Dados do SAP "frescos": estoque alto, crédito alto, sem títulos.
async function dadosSapOk() {
  await sql('UPDATE produtos SET estoque_atual = 1000, estoque_atualizado_em = ?', [horasAtras(1)]);
  await sql('UPDATE clientes SET limite_credito = 10000000, credito_atualizado_em = ?, titulos_atualizado_em = ?, bloqueado = 0', [horasAtras(1), horasAtras(1)]);
  await sql('DELETE FROM titulos_abertos');
  await sql("UPDATE regras_comerciais SET efeito = 'APROVACAO'");
}

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco, { regrasPadrao: true });
  const { hashSenha } = await import('../src/auth/senha.js');
  const hash = await hashSenha(SENHA_TESTE);
  ids.ger = (await sql("INSERT INTO usuarios (login, senha_hash, nome, perfil) VALUES ('ger', ?, 'Gerente A', 'GERENTE')", [hash])).insertId;
  ids.ger2 = (await sql("INSERT INTO usuarios (login, senha_hash, nome, perfil) VALUES ('ger2', ?, 'Gerente Sem Equipe', 'GERENTE')", [hash])).insertId;
  await sql('UPDATE usuarios SET gerente_id = ? WHERE id = ?', [ids.ger, ids.repA]);
  api = await subirApi(banco);
  for (const login of ['rep_a', 'rep_b', 'ger', 'ger2', 'adm']) tok[login] = await api.login(login);
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

const post = (caminho, token, body) => api.api('POST', caminho, { token: tok[token], body });
const get = (caminho, token) => api.api('GET', caminho, { token: tok[token] });

describe('Equipe do gerente (cadastro pelo admin)', () => {
  test('admin vincula representante a gerente; só GERENTE ativo pode ser gerente', async () => {
    const naoGerente = await api.api('PATCH', `/api/users/${ids.repB}`, { token: tok.adm, body: { gerenteId: ids.repA } });
    assert.equal(naoGerente.status, 400);
    const proprio = await api.api('PATCH', `/api/users/${ids.ger}`, { token: tok.adm, body: { gerenteId: ids.ger } });
    assert.equal(proprio.status, 400);
    const rep = await api.api('PATCH', `/api/users/${ids.repA}`, { token: tok.rep_a, body: { gerenteId: ids.ger } });
    assert.equal(rep.status, 403);
    const lista = await get('/api/users', 'adm');
    assert.equal(lista.data.users.find((u) => u.id === ids.repA).gerenteId, ids.ger);
  });

  test('gerente vê a carteira da equipe e não a de fora; representante não vê a fila', async () => {
    const carteira = await get('/api/carteira', 'ger');
    const codigos = carteira.data.clientes.map((c) => c.codigo_sap);
    assert.ok(codigos.includes('CA1'));
    assert.ok(!codigos.includes('CB1'));
    assert.equal((await get(`/api/carteira/clientes/${ids.cliB1}`, 'ger')).status, 404);
    assert.equal((await get('/api/aprovacoes', 'rep_a')).status, 403);
    assert.equal((await get('/api/aprovacoes', 'ger2')).data.aprovacoes.length, 0);
  });
});

describe('Critério 1 — orçamento vira um único pedido', () => {
  test('cria, edita e consulta orçamento; aparece na ficha como aguardando retorno', async () => {
    await dadosSapOk();
    const corpo = pedidoValido(ids, { acao: 'orcamento', numero_interno: '', validade_orcamento: '2026-12-31' });
    const r = await post('/api/pedidos', 'rep_a', corpo);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.pedido.status, 'ORCAMENTO');
    assert.equal(r.data.pedido.pedido_orcamento, true);
    assert.equal(r.data.pedido.numero_interno, null);
    const ed = await api.api('PUT', `/api/pedidos/${r.data.pedido.id}`, {
      token: tok.rep_a, body: { ...corpo, itens: [{ produto_id: ids.p1, quantidade: 5 }] },
    });
    assert.equal(ed.status, 200, JSON.stringify(ed.data));
    assert.equal(ed.data.pedido.total, 500);
    assert.equal(ed.data.pedido.versao, 2);
    const ficha = await get(`/api/carteira/clientes/${ids.cliA1}`, 'rep_a');
    assert.ok(ficha.data.pedidos.some((p) => p.id === r.data.pedido.id && p.status === 'ORCAMENTO'));
    assert.equal((await get(`/api/pedidos/${r.data.pedido.id}`, 'rep_b')).status, 404);
  });

  test('conversão com cliques simultâneos e repetida gera um único pedido ligado ao orçamento', async () => {
    const orc = (await post('/api/pedidos', 'rep_a', pedidoValido(ids, { acao: 'orcamento' }))).data.pedido;
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(`/api/pedidos/${orc.id}/converter`, 'rep_a')));
    assert.deepEqual(rs.map((x) => x.status).filter((s) => ![200, 201].includes(s)), []);
    assert.equal(rs.filter((x) => x.status === 201).length, 1);
    const novos = new Set(rs.map((x) => x.data.pedido.id));
    assert.equal(novos.size, 1);
    const pedidoId = [...novos][0];
    const de_novo = await post(`/api/pedidos/${orc.id}/converter`, 'rep_a');
    assert.equal(de_novo.status, 200);
    assert.equal(de_novo.data.pedido.id, pedidoId);
    const [o] = await sql('SELECT status, pedido_convertido_id FROM pedidos WHERE id = ?', [orc.id]);
    assert.deepEqual([o.status, o.pedido_convertido_id], ['ORCAMENTO_CONVERTIDO', pedidoId]);
    const [p] = await sql('SELECT status, orcamento_origem_id, pedido_orcamento FROM pedidos WHERE id = ?', [pedidoId]);
    assert.deepEqual([p.status, p.orcamento_origem_id, p.pedido_orcamento], ['RASCUNHO', orc.id, 0]);
    assert.equal((await sql('SELECT COUNT(*) n FROM pedidos WHERE orcamento_origem_id = ?', [orc.id]))[0].n, 1);
    // o rascunho confirmado vira pedido aguardando envio
    const conf = await api.api('PUT', `/api/pedidos/${pedidoId}`, {
      token: tok.rep_a, body: pedidoValido(ids, { acao: 'confirmar', itens: rs[0].data.pedido.itens.map((i) => ({ produto_id: i.produto_id, quantidade: i.quantidade, preco_unitario: i.preco_unitario })) }),
    });
    assert.equal(conf.status, 200, JSON.stringify(conf.data));
    assert.equal(conf.data.pedido.status, 'PENDENTE_TXT');
  });

  test('cancelar o rascunho reabre o orçamento; orçamento perdido exige motivo', async () => {
    const orc = (await post('/api/pedidos', 'rep_a', pedidoValido(ids, { acao: 'orcamento' }))).data.pedido;
    const conv = (await post(`/api/pedidos/${orc.id}/converter`, 'rep_a')).data.pedido;
    assert.equal((await post(`/api/pedidos/${conv.id}/cancelar`, 'rep_a', { motivo: 'Cliente desistiu do prazo' })).status, 200);
    assert.equal((await sql('SELECT status FROM pedidos WHERE id = ?', [orc.id]))[0].status, 'ORCAMENTO');
    assert.equal((await post(`/api/pedidos/${orc.id}/cancelar`, 'rep_a', { motivo: '' })).status, 400);
    const perdido = await post(`/api/pedidos/${orc.id}/cancelar`, 'rep_a', { motivo: 'Preço do concorrente' });
    assert.equal(perdido.data.pedido.status, 'ORCAMENTO_PERDIDO');
    assert.equal((await post(`/api/pedidos/${orc.id}/converter`, 'rep_a')).status, 409);
  });
});

describe('Critério 2 — repetir último pedido com mudanças de preço e disponibilidade', () => {
  test('cria rascunho novo com as diferenças; o pedido antigo mantém os valores', async () => {
    await dadosSapOk();
    const antigo = (await post('/api/pedidos', 'rep_a', pedidoValido(ids, { cliente_id: ids.cliA2 }))).data.pedido;
    assert.equal(antigo.status, 'PENDENTE_TXT');
    const itensAntes = await sql('SELECT produto_id, preco_tabela, preco_unitario, valor_total FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [antigo.id]);
    // muda preço do P002 e tira o P003 da tabela
    await sql('UPDATE tabela_preco_itens SET preco_base = 55 WHERE produto_id = ?', [ids.p2]);
    await sql('UPDATE tabela_preco_itens SET ativo = 0 WHERE produto_id = ?', [ids.p3]);
    try {
      const ficha = await get(`/api/carteira/clientes/${ids.cliA2}`, 'rep_a');
      assert.equal(ficha.data.ultimo_pedido_repetivel.id, antigo.id);
      const chave = randomUUID();
      const r = await post(`/api/clientes/${ids.cliA2}/repetir-ultimo-pedido`, 'rep_a', { chave_idempotencia: chave });
      assert.equal(r.status, 201, JSON.stringify(r.data));
      const novo = r.data.pedido;
      assert.notEqual(novo.id, antigo.id);
      assert.equal(novo.status, 'RASCUNHO');
      assert.equal(novo.repete_pedido_id, antigo.id);
      assert.deepEqual(novo.itens.map((i) => i.codigo), ['P001', 'P002']);
      assert.equal(novo.itens[1].preco_tabela, 55);
      const rev = novo.revalidacao;
      assert.ok(rev.alteracoes.some((a) => a.tipo === 'PRECO' && a.anterior === 50 && a.atual === 55));
      assert.deepEqual(rev.removidos.map((x) => x.codigo), ['P003']);
      // repetição com a mesma chave não cria outro pedido
      const again = await post(`/api/clientes/${ids.cliA2}/repetir-ultimo-pedido`, 'rep_a', { chave_idempotencia: chave });
      assert.equal(again.status, 200);
      assert.equal(again.data.pedido.id, novo.id);
      // pedido antigo intacto
      const itensDepois = await sql('SELECT produto_id, preco_tabela, preco_unitario, valor_total FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [antigo.id]);
      assert.deepEqual(itensDepois, itensAntes);
      const [a] = await sql('SELECT status, valor_total FROM pedidos WHERE id = ?', [antigo.id]);
      assert.deepEqual([a.status, Number(a.valor_total)], ['PENDENTE_TXT', antigo.total]);
      // outra carteira não repete
      assert.equal((await post(`/api/clientes/${ids.cliA2}/repetir-ultimo-pedido`, 'rep_b', {})).status, 404);
    } finally {
      await sql('UPDATE tabela_preco_itens SET preco_base = 50 WHERE produto_id = ?', [ids.p2]);
      await sql('UPDATE tabela_preco_itens SET ativo = 1 WHERE produto_id = ?', [ids.p3]);
    }
  });
});

describe('Repetir pedido com validade e desconto com vigência (migração 018)', () => {
  const repetir = (id) => post(`/api/pedidos/${id}/repetir`, 'rep_a', { chave_idempotencia: randomUUID() });
  const idade = (id, dias) => sql('UPDATE pedidos SET created_at = ?, criado_em = ? WHERE id = ?', [`${diasAtras(dias)} 10:00:00`, `${diasAtras(dias)} 10:00:00`, id]);
  const foraVigencia = (p) => p.regras_resultado.ocorrencias.filter((o) => o.regra === 'DESCONTO_FORA_VIGENCIA');
  const vigenciaP1 = (inicio, fim) => sql('UPDATE tabela_preco_itens SET desconto_inicio = ?, desconto_fim = ? WHERE produto_id = ?', [inicio, fim, ids.p1]);

  test('preço da tabela atual com o mesmo % de desconto; desconto vigente não pede aprovação', async () => {
    await dadosSapOk();
    const origem = (await post('/api/pedidos', 'rep_a', pedidoValido(ids, { cliente_id: ids.cliA2, observacao: 'Pedido de compra 77', observacao_interna: 'Ligar antes',
      itens: [{ produto_id: ids.p1, quantidade: 2, preco_unitario: 95 }] }))).data.pedido;
    assert.equal(origem.observacao_interna, 'Ligar antes');
    await idade(origem.id, 20);
    await sql('UPDATE tabela_preco_itens SET preco_base = 110 WHERE produto_id = ?', [ids.p1]);
    try {
      const r = await repetir(origem.id);
      assert.equal(r.status, 201, JSON.stringify(r.data));
      assert.equal(r.data.pedido.itens[0].preco_unitario, 104.5); // 110 − 5%
      assert.deepEqual([r.data.pedido.observacao, r.data.pedido.observacao_interna], ['Pedido de compra 77', 'Ligar antes']);
      assert.deepEqual(foraVigencia(r.data.pedido), []); // P1 sem datas: o desconto de 10% vale sempre
    } finally {
      await sql('UPDATE tabela_preco_itens SET preco_base = 100 WHERE produto_id = ?', [ids.p1]);
    }
  });

  test('desconto fora da vigência pede aprovação do gerente em qualquer pedido; sem desconto, não', async () => {
    await dadosSapOk();
    await vigenciaP1(diasAtras(40), diasAtras(10)); // venceu há 10 dias
    try {
      const opcoes = (await get(`/api/comercial/opcoes-pedido?cliente_id=${ids.cliA2}`, 'rep_a')).data;
      const p1 = opcoes.produtos.find((p) => p.id === ids.p1);
      assert.deepEqual([p1.desconto_vigente, p1.desconto_max_pct, p1.preco_minimo], [false, 0, 100]);
      const corpo = pedidoValido(ids, { cliente_id: ids.cliA2, itens: [{ produto_id: ids.p1, quantidade: 1, preco_unitario: 95 }] });
      const recusado = await post('/api/pedidos', 'rep_a', corpo);
      assert.equal(recusado.status, 409);
      assert.equal(recusado.data.codigo, 'REQUER_APROVACAO');
      const oc = recusado.data.regras.filter((o) => o.regra === 'DESCONTO_FORA_VIGENCIA');
      assert.equal(oc.length, 1);
      assert.match(oc[0].mensagem, /desconto de 5% e não há desconto vigente.*venceu em/);
      assert.ok(!recusado.data.regras.some((o) => o.regra === 'DESCONTO_ACIMA_MAXIMO'), 'não repete o mesmo item como aviso');
      const semDesconto = await post('/api/pedidos/avaliar', 'rep_a', { ...corpo, itens: [{ produto_id: ids.p1, quantidade: 1, preco_unitario: 100 }] });
      assert.ok(!semDesconto.data.avaliacao.ocorrencias.some((o) => o.regra === 'DESCONTO_FORA_VIGENCIA'));
      const pedido = await post('/api/pedidos', 'rep_a', { ...corpo, solicitar_aprovacao: true, justificativa: 'Condição negociada' });
      assert.equal(pedido.status, 201, JSON.stringify(pedido.data));
      assert.equal(pedido.data.pedido.status, 'AGUARDANDO_APROVACAO');
      assert.ok((await get('/api/aprovacoes', 'ger')).data.aprovacoes.some((a) => a.id === pedido.data.pedido.id));
      // repetir um pedido com desconto quando o desconto não está mais vigente: avisa na revisão e pede aprovação
      await vigenciaP1(null, null);
      const origem = (await post('/api/pedidos', 'rep_a', { ...corpo, numero_interno: `R${Date.now() % 1e9}` })).data.pedido;
      await vigenciaP1(diasAtras(40), diasAtras(10));
      const rep = await repetir(origem.id);
      assert.equal(rep.status, 201, JSON.stringify(rep.data));
      assert.equal(foraVigencia(rep.data.pedido).length, 1);
      assert.ok(rep.data.pedido.revalidacao.alteracoes.some((a) => a.tipo === 'DESCONTO_FORA_VIGENCIA'));
      // depois da validade do repetir (60 dias) não repete
      await idade(origem.id, 61);
      const vencido = await repetir(origem.id);
      assert.equal(vencido.status, 409);
      assert.match(vencido.data.message, /até 60 dias/);
    } finally {
      await vigenciaP1(null, null);
    }
  });
});

describe('Critério 3 — regras comerciais', () => {
  const avaliar = async (extra) => (await post('/api/pedidos/avaliar', 'rep_a', pedidoValido(ids, extra))).data;
  const regrasDe = (av) => av.avaliacao.ocorrencias.map((o) => `${o.regra}:${o.efeito}`);

  test('tabela correta e desconto dentro da alçada: pedido apto', async () => {
    await dadosSapOk();
    const av = await avaliar({});
    assert.equal(av.avaliacao.situacao, 'APTO', JSON.stringify(av));
    const r = await post('/api/pedidos', 'rep_a', pedidoValido(ids));
    assert.equal(r.data.pedido.status, 'PENDENTE_TXT');
    assert.equal(r.data.pedido.tabela_preco, 'Tabela Teste');
  });

  test('desconto fora da alçada, estoque insuficiente, crédito e títulos vencidos pedem aprovação', async () => {
    await dadosSapOk();
    assert.deepEqual(regrasDe(await avaliar({ itens: [{ produto_id: ids.p1, quantidade: 1, preco_unitario: 85 }] })), ['DESCONTO_ACIMA_MAXIMO:APROVACAO']);
    assert.deepEqual(regrasDe(await avaliar({ itens: [{ produto_id: ids.p1, quantidade: 1001 }] })), ['ESTOQUE_INSUFICIENTE:APROVACAO']);
    await sql('UPDATE clientes SET limite_credito = 300 WHERE id = ?', [ids.cliA1]);
    assert.deepEqual(regrasDe(await avaliar({})), ['CREDITO_EXCEDIDO:APROVACAO']); // total 380 > 300
    await sql('UPDATE clientes SET limite_credito = 10000000 WHERE id = ?', [ids.cliA1]);
    await sql("INSERT INTO titulos_abertos (cliente_id, documento, parcela, vencimento, valor, saldo) VALUES (?, 'NF1', '1', ?, 500, 500)", [ids.cliA1, diasAtras(10)]);
    const av = await avaliar({});
    assert.deepEqual(regrasDe(av), ['TITULOS_VENCIDOS:APROVACAO']);
    assert.match(av.avaliacao.ocorrencias[0].mensagem, /1 título\(s\) vencido\(s\), saldo 500,00/);
    const semSolicitar = await post('/api/pedidos', 'rep_a', pedidoValido(ids));
    assert.equal(semSolicitar.status, 409);
    assert.equal(semSolicitar.data.codigo, 'REQUER_APROVACAO');
  });

  test('representante que altera o limite de crédito no cadastro não escapa da regra de crédito', async () => {
    await dadosSapOk();
    await sql('UPDATE clientes SET limite_credito = 300 WHERE id = ?', [ids.cliA1]);
    assert.deepEqual(regrasDe(await avaliar({})), ['CREDITO_EXCEDIDO:APROVACAO']);
    const r = await api.api('PATCH', `/api/clientes/${ids.cliA1}`, { token: tok.rep_a, body: { limite_credito: 99999999 } });
    assert.equal(r.status, 200); // "sugestão de limite" do cadastro continua gravando...
    assert.deepEqual(regrasDe(await avaliar({})), ['CREDITO_INDISPONIVEL:APROVACAO']); // ...mas deixa de valer como dado do SAP
    // reenviar o mesmo valor não muda nada; só uma nova carga do SAP volta a validar o crédito
    await dadosSapOk();
    await api.api('PATCH', `/api/clientes/${ids.cliA1}`, { token: tok.rep_a, body: { limite_credito: '10000000.00', telefone: '1133334444' } });
    assert.equal((await avaliar({})).avaliacao.situacao, 'APTO');
  });

  test('dado ausente ou velho não é tratado como disponível', async () => {
    await dadosSapOk();
    await sql('UPDATE produtos SET estoque_atualizado_em = ? WHERE id = ?', [horasAtras(30), ids.p1]);
    await sql('UPDATE clientes SET credito_atualizado_em = NULL WHERE id = ?', [ids.cliA1]);
    const regras = regrasDe(await avaliar({}));
    assert.ok(regras.includes('ESTOQUE_INDISPONIVEL:APROVACAO'), regras.join());
    assert.ok(regras.includes('CREDITO_INDISPONIVEL:APROVACAO'), regras.join());
  });

  test('efeito configurável pelo admin: BLOQUEIO impede, AVISO deixa passar', async () => {
    await dadosSapOk();
    assert.equal((await api.api('PATCH', '/api/regras-comerciais/ESTOQUE_INSUFICIENTE', { token: tok.rep_a, body: { efeito: 'AVISO' } })).status, 403);
    await api.api('PATCH', '/api/regras-comerciais/ESTOQUE_INSUFICIENTE', { token: tok.adm, body: { efeito: 'BLOQUEIO' } });
    const bloq = await post('/api/pedidos', 'rep_a', pedidoValido(ids, { itens: [{ produto_id: ids.p1, quantidade: 1001 }], solicitar_aprovacao: true }));
    assert.equal(bloq.status, 400);
    assert.equal(bloq.data.codigo, 'BLOQUEADO');
    await api.api('PATCH', '/api/regras-comerciais/ESTOQUE_INSUFICIENTE', { token: tok.adm, body: { efeito: 'AVISO' } });
    const aviso = await post('/api/pedidos', 'rep_a', pedidoValido(ids, { itens: [{ produto_id: ids.p1, quantidade: 1001 }] }));
    assert.equal(aviso.status, 201);
    assert.equal(aviso.data.pedido.status, 'PENDENTE_TXT');
    assert.deepEqual(aviso.data.pedido.regras_resultado.ocorrencias.map((o) => o.efeito), ['AVISO']);
    const regras = (await get('/api/regras-comerciais', 'rep_a')).data;
    assert.equal(regras.podeEditar, false);
    assert.equal(regras.regras.find((r) => r.codigo === 'ESTOQUE_INSUFICIENTE').efeito, 'AVISO');
  });

  test('cargas ESTOQUE e TITULOS alimentam as regras com data de atualização', async () => {
    await dadosSapOk();
    await sql('UPDATE produtos SET estoque_atualizado_em = NULL');
    await sql('UPDATE clientes SET titulos_atualizado_em = NULL');
    const b64 = (s) => Buffer.from(s).toString('base64');
    const est = await api.api('POST', '/api/sap/cadastros/enviar', { token: tok.adm, body: { fileName: 'ESTOQUE_1.csv', contentBase64: b64('produto;quantidade\nP001;1\nP002;100\nP003;100\nPXX;1\n') } });
    assert.equal(est.data.carga.status, 'PARCIAL', JSON.stringify(est.data.carga));
    const regras = regrasDe(await avaliar({}));
    assert.ok(regras.includes('ESTOQUE_INSUFICIENTE:APROVACAO'), regras.join()); // P001: pede 2, estoque 1
    assert.ok(!regras.includes('ESTOQUE_INDISPONIVEL:APROVACAO'), regras.join());
    // títulos: arquivo com linha inválida não aplica nada
    const ruim = await api.api('POST', '/api/sap/cadastros/enviar', { token: tok.adm, body: { fileName: 'TITULOS_1.csv', contentBase64: b64(`cliente;documento;parcela;vencimento;saldo\nCA1;NF9;1;${diasAtras(5)};100\nCA1;NF10;1;data-ruim;50\n`) } });
    assert.equal(ruim.data.carga.status, 'FALHA');
    assert.equal((await sql('SELECT COUNT(*) n FROM titulos_abertos'))[0].n, 0);
    assert.equal((await sql('SELECT titulos_atualizado_em t FROM clientes WHERE id = ?', [ids.cliA1]))[0].t, null);
    const bom = await api.api('POST', '/api/sap/cadastros/enviar', { token: tok.adm, body: { fileName: 'TITULOS_2.csv', contentBase64: b64(`cliente;documento;parcela;vencimento;saldo\nCA1;NF9;1;${diasAtras(5)};100\n`) } });
    assert.equal(bom.data.carga.status, 'SUCESSO', JSON.stringify(bom.data.carga));
    const ficha = (await get(`/api/carteira/clientes/${ids.cliA1}`, 'rep_a')).data;
    assert.equal(ficha.financeiro.titulos_vencidos, 1);
    assert.ok(ficha.financeiro.titulos_atualizado_em);
    // cliente fora do arquivo de títulos = sem títulos, com data atualizada
    assert.ok((await sql('SELECT titulos_atualizado_em t FROM clientes WHERE id = ?', [ids.cliA2]))[0].t);
  });
});

describe('Critério 4 — aprovação pelo gerente da equipe', () => {
  const comDesconto = (extra = {}) => pedidoValido(ids, { itens: [{ produto_id: ids.p1, quantidade: 2, preco_unitario: 85 }], ...extra });

  test('solicitar, ver na fila da equipe e aprovar; histórico completo', async () => {
    await dadosSapOk();
    const r = await post('/api/pedidos', 'rep_a', comDesconto({ solicitar_aprovacao: true, justificativa: 'Cliente estratégico' }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    const p = r.data.pedido;
    assert.equal(p.status, 'AGUARDANDO_APROVACAO');
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 409);
    // representante não aprova; gerente sem equipe não vê; gerente da equipe vê
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'rep_a', { versao: p.versao })).status, 403);
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'ger2', { versao: p.versao })).status, 404);
    const fila = (await get('/api/aprovacoes', 'ger')).data.aprovacoes;
    const item = fila.find((a) => a.id === p.id);
    assert.ok(item);
    assert.equal(item.pode_decidir, true);
    assert.equal(item.regras[0].regra, 'DESCONTO_ACIMA_MAXIMO');
    assert.equal(item.justificativa, 'Cliente estratégico');
    // versão desatualizada é recusada
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: p.versao - 1 })).status, 409);
    const ap = await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: p.versao, motivo: 'Ok pela margem' });
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    assert.equal(ap.data.pedido.status, 'PENDENTE_TXT');
    const aprov = ap.data.pedido.aprovacoes[0];
    assert.deepEqual([aprov.status, aprov.decidido_por_nome, aprov.motivo, aprov.versao], ['APROVADO', 'Gerente A', 'Ok pela margem', p.versao]);
    assert.ok(aprov.decidido_em);
    assert.ok(ap.data.pedido.eventos.some((e) => e.evento === 'APROVADO' && e.usuario_nome === 'Gerente A'));
    // aprovado → pode enviar
    const env = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(env.status, 200, JSON.stringify(env.data));
  });

  test('gerente não vê nem aprova pedido de fora da equipe; admin aprova qualquer um', async () => {
    await dadosSapOk();
    const pb = (await post('/api/pedidos', 'rep_b', comDesconto({ cliente_id: ids.cliB1, solicitar_aprovacao: true }))).data.pedido;
    assert.equal(pb.status, 'AGUARDANDO_APROVACAO');
    assert.ok(!(await get('/api/aprovacoes', 'ger')).data.aprovacoes.some((a) => a.id === pb.id));
    assert.equal((await post(`/api/pedidos/${pb.id}/aprovar`, 'ger', { versao: pb.versao })).status, 404);
    assert.ok((await get('/api/aprovacoes', 'adm')).data.aprovacoes.some((a) => a.id === pb.id));
    assert.equal((await post(`/api/pedidos/${pb.id}/aprovar`, 'adm', { versao: pb.versao })).data.pedido.status, 'PENDENTE_TXT');
  });

  test('reprovação exige motivo; representante corrige e o pedido segue sem aprovação', async () => {
    await dadosSapOk();
    const p = (await post('/api/pedidos', 'rep_a', comDesconto({ solicitar_aprovacao: true }))).data.pedido;
    assert.equal((await post(`/api/pedidos/${p.id}/reprovar`, 'ger', { versao: p.versao })).status, 400);
    const rp = await post(`/api/pedidos/${p.id}/reprovar`, 'ger', { versao: p.versao, motivo: 'Desconto alto demais' });
    assert.equal(rp.data.pedido.status, 'REPROVADO');
    assert.equal(rp.data.pedido.aprovacoes[0].motivo, 'Desconto alto demais');
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 409);
    const corr = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: pedidoValido(ids, { numero_interno: p.numero_interno, itens: [{ produto_id: ids.p1, quantidade: 2, preco_unitario: 92 }] }) });
    assert.equal(corr.status, 200, JSON.stringify(corr.data));
    assert.equal(corr.data.pedido.status, 'PENDENTE_TXT');
  });

  test('alteração relevante depois da aprovação exige nova aprovação; irrelevante mantém', async () => {
    await dadosSapOk();
    const p = (await post('/api/pedidos', 'rep_a', comDesconto({ solicitar_aprovacao: true }))).data.pedido;
    await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: p.versao });
    // só observação: aprovação continua valendo
    const obs = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: comDesconto({ numero_interno: p.numero_interno, observacao: 'Entregar à tarde' }) });
    assert.equal(obs.status, 200, JSON.stringify(obs.data));
    assert.equal(obs.data.pedido.status, 'PENDENTE_TXT');
    // quantidade mudou: precisa de nova aprovação
    const qtd = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: comDesconto({ numero_interno: p.numero_interno, itens: [{ produto_id: ids.p1, quantidade: 3, preco_unitario: 85 }] }) });
    assert.equal(qtd.status, 409);
    const sol = await api.api('PUT', `/api/pedidos/${p.id}`, { token: tok.rep_a, body: comDesconto({ numero_interno: p.numero_interno, solicitar_aprovacao: true, itens: [{ produto_id: ids.p1, quantidade: 3, preco_unitario: 85 }] }) });
    assert.equal(sol.data.pedido.status, 'AGUARDANDO_APROVACAO');
    const aprovs = sol.data.pedido.aprovacoes;
    assert.deepEqual(aprovs.map((a) => a.status), ['PENDENTE', 'APROVADO']);
    // gerente aprova a versão nova
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: p.versao })).status, 409);
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: sol.data.pedido.versao })).status, 200);
  });

  test('dado do SAP que muda depois da aprovação é reavaliado no envio', async () => {
    await dadosSapOk();
    const p = (await post('/api/pedidos', 'rep_a', comDesconto({ solicitar_aprovacao: true }))).data.pedido;
    await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: p.versao });
    await sql('UPDATE produtos SET estoque_atual = 1 WHERE id = ?', [ids.p1]);
    const env = await post(`/api/pedidos/${p.id}/enviar`, 'rep_a');
    assert.equal(env.status, 409);
    assert.equal(env.data.codigo, 'REQUER_APROVACAO');
    assert.match(env.data.message, /Quantidade acima do estoque/);
    const sol = await post(`/api/pedidos/${p.id}/solicitar-aprovacao`, 'rep_a', { justificativa: 'Estoque chega amanhã' });
    assert.equal(sol.data.pedido.status, 'AGUARDANDO_APROVACAO');
    const v = sol.data.pedido.versao;
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: v })).status, 200);
    assert.equal((await post(`/api/pedidos/${p.id}/enviar`, 'rep_a')).status, 200);
  });

  test('gerente não aprova o que ele mesmo solicitou nem pedido da própria carteira', async () => {
    await dadosSapOk();
    const p = (await post('/api/pedidos', 'ger', comDesconto({ solicitar_aprovacao: true }))).data.pedido;
    assert.equal(p.status, 'AGUARDANDO_APROVACAO');
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'ger', { versao: p.versao })).status, 403);
    assert.equal((await post(`/api/pedidos/${p.id}/aprovar`, 'adm', { versao: p.versao })).status, 200);
  });
});
