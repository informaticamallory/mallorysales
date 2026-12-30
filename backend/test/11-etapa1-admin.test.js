// Etapa 1 — perfis, cadastros exclusivos do Admin e preservação dos pedidos já gravados.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';
import { hojeOperacao } from '../src/utils/datas.js';

const banco = nomeBancoTeste('etapa1');
let api;
let ids;
let tok = {};
let db;
let comercialId;

const addDias = (n) => {
  const d = new Date(`${hojeOperacao()}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
};
const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  db = await conexaoBanco(banco);
  tok.adm = await api.login('adm');
  tok.rep_a = await api.login('rep_a');
  tok.rep_b = await api.login('rep_b');
  const c = await req('POST', '/api/users', 'adm', { login: 'comercial', password: SENHA_TESTE, nome: 'Comercial Um', perfil: 'GERENTE' });
  assert.equal(c.status, 201);
  comercialId = c.data.user.id;
  assert.equal((await req('PATCH', `/api/users/${ids.repA}`, 'adm', { gerenteId: comercialId })).status, 200);
  tok.com = await api.login('comercial');
});
after(async () => {
  await db?.end();
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Matriz de acessos', () => {
  test('perfis aparecem com os nomes novos; os códigos internos não mudam', async () => {
    const me = async (q) => (await req('GET', '/api/auth/me', q)).data.user;
    assert.deepEqual([(await me('adm')).perfilRotulo, (await me('com')).perfilRotulo, (await me('rep_a')).perfilRotulo], ['Admin', 'Comercial', 'Representante']);
    assert.equal((await me('rep_a')).perfil, 'VENDEDOR');
  });

  test('Comercial e Representante recebem 403 em todas as rotas de cadastro do Admin, sem alterar nada', async () => {
    await db.query("INSERT INTO ncm (codigo, descricao) VALUES ('11112222', 'NCM acesso')");
    const antes = await sql('SELECT (SELECT COUNT(*) FROM produtos) p, (SELECT COUNT(*) FROM tabelas_preco) t, (SELECT COUNT(*) FROM ncm) n, (SELECT COUNT(*) FROM ncm_ipi_vigencias) i, (SELECT COUNT(*) FROM aliquotas_cbs_ibs) a, (SELECT COUNT(*) FROM usuarios) u');
    const chamadas = [
      ['GET', '/api/admin/produtos'], ['POST', '/api/admin/produtos', { codigo: 'X1', descricao: 'X' }], ['PATCH', `/api/admin/produtos/${ids.p1}`, { descricao: 'Invadido' }],
      ['GET', '/api/admin/tabelas-preco'], ['POST', '/api/admin/tabelas-preco', { nome: 'X' }], ['PATCH', `/api/admin/tabelas-preco/${ids.tabela}`, { nome: 'X' }],
      ['GET', `/api/admin/tabelas-preco/${ids.tabela}/itens`], ['PUT', `/api/admin/tabelas-preco/${ids.tabela}/itens`, { produto_id: ids.p1, preco_base: 1 }],
      ['GET', '/api/admin/ncm'], ['POST', '/api/admin/ncm', { codigo: '99998888', descricao: 'X' }], ['PATCH', '/api/admin/ncm/11112222', { descricao: 'X' }],
      ['GET', '/api/admin/ncm/11112222/ipi'], ['POST', '/api/admin/ncm/11112222/ipi', { aliquota: 5, vigencia_inicio: '2026-01-01' }],
      ['GET', '/api/admin/cbs-ibs'], ['POST', '/api/admin/cbs-ibs', { tributo: 'CBS', aliquota: 1, vigencia_inicio: '2026-01-01' }],
      ['GET', `/api/admin/historico/produto/${ids.p1}`],
      ['GET', '/api/users'], ['POST', '/api/users', { login: 'x_inv', password: 'abcdef', nome: 'X' }], ['PATCH', `/api/users/${ids.repB}`, { perfil: 'ADMIN' }],
      ['POST', '/api/produtos', { codigo_sap: 'X2', descricao: 'X' }], ['PATCH', `/api/produtos/${ids.p1}`, { descricao: 'Invadido' }],
    ];
    for (const quem of ['com', 'rep_a']) {
      for (const [m, c, b] of chamadas) {
        const r = await req(m, c, quem, b);
        assert.equal(r.status, 403, `${quem} ${m} ${c} → ${r.status}`);
      }
    }
    const depois = await sql('SELECT (SELECT COUNT(*) FROM produtos) p, (SELECT COUNT(*) FROM tabelas_preco) t, (SELECT COUNT(*) FROM ncm) n, (SELECT COUNT(*) FROM ncm_ipi_vigencias) i, (SELECT COUNT(*) FROM aliquotas_cbs_ibs) a, (SELECT COUNT(*) FROM usuarios) u');
    assert.deepEqual(depois, antes);
    assert.equal((await sql('SELECT descricao FROM produtos WHERE id = ?', [ids.p1]))[0].descricao, 'Produto Um');
  });

  test('Comercial e Representante consultam produtos e preços aplicáveis ao cliente pela Entrada de Pedidos', async () => {
    const rep = await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'rep_a');
    assert.equal(rep.status, 200);
    assert.equal(rep.data.produtos.length, 3);
    assert.equal((await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'com')).status, 200, 'cliente da equipe');
    assert.equal((await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliB1}`, 'com')).status, 404, 'cliente fora da equipe');
    assert.equal((await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'rep_b')).status, 404, 'outra carteira');
  });
});

