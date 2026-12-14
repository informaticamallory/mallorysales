// Perfis de acesso (permissões) e áreas: gerente x área, "ver todas as áreas" e permissões no backend.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';

const banco = nomeBancoTeste('perfis');
let api;
let ids;
let db;
let painel;
const tok = {};
const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const perfilId = (nome) => painel.perfis.find((p) => p.nome === nome).id;
const exportar = (quem) => req('GET', '/api/relatorios/pedidos.xlsx?de=2026-01-01&ate=2026-12-31', quem);

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  db = await conexaoBanco(banco);
  tok.adm = await api.login('adm');
  tok.rep_a = await api.login('rep_a');
  tok.rep_b = await api.login('rep_b');
});
after(async () => {
  await db?.end();
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Perfis de acesso e áreas', () => {
  test('painel só para o Admin, com os perfis iniciais e o catálogo de permissões', async () => {
    assert.equal((await req('GET', '/api/admin/perfis', 'rep_a')).status, 403);
    const r = await req('GET', '/api/admin/perfis', 'adm');
    assert.equal(r.status, 200);
    painel = r.data;
    assert.deepEqual(painel.perfis.map((p) => p.nome).sort(), ['Admin', 'Analista', 'Gerente', 'Gerente Nacional', 'Representante']);
    assert.ok(painel.perfis.find((p) => p.nome === 'Gerente Nacional').permissoes.includes('ver_todas_areas'));
    assert.ok(painel.permissoes.some((p) => p.chave === 'aprovar_pedidos'));
  });

  test('o perfil Admin não muda de tipo; permissão desconhecida é ignorada', async () => {
    const a = await req('PATCH', `/api/admin/perfis/${perfilId('Admin')}`, 'adm', { nome: 'Admin', base: 'GERENTE' });
    assert.equal(a.status, 400);
    const n = await req('POST', '/api/admin/perfis', 'adm', { nome: 'Rep sem exportação', base: 'VENDEDOR', permissoes: ['gerir_metas', 'inventada'] });
    assert.equal(n.status, 201);
    const p = (await req('GET', '/api/admin/perfis', 'adm')).data.perfis.find((x) => x.id === n.data.id);
    assert.deepEqual(p.permissoes, ['gerir_metas']);
  });

  test('Representante com "ver todas as áreas" vê outras carteiras, mas não a Administração', async () => {
    const n = await req('POST', '/api/admin/perfis', 'adm', { nome: 'Rep nacional', base: 'VENDEDOR', permissoes: ['ver_todas_areas', 'exportar_relatorios'] });
    const u = await req('POST', '/api/users', 'adm', { login: 'rep_nac', password: SENHA_TESTE, nome: 'Rep Nacional', perfilAcessoId: n.data.id });
    assert.equal(u.data.user.perfil, 'VENDEDOR');
    tok.repnac = await api.login('rep_nac');
    assert.equal((await req('GET', `/api/clientes/${ids.cliB1}/cadastro`, 'repnac')).status, 200);
    assert.equal((await req('GET', '/api/users', 'repnac')).status, 403);
    assert.equal((await req('GET', `/api/clientes/${ids.cliB1}/cadastro`, 'rep_a')).status, 404, 'Representante comum continua só com a própria carteira');
  });

  test('gerente vê só as carteiras da área dele', async () => {
    painel = (await req('GET', '/api/admin/perfis', 'adm')).data;
    const area = await req('POST', '/api/admin/areas', 'adm', { nome: 'Sul', membros: [ids.repA] });
    assert.equal(area.status, 201);
    const g = await req('POST', '/api/users', 'adm', {
      login: 'ger_sul', password: SENHA_TESTE, nome: 'Gerente Sul', perfilAcessoId: perfilId('Gerente'), areaIds: [area.data.id],
    });
    assert.equal(g.status, 201, JSON.stringify(g.data));
    assert.equal(g.data.user.perfil, 'GERENTE', 'o tipo vem do perfil de acesso');
    tok.ger = await api.login('ger_sul');
    assert.equal((await req('GET', `/api/clientes/${ids.cliA1}/cadastro`, 'ger')).status, 200);
    assert.equal((await req('GET', `/api/clientes/${ids.cliB1}/cadastro`, 'ger')).status, 404);
    const me = await req('GET', '/api/auth/me', 'ger');
    assert.ok(me.data.user.permissoes.includes('aprovar_pedidos'));
    assert.equal(me.data.user.carteiraIds, undefined, 'carteira não vai para o navegador');
  });

  test('com "ver todas as áreas" vê todas as carteiras, mas continua sem Administração', async () => {
    const gid = (await db.query("SELECT id FROM usuarios WHERE login = 'ger_sul'"))[0][0].id;
    const r = await req('PATCH', `/api/users/${gid}`, 'adm', { perfilAcessoId: perfilId('Gerente Nacional') });
    assert.equal(r.status, 200);
    assert.equal((await req('GET', `/api/clientes/${ids.cliB1}/cadastro`, 'ger')).status, 200);
    assert.equal((await req('GET', '/api/users', 'ger')).status, 403);
  });

  test('permissão de exportar vale no backend', async () => {
    const semExport = painel.perfis.find((p) => p.nome === 'Rep sem exportação') ?? (await req('GET', '/api/admin/perfis', 'adm')).data.perfis.find((p) => p.nome === 'Rep sem exportação');
    await req('PATCH', `/api/users/${ids.repB}`, 'adm', { perfilAcessoId: semExport.id });
    assert.equal((await exportar('rep_b')).status, 403);
    assert.notEqual((await exportar('rep_a')).status, 403, 'sem perfil atribuído vale o padrão (pode exportar)');
  });

  test('perfil com usuários não pode ser desativado', async () => {
    const r = await req('PATCH', `/api/admin/perfis/${perfilId('Gerente Nacional')}`, 'adm', { nome: 'Gerente Nacional', ativo: false });
    assert.equal(r.status, 400);
  });
});
