// Etapa 2 — grupos de clientes e polos, Visão 360° do polo, inclusão de novo cliente e aviso por e-mail.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';
import { iniciarSmtpTeste } from '../scripts/smtp-teste.js';
import { hojeOperacao } from '../src/utils/datas.js';

const banco = nomeBancoTeste('etapa2');
let api;
let ids;
let db;
let smtp;
const tok = {};
let comercialId;
let grupoA;

const addDias = (n) => {
  const d = new Date(`${hojeOperacao()}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];
const PDF = Buffer.from('%PDF-1.4\n%documento de teste\n').toString('base64');
const chave = () => `t${Math.random().toString(36).slice(2)}${Date.now()}`;

// Pedido gravado direto no banco, com classe, data e itens controlados.
async function pedido(clienteId, vendedorId, status, data, itens, { orcamento = false } = {}) {
  const total = itens.reduce((s, [, q, pu]) => s + q * pu, 0);
  const [r] = await db.query(
    `INSERT INTO pedidos (numero_interno, cliente_id, vendedor_id, tabela_preco_id, status, pedido_orcamento, valor_total, total, criado_em, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [`E2-${Math.random().toString(36).slice(2, 8)}`, clienteId, vendedorId, ids.tabela, status, orcamento ? 1 : 0, total, total, `${data} 10:00:00`, `${data} 10:00:00`]);
  for (const [produto, q, pu] of itens) {
    await db.query(
      `INSERT INTO pedido_itens (pedido_id, produto_id, descricao, codigo, quantidade, preco_tabela, preco_unitario, valor_total)
       SELECT ?, id, descricao, codigo_sap, ?, ?, ?, ? FROM produtos WHERE id = ?`, [r.insertId, q, pu, pu, q * pu, produto]);
  }
  return r.insertId;
}

let doc = {};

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

  await db.query("UPDATE clientes SET nome_fantasia = 'Polo Fortaleza', cidade = 'Fortaleza', uf = 'CE' WHERE id = ?", [ids.cliA1]);
  await db.query("UPDATE clientes SET nome_fantasia = 'Polo Sobral', cidade = 'Sobral', uf = 'CE' WHERE id = ?", [ids.cliA2]);
  await db.query("UPDATE clientes SET nome_fantasia = 'Polo Juazeiro', cidade = 'Juazeiro do Norte', uf = 'CE' WHERE id = ?", [ids.cliB1]);
  // Polo Fortaleza: duas compras (uma fora do período padrão), um orçamento, um pendente e um cancelado.
  doc.D1 = await pedido(ids.cliA1, ids.repA, 'TXT_GERADO', addDias(-30), [[ids.p1, 120, 10], [ids.p2, 75, 20]]);
  doc.D2 = await pedido(ids.cliA1, ids.repA, 'IMPORTADO', addDias(-400), [[ids.p1, 500, 10]]);
  doc.D3 = await pedido(ids.cliA1, ids.repA, 'ORCAMENTO', addDias(-10), [[ids.p3, 999, 1]], { orcamento: true });
  doc.D4 = await pedido(ids.cliA1, ids.repA, 'AGUARDANDO_APROVACAO', addDias(-5), [[ids.p2, 50, 20]]);
  doc.D5 = await pedido(ids.cliA1, ids.repA, 'CANCELADO', addDias(-3), [[ids.p1, 77, 10]]);
  // Polo Sobral: outra unidade, outro histórico.
  doc.E1 = await pedido(ids.cliA2, ids.repA, 'PENDENTE_TXT', addDias(-20), [[ids.p1, 48, 10], [ids.p3, 32, 5]]);
  // Polo Juazeiro (carteira do rep_b).
  doc.F1 = await pedido(ids.cliB1, ids.repB, 'ENVIADO_SAP', addDias(-15), [[ids.p2, 7, 20]]);
});

after(async () => {
  await db?.end();
  await api?.encerrar();
  await smtp?.encerrar();
  await apagarBanco(banco);
});

