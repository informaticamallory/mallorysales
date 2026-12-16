// Gerente com vários códigos = um usuário: a importação junta as linhas do mesmo e-mail (BH2 + BG6), cria as
// equipes, liga cada representante à equipe da linha de gerente acima, junta o usuário separado que já existia;
// login por e-mail, senha provisória com troca obrigatória e árvore da equipe.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('gerente_equipes');
let api;
let db;
let ids;
const tok = {};
const req = (metodo, caminho, token, body) => api.api(metodo, caminho, { token, body });
const sql = async (q, p) => (await db.query(q, p))[0];
let antigoBg6;

const CSV = [
  'RESP.;NOME REPRESENTAÇÃO;CÓD.;EQUIPE DE VENDAS;GERENTE/REPRESENTANTE;CARGO;UF/REGIÃO;E-MAIL',
  'PASCIFICO;PASC GERENCIA;BH2;NORDESTE 1;PASCIFICO;GERENTE;NORDESTE;pasc@homolog.test',
  'PASCIFICO;REPRES NE;X01;NORDESTE 1;FULANO;REPRESENTANTE;BA;',
  'PASCIFICO;PASC GERENCIA;BG6;NORTE 1;PASCIFICO;GERENTE;NORTE;pasc@homolog.test',
  'PASCIFICO;REPRES NO;Y01;NORTE 1;CICLANO;REPRESENTANTE;PA;',
].join('\n');
const arquivo = { nome_arquivo: 'contatos.csv', conteudo_base64: Buffer.from(CSV).toString('base64') };

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  db = await conexaoBanco(banco);
  tok.adm = await api.login('adm');
  // Situação de produção: o código BG6 já é um usuário separado, com cliente na carteira.
  const [r] = await db.query("INSERT INTO usuarios (login, senha_hash, nome, perfil, ativo, codigo_representante_sap, email) VALUES ('bg6', 'x', 'PASC BG6', 'GERENTE', 1, 'BG6', 'pasc@homolog.test')");
  antigoBg6 = r.insertId;
  await db.query('UPDATE clientes SET vendedor_id = ? WHERE id = ?', [antigoBg6, ids.cliB1]);
});
after(async () => {
  await db?.end();
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Gerente com vários códigos', () => {
  let gerenteId;

  test('prévia: o segundo código do mesmo e-mail é juntado; representantes vão para a equipe da linha de cima', async () => {
    const r = await req('POST', '/api/users/importar?modo=previa', tok.adm, arquivo);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const porCodigo = Object.fromEntries(r.data.linhas.map((l) => [l.codigo, l]));
    assert.equal(porCodigo.BH2.acao, 'CRIAR');
    assert.equal(porCodigo.BG6.acao, 'JUNTAR');
    assert.match(porCodigo.X01.gerente, /\(BH2\)/);
    assert.match(porCodigo.Y01.gerente, /\(BG6\)/);
    assert.equal(r.data.resumo.juntar, 1);
  });

  test('aplicar: um usuário, duas equipes, usuário antigo desativado e carteira movida', async () => {
    const r = await req('POST', '/api/users/importar?modo=aplicar', tok.adm, arquivo);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const ativos = await sql("SELECT id, codigo_representante_sap FROM usuarios WHERE email = 'pasc@homolog.test' AND ativo = 1");
    assert.equal(ativos.length, 1);
    gerenteId = ativos[0].id;
    assert.equal(ativos[0].codigo_representante_sap, 'BH2');
    const equipes = await sql('SELECT codigo_sap, gerente_id, nome FROM gerente_equipes ORDER BY codigo_sap');
    assert.deepEqual(equipes.map((e) => [e.codigo_sap, e.gerente_id, e.nome]), [['BG6', gerenteId, 'NORTE 1'], ['BH2', gerenteId, 'NORDESTE 1']]);
    const reps = await sql("SELECT codigo_representante_sap AS c, gerente_id, equipe_sap FROM usuarios WHERE codigo_representante_sap IN ('X01','Y01') ORDER BY c");
    assert.deepEqual(reps.map((x) => [x.c, x.gerente_id, x.equipe_sap]), [['X01', gerenteId, 'BH2'], ['Y01', gerenteId, 'BG6']]);
    const [antigo] = await sql('SELECT ativo, codigo_representante_sap FROM usuarios WHERE id = ?', [antigoBg6]);
    assert.equal(antigo.ativo, 0);
    assert.equal(antigo.codigo_representante_sap, null);
    const [cli] = await sql('SELECT vendedor_id FROM clientes WHERE id = ?', [ids.cliB1]);
    assert.equal(cli.vendedor_id, gerenteId);
    // Reimportar a mesma planilha não muda nada.
    const de_novo = await req('POST', '/api/users/importar?modo=previa', tok.adm, arquivo);
    assert.equal(de_novo.data.resumo.criar + de_novo.data.resumo.atualizar + de_novo.data.resumo.juntar, 0, JSON.stringify(de_novo.data.resumo));
  });

  test('senha provisória: entra pelo e-mail, só usa o sistema depois de trocar', async () => {
    const definir = await req('PUT', `/api/users/${gerenteId}`, tok.adm, { password: 'provisoria1', trocarSenha: true });
    assert.equal(definir.status, 200, JSON.stringify(definir.data));
    const entrou = await req('POST', '/api/auth/login', null, { login: 'PASC@homolog.test', password: 'provisoria1' });
    assert.equal(entrou.status, 200);
    assert.equal(entrou.data.user.trocarSenha, true);
    const t = entrou.data.token;
    const bloqueado = await req('GET', '/api/equipe/arvore', t);
    assert.equal(bloqueado.status, 403);
    assert.equal(bloqueado.data.codigo, 'TROCAR_SENHA');
    assert.equal((await req('GET', '/api/auth/me', t)).status, 200);
    assert.equal((await req('POST', '/api/auth/trocar-senha', t, { senha_atual: 'errada', nova_senha: 'minhasenha9' })).status, 400);
    assert.equal((await req('POST', '/api/auth/trocar-senha', t, { senha_atual: 'provisoria1', nova_senha: 'minhasenha9' })).status, 200);
    tok.ger = t;
    const me = await req('GET', '/api/auth/me', t);
    assert.equal(me.data.user.trocarSenha, false);
    assert.equal((await req('POST', '/api/auth/login', null, { login: 'pasc@homolog.test', password: 'minhasenha9' })).status, 200);
  });

  test('árvore: o gerente vê as duas equipes com os representantes e abre os clientes', async () => {
    const r = await req('GET', '/api/equipe/arvore', tok.ger);
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.gerentes.length, 1);
    const g = r.data.gerentes[0];
    assert.deepEqual(g.equipes.map((e) => [e.codigo, e.representantes.map((x) => x.codigo)]), [['BH2', ['X01']], ['BG6', ['Y01']]]);
    assert.equal(g.carteira_propria.clientes, 1);
    const cli = await req('GET', `/api/equipe/representantes/${gerenteId}/clientes`, tok.ger);
    assert.deepEqual(cli.data.clientes.map((c) => c.id), [ids.cliB1]);
    // Representante não usa a árvore; e não abre clientes de fora da carteira.
    const rep = await api.login('rep_a');
    assert.equal((await req('GET', '/api/equipe/arvore', rep)).status, 403);
    assert.equal((await req('GET', `/api/equipe/representantes/${gerenteId}/clientes`, rep)).status, 404);
    // Admin vê todos os gerentes.
    const adm = await req('GET', '/api/equipe/arvore', tok.adm);
    assert.ok(adm.data.gerentes.some((x) => x.id === gerenteId));
  });
});
