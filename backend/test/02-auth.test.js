// Critério 4: login válido, credenciais incorretas, token inválido ou expirado, acesso sem autenticação.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';

const banco = nomeBancoTeste('auth');
let api;
let ids;

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Critério 4 — autenticação', () => {
  test('login válido devolve token e dados do usuário vindos do banco', async () => {
    const r = await api.api('POST', '/api/auth/login', { body: { login: 'REP_A ', password: SENHA_TESTE } });
    assert.equal(r.status, 200);
    assert.match(r.data.token, /^[A-Za-z0-9_-]{40,}$/);
    assert.equal(r.data.user.login, 'rep_a');
    assert.equal(r.data.user.perfil, 'VENDEDOR');
    assert.equal(r.data.user.codigoRepresentanteSap, 'RA1');
    assert.equal(r.data.user.senha_hash, undefined);
    const me = await api.api('GET', '/api/auth/me', { token: r.data.token });
    assert.equal(me.status, 200);
    assert.equal(me.data.user.id, ids.repA);
  });

  test('senha errada, login inexistente e campos vazios: 401 com a mesma mensagem', async () => {
    const errada = await api.api('POST', '/api/auth/login', { body: { login: 'rep_a', password: 'errada' } });
    const inexistente = await api.api('POST', '/api/auth/login', { body: { login: 'ninguem', password: SENHA_TESTE } });
    const vazio = await api.api('POST', '/api/auth/login', { body: { login: 'rep_a', password: '' } });
    for (const r of [errada, inexistente, vazio]) {
      assert.equal(r.status, 401);
      assert.equal(r.data.message, 'Login ou senha inválidos.');
      assert.equal(r.data.token, undefined);
    }
  });

  test('sem token, token malformado ou desconhecido: 401', async () => {
    assert.equal((await api.api('GET', '/api/pedidos')).status, 401);
    assert.equal((await api.api('GET', '/api/clientes', { headers: { Authorization: 'Bearer xyz' } })).status, 401);
    assert.equal((await api.api('GET', '/api/clientes', { token: 'A'.repeat(43) })).status, 401);
    assert.equal((await api.api('GET', '/api/users', { headers: { Authorization: 'Basic abc' } })).status, 401);
  });

  test('cabeçalhos X-User-Id / X-User-Perfil não autenticam nem elevam perfil', async () => {
    const semToken = await api.api('GET', '/api/clientes', { headers: { 'X-User-Id': String(ids.admin), 'X-User-Perfil': 'ADMIN' } });
    assert.equal(semToken.status, 401);
    const token = await api.login('rep_a');
    const comToken = await api.api('GET', '/api/users', { token, headers: { 'X-User-Id': String(ids.admin), 'X-User-Perfil': 'ADMIN' } });
    assert.equal(comToken.status, 403);
    const clientes = await api.api('GET', '/api/clientes', { token, headers: { 'X-User-Id': String(ids.repB) } });
    assert.ok(clientes.data.clientes.every((c) => c.vendedor_id === ids.repA));
  });

  test('token expirado: 401', async () => {
    const token = await api.login('rep_a');
    const conn = await conexaoBanco(banco);
    await conn.query('UPDATE sessoes SET expira_em = DATE_SUB(NOW(), INTERVAL 1 MINUTE) WHERE usuario_id = ?', [ids.repA]);
    await conn.end();
    const r = await api.api('GET', '/api/pedidos', { token });
    assert.equal(r.status, 401);
    assert.match(r.data.message, /expirada/);
  });

  test('logout revoga o token', async () => {
    const token = await api.login('rep_b');
    assert.equal((await api.api('POST', '/api/auth/logout', { token })).status, 200);
    assert.equal((await api.api('GET', '/api/auth/me', { token })).status, 401);
  });

  test('usuário desativado perde o acesso, inclusive com token já emitido', async () => {
    const tokenRep = await api.login('rep_sem_codigo');
    const tokenAdm = await api.login('adm');
    const r = await api.api('PATCH', `/api/users/${ids.repSemCodigo}`, { token: tokenAdm, body: { ativo: false } });
    assert.equal(r.status, 200);
    assert.equal((await api.api('GET', '/api/pedidos', { token: tokenRep })).status, 401);
    assert.equal((await api.api('POST', '/api/auth/login', { body: { login: 'rep_sem_codigo', password: SENHA_TESTE } })).status, 401);
    await api.api('PATCH', `/api/users/${ids.repSemCodigo}`, { token: tokenAdm, body: { ativo: true } });
  });

  test('troca de senha pelo admin grava hash e encerra sessões antigas', async () => {
    const tokenAntigo = await api.login('rep_b');
    const tokenAdm = await api.login('adm');
    const novaSenha = `${SENHA_TESTE}-nova`;
    assert.equal((await api.api('PATCH', `/api/users/${ids.repB}`, { token: tokenAdm, body: { password: novaSenha } })).status, 200);
    assert.equal((await api.api('GET', '/api/auth/me', { token: tokenAntigo })).status, 401);
    assert.equal((await api.api('POST', '/api/auth/login', { body: { login: 'rep_b', password: novaSenha } })).status, 200);
    const conn = await conexaoBanco(banco);
    const [[u]] = await conn.query('SELECT senha_hash FROM usuarios WHERE id = ?', [ids.repB]);
    await conn.end();
    assert.match(u.senha_hash, /^scrypt\$/);
    assert.ok(!u.senha_hash.includes(novaSenha));
    await api.api('PATCH', `/api/users/${ids.repB}`, { token: tokenAdm, body: { password: SENHA_TESTE } });
  });

  test('administração de usuários é exclusiva do ADMIN', async () => {
    const token = await api.login('rep_a');
    assert.equal((await api.api('GET', '/api/users', { token })).status, 403);
    assert.equal((await api.api('POST', '/api/users', { token, body: { login: 'x', nome: 'x', password: '123456' } })).status, 403);
    const adm = await api.login('adm');
    const lista = await api.api('GET', '/api/users', { token: adm });
    assert.equal(lista.status, 200);
    assert.ok(lista.data.users.every((u) => u.senha_hash === undefined));
  });

  test('CORS só libera origens configuradas', async () => {
    const liberada = await fetch(`${api.url}/api/health`, { headers: { Origin: 'http://localhost:5173' } });
    assert.equal(liberada.headers.get('access-control-allow-origin'), 'http://localhost:5173');
    const outra = await fetch(`${api.url}/api/health`, { headers: { Origin: 'http://malicioso.example' } });
    assert.equal(outra.headers.get('access-control-allow-origin'), null);
  });
});