describe('Grupos de clientes: manutenção e permissões', () => {
  test('Comercial cria o grupo e vincula os polos da equipe; Representante não cria nem vincula', async () => {
    assert.equal((await req('POST', '/api/grupos-clientes', 'rep_a', { nome: 'X' })).status, 403);
    const g = await req('POST', '/api/grupos-clientes', 'com', { nome: 'Grupo de clientes A' });
    assert.equal(g.status, 201);
    grupoA = g.data.grupo.id;
    assert.equal((await req('PUT', `/api/polos/${ids.cliA1}/grupo`, 'rep_a', { grupo_id: grupoA })).status, 403);
    assert.equal((await req('PUT', `/api/polos/${ids.cliA1}/grupo`, 'com', { grupo_id: grupoA })).status, 200);
    assert.equal((await req('PUT', `/api/polos/${ids.cliA2}/grupo`, 'com', { grupo_id: grupoA })).status, 200);
    // Polo de outra carteira: 404 para o Comercial (não revela).
    assert.equal((await req('PUT', `/api/polos/${ids.cliB1}/grupo`, 'com', { grupo_id: grupoA })).status, 404);
    assert.equal((await req('POST', '/api/grupos-clientes', 'adm', { nome: 'grupo de clientes a' })).status, 409);
  });

  test('Admin vincula polo de outra carteira; a partir daí o Comercial não edita mais o grupo', async () => {
    assert.equal((await req('PUT', `/api/polos/${ids.cliB1}/grupo`, 'adm', { grupo_id: grupoA })).status, 200);
    assert.equal((await req('PATCH', `/api/grupos-clientes/${grupoA}`, 'com', { nome: 'Novo nome' })).status, 403);
    assert.equal((await req('PATCH', `/api/grupos-clientes/${grupoA}`, 'adm', { observacao: 'Rede do Ceará' })).status, 200);
    assert.equal((await req('DELETE', `/api/grupos-clientes/${grupoA}`, 'adm')).status, 409);
    const trilha = (await req('GET', `/api/admin/historico/polo_grupo/${ids.cliB1}`, 'adm')).data.eventos;
    assert.equal(trilha[0].depois.grupo_id, grupoA);
  });
});

describe('Árvore Grupo → Polo → Produtos, restrita à carteira', () => {
  const grupoDa = (arv) => arv.grupos.find((g) => g.id === grupoA);

  test('Representante A vê só os seus dois polos, com totais e produtos de cada unidade', async () => {
    const arv = (await req('GET', '/api/grupos-clientes/arvore', 'rep_a')).data;
    const g = grupoDa(arv);
    assert.deepEqual(g.polos.map((p) => p.nome).sort(), ['Polo Fortaleza', 'Polo Sobral']);
    assert.equal(g.totais.compras, 2); // D1 e E1 (D2 fora do período; D3 orçamento; D4 pendente; D5 cancelado)
    assert.equal(g.totais.valor_compras, 2700 + 640);
    const fortaleza = g.polos.find((p) => p.id === ids.cliA1);
    assert.deepEqual(fortaleza.produtos.map((p) => [p.codigo, p.quantidade]), [['P001', 120], ['P002', 75]]);
    const sobral = g.polos.find((p) => p.id === ids.cliA2);
    assert.deepEqual(sobral.produtos.map((p) => [p.codigo, p.quantidade]), [['P001', 48], ['P003', 32]]);
    assert.equal(fortaleza.resumo.ORCAMENTO.documentos, 1);
    assert.equal(fortaleza.resumo.PENDENTE.documentos, 1);
    assert.equal(arv.permissoes.gerir_grupos, false);
    assert.equal(g.pode_editar, false);
  });

  test('Representante B vê o mesmo grupo só com o polo dele; Comercial vê a equipe; Admin vê tudo', async () => {
    const b = grupoDa((await req('GET', '/api/grupos-clientes/arvore', 'rep_b')).data);
    assert.deepEqual(b.polos.map((p) => p.id), [ids.cliB1]);
    assert.equal(b.totais.valor_compras, 140);
    const c = grupoDa((await req('GET', '/api/grupos-clientes/arvore', 'com')).data);
    assert.deepEqual(c.polos.map((p) => p.id).sort(), [ids.cliA1, ids.cliA2].sort());
    assert.equal(c.pode_editar, false);
    const a = grupoDa((await req('GET', '/api/grupos-clientes/arvore', 'adm')).data);
    assert.equal(a.polos.length, 3);
    assert.equal(a.pode_editar, true);
  });

  test('polos sem grupo aparecem à parte e a busca filtra', async () => {
    const arv = (await req('GET', '/api/grupos-clientes/arvore', 'rep_a')).data;
    assert.ok(arv.sem_grupo.polos.some((p) => p.id === ids.cliASemTabela));
    const busca = (await req('GET', '/api/grupos-clientes/arvore?busca=sobral', 'rep_a')).data;
    assert.deepEqual(grupoDa(busca).polos.map((p) => p.id), [ids.cliA2]);
  });
});

