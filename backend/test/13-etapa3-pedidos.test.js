// Etapa 3 — operação de pedidos: entrada (Comercial e Representante), Carteira de Pedidos com filtros,
// regras como aviso (sem aprovação), transação/idempotência e envio do documento por e-mail com PDF.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';
import { iniciarSmtpTeste } from '../scripts/smtp-teste.js';
import { hojeOperacao } from '../src/utils/datas.js';

const banco = nomeBancoTeste('etapa3');
let api;
let ids;
let db;
let smtp;
const tok = {};
let comercialId;
let grupoA;
let antigo; // pedido gravado antes da Etapa 3, com valores próprios

const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];
const contar = async (q, p) => Number((await sql(q, p))[0].n);
// Download binário (PDF): o helper api() espera JSON.
const baixar = async (caminho, quem) => {
  const r = await fetch(`${api.url}${caminho}`, { headers: { Authorization: `Bearer ${tok[quem]}` } });
  return { status: r.status, corpo: Buffer.from(await r.arrayBuffer()) };
};
const chave = () => `t${Math.random().toString(36).slice(2)}${Date.now()}`;
const addDias = (n) => {
  const d = new Date(`${hojeOperacao()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};

before(async () => {
  smtp = await iniciarSmtpTeste();
  Object.assign(process.env, {
    SMTP_HOST: '127.0.0.1', SMTP_PORTA: String(smtp.porta), SMTP_STARTTLS: 'nunca', SMTP_REMETENTE: 'crm@homolog.test',
    NOTIFICACAO_ATRASO_SEG: '0', APP_URL: 'http://crm-homolog.test',
  });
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
  await sql("UPDATE usuarios SET email = 'rep.a@homolog.test' WHERE id = ?", [ids.repA]);
  await sql("UPDATE clientes SET nome_fantasia = 'Polo Fortaleza', cidade = 'Fortaleza', uf = 'CE', email = 'compras.a1@homolog.test', email_financeiro = 'fin.a1@homolog.test' WHERE id = ?", [ids.cliA1]);
  await sql("UPDATE clientes SET nome_fantasia = 'Polo Sobral', cidade = 'Sobral', uf = 'CE' WHERE id = ?", [ids.cliA2]);
  await sql("UPDATE clientes SET nome_fantasia = 'Polo Juazeiro', email = 'compras.b1@homolog.test' WHERE id = ?", [ids.cliB1]);
  const [g] = await db.query("INSERT INTO grupos_clientes (nome) VALUES ('Grupo Etapa 3')");
  grupoA = g.insertId;
  await sql('UPDATE clientes SET grupo_id = ? WHERE id = ?', [grupoA, ids.cliA1]);
  // Pedido "antigo" (anterior à Etapa 3), com valores que não batem com a tabela atual.
  const [r] = await db.query(
    `INSERT INTO pedidos (numero_interno, cliente_id, vendedor_id, tabela_preco_id, status, pedido_orcamento, valor_total, total, criado_em, created_at)
     VALUES ('ANTIGO1', ?, ?, ?, 'TXT_GERADO', 0, 333.33, 333.33, ?, ?)`, [ids.cliA1, ids.repA, ids.tabela, `${addDias(-200)} 10:00:00`, `${addDias(-200)} 10:00:00`]);
  antigo = r.insertId;
  await db.query(
    `INSERT INTO pedido_itens (pedido_id, produto_id, descricao, codigo, quantidade, preco_tabela, preco_unitario, valor_total)
     VALUES (?, ?, 'Produto Um', 'P001', 3, 111.11, 111.11, 333.33)`, [antigo, ids.p1]);
});

after(async () => {
  await db?.end();
  await api?.encerrar();
  await smtp?.encerrar();
  await apagarBanco(banco);
});

describe('Etapa 3 — regras como aviso (sem aprovação nem bloqueio)', () => {
  test('migração 009 deixa todas as regras em AVISO e marca o que o Comercial confere', async () => {
    const regras = await sql('SELECT codigo, efeito, responsavel FROM regras_comerciais');
    assert.ok(regras.length >= 9);
    // Exceção (migração 018): desconto fora da vigência pede aprovação do gerente.
    assert.ok(regras.filter((r) => r.codigo !== 'DESCONTO_FORA_VIGENCIA').every((r) => r.efeito === 'AVISO'), JSON.stringify(regras));
    assert.equal(regras.find((r) => r.codigo === 'DESCONTO_FORA_VIGENCIA').efeito, 'APROVACAO');
    for (const c of ['ESTOQUE_INSUFICIENTE', 'ESTOQUE_INDISPONIVEL', 'CREDITO_EXCEDIDO', 'CREDITO_INDISPONIVEL', 'TITULOS_VENCIDOS', 'TITULOS_INDISPONIVEL']) {
      assert.equal(regras.find((r) => r.codigo === c).responsavel, 'COMERCIAL', c);
    }
    assert.equal(regras.find((r) => r.codigo === 'DESCONTO_ACIMA_MAXIMO').responsavel, 'REPRESENTANTE');
  });

  test('pedido com preço abaixo do mínimo e sem dados do SAP é gravado direto para envio, com avisos', async () => {
    const r = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { chave_idempotencia: chave(), itens: [{ produto_id: ids.p1, quantidade: 1, preco_unitario: 50 }] }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.pedido.status, 'PENDENTE_TXT');
    const oc = r.data.pedido.regras_resultado.ocorrencias;
    assert.ok(oc.some((o) => o.regra === 'DESCONTO_ACIMA_MAXIMO' && o.efeito === 'AVISO'));
    assert.ok(oc.some((o) => o.regra === 'ESTOQUE_INDISPONIVEL' && o.responsavel === 'COMERCIAL'));
    assert.equal(r.data.pedido.regras_resultado.situacao, 'APTO');
    assert.equal(r.data.pedido.pode_solicitar_aprovacao, false);
    assert.equal(await contar("SELECT COUNT(*) n FROM pedido_aprovacoes WHERE pedido_id = ?", [r.data.pedido.id]), 0);
  });

  test('menu de aprovações fica fora de uso, e volta se o Admin reativar uma regra', async () => {
    assert.equal((await req('GET', '/api/aprovacoes', 'com')).data.em_uso, false);
    await req('PATCH', '/api/regras-comerciais/CLIENTE_BLOQUEADO', 'adm', { efeito: 'APROVACAO' });
    assert.equal((await req('GET', '/api/aprovacoes', 'com')).data.em_uso, true);
    await req('PATCH', '/api/regras-comerciais/CLIENTE_BLOQUEADO', 'adm', { efeito: 'AVISO' });
    assert.equal((await req('GET', '/api/aprovacoes', 'com')).data.em_uso, false);
  });
});

describe('Etapa 3 — entrada de pedidos por perfil', () => {
  test('Comercial lança pedido para cliente da equipe; o representante do pedido é o dono da carteira', async () => {
    const r = await req('POST', '/api/pedidos', 'com', pedidoValido(ids, { chave_idempotencia: chave() }));
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.pedido.vendedor_id, ids.repA);
    assert.equal(r.data.pedido.representante.nome, 'Rep A');
    assert.equal(r.data.pedido.user_id, comercialId);
    // total calculado no servidor: 2×95 + 3×50 + 2×20
    assert.equal(r.data.pedido.total, 380);
  });

  test('Comercial não lança para cliente fora da equipe; Representante só na própria carteira', async () => {
    const antes = await contar('SELECT COUNT(*) n FROM pedidos');
    assert.equal((await req('POST', '/api/pedidos', 'com', pedidoValido(ids, { cliente_id: ids.cliB1, chave_idempotencia: chave() }))).status, 404);
    assert.equal((await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { cliente_id: ids.cliB1, chave_idempotencia: chave() }))).status, 404);
    assert.equal((await req('POST', '/api/pedidos', 'rep_b', pedidoValido(ids, { cliente_id: ids.cliA1, chave_idempotencia: chave() }))).status, 404);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos'), antes);
    const b = await req('POST', '/api/pedidos', 'rep_b', pedidoValido(ids, { cliente_id: ids.cliB1, chave_idempotencia: chave() }));
    assert.equal(b.status, 201);
    assert.equal(b.data.pedido.vendedor_id, ids.repB);
  });

  test('o vendedor enviado pelo navegador é ignorado', async () => {
    const r = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { chave_idempotencia: chave(), vendedor_id: ids.repB, user_id: ids.repB }));
    assert.equal(r.status, 201);
    assert.equal(r.data.pedido.vendedor_id, ids.repA);
    assert.equal(r.data.pedido.user_id, ids.repA);
  });

  test('falta de preço ou de condição obrigatória volta com o que corrigir, sem gravar', async () => {
    const antes = await contar('SELECT COUNT(*) n FROM pedidos');
    const semPreco = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { chave_idempotencia: chave(), itens: [{ produto_id: ids.p1, quantidade: 1 }, { produto_id: ids.pFora, quantidade: 1 }] }));
    assert.equal(semPreco.status, 400);
    assert.match(semPreco.data.message, /Fora da Tabela/);
    const semCond = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { chave_idempotencia: chave(), condicao_pagamento: '' }));
    assert.equal(semCond.status, 400);
    assert.match(semCond.data.message, /[Cc]ondição de pagamento/);
    const semTabela = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { chave_idempotencia: chave(), cliente_id: ids.cliASemTabela }));
    assert.equal(semTabela.status, 400);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos'), antes);
  });

  test('falha ao gravar um item desfaz o pedido inteiro (cabeçalho e itens)', async () => {
    // Gatilho só neste banco de teste: o item com quantidade 777 falha no INSERT, depois do cabeçalho e do 1º item.
    await db.query(`CREATE TRIGGER trg_falha_item BEFORE INSERT ON pedido_itens FOR EACH ROW
      BEGIN IF NEW.quantidade = 777 THEN SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'falha simulada no item'; END IF; END`);
    try {
      const antesP = await contar('SELECT COUNT(*) n FROM pedidos');
      const antesI = await contar('SELECT COUNT(*) n FROM pedido_itens');
      const antesE = await contar('SELECT COUNT(*) n FROM pedido_eventos');
      const body = pedidoValido(ids, { chave_idempotencia: chave(), itens: [{ produto_id: ids.p1, quantidade: 1 }, { produto_id: ids.p2, quantidade: 777 }, { produto_id: ids.p3, quantidade: 1 }] });
      const r = await req('POST', '/api/pedidos', 'rep_a', body);
      assert.equal(r.status, 500);
      assert.equal(await contar('SELECT COUNT(*) n FROM pedidos'), antesP);
      assert.equal(await contar('SELECT COUNT(*) n FROM pedido_itens'), antesI);
      assert.equal(await contar('SELECT COUNT(*) n FROM pedido_eventos'), antesE);
      assert.equal(await contar('SELECT COUNT(*) n FROM pedidos WHERE numero_interno = ?', [body.numero_interno]), 0);
    } finally {
      await db.query('DROP TRIGGER IF EXISTS trg_falha_item');
    }
  });

  test('repetir o mesmo envio (em sequência e em paralelo) não duplica o pedido', async () => {
    const body = pedidoValido(ids, { chave_idempotencia: chave() });
    const antes = await contar('SELECT COUNT(*) n FROM pedidos');
    const r1 = await req('POST', '/api/pedidos', 'rep_a', body);
    const r2 = await req('POST', '/api/pedidos', 'rep_a', body);
    assert.equal(r1.status, 201);
    assert.equal(r2.data.repetido, true);
    assert.equal(r2.data.pedido.id, r1.data.pedido.id);
    const body2 = pedidoValido(ids, { chave_idempotencia: chave() });
    const rs = await Promise.all([1, 2, 3, 4].map(() => req('POST', '/api/pedidos', 'rep_a', body2)));
    assert.ok(rs.every((r) => [200, 201].includes(r.status)), rs.map((r) => r.status).join());
    assert.equal(new Set(rs.map((r) => r.data.pedido.id)).size, 1);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedidos'), antes + 2);
  });

  test('converter orçamento revalida pela tabela atual e guarda o vínculo com o original', async () => {
    const orc = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { acao: 'orcamento', numero_interno: '', chave_idempotencia: chave(), itens: [{ produto_id: ids.p2, quantidade: 4 }] }));
    assert.equal(orc.status, 201);
    assert.equal(orc.data.pedido.status, 'ORCAMENTO');
    await sql('UPDATE tabela_preco_itens SET preco_base = 55 WHERE tabela_preco_id = ? AND produto_id = ?', [ids.tabela, ids.p2]);
    try {
      const conv = await req('POST', `/api/pedidos/${orc.data.pedido.id}/converter`, 'rep_a');
      assert.equal(conv.status, 201, JSON.stringify(conv.data).slice(0, 300));
      assert.equal(conv.data.pedido.status, 'RASCUNHO');
      assert.equal(conv.data.pedido.orcamento_origem.id, orc.data.pedido.id);
      assert.ok(conv.data.revalidacao.alteracoes.some((a) => a.tipo === 'PRECO'));
      const origem = await req('GET', `/api/pedidos/${orc.data.pedido.id}`, 'rep_a');
      assert.equal(origem.data.pedido.status, 'ORCAMENTO_CONVERTIDO');
      assert.equal(origem.data.pedido.itens[0].preco_tabela, 50); // o orçamento guarda o preço do momento
    } finally {
      await sql('UPDATE tabela_preco_itens SET preco_base = 50 WHERE tabela_preco_id = ? AND produto_id = ?', [ids.tabela, ids.p2]);
    }
  });
});

describe('Etapa 3 — Carteira de Pedidos', () => {
  let pA1;
  let pA2;
  let pB1;
  before(async () => {
    pA1 = (await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { numero_interno: 'CART-A1', chave_idempotencia: chave() }))).data.pedido;
    pA2 = (await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { numero_interno: 'CART-A2', cliente_id: ids.cliA2, chave_idempotencia: chave(), itens: [{ produto_id: ids.p3, quantidade: 10 }] }))).data.pedido;
    pB1 = (await req('POST', '/api/pedidos', 'rep_b', pedidoValido(ids, { numero_interno: 'CART-B1', cliente_id: ids.cliB1, chave_idempotencia: chave() }))).data.pedido;
  });

  const listar = async (quem, qs = '') => {
    const r = await req('GET', `/api/pedidos${qs ? `?${qs}` : ''}`, quem);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    return r.data.pedidos;
  };

  test('Representante vê só a própria carteira; Comercial vê a equipe; Admin vê tudo', async () => {
    const a = await listar('rep_a');
    assert.ok(a.length > 0 && a.every((p) => p.vendedor_id === ids.repA));
    assert.ok(!a.some((p) => p.id === pB1.id));
    const b = await listar('rep_b');
    assert.ok(b.every((p) => p.vendedor_id === ids.repB));
    assert.ok(b.some((p) => p.id === pB1.id));
    const com = await listar('com');
    assert.ok(com.some((p) => p.id === pA1.id) && !com.some((p) => p.id === pB1.id));
    const adm = await listar('adm');
    assert.ok(adm.some((p) => p.id === pA1.id) && adm.some((p) => p.id === pB1.id));
  });

  test('a linha traz cliente, polo, grupo, representante e valores', async () => {
    const linha = (await listar('com')).find((p) => p.id === pA1.id);
    assert.equal(linha.cliente_nome, 'Cliente A1');
    assert.equal(linha.cliente_fantasia, 'Polo Fortaleza');
    assert.equal(linha.grupo_nome, 'Grupo Etapa 3');
    assert.equal(linha.vendedor_nome, 'Rep A');
    assert.equal(linha.total, 380);
  });

  test('filtros: cliente/polo, grupo, situação, tipo, período e busca retornam só registros permitidos', async () => {
    const porCliente = await listar('rep_a', `cliente_id=${ids.cliA2}`);
    assert.ok(porCliente.length && porCliente.every((p) => p.cliente_id === ids.cliA2));
    const porGrupo = await listar('com', `grupo_id=${grupoA}`);
    assert.ok(porGrupo.length && porGrupo.every((p) => p.cliente_id === ids.cliA1));
    const semGrupo = await listar('com', 'grupo_id=sem');
    assert.ok(semGrupo.some((p) => p.id === pA2.id) && !semGrupo.some((p) => p.cliente_id === ids.cliA1));
    const situacao = await listar('rep_a', 'status=TXT_GERADO');
    assert.ok(situacao.length && situacao.every((p) => p.status === 'TXT_GERADO'));
    const orcs = await listar('rep_a', 'tipo=orcamento');
    assert.ok(orcs.every((p) => p.pedido_orcamento));
    const hoje = hojeOperacao();
    const periodo = await listar('rep_a', `de=${hoje}&ate=${hoje}`);
    assert.ok(periodo.some((p) => p.id === pA1.id) && !periodo.some((p) => p.id === antigo));
    const antigos = await listar('rep_a', `ate=${addDias(-100)}`);
    assert.deepEqual(antigos.map((p) => p.id), [antigo]);
    const busca = await listar('rep_a', 'busca=CART-A2');
    assert.deepEqual(busca.map((p) => p.id), [pA2.id]);
    const porCodigo = await listar('rep_a', `busca=CA2`); // código SAP do cliente
    assert.ok(porCodigo.length && porCodigo.every((p) => p.cliente_id === ids.cliA2));
    // cliente de outra carteira: lista vazia (o escopo vale sempre)
    assert.deepEqual(await listar('rep_a', `cliente_id=${ids.cliB1}`), []);
    assert.deepEqual(await listar('rep_b', 'busca=CART-A1'), []);
  });

  test('filtro por representante: Comercial filtra a equipe; fora do escopo é 403', async () => {
    const doA = await listar('com', `vendedor_id=${ids.repA}`);
    assert.ok(doA.length && doA.every((p) => p.vendedor_id === ids.repA));
    assert.equal((await req('GET', `/api/pedidos?vendedor_id=${ids.repB}`, 'com')).status, 403);
    assert.equal((await req('GET', `/api/pedidos?vendedor_id=${ids.repA}`, 'rep_b')).status, 403);
    assert.equal((await req('GET', '/api/pedidos?status=INVENTADO', 'rep_a')).status, 400);
    assert.equal((await req('GET', `/api/pedidos?de=${hojeOperacao()}&ate=${addDias(-1)}`, 'rep_a')).status, 400);
  });

  test('opções de filtro respeitam o perfil', async () => {
    const rep = (await req('GET', '/api/pedidos/filtros', 'rep_a')).data;
    assert.equal(rep.pode_filtrar_representante, false);
    assert.deepEqual(rep.representantes.map((r) => r.id), [ids.repA]);
    const com = (await req('GET', '/api/pedidos/filtros', 'com')).data;
    assert.equal(com.pode_filtrar_representante, true);
    assert.ok(com.representantes.some((r) => r.id === ids.repA) && !com.representantes.some((r) => r.id === ids.repB));
    assert.ok(com.grupos.some((g) => g.id === grupoA));
    assert.ok(!(await req('GET', '/api/pedidos/filtros', 'rep_b')).data.grupos.some((g) => g.id === grupoA));
  });

  test('detalhe mostra cliente, polo, representante, itens, valores, condição e situação', async () => {
    const d = (await req('GET', `/api/pedidos/${pA1.id}`, 'com')).data.pedido;
    assert.equal(d.cliente.razao_social, 'Cliente A1');
    assert.equal(d.cliente.nome_fantasia, 'Polo Fortaleza');
    assert.equal(d.cliente.grupo_nome, 'Grupo Etapa 3');
    assert.equal(d.representante.nome, 'Rep A');
    assert.equal(d.condicao_pagamento, 'À VISTA');
    assert.equal(d.status, 'PENDENTE_TXT');
    assert.equal(d.itens.length, 3);
    assert.deepEqual(d.emails_cliente.map((e) => e.email), ['compras.a1@homolog.test', 'fin.a1@homolog.test']);
  });

  test('segundo Representante não consulta nem altera pedido de outra carteira', async () => {
    assert.equal((await req('GET', `/api/pedidos/${pA1.id}`, 'rep_b')).status, 404);
    assert.equal((await req('PUT', `/api/pedidos/${pA1.id}`, 'rep_b', pedidoValido(ids, { cliente_id: ids.cliA1 }))).status, 404);
    assert.equal((await req('POST', `/api/pedidos/${pA1.id}/cancelar`, 'rep_b', { motivo: 'cliente desistiu' })).status, 404);
    assert.equal((await req('DELETE', `/api/pedidos/${pA1.id}`, 'rep_b')).status, 404); // fora da carteira: nem vê, nem exclui
    assert.equal((await baixar(`/api/pedidos/${pA1.id}/pdf`, 'rep_b')).status, 404);
    const depois = (await req('GET', `/api/pedidos/${pA1.id}`, 'rep_a')).data.pedido;
    assert.equal(depois.status, 'PENDENTE_TXT');
    assert.equal(depois.versao, 1);
  });

  test('mudar a tabela de preço vale para pedidos novos e preserva os já gravados', async () => {
    await sql('UPDATE tabela_preco_itens SET preco_base = 130 WHERE tabela_preco_id = ? AND produto_id = ?', [ids.tabela, ids.p1]);
    try {
      const gravado = (await req('GET', `/api/pedidos/${pA1.id}`, 'rep_a')).data.pedido;
      const item = gravado.itens.find((i) => i.produto_id === ids.p1);
      assert.equal(item.preco_tabela, 100);
      assert.equal(item.preco_unitario, 95);
      assert.equal(gravado.total, 380);
      const novo = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { chave_idempotencia: chave(), itens: [{ produto_id: ids.p1, quantidade: 1 }] }));
      assert.equal(novo.data.pedido.itens[0].preco_tabela, 130);
      assert.equal(novo.data.pedido.total, 130);
    } finally {
      await sql('UPDATE tabela_preco_itens SET preco_base = 100 WHERE tabela_preco_id = ? AND produto_id = ?', [ids.tabela, ids.p1]);
    }
  });

  test('pedidos anteriores continuam acessíveis com os valores originais', async () => {
    const d = (await req('GET', `/api/pedidos/${antigo}`, 'rep_a')).data.pedido;
    assert.equal(d.total, 333.33);
    assert.equal(d.itens[0].preco_unitario, 111.11);
    assert.equal(d.itens[0].valor_total, 333.33);
    const pdf = await baixar(`/api/pedidos/${antigo}/pdf`, 'rep_a');
    assert.equal(pdf.status, 200);
    assert.ok(pdf.corpo.toString('latin1').includes('ANTIGO1'));
  });
});

describe('Etapa 3 — envio do documento por e-mail com PDF', () => {
  let ped;
  let orc;
  before(async () => {
    ped = (await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { numero_interno: 'MAIL-P1', chave_idempotencia: chave() }))).data.pedido;
    orc = (await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { acao: 'orcamento', numero_interno: 'MAIL-O1', chave_idempotencia: chave(), itens: [{ produto_id: ids.p3, quantidade: 5 }] }))).data.pedido;
  });
  const mensagensPara = (email) => smtp.mensagens.filter((m) => m.para.includes(email));

  test('Representante envia o pedido: PDF do documento certo, destinatários confirmados, resultado registrado', async () => {
    const k = chave();
    const r = await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_a', { destinatarios: ['compras.a1@homolog.test', 'Outro@Homolog.test'], mensagem: 'Segue o pedido.', chave_idempotencia: k });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.envio.situacao, 'ENVIADO');
    assert.deepEqual(r.data.envio.destinatarios, ['compras.a1@homolog.test', 'outro@homolog.test']);
    const msgs = mensagensPara('compras.a1@homolog.test');
    assert.equal(msgs.length, 1);
    const m = msgs[0];
    assert.deepEqual(m.para.sort(), ['compras.a1@homolog.test', 'outro@homolog.test']);
    assert.match(m.assunto, /Pedido MAIL-P1/);
    assert.match(m.texto, /Segue o pedido\./);
    assert.equal(m.anexos.length, 1);
    assert.equal(m.anexos[0].tipo, 'application/pdf');
    assert.equal(m.anexos[0].nome, 'pedido_MAIL-P1.pdf');
    const pdf = m.anexos[0].conteudo;
    assert.equal(pdf.subarray(0, 5).toString('latin1'), '%PDF-');
    // o PDF anexado é o mesmo do download (dados gravados)
    const reg = (await sql('SELECT arquivo_sha256, arquivo_bytes FROM pedido_emails WHERE id = ?', [r.data.envio.id]))[0];
    assert.equal(reg.arquivo_bytes, pdf.length);
    const { createHash } = await import('node:crypto');
    assert.equal(reg.arquivo_sha256, createHash('sha256').update(pdf).digest('hex'));
    assert.ok(pdf.toString('latin1').includes('MAIL-P1'));
    // repetir o mesmo envio não manda outro e-mail
    const again = await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_a', { destinatarios: ['compras.a1@homolog.test'], chave_idempotencia: k });
    assert.equal(again.status, 200);
    assert.equal(again.data.repetido, true);
    assert.equal(again.data.envio.id, r.data.envio.id);
    assert.equal(mensagensPara('compras.a1@homolog.test').length, 1);
    // aparece no detalhe e na trilha do pedido
    const d = (await req('GET', `/api/pedidos/${ped.id}`, 'rep_a')).data.pedido;
    assert.equal(d.emails[0].situacao, 'ENVIADO');
    assert.ok(d.eventos.some((e) => e.evento === 'EMAIL_ENVIADO'));
  });

  test('Representante envia o orçamento, com cópia para si', async () => {
    const r = await req('POST', `/api/pedidos/${orc.id}/email`, 'rep_a', { destinatarios: ['orc.cliente@homolog.test'], copia_para_mim: true, chave_idempotencia: chave() });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.envio.tipo_documento, 'ORCAMENTO');
    assert.deepEqual(r.data.envio.destinatarios, ['orc.cliente@homolog.test', 'rep.a@homolog.test']);
    const m = mensagensPara('orc.cliente@homolog.test').at(-1);
    assert.match(m.assunto, /Orçamento MAIL-O1/);
    assert.equal(m.anexos[0].nome, 'orcamento_MAIL-O1.pdf');
    assert.ok(m.anexos[0].conteudo.toString('latin1').includes('MAIL-O1'));
  });

  test('falha no envio fica registrada com o motivo, e uma nova tentativa é outro registro', async () => {
    const r = await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_a', { destinatarios: ['rejeitar@homolog.test'], chave_idempotencia: chave() });
    assert.equal(r.status, 201);
    assert.equal(r.data.envio.situacao, 'FALHA');
    assert.ok(r.data.envio.erro);
    const reg = (await sql('SELECT situacao, erro FROM pedido_emails WHERE id = ?', [r.data.envio.id]))[0];
    assert.equal(reg.situacao, 'FALHA');
    const d = (await req('GET', `/api/pedidos/${ped.id}`, 'rep_a')).data.pedido;
    assert.ok(d.eventos.some((e) => e.evento === 'EMAIL_FALHOU'));
    // servidor de e-mail fora do ar também é registrado como falha
    const porta = process.env.SMTP_PORTA;
    process.env.SMTP_PORTA = '1';
    try {
      const fora = await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_a', { destinatarios: ['compras.a1@homolog.test'], chave_idempotencia: chave() });
      assert.equal(fora.data.envio.situacao, 'FALHA');
    } finally {
      process.env.SMTP_PORTA = porta;
    }
    assert.ok(await contar("SELECT COUNT(*) n FROM pedido_emails WHERE pedido_id = ? AND situacao = 'FALHA'", [ped.id]) >= 2);
  });

  test('acesso ao documento é validado no backend e os dados são conferidos', async () => {
    const antes = await contar('SELECT COUNT(*) n FROM pedido_emails');
    assert.equal((await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_b', { destinatarios: ['x@homolog.test'], chave_idempotencia: chave() })).status, 404);
    assert.equal((await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_a', { destinatarios: ['nao-e-email'], chave_idempotencia: chave() })).status, 400);
    assert.equal((await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_a', { destinatarios: [], chave_idempotencia: chave() })).status, 400);
    const onze = Array.from({ length: 11 }, (_, i) => `d${i}@homolog.test`);
    assert.equal((await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_a', { destinatarios: onze, chave_idempotencia: chave() })).status, 400);
    const rasc = (await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { acao: 'rascunho', chave_idempotencia: chave() }))).data.pedido;
    assert.equal((await req('POST', `/api/pedidos/${rasc.id}/email`, 'rep_a', { destinatarios: ['x@homolog.test'], chave_idempotencia: chave() })).status, 409);
    assert.equal((await req('POST', `/api/pedidos/${ped.id}/email`, 'rep_b', { destinatarios: ['x@homolog.test'], copia_para_mim: true, chave_idempotencia: chave() })).status, 404);
    assert.equal(await contar('SELECT COUNT(*) n FROM pedido_emails'), antes);
    // Comercial da equipe também pode enviar
    assert.equal((await req('POST', `/api/pedidos/${ped.id}/email`, 'com', { destinatarios: ['com.copia@homolog.test'], chave_idempotencia: chave() })).status, 201);
  });

  test('Representante muda a etapa do orçamento e exclui o que ainda não saiu do CRM', async () => {
    const orc = (await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { acao: 'orcamento', numero_interno: '', etapa_orcamento: 'PROPOSTA_ENVIADA', chave_idempotencia: chave(), itens: [{ produto_id: ids.p2, quantidade: 1 }] }))).data.pedido;
    assert.equal(orc.etapa_orcamento, 'PROPOSTA_ENVIADA'); // situação escolhida no formulário, ao salvar
    const editado = await req('PUT', `/api/pedidos/${orc.id}`, 'rep_a', pedidoValido(ids, { acao: 'orcamento', numero_interno: '', etapa_orcamento: 'AGUARDANDO_CLIENTE', itens: [{ produto_id: ids.p2, quantidade: 2 }] }));
    assert.equal(editado.status, 200);
    assert.equal(editado.data.pedido.etapa_orcamento, 'AGUARDANDO_CLIENTE');
    const r = await req('POST', `/api/pedidos/${orc.id}/etapa`, 'rep_a', { etapa: 'NEGOCIANDO' });
    assert.equal(r.status, 200);
    assert.equal(r.data.pedido.etapa_orcamento, 'NEGOCIANDO');
    assert.equal((await req('POST', `/api/pedidos/${orc.id}/etapa`, 'rep_a', { etapa: 'QUALQUER' })).status, 400);
    assert.equal((await req('POST', `/api/pedidos/${orc.id}/etapa`, 'rep_b', { etapa: 'FECHANDO' })).status, 404);
    assert.equal((await req('POST', `/api/pedidos/${ped.id}/etapa`, 'rep_a', { etapa: 'FECHANDO' })).status, 409); // pedido não tem etapa
    // Excluir: o dono exclui o orçamento em aberto; outra carteira não; documento que saiu do CRM não
    assert.equal((await req('DELETE', `/api/pedidos/${orc.id}`, 'rep_b')).status, 404);
    assert.equal((await req('DELETE', `/api/pedidos/${orc.id}`, 'rep_a')).status, 200);
    assert.equal((await req('GET', `/api/pedidos/${orc.id}`, 'rep_a')).status, 404);
    assert.equal(await contar("SELECT COUNT(*) n FROM cadastro_eventos WHERE entidade = 'pedido' AND acao = 'EXCLUIDO' AND entidade_id = ?", [String(orc.id)]), 1);
    await sql("UPDATE pedidos SET status = 'ENVIADO_SAP' WHERE id = ?", [ped.id]);
    assert.equal((await req('DELETE', `/api/pedidos/${ped.id}`, 'rep_a')).status, 409);
  });
});