describe('Representantes (LANDIX)', () => {
  test('referência LANDIX é gravada, única, e a lista mostra carteira e equipe', async () => {
    assert.equal((await req('PATCH', `/api/users/${ids.repA}`, 'adm', { referenciaLandix: 'LDX-001' })).status, 200);
    const dup = await req('PATCH', `/api/users/${ids.repB}`, 'adm', { referenciaLandix: 'LDX-001' });
    assert.equal(dup.status, 409);
    const lista = (await req('GET', '/api/users', 'adm')).data.users;
    const a = lista.find((u) => u.id === ids.repA);
    assert.equal(a.referenciaLandix, 'LDX-001');
    assert.equal(a.codigoRepresentanteSap, 'RA1', 'código de referência existente preservado');
    assert.equal(a.clientesCarteira, 3);
    assert.equal(a.gerenteId, comercialId);
    assert.equal(lista.find((u) => u.id === comercialId).equipe, 1);
  });

  test('responsável Comercial precisa ter o perfil Comercial', async () => {
    const r = await req('PATCH', `/api/users/${ids.repB}`, 'adm', { gerenteId: ids.repA });
    assert.equal(r.status, 400);
    assert.match(r.data.message, /Comercial/);
  });

  test('trilha registra a alteração do representante sem a senha', async () => {
    assert.equal((await req('PATCH', `/api/users/${ids.repB}`, 'adm', { nome: 'Rep B Renomeado', password: 'nova-senha-1' })).status, 200);
    const ev = (await req('GET', `/api/admin/historico/usuario/${ids.repB}`, 'adm')).data.eventos;
    assert.equal(ev[0].acao, 'ALTERADO');
    assert.equal(ev[0].depois.nome, 'Rep B Renomeado');
    assert.equal(ev[0].depois.senha, 'alterada');
    assert.ok(!JSON.stringify(ev).includes('nova-senha-1'));
    assert.ok(!JSON.stringify(ev).includes('senha_hash'));
    await req('PATCH', `/api/users/${ids.repB}`, 'adm', { password: SENHA_TESTE });
  });
});