describe('Visão 360° do polo: ranking e histórico da unidade escolhida', () => {
  test('Polo Fortaleza: ranking por quantidade, por valor e última compra; histórico separa compra, pendente e orçamento', async () => {
    const v = (await req('GET', `/api/polos/${ids.cliA1}/visao`, 'rep_a')).data;
    assert.deepEqual(v.ranking.map((r) => [r.codigo, r.quantidade]), [['P001', 120], ['P002', 75]]);
    assert.equal(v.ranking[0].ultima_compra, addDias(-30));
    const porValor = (await req('GET', `/api/polos/${ids.cliA1}/visao?ordem=valor`, 'rep_a')).data;
    assert.deepEqual(porValor.ranking.map((r) => [r.codigo, r.valor]), [['P002', 1500], ['P001', 1200]]);
    assert.deepEqual(v.historico.map((d) => [d.id, d.classe]), [[doc.D4, 'PENDENTE'], [doc.D3, 'ORCAMENTO'], [doc.D1, 'COMPRA']]);
    assert.ok(!v.historico.some((d) => d.id === doc.D5), 'cancelado não entra');
    assert.deepEqual(v.totais.COMPRA, { documentos: 1, valor: 2700 });
    assert.equal(v.polo.grupo.id, grupoA);
    assert.match(v.fontes.mensagem, /ainda não têm origem definida/);
  });

  test('o mesmo período vale para ranking e histórico', async () => {
    const v = (await req('GET', `/api/polos/${ids.cliA1}/visao?de=${addDias(-500)}`, 'rep_a')).data;
    assert.deepEqual(v.ranking.map((r) => [r.codigo, r.quantidade]), [['P001', 620], ['P002', 75]]);
    assert.ok(v.historico.some((d) => d.id === doc.D2));
    const curto = (await req('GET', `/api/polos/${ids.cliA1}/visao?de=${addDias(-7)}&ate=${hojeOperacao()}`, 'rep_a')).data;
    assert.deepEqual(curto.ranking, []);
    assert.deepEqual(curto.historico.map((d) => d.id), [doc.D4]);
    assert.equal((await req('GET', `/api/polos/${ids.cliA1}/visao?de=2026-13-01`, 'rep_a')).status, 400);
    assert.equal((await req('GET', `/api/polos/${ids.cliA1}/visao?de=${hojeOperacao()}&ate=${addDias(-1)}`, 'rep_a')).status, 400);
  });

  test('produto do ranking: só os documentos daquele polo em que ele apareceu', async () => {
    const v = (await req('GET', `/api/polos/${ids.cliA1}/visao?produto_id=${ids.p2}`, 'rep_a')).data;
    assert.deepEqual(v.historico.map((d) => [d.id, d.classe]), [[doc.D4, 'PENDENTE'], [doc.D1, 'COMPRA']]);
    assert.ok(v.historico.every((d) => d.itens.some((i) => i.produto_id === ids.p2 && i.destaque)));
    // Produto que não aparece em nenhum documento do polo no período.
    const nada = (await req('GET', `/api/polos/${ids.cliA2}/visao?produto_id=${ids.p2}`, 'rep_a')).data;
    assert.deepEqual(nada.historico, []);
  });

  test('Polo Sobral mostra só as compras de Sobral', async () => {
    const v = (await req('GET', `/api/polos/${ids.cliA2}/visao`, 'rep_a')).data;
    assert.deepEqual(v.ranking.map((r) => [r.codigo, r.quantidade]), [['P001', 48], ['P003', 32]]);
    assert.deepEqual(v.historico.map((d) => d.id), [doc.E1]);
  });

  test('polo fora da carteira responde 404; polo sem pedidos informa a falta de histórico', async () => {
    assert.equal((await req('GET', `/api/polos/${ids.cliA1}/visao`, 'rep_b')).status, 404);
    assert.equal((await req('GET', `/api/polos/${ids.cliB1}/visao`, 'rep_a')).status, 404);
    assert.equal((await req('GET', `/api/polos/${ids.cliB1}/visao`, 'com')).status, 404);
    assert.equal((await req('GET', `/api/polos/${ids.cliA1}/visao`, 'com')).status, 200);
    const vazio = (await req('GET', `/api/polos/${ids.cliASemTabela}/visao`, 'rep_a')).data;
    assert.equal(vazio.fontes.crm_primeiro_registro, null);
    assert.match(vazio.fontes.mensagem, /Nenhum pedido deste cliente/);
  });
});

