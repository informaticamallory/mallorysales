// Grupo de clientes define o representante e a tabela de preço padrão (opção A): só preenche o que falta,
// acompanha o grupo e é desfeito quando o cliente sai do grupo. Só o Admin define esses campos.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('grupo_carteira');
let api;
let db;
let ids;
const tok = {};
const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];
const cliente = async (id) => (await sql('SELECT vendedor_id, vendedor_pelo_grupo, tabela_preco_id, tabela_pelo_grupo FROM clientes WHERE id = ?', [id]))[0];
let solto;
let grupoId;

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  db = await conexaoBanco(banco);
  tok.adm = await api.login('adm');
  tok.rep_a = await api.login('rep_a');
  const [r] = await db.query("INSERT INTO clientes (codigo_sap, razao_social, nome) VALUES ('SOLTO', 'Polo do Eletro', 'Polo do Eletro')");
  solto = r.insertId;
});
after(async () => {
  await db?.end();
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Grupo de clientes: representante e tabela padrão', () => {
  test('Admin cria o grupo com representante e tabela; representante sem código SAP é recusado', async () => {
    const ruim = await req('POST', '/api/grupos-clientes', 'adm', { nome: 'Rede X', vendedor_id: ids.repSemCodigo });
    assert.equal(ruim.status, 400);
    const r = await req('POST', '/api/grupos-clientes', 'adm', { nome: 'Rede X', vendedor_id: ids.repA, tabela_preco_id: ids.tabela });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    grupoId = r.data.grupo.id;
    const arv = await req('GET', '/api/grupos-clientes/arvore', 'adm');
    const g = arv.data.grupos.find((x) => x.id === grupoId);
    assert.equal(g.representante, 'RA1 - Rep A');
    assert.equal(g.tabela_preco, 'Tabela Teste');
    assert.equal(arv.data.permissoes.definir_carteira_grupo, true);
  });

  test('cliente sem representante e sem tabela recebe os do grupo e entra na carteira', async () => {
    assert.equal((await req('GET', `/api/polos/${solto}/visao`, 'rep_a')).status, 404);
    assert.equal((await req('PUT', `/api/polos/${solto}/grupo`, 'adm', { grupo_id: grupoId })).status, 200);
    assert.deepEqual(await cliente(solto), { vendedor_id: ids.repA, vendedor_pelo_grupo: 1, tabela_preco_id: ids.tabela, tabela_pelo_grupo: 1 });
    assert.equal((await req('GET', `/api/polos/${solto}/visao`, 'rep_a')).status, 200, 'agora está na carteira do Rep A');
  });

  test('cliente com representante próprio mantém o dele; só a tabela vazia vem do grupo', async () => {
    await sql('UPDATE clientes SET vendedor_id = ? WHERE id = ?', [ids.repB, ids.cliASemTabela]);
    assert.equal((await req('PUT', `/api/polos/${ids.cliASemTabela}/grupo`, 'adm', { grupo_id: grupoId })).status, 200);
    assert.deepEqual(await cliente(ids.cliASemTabela), { vendedor_id: ids.repB, vendedor_pelo_grupo: 0, tabela_preco_id: ids.tabela, tabela_pelo_grupo: 1 });
  });

  test('trocar o representante do grupo move só quem seguia o grupo', async () => {
    const r = await req('PATCH', `/api/grupos-clientes/${grupoId}`, 'adm', { vendedor_id: ids.repB });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.aplicados.representante, 1);
    assert.equal((await cliente(solto)).vendedor_id, ids.repB);
    assert.equal((await cliente(ids.cliASemTabela)).vendedor_id, ids.repB);
    await req('PATCH', `/api/grupos-clientes/${grupoId}`, 'adm', { vendedor_id: ids.repA });
    assert.equal((await cliente(ids.cliASemTabela)).vendedor_id, ids.repB, 'representante próprio não segue o grupo');
  });

  test('Admin definindo o representante no cliente faz o cliente deixar de seguir o grupo', async () => {
    const r = await req('PATCH', `/api/clientes/${solto}`, 'adm', { vendedor_id: ids.repB });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal((await cliente(solto)).vendedor_pelo_grupo, 0);
    await req('PATCH', `/api/grupos-clientes/${grupoId}`, 'adm', { vendedor_id: ids.repA });
    assert.equal((await cliente(solto)).vendedor_id, ids.repB);
    await sql('UPDATE clientes SET vendedor_id = NULL, vendedor_pelo_grupo = 0 WHERE id = ?', [solto]);
    await req('PATCH', `/api/grupos-clientes/${grupoId}`, 'adm', { vendedor_id: null });
    await req('PATCH', `/api/grupos-clientes/${grupoId}`, 'adm', { vendedor_id: ids.repA });
    assert.equal((await cliente(solto)).vendedor_id, ids.repA, 'vazio volta a receber do grupo');
  });

  test('sair do grupo desfaz o que veio dele; só o Admin define representante e tabela do grupo', async () => {
    assert.equal((await req('PUT', `/api/polos/${solto}/grupo`, 'adm', { grupo_id: null })).status, 200);
    assert.deepEqual(await cliente(solto), { vendedor_id: null, vendedor_pelo_grupo: 0, tabela_preco_id: null, tabela_pelo_grupo: 0 });
    assert.equal((await cliente(ids.cliASemTabela)).vendedor_id, ids.repB);
    assert.equal((await req('PATCH', `/api/grupos-clientes/${grupoId}`, 'rep_a', { vendedor_id: ids.repB })).status, 403);
    const trilha = await sql("SELECT acao FROM cadastro_eventos WHERE entidade = 'polo_grupo' AND entidade_id = ?", [String(solto)]);
    assert.equal(trilha.length, 2);
  });
});