describe('Produtos (+ NCM)', () => {
  test('cadastra NCM e produto com NCM; NCM inexistente e código repetido são recusados', async () => {
    assert.equal((await req('POST', '/api/admin/ncm', 'adm', { codigo: '8471.30.12', descricao: 'Computadores portáteis' })).status, 201);
    assert.equal((await req('POST', '/api/admin/ncm', 'adm', { codigo: '84713012', descricao: 'Repetido' })).status, 409);
    assert.equal((await req('POST', '/api/admin/ncm', 'adm', { codigo: '123', descricao: 'Curto' })).status, 400);
    assert.equal((await req('POST', '/api/admin/produtos', 'adm', { codigo: 'N1', descricao: 'Com NCM falso', ncm_codigo: '00000000' })).status, 404);
    const p = await req('POST', '/api/admin/produtos', 'adm', { codigo: 'N1', descricao: 'Notebook', unidade: 'un', categoria: 'INFO', ncm_codigo: '84713012' });
    assert.equal(p.status, 201);
    assert.equal(p.data.produto.ncm_codigo, '84713012');
    assert.equal(p.data.produto.unidade, 'UN');
    assert.equal((await req('POST', '/api/admin/produtos', 'adm', { codigo: 'N1', descricao: 'Outro' })).status, 409);
    const lista = (await req('GET', '/api/admin/produtos?busca=8471', 'adm')).data.produtos;
    assert.deepEqual(lista.map((x) => x.codigo), ['N1']);
  });

  test('inativar produto registra antes e depois na trilha', async () => {
    const r = await req('PATCH', `/api/admin/produtos/${ids.pFora}`, 'adm', { ativo: false, ncm_codigo: '84713012' });
    assert.equal(r.status, 200);
    assert.equal(r.data.produto.ativo, false);
    const ev = (await req('GET', `/api/admin/historico/produto/${ids.pFora}`, 'adm')).data.eventos[0];
    assert.equal(ev.antes.ativo, 1);
    assert.equal(ev.depois.ativo, 0);
    assert.equal(ev.depois.ncm_codigo, '84713012');
  });
});

describe('Preços', () => {
  test('altera o preço da tabela sem mudar os pedidos já gravados', async () => {
    const pedido = (await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids))).data.pedido;
    const antes = (await req('GET', `/api/pedidos/${pedido.id}`, 'rep_a')).data.pedido;
    const r = await req('PUT', `/api/admin/tabelas-preco/${ids.tabela}/itens`, 'adm', { produto_id: ids.p2, preco_base: 77.5, desconto_max_pct: 4 });
    assert.equal(r.status, 200);
    const depois = (await req('GET', `/api/pedidos/${pedido.id}`, 'rep_a')).data.pedido;
    assert.deepEqual(depois.itens.map((i) => [i.preco_tabela, i.preco_unitario, i.valor_total]), antes.itens.map((i) => [i.preco_tabela, i.preco_unitario, i.valor_total]));
    assert.equal(Number(depois.valor_total), Number(antes.valor_total));
    const novo = (await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'rep_a')).data.produtos.find((p) => p.id === ids.p2);
    assert.equal(novo.preco_base, 77.5);
    const ev = (await req('GET', `/api/admin/tabelas-preco/${ids.tabela}/itens`, 'adm')).data.itens.find((i) => i.produto_id === ids.p2);
    assert.equal(ev.preco_minimo, 74.4);
  });

  test('preço inválido e produto inativo são recusados', async () => {
    assert.equal((await req('PUT', `/api/admin/tabelas-preco/${ids.tabela}/itens`, 'adm', { produto_id: ids.p1, preco_base: 0 })).status, 400);
    assert.equal((await req('PUT', `/api/admin/tabelas-preco/${ids.tabela}/itens`, 'adm', { produto_id: ids.p1, preco_base: 10, desconto_max_pct: 120 })).status, 400);
    assert.equal((await req('PUT', `/api/admin/tabelas-preco/${ids.tabela}/itens`, 'adm', { produto_id: ids.pFora, preco_base: 10 })).status, 400);
  });

  test('tabela nova com vigência; inativar tabela em uso exige confirmação', async () => {
    const t = await req('POST', '/api/admin/tabelas-preco', 'adm', { codigo: 'T2', nome: 'Tabela 2027', vigencia_inicio: '2027-01-01', vigencia_fim: '2026-01-01' });
    assert.equal(t.status, 400);
    const ok = await req('POST', '/api/admin/tabelas-preco', 'adm', { codigo: 'T2', nome: 'Tabela 2027', vigencia_inicio: '2027-01-01' });
    assert.equal(ok.status, 201);
    const sem = await req('PATCH', `/api/admin/tabelas-preco/${ids.tabela}`, 'adm', { ativa: false });
    assert.equal(sem.status, 409);
    assert.equal(sem.data.exige_confirmacao, true);
    assert.equal((await sql('SELECT ativa FROM tabelas_preco WHERE id = ?', [ids.tabela]))[0].ativa, 1);
    const lista = (await req('GET', '/api/admin/tabelas-preco', 'adm')).data.tabelas;
    assert.equal(lista.find((x) => x.id === ids.tabela).clientes, 4);
  });
});