describe('Novo cliente com anexos e aviso por e-mail', () => {
  const mensagensDo = (nome) => smtp.mensagens.filter((m) => m.assunto.includes(nome));
  const processar = () => req('POST', '/api/admin/notificacoes/processar', 'adm');
  const envios = (clienteId) => sql(
    `SELECT e.* FROM notificacao_envios e JOIN notificacoes n ON n.id = e.notificacao_id WHERE n.entidade_id = ? ORDER BY e.grupo`, [clienteId]);
  let novo;

  test('só o Admin mantém os destinatários', async () => {
    assert.equal((await req('PUT', '/api/admin/notificacoes/destinatarios/ADM_VENDAS', 'rep_a', { emails: ['x@y.com'] })).status, 403);
    assert.equal((await req('PUT', '/api/admin/notificacoes/destinatarios/ADM_VENDAS', 'com', { emails: ['x@y.com'] })).status, 403);
    assert.equal((await req('PUT', '/api/admin/notificacoes/destinatarios/ADM_VENDAS', 'adm', { emails: 'nao-e-email' })).status, 400);
    assert.equal((await req('PUT', '/api/admin/notificacoes/destinatarios/ADM_VENDAS', 'adm', { emails: ['admvendas@homolog.test'] })).status, 200);
    assert.equal((await req('PUT', '/api/admin/notificacoes/destinatarios/FINANCEIRO', 'adm', { emails: 'financeiro@homolog.test' })).status, 200);
    assert.equal((await req('GET', '/api/admin/notificacoes/envios', 'rep_a')).status, 403);
  });

  test('Representante inclui o cliente (cadastro direto), anexa documento e um aviso sai para cada área', async () => {
    const k = chave();
    const r = await req('POST', '/api/clientes/novo', 'rep_a', {
      chave_idempotencia: k,
      dados: { razao_social: 'Rede Norte Ltda', nome_fantasia: 'Polo Crato', cnpj: '12.345.678/0001-90', cidade: 'Crato', uf: 'CE', vendedor_id: ids.repB },
    });
    assert.equal(r.status, 201);
    novo = r.data.cliente;
    assert.equal(novo.vendedor_id, ids.repA, 'Representante não escolhe outra carteira');
    assert.equal(novo.cadastro_situacao, 'EM_ANALISE');
    assert.equal(novo.ativo, 1);
    // Repetir o mesmo envio não cria outro cliente nem outro aviso.
    const de_novo = await req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: k, dados: { razao_social: 'Rede Norte Ltda', nome_fantasia: 'Polo Crato', cnpj: '12345678000190' } });
    assert.equal(de_novo.status, 200);
    assert.equal(de_novo.data.repetido, true);
    assert.equal(de_novo.data.cliente.id, novo.id);
    assert.equal((await req('POST', `/api/clientes/${novo.id}/anexos`, 'rep_a', { nome: 'contrato-social.pdf', conteudo_base64: PDF })).status, 201);

    assert.equal((await sql("SELECT COUNT(*) n FROM notificacoes WHERE entidade_id = ?", [novo.id]))[0].n, 1);
    const p = await processar();
    assert.equal(p.status, 200);
    const msgs = mensagensDo('Polo Crato');
    assert.equal(msgs.length, 2);
    assert.deepEqual(msgs.map((m) => m.para[0]).sort(), ['admvendas@homolog.test', 'financeiro@homolog.test']);
    assert.match(msgs[0].texto, /Rede Norte Ltda/);
    assert.match(msgs[0].texto, /Responsável pelo cadastro: Rep A/);
    assert.match(msgs[0].texto, new RegExp(`http://crm-homolog.test/cliente/${novo.id}`));
    assert.match(msgs[0].texto, /contrato-social\.pdf/);
    assert.deepEqual((await envios(novo.id)).map((e) => e.situacao), ['ENVIADO', 'ENVIADO']);
  });

  test('editar o cadastro ou processar de novo não reenvia o aviso', async () => {
    assert.equal((await req('PATCH', `/api/clientes/${novo.id}`, 'rep_a', { telefone: '(88) 3500-0000' })).status, 200);
    await processar();
    await processar();
    assert.equal(mensagensDo('Polo Crato').length, 2);
  });

  test('CNPJ já cadastrado é recusado, sem revelar dados de outra carteira', async () => {
    const mesmo = await req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados: { razao_social: 'Outra', nome_fantasia: 'Outra', cnpj: '12345678000190' } });
    assert.equal(mesmo.status, 409);
    assert.equal(mesmo.data.cliente_id, novo.id);
    const outro = await req('POST', '/api/clientes/novo', 'rep_b', { chave_idempotencia: chave(), dados: { razao_social: 'Outra', nome_fantasia: 'Outra', cnpj: '12.345.678/0001-90' } });
    assert.equal(outro.status, 409);
    assert.equal(outro.data.cliente_id, undefined);
    assert.match(outro.data.message, /outra carteira/);
  });

  test('Representante acompanha a situação; só o Admin analisa; devolver para análise não reenvia e-mail', async () => {
    const lista = (await req('GET', '/api/clientes/cadastros', 'rep_a')).data;
    assert.ok(lista.cadastros.some((c) => c.id === novo.id && c.avisos_enviados === 2 && c.anexos === 1));
    assert.ok(!(await req('GET', '/api/clientes/cadastros', 'rep_b')).data.cadastros.some((c) => c.id === novo.id));
    assert.equal((await req('GET', `/api/clientes/${novo.id}/cadastro`, 'rep_b')).status, 404);
    assert.equal((await req('POST', `/api/clientes/${novo.id}/cadastro/analise`, 'rep_a', { situacao: 'CONCLUIDO' })).status, 403);
    assert.equal((await req('POST', `/api/clientes/${novo.id}/cadastro/analise`, 'adm', { situacao: 'PENDENCIA' })).status, 400);
    const pend = await req('POST', `/api/clientes/${novo.id}/cadastro/analise`, 'adm', { situacao: 'PENDENCIA', observacao: 'Falta o comprovante de endereço.' });
    assert.equal(pend.status, 200);
    assert.equal(pend.data.situacao, 'PENDENCIA', 'a resposta traz a situação nova (F3 do agente)');
    const c = (await req('GET', `/api/clientes/${novo.id}/cadastro`, 'rep_a')).data;
    assert.equal(c.situacao, 'PENDENCIA');
    assert.equal(c.observacao, 'Falta o comprovante de endereço.');
    const dev = await req('POST', `/api/clientes/${novo.id}/cadastro/devolver`, 'rep_a', { observacao: 'Comprovante anexado.' });
    assert.equal(dev.status, 200);
    assert.equal(dev.data.situacao, 'EM_ANALISE');
    assert.equal((await req('POST', `/api/clientes/${novo.id}/cadastro/devolver`, 'rep_a', {})).status, 409);
    assert.equal((await req('POST', `/api/clientes/${novo.id}/cadastro/analise`, 'adm', { situacao: 'CONCLUIDO' })).status, 200);
    await processar();
    assert.equal(mensagensDo('Polo Crato').length, 2);
    const anexo = (await sql('SELECT id FROM anexos WHERE cliente_id = ?', [novo.id]))[0];
    assert.equal((await req('GET', `/api/anexos/${anexo.id}/download`, 'rep_b')).status, 404);
  });

  test('cadastro pela rota genérica (Admin) também avisa uma única vez', async () => {
    const r = await req('POST', '/api/clientes', 'adm', { razao_social: 'Cliente Direto SA', nome_fantasia: 'Polo Direto', cnpj: '98765432000110', vendedor_id: ids.repB });
    assert.equal(r.status, 201);
    assert.equal(r.data.data.vendedor_id, ids.repB);
    await processar();
    assert.equal(mensagensDo('Polo Direto').length, 2);
  });

  test('falha temporária (servidor fora) e nova tentativa: envia uma vez só para quem ficou pendente', async () => {
    const porta = smtp.porta;
    await smtp.encerrar();
    const r = await req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados: { razao_social: 'Falha Temporaria', nome_fantasia: 'Polo Iguatu', cnpj: '11222333000144' } });
    const id = r.data.cliente.id;
    await processar();
    let e = await envios(id);
    assert.deepEqual(e.map((x) => [x.situacao, x.tentativas]), [['PENDENTE', 1], ['PENDENTE', 1]]);
    assert.match(e[0].ultimo_erro, /conectar/);
    // Antes do prazo da nova tentativa, nada acontece.
    await processar();
    assert.deepEqual((await envios(id)).map((x) => x.tentativas), [1, 1]);
    // Servidor volta; vence o prazo; a fila reenvia.
    const mensagensAntes = smtp.mensagens;
    smtp = await iniciarSmtpTeste({ porta });
    smtp.mensagens.unshift(...mensagensAntes);
    await db.query('UPDATE notificacao_envios SET proxima_tentativa_em = NOW() - INTERVAL 1 SECOND WHERE notificacao_id = ?', [e[0].notificacao_id]);
    await processar();
    e = await envios(id);
    assert.deepEqual(e.map((x) => [x.situacao, x.tentativas]), [['ENVIADO', 2], ['ENVIADO', 2]]);
    assert.equal(mensagensDo('Polo Iguatu').length, 2);
    const t = await sql('SELECT resultado FROM notificacao_tentativas WHERE envio_id = ? ORDER BY id', [e[0].id]);
    assert.deepEqual(t.map((x) => x.resultado), ['ERRO_TEMPORARIO', 'ENVIADO']);
  });

  test('falha permanente de um destinatário: o Admin vê, corrige e reenvia só para aquela área', async () => {
    await req('PUT', '/api/admin/notificacoes/destinatarios/FINANCEIRO', 'adm', { emails: ['rejeitar@homolog.test'] });
    const r = await req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados: { razao_social: 'Falha Permanente', nome_fantasia: 'Polo Quixada', cnpj: '55666777000188' } });
    const id = r.data.cliente.id;
    await processar();
    let e = await envios(id);
    assert.deepEqual(e.map((x) => [x.grupo, x.situacao]), [['ADM_VENDAS', 'ENVIADO'], ['FINANCEIRO', 'FALHA']]);
    assert.match(e[1].ultimo_erro, /rejeitar@homolog\.test/);
    const falhas = (await req('GET', '/api/admin/notificacoes/envios?situacao=FALHA', 'adm')).data;
    assert.ok(falhas.envios.some((x) => x.id === e[1].id && x.cliente_id === id));
    assert.ok(falhas.contadores.falhas >= 1);
    await req('PUT', '/api/admin/notificacoes/destinatarios/FINANCEIRO', 'adm', { emails: ['financeiro@homolog.test'] });
    const re = await req('POST', `/api/admin/notificacoes/envios/${e[1].id}/reenviar`, 'adm');
    assert.equal(re.data.envio.situacao, 'ENVIADO');
    // Reenviar o que já foi não repete; Administração de Vendas não recebe de novo.
    const re2 = await req('POST', `/api/admin/notificacoes/envios/${e[1].id}/reenviar`, 'adm');
    assert.match(re2.data.mensagem, /já foi enviado/);
    await req('POST', `/api/admin/notificacoes/envios/${e[0].id}/reenviar`, 'adm');
    const msgs = mensagensDo('Polo Quixada');
    assert.deepEqual(msgs.map((m) => m.para[0]).sort(), ['admvendas@homolog.test', 'financeiro@homolog.test']);
    e = await envios(id);
    assert.deepEqual(e.map((x) => x.situacao), ['ENVIADO', 'ENVIADO']);
  });

  test('sem destinatário configurado: falha que exige intervenção do Admin', async () => {
    await req('PUT', '/api/admin/notificacoes/destinatarios/ADM_VENDAS', 'adm', { emails: [] });
    const r = await req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados: { razao_social: 'Sem Destino', nome_fantasia: 'Polo Caucaia', cnpj: '22333444000155' } });
    await processar();
    const e = await envios(r.data.cliente.id);
    assert.equal(e[0].situacao, 'FALHA');
    assert.match(e[0].ultimo_erro, /Nenhum destinatário/);
    assert.equal(e[1].situacao, 'ENVIADO');
    await req('PUT', '/api/admin/notificacoes/destinatarios/ADM_VENDAS', 'adm', { emails: ['admvendas@homolog.test'] });
  });

  test('processamentos simultâneos não duplicam o aviso', async () => {
    const r = await req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados: { razao_social: 'Concorrencia', nome_fantasia: 'Polo Maranguape', cnpj: '33444555000166' } });
    await Promise.all([processar(), processar(), processar()]);
    assert.equal(mensagensDo('Polo Maranguape').length, 2);
    assert.ok(r.data.cliente.id);
  });

  test('envios simultâneos: mesmo CNPJ com chaves diferentes grava um só; mesma chave devolve o mesmo cliente', async () => {
    const dados = { razao_social: 'Simultaneo Ltda', nome_fantasia: 'Polo Pacatuba', cnpj: '66777888000199' };
    const rs = await Promise.all([
      req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados }),
      req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados }),
      req('POST', '/api/clientes/novo', 'rep_b', { chave_idempotencia: chave(), dados }),
    ]);
    assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409]);
    assert.equal((await sql("SELECT COUNT(*) AS n FROM clientes WHERE cnpj = '66777888000199'"))[0].n, 1);

    const k = chave();
    const mesmos = await Promise.all([1, 2, 3, 4].map(() =>
      req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: k, dados: { razao_social: 'Mesma Chave', nome_fantasia: 'Polo Eusebio', cnpj: '77888999000100' } })));
    assert.deepEqual(mesmos.map((r) => r.status).sort(), [200, 200, 200, 201]);
    assert.equal(new Set(mesmos.map((r) => r.data.cliente.id)).size, 1);
    await processar();
    assert.equal(mensagensDo('Polo Pacatuba').length, 2);
    assert.equal(mensagensDo('Polo Eusebio').length, 2);
  });

  test('histórico de alterações dos destinatários abre para o Admin', async () => {
    const h = await req('GET', '/api/admin/historico/notificacao_destinatarios/ADM_VENDAS', 'adm');
    assert.equal(h.status, 200);
    assert.ok(h.data.eventos.length >= 1);
    assert.equal((await req('GET', '/api/admin/historico/notificacao_destinatarios/ADM_VENDAS', 'com')).status, 403);
  });

  test('Representante não vincula o cliente novo a um grupo (decisão pendente); Comercial vincula', async () => {
    const r = await req('POST', '/api/clientes/novo', 'rep_a', { chave_idempotencia: chave(), dados: { razao_social: 'Com Grupo', nome_fantasia: 'Polo Aquiraz', cnpj: '44555666000177', grupo_id: grupoA } });
    assert.equal(r.status, 403);
    const c = await req('POST', '/api/clientes/novo', 'com', { chave_idempotencia: chave(), dados: { razao_social: 'Com Grupo', nome_fantasia: 'Polo Aquiraz', cnpj: '44555666000177', grupo_id: grupoA, vendedor_id: ids.repA } });
    assert.equal(c.status, 201);
    assert.equal(c.data.cliente.grupo_id, grupoA);
  });
});

describe('Cliente SMTP (sem dependência externa)', () => {
  test('autentica com AUTH PLAIN; senha errada é falha permanente e a senha não aparece no erro', async () => {
    const { enviarEmail } = await import('../src/utils/smtp.js');
    const s = await iniciarSmtpTeste({ exigirAuth: { usuario: 'crm', senha: 'segredo-teste' } });
    try {
      const base = { host: '127.0.0.1', port: s.porta, starttls: 'nunca', remetente: 'crm@homolog.test', usuario: 'crm' };
      const ok = await enviarEmail({ ...base, senha: 'segredo-teste' }, { para: ['a@homolog.test'], assunto: 'Teste ção', texto: 'Olá' });
      assert.match(ok.resposta, /250/);
      assert.equal(s.mensagens[0].assunto, 'Teste ção');
      assert.equal(s.mensagens[0].texto, 'Olá');
      await assert.rejects(
        enviarEmail({ ...base, senha: 'errada-xyz' }, { para: ['a@homolog.test'], assunto: 'x', texto: 'x' }),
        (e) => e.permanente === true && /autenticação/.test(e.message) && !e.message.includes('errada-xyz'));
    } finally {
      await s.encerrar();
    }
  });
});