describe('NCM e IPI por vigência', () => {
  const base = '/api/admin/ncm/84713012/ipi';
  let primeira;
  let futura;

  test('nova vigência encerra a anterior aberta no dia anterior', async () => {
    const a = await req('POST', base, 'adm', { aliquota: 15, vigencia_inicio: addDias(-30) });
    assert.equal(a.status, 201);
    primeira = a.data.vigencia.id;
    assert.equal(a.data.vigencia.situacao, 'VIGENTE');
    const b = await req('POST', base, 'adm', { aliquota: 9.75, vigencia_inicio: addDias(10), observacao: 'Decreto X' });
    assert.equal(b.status, 201);
    futura = b.data.vigencia.id;
    assert.equal(b.data.encerrou_anterior_id, primeira);
    const lista = (await req('GET', base, 'adm')).data.vigencias;
    const p = lista.find((v) => v.id === primeira);
    assert.equal(p.vigencia_fim, addDias(9));
    assert.equal(lista.find((v) => v.id === futura).situacao, 'FUTURA');
    const ncm = (await req('GET', '/api/admin/ncm?busca=84713012', 'adm')).data.ncm[0];
    assert.equal(ncm.ipi_vigente, 15);
  });

  test('sobreposição é recusada', async () => {
    const r = await req('POST', base, 'adm', { aliquota: 1, vigencia_inicio: addDias(-5), vigencia_fim: addDias(-1) });
    assert.equal(r.status, 409);
    assert.match(r.data.message, /já tem vigência/);
  });

  test('vigência já iniciada preserva alíquota e início; só o fim muda', async () => {
    assert.equal((await req('PATCH', `/api/admin/ipi/${primeira}`, 'adm', { aliquota: 1 })).status, 409);
    assert.equal((await req('PATCH', `/api/admin/ipi/${primeira}`, 'adm', { vigencia_inicio: addDias(-40) })).status, 409);
    assert.equal((await req('DELETE', `/api/admin/ipi/${primeira}`, 'adm')).status, 409);
    assert.equal((await req('PATCH', `/api/admin/ipi/${primeira}`, 'adm', { vigencia_fim: addDias(20) })).status, 409, 'invadiria a vigência futura');
    const ok = await req('PATCH', `/api/admin/ipi/${primeira}`, 'adm', { vigencia_fim: addDias(5), observacao: 'Ajuste' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.vigencia.aliquota, 15);
  });

  test('vigência futura pode ser corrigida ou excluída; tudo fica na trilha', async () => {
    const r = await req('PATCH', `/api/admin/ipi/${futura}`, 'adm', { aliquota: 8 });
    assert.equal(r.status, 200);
    assert.equal(r.data.vigencia.aliquota, 8);
    assert.equal((await req('DELETE', `/api/admin/ipi/${futura}`, 'adm')).status, 200);
    const ev = (await req('GET', `/api/admin/historico/ipi/${futura}`, 'adm')).data.eventos.map((e) => e.acao);
    assert.deepEqual(ev, ['EXCLUIDO', 'ALTERADO', 'CRIADO']);
    assert.equal((await sql('SELECT COUNT(*) n FROM ncm_ipi_vigencias WHERE id = ?', [primeira]))[0].n, 1);
  });
});

describe('Alíquotas de CBS e IBS', () => {
  test('CBS geral, IBS Estadual, IBS Municipal e CBS por NCM são chaves independentes', async () => {
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'CBS', aliquota: 0.9, vigencia_inicio: '2026-01-01' })).status, 201);
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'IBS', aliquota: 0.1, vigencia_inicio: '2026-01-01' })).status, 400, 'IBS sem esfera não é mais aceito');
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'IBS_UF', aliquota: 0.1, vigencia_inicio: '2026-01-01' })).status, 201);
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'IBS_MUN', aliquota: 0.05, vigencia_inicio: '2026-01-01' })).status, 201);
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'CBS', ncm_codigo: '84713012', aliquota: 0.5, vigencia_inicio: '2026-01-01' })).status, 201);
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'CBS', aliquota: 1, vigencia_inicio: '2026-06-01', vigencia_fim: '2026-06-30' })).status, 409, 'vigência com fim dentro de uma vigência aberta: sobreposição, não encerra a aberta');
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'ICMS', aliquota: 1, vigencia_inicio: '2026-01-01' })).status, 400);
    assert.equal((await req('POST', '/api/admin/cbs-ibs', 'adm', { tributo: 'IBS_UF', aliquota: 0.12345, vigencia_inicio: '2026-01-01' })).status, 400);
    const vig = (await req('GET', '/api/admin/cbs-ibs?situacao=VIGENTE', 'adm')).data.aliquotas;
    assert.deepEqual(vig.map((a) => [a.tributo, a.ncm_codigo, a.aliquota]), [['CBS', null, 0.9], ['CBS', '84713012', 0.5], ['IBS_UF', null, 0.1], ['IBS_MUN', null, 0.05]]);
  });

  test('condições de pagamento: só o Admin cadastra; prazo médio calculado pela descrição e editável', async () => {
    assert.equal((await req('GET', '/api/admin/condicoes-pagamento', 'rep_a')).status, 403);
    const nova = await req('POST', '/api/admin/condicoes-pagamento', 'adm', { descricao: '28/56 dias', codigo_sap: 'Z2856' });
    assert.equal(nova.status, 201, JSON.stringify(nova.data));
    assert.deepEqual([nova.data.descricao, nova.data.prazo_medio_dias], ['28/56 DIAS', 42]);
    const ed = await req('PATCH', `/api/admin/condicoes-pagamento/${nova.data.id}`, 'adm', { prazo_medio_dias: 55 });
    assert.equal(ed.data.prazo_medio_dias, 55);
    assert.equal((await req('POST', '/api/admin/condicoes-pagamento', 'adm', { descricao: '28/56 DIAS' })).status, 409);
    const listas = (await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'rep_a')).data;
    assert.equal(listas.condicoesPagamento.find((c) => c.descricao === '28/56 DIAS').prazo_medio_dias, 55);
    assert.equal((await req('GET', '/api/admin/config-repetir', 'adm')).data.config.repetir_validade_dias, 60);
    assert.equal((await req('PUT', '/api/admin/config-repetir', 'adm', { repetir_validade_dias: 0 })).status, 400);
    assert.equal((await req('PUT', '/api/admin/config-repetir', 'rep_a', { repetir_validade_dias: 90 })).status, 403);
  });

  test('desconto máximo com vigência: datas gravadas, fim antes do início recusado, fora da vigência vale 0%', async () => {
    const url = `/api/admin/tabelas-preco/${ids.tabela}/itens`;
    assert.equal((await req('PUT', url, 'adm', { produto_id: ids.p2, desconto_inicio: '2026-02-10', desconto_fim: '2026-02-01' })).status, 400);
    const r = await req('PUT', url, 'adm', { produto_id: ids.p2, desconto_inicio: '2020-01-01', desconto_fim: '2020-01-31' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const item = (await req('GET', url, 'adm')).data.itens.find((i) => i.produto_id === ids.p2);
    assert.deepEqual([item.desconto_inicio, item.desconto_fim, item.desconto_vigente], ['2020-01-01', '2020-01-31', false]);
    const p2 = (await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'rep_a')).data.produtos.find((p) => p.id === ids.p2);
    assert.deepEqual([p2.desconto_max_pct, p2.preco_minimo], [0, p2.preco_base]);
    await req('PUT', url, 'adm', { produto_id: ids.p2, desconto_inicio: null, desconto_fim: null });
    const depois = (await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'rep_a')).data.produtos.find((p) => p.id === ids.p2);
    assert.ok(depois.desconto_max_pct > 0, 'sem datas, o desconto vale sempre');
  });

  test('Entrada de Pedidos recebe as alíquotas gerais e só as de NCM dos produtos da tabela (estimativa na tela)', async () => {
    const r = await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, 'rep_a');
    assert.equal(r.status, 200);
    assert.ok(r.data.produtos.every((p) => 'ncm_codigo' in p));
    const chaves = r.data.aliquotasCbsIbs.map((a) => [a.tributo, a.ncm_codigo, a.aliquota]).sort();
    assert.deepEqual(chaves, [['CBS', null, 0.9], ['IBS_MUN', null, 0.05], ['IBS_UF', null, 0.1]], 'a CBS do NCM 84713012 não vem: nenhum produto da tabela tem esse NCM');
  });
});

describe('Integração SAP adiada', () => {
  test('carga de cadastros do SAP fica suspensa; o histórico continua consultável pelo Admin', async () => {
    const r = await req('POST', '/api/sap/cadastros/processar', 'adm');
    assert.equal(r.status, 409);
    assert.match(r.data.message, /suspensa/);
    assert.equal((await req('POST', '/api/sap/cadastros/enviar', 'adm', { fileName: 'PRODUTOS_1.csv', contentBase64: 'YQ==' })).status, 409);
    assert.equal((await req('GET', '/api/sap/cadastros', 'adm')).status, 200);
    assert.equal((await req('GET', '/api/sap/cadastros', 'rep_a')).status, 403);
  });
});

describe('Correções do reteste (agente de testes)', () => {
  test('F1: "Sem Comercial responsável" (gerenteId null) desvincula e o Comercial deixa de ver a carteira', async () => {
    assert.equal((await req('PATCH', `/api/users/${ids.repB}`, 'adm', { gerenteId: comercialId })).status, 200);
    assert.equal((await req('GET', `/api/carteira/clientes/${ids.cliB1}`, 'com')).status, 200);
    const r = await req('PATCH', `/api/users/${ids.repB}`, 'adm', { gerenteId: null });
    assert.equal(r.status, 200);
    assert.equal(r.data.user.gerenteId, null);
    assert.equal((await sql('SELECT gerente_id FROM usuarios WHERE id = ?', [ids.repB]))[0].gerente_id, null);
    assert.equal((await req('GET', `/api/carteira/clientes/${ids.cliB1}`, 'com')).status, 404);
    const ev = (await req('GET', `/api/admin/historico/usuario/${ids.repB}`, 'adm')).data.eventos[0];
    assert.equal(ev.antes.gerente_id, comercialId);
    assert.equal(ev.depois.gerente_id, null);
  });

  test('campo ausente mantém o valor; null limpa (referência LANDIX e código SAP)', async () => {
    await req('PATCH', `/api/users/${ids.repB}`, 'adm', { referenciaLandix: 'LDX-B' });
    await req('PATCH', `/api/users/${ids.repB}`, 'adm', { nome: 'Rep B' });
    assert.equal((await sql('SELECT referencia_landix FROM usuarios WHERE id = ?', [ids.repB]))[0].referencia_landix, 'LDX-B');
    await req('PATCH', `/api/users/${ids.repB}`, 'adm', { referenciaLandix: null });
    assert.equal((await sql('SELECT referencia_landix FROM usuarios WHERE id = ?', [ids.repB]))[0].referencia_landix, null);
    assert.equal((await sql('SELECT codigo_representante_sap FROM usuarios WHERE id = ?', [ids.repB]))[0].codigo_representante_sap, 'RB1');
  });

  test('mensagem de duplicidade diz qual campo conflitou', async () => {
    const r = await req('PATCH', `/api/users/${ids.repB}`, 'adm', { referenciaLandix: 'LDX-001' });
    assert.equal(r.status, 409);
    assert.match(r.data.message, /referência LANDIX/);
    const c = await req('PATCH', `/api/users/${ids.repB}`, 'adm', { codigoRepresentanteSap: 'RA1' });
    assert.match(c.data.message, /código de representante SAP/);
  });

  test('rota antiga /api/produtos não grava nem para o Admin (só leitura); produtos ficam na Administração', async () => {
    assert.equal((await req('GET', '/api/produtos', 'rep_a')).status, 200);
    for (const [m, c, b] of [['POST', '/api/produtos', { codigo_sap: 'Z1', descricao: 'Z' }], ['PATCH', `/api/produtos/${ids.p1}`, { descricao: 'Z' }], ['DELETE', `/api/produtos/${ids.p3}`]]) {
      const r = await req(m, c, 'adm', b);
      assert.equal(r.status, 409, `${m} ${c}`);
      assert.match(r.data.message, /Administração > Produtos/);
    }
    assert.equal((await sql('SELECT COUNT(*) n FROM produtos WHERE id = ?', [ids.p3]))[0].n, 1);
  });

  test('Agenda e Roteiro: rotas respondem 410 e o atendimento não agenda próximo contato', async () => {
    for (const [m, c] of [['GET', '/api/agenda'], ['POST', '/api/agenda'], ['GET', '/api/roteiro'], ['POST', '/api/roteiro/visitas'], ['GET', '/api/visitas/1']]) {
      assert.equal((await req(m, c, 'rep_a', m === 'POST' ? {} : undefined)).status, 410, `${m} ${c}`);
    }
    const antes = (await sql('SELECT COUNT(*) n FROM retornos'))[0].n;
    const com = await req('POST', `/api/carteira/clientes/${ids.cliA1}/interacoes`, 'rep_a', {
      canal: 'LIGACAO', resultado: 'ACOMPANHAMENTO', proxima_acao: { data: addDias(3), canal: 'LIGACAO' },
    });
    assert.equal(com.status, 400);
    const sem = await req('POST', `/api/carteira/clientes/${ids.cliA1}/interacoes`, 'rep_a', { canal: 'LIGACAO', resultado: 'ACOMPANHAMENTO', proxima_acao: null });
    assert.equal(sem.status, 201);
    assert.equal(sem.data.retorno, null);
    assert.equal((await sql('SELECT COUNT(*) n FROM retornos'))[0].n, antes);
  });

  test('produto fora da tabela ou inativo é citado pelo nome no pedido', async () => {
    const r = await req('POST', '/api/pedidos', 'rep_a', pedidoValido(ids, { itens: [{ produto_id: ids.pFora, quantidade: 1 }] }));
    assert.equal(r.status, 400);
    assert.match(r.data.message, /P999 - Fora da Tabela/);
  });
});

describe('Produto: PVP e custo standard (2026-12-30)', () => {
  test('Admin grava PVP e custo; histórico registra; valor inválido → 400; outro campo não apaga', async () => {
    const r = await req('PATCH', `/api/admin/produtos/${ids.p1}`, 'adm', { pvp: '189.9', custo_standard: 72.35 });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.produto.pvp, 189.9);
    assert.equal(r.data.produto.custo_standard, 72.35);
    const ev = (await req('GET', `/api/admin/historico/produto/${ids.p1}`, 'adm')).data.eventos[0];
    assert.equal(Number(ev.depois.custo_standard), 72.35);
    assert.equal((await req('PATCH', `/api/admin/produtos/${ids.p1}`, 'adm', { custo_standard: -1 })).status, 400);
    assert.equal((await req('PATCH', `/api/admin/produtos/${ids.p1}`, 'adm', { pvp: 1.234 })).status, 400);
    const d = await req('PATCH', `/api/admin/produtos/${ids.p1}`, 'adm', { categoria: 'INFO2' });
    assert.equal(d.data.produto.custo_standard, 72.35);
    const limpo = await req('PATCH', `/api/admin/produtos/${ids.p1}`, 'adm', { pvp: null });
    assert.equal(limpo.data.produto.pvp, null);
  });

  test('custo e PVP não saem para Comercial e Representante (Entrada de Pedidos) e o cadastro segue 403', async () => {
    for (const quem of ['rep_a', 'com']) {
      const r = await req('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, quem);
      assert.equal(r.status, 200);
      assert.ok(!JSON.stringify(r.data).includes('custo_standard'), quem);
      assert.equal((await req('PATCH', `/api/admin/produtos/${ids.p1}`, quem, { custo_standard: 1 })).status, 403);
    }
  });
});
