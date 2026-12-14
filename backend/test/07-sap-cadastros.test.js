// Fase 1 — carga de cadastros do SAP (critérios 5, 6 e 7).
import { after, before, describe, test } from 'node:test';
// Etapa 1: Agenda e Roteiro saíram do fluxo (rotas respondem 410). Estes testes cobrem o mecanismo preservado.
process.env.AGENDA = 'ativa';
// Etapa 1: a carga de cadastros do SAP fica suspensa por padrão; estes testes cobrem o mecanismo existente.
process.env.SAP_CADASTROS = 'ativo';
import assert from 'node:assert/strict';
import { access, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, pedidoValido, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('sapcad');
let api;
let ids;
let tokA;
let tokB;
let tokAdm;

async function sql(query, params) {
  const conn = await conexaoBanco(banco);
  const [rows] = await conn.query(query, params);
  await conn.end();
  return rows;
}
const contar = async (tabela) => Number((await sql(`SELECT COUNT(*) n FROM ${tabela}`))[0].n);
const entrada = () => join(api.sapDir, 'cadastros', 'entrada');
async function colocar(nome, linhas) {
  await mkdir(entrada(), { recursive: true });
  await writeFile(join(entrada(), nome), `﻿${linhas.join('\r\n')}\r\n`, 'utf8');
}
const processar = () => api.api('POST', '/api/sap/cadastros/processar', { token: tokAdm });
const enviar = (nome, linhas) => api.api('POST', '/api/sap/cadastros/enviar', {
  token: tokAdm, body: { fileName: nome, contentBase64: Buffer.from(linhas.join('\n'), 'utf8').toString('base64') },
});
const porTipo = (cargas) => Object.fromEntries(cargas.map((c) => [c.tipo, c]));

const CONDICOES = ['codigo;descricao;ativo', '001;À VISTA;S', '028;28 DDL;S', '045;45 DIAS;S'];
const PRODUTOS = ['codigo;descricao;unidade;grupo;ativo', 'P001;Produto Um SAP;UN;GRUPO A;S', 'P100;Produto Novo Cem;CX;GRUPO NOVO;S', 'P101;Produto Novo Cento e Um;UN;GRUPO NOVO;S'];
const TABELAS = ['codigo;nome;vigencia_inicio;vigencia_fim;ativo', 'T01;Tabela Teste;01/01/2026;31/12/2027;S', 'T02;Tabela Norte;2026-01-01;;S'];
const PRECOS = ['tabela;produto;preco;desconto_max_pct', 'T01;P001;110,50;10', 'T01;P100;1.250,00;5', 'T02;P101;30;0'];
const CLIENTES = [
  'codigo;razao_social;nome_fantasia;cnpj;cidade;uf;tabela_preco;condicao_pagamento;representante;ativo;ultima_compra',
  'CA1;Cliente A1 Atualizado;Fantasia A1;11.111.111/0001-11;Curitiba;PR;T01;028;RA1;S;15/11/2026',
  'CB1;Cliente B1;;;Londrina;pr;T01;001;RA1;S;',
  'CN1;Cliente Novo SAP;Novo;22.222.222/0001-22;Maringá;PR;T02;045;RB1;S;',
  'CN2;Cliente Sem Representante;;;Cascavel;PR;T02;;R99;S;',
];

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco, { codigoCondicao: null }); // as condições ganham código pela carga
  api = await subirApi(banco);
  [tokA, tokB, tokAdm] = [await api.login('rep_a'), await api.login('rep_b'), await api.login('adm')];
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Critério 5 — carga insere/atualiza e reprocessar não duplica', () => {
  let pedidoAntigo;
  let interacaoId;
  let retornoId;

  before(async () => {
    // Histórico do CRM antes da carga (critério 7).
    pedidoAntigo = (await api.api('POST', '/api/pedidos', { token: tokA, body: pedidoValido(ids, { itens: [{ produto_id: ids.p1, quantidade: 2 }] }) })).data.pedido;
    const r = await api.api('POST', `/api/carteira/clientes/${ids.cliA1}/interacoes`, {
      token: tokA, body: { canal: 'VISITA', resultado: 'ACOMPANHAMENTO', observacao: 'antes da carga', proxima_acao: { data: '2099-01-10', canal: 'LIGACAO' } },
    });
    interacaoId = r.data.interacao.id;
    retornoId = r.data.retorno.id;
  });

  test('só o admin opera as cargas', async () => {
    assert.equal((await api.api('GET', '/api/sap/cadastros', { token: tokA })).status, 403);
    assert.equal((await api.api('POST', '/api/sap/cadastros/processar', { token: tokA })).status, 403);
  });

  test('primeira carga completa pela pasta de entrada', async () => {
    await colocar('CLIENTES_20261210.csv', CLIENTES);
    await colocar('PRECOS_20261210.csv', PRECOS);
    await colocar('PRODUTOS_20261210.csv', PRODUTOS);
    await colocar('TABELAS_PRECO_20261210.csv', TABELAS);
    await colocar('CONDICOES_PAGAMENTO_20261210.csv', CONDICOES);
    await colocar('LEIA-ME.csv', ['x']);
    const r = await processar();
    assert.equal(r.status, 200, JSON.stringify(r.data));
    // ordem das dependências
    assert.deepEqual(r.data.cargas.map((c) => c.tipo), ['CONDICOES_PAGAMENTO', 'PRODUTOS', 'TABELAS_PRECO', 'PRECOS', 'CLIENTES']);
    assert.deepEqual(r.data.ignorados, ['LEIA-ME.csv']);
    const c = porTipo(r.data.cargas);
    assert.ok(Object.values(c).every((x) => x.status === 'SUCESSO'), JSON.stringify(r.data.cargas.map((x) => [x.tipo, x.status, x.mensagem])));
    // À VISTA já existia sem código: foi vinculada, não duplicada
    assert.deepEqual([c.CONDICOES_PAGAMENTO.inseridos, c.CONDICOES_PAGAMENTO.atualizados], [2, 1]);
    assert.deepEqual([c.PRODUTOS.inseridos, c.PRODUTOS.atualizados], [2, 1]);
    assert.deepEqual([c.TABELAS_PRECO.inseridos, c.TABELAS_PRECO.atualizados], [1, 1]); // "Tabela Teste" vinculada pelo nome
    assert.deepEqual([c.PRECOS.inseridos, c.PRECOS.atualizados], [2, 1]);
    assert.deepEqual([c.CLIENTES.inseridos, c.CLIENTES.atualizados], [2, 2]);
    assert.equal((await readdir(entrada())).join(), 'LEIA-ME.csv');

    const [cond] = await sql("SELECT COUNT(*) n FROM condicoes_pagamento WHERE descricao = 'À VISTA'");
    assert.equal(cond.n, 1);
    const [preco] = await sql('SELECT preco_base, desconto_max_pct FROM tabela_preco_itens WHERE tabela_preco_id = ? AND produto_id = ?', [ids.tabela, ids.p1]);
    assert.deepEqual([Number(preco.preco_base), Number(preco.desconto_max_pct)], [110.5, 10]);
    const [p100] = await sql("SELECT tpi.preco_base FROM tabela_preco_itens tpi JOIN produtos p ON p.id = tpi.produto_id WHERE p.codigo_sap = 'P100'");
    assert.equal(Number(p100.preco_base), 1250);
  });

  test('carteira: representante do SAP só vale para cliente novo; divergência fica visível', async () => {
    const [novo] = await sql("SELECT vendedor_id, tabela_preco_id, condicao_pagamento FROM clientes WHERE codigo_sap = 'CN1'");
    assert.equal(novo.vendedor_id, ids.repB);
    assert.equal(novo.condicao_pagamento, '45 DIAS');
    const [semRep] = await sql("SELECT vendedor_id FROM clientes WHERE codigo_sap = 'CN2'");
    assert.equal(semRep.vendedor_id, null);
    const [b1] = await sql('SELECT vendedor_id, representante_sap, uf FROM clientes WHERE id = ?', [ids.cliB1]);
    assert.equal(b1.vendedor_id, ids.repB); // carteira preservada
    assert.equal(b1.representante_sap, 'RA1');
    assert.equal(b1.uf, 'PR');
    const painel = await api.api('GET', '/api/sap/cadastros', { token: tokAdm });
    assert.ok(painel.data.divergencias.some((d) => d.id === ids.cliB1 && d.representante_sap === 'RA1'));
    assert.ok(painel.data.sem_carteira.some((d) => d.codigo_sap === 'CN2'));
    assert.ok(!painel.data.divergencias.some((d) => d.codigo_sap === 'CN2'), 'sem carteira não é divergência');
    const cargaClientes = painel.data.cargas.find((x) => x.tipo === 'CLIENTES');
    const detalhe = await api.api('GET', `/api/sap/cadastros/cargas/${cargaClientes.id}`, { token: tokAdm });
    const avisos = detalhe.data.ocorrencias.filter((o) => o.nivel === 'AVISO').map((o) => `${o.chave}: ${o.mensagem}`).join('\n');
    assert.match(avisos, /CB1: Divergência de carteira/);
    assert.match(avisos, /CN2: Representante R99 não cadastrado/);
    // rep B não vê CN2 (sem carteira) e passa a ver CN1
    const carteiraB = await api.api('GET', '/api/carteira', { token: tokB });
    const codigos = carteiraB.data.clientes.map((c) => c.codigo_sap).sort();
    assert.deepEqual(codigos, ['CB1', 'CN1']);
    // ficha do admin explica a divergência
    const ficha = await api.api('GET', `/api/carteira/clientes/${ids.cliB1}`, { token: tokAdm });
    assert.match(ficha.data.cliente.divergencia_representante, /SAP informa o representante RA1/);
  });

  test('última compra do SAP alimenta a situação de compra', async () => {
    const a1 = await api.api('GET', `/api/carteira/clientes/${ids.cliA1}`, { token: tokA });
    // pedido do CRM de hoje é mais recente que 15/11/2026 enviado pelo SAP
    assert.equal(a1.data.compra.situacao, 'COM_COMPRA');
    const cn1 = (await sql("SELECT id FROM clientes WHERE codigo_sap = 'CN1'"))[0].id;
    const fichaCn1 = await api.api('GET', `/api/carteira/clientes/${cn1}`, { token: tokB });
    assert.equal(fichaCn1.data.compra.situacao, 'SEM_COMPRA');
  });

  test('reprocessar a mesma carga não duplica nada', async () => {
    const antes = {};
    for (const t of ['clientes', 'produtos', 'tabelas_preco', 'tabela_preco_itens', 'condicoes_pagamento']) antes[t] = await contar(t);
    for (const [nome, linhas] of [['CONDICOES_PAGAMENTO_b.csv', CONDICOES], ['PRODUTOS_b.csv', PRODUTOS], ['TABELAS_PRECO_b.csv', TABELAS], ['PRECOS_b.csv', PRECOS], ['CLIENTES_b.csv', CLIENTES]]) {
      await colocar(nome, linhas);
    }
    const r = await processar();
    for (const carga of r.data.cargas) {
      assert.equal(carga.inseridos, 0, carga.tipo);
      assert.equal(carga.atualizados, 0, carga.tipo);
      assert.equal(carga.inalterados, carga.lidos, carga.tipo);
    }
    for (const t of Object.keys(antes)) assert.equal(await contar(t), antes[t], t);
    // reprocessar pelo histórico também não duplica
    const ultima = r.data.cargas.find((c) => c.tipo === 'CLIENTES');
    const re = await api.api('POST', `/api/sap/cadastros/cargas/${ultima.id}/reprocessar`, { token: tokAdm });
    assert.equal(re.status, 200);
    assert.equal(re.data.carga.origem, 'REPROCESSAMENTO');
    assert.equal(re.data.carga.inalterados, 4);
    assert.equal(await contar('clientes'), antes.clientes);
    assert.ok(re.data.ocorrencias.some((o) => /idêntico/.test(o.mensagem)));
  });

  test('Critério 7 — atualização de cliente e de preço preserva carteira, histórico, agenda e pedidos antigos', async () => {
    const r = await enviar('CLIENTES_c.csv', ['codigo;razao_social;cidade', 'CA1;Cliente A1 Novo Nome;Ponta Grossa']);
    assert.equal(r.data.carga.status, 'SUCESSO');
    const p = await enviar('PRECOS_c.csv', ['tabela;produto;preco', 'T01;P001;999']);
    assert.equal(p.data.carga.atualizados, 1);

    const ficha = await api.api('GET', `/api/carteira/clientes/${ids.cliA1}`, { token: tokA });
    assert.equal(ficha.data.cliente.razao_social, 'Cliente A1 Novo Nome');
    assert.equal(ficha.data.cliente.cidade, 'Ponta Grossa');
    assert.equal(ficha.data.cliente.nome_fantasia, 'Fantasia A1'); // coluna ausente não apaga dado
    assert.equal(ficha.data.cliente.vendedor_id, ids.repA);
    assert.ok(ficha.data.interacoes.some((i) => i.id === interacaoId && i.observacao === 'antes da carga'));
    assert.ok(ficha.data.retornos.some((x) => x.id === retornoId && x.status === 'PENDENTE'));

    const pedido = await api.api('GET', `/api/pedidos/${pedidoAntigo.id}`, { token: tokA });
    assert.equal(pedido.data.pedido.total, pedidoAntigo.total);
    assert.equal(pedido.data.pedido.itens[0].preco_unitario, 100);
    // novas operações usam o novo preço
    const opcoes = await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, { token: tokA });
    assert.equal(opcoes.data.produtos.find((x) => x.id === ids.p1).preco_base, 999);
    assert.ok(opcoes.data.condicoesPagamento.some((x) => x.descricao === '28 DDL'));
  });

  test('inativação só com ativo=N explícito', async () => {
    const r = await enviar('PRECOS_d.csv', ['tabela;produto;preco;ativo', 'T01;P100;1250;N']);
    assert.equal(r.data.carga.atualizados, 1);
    const opcoes = await api.api('GET', `/api/comercial/opcoes-pedido?cliente_id=${ids.cliA1}`, { token: tokA });
    assert.ok(!opcoes.data.produtos.some((x) => x.codigo_sap === 'P100'));
    // produto que não veio na carga continua ativo
    const [p2] = await sql('SELECT ativo FROM produtos WHERE id = ?', [ids.p2]);
    assert.equal(p2.ativo, 1);
    const prod = await enviar('PRODUTOS_d.csv', ['codigo;descricao;ativo', 'P003;Produto Tres;N']);
    assert.equal(prod.data.carga.atualizados, 1);
    const [p3] = await sql('SELECT ativo FROM produtos WHERE id = ?', [ids.p3]);
    assert.equal(p3.ativo, 0);
  });
});

describe('Critério 6 — registro inválido e falha identificados; reprocessar após correção', () => {
  test('linhas inválidas são rejeitadas com linha, chave e motivo; as válidas entram', async () => {
    const antes = await contar('produtos');
    const r = await enviar('PRODUTOS_e.csv', [
      'codigo;descricao;unidade;ativo',
      'P200;Produto Valido Um;UN;S',
      'P201;;UN;S',
      'P202;Produto Ativo Errado;UN;TALVEZ',
      'P200;Duplicado;UN;S',
      'P203;Produto Valido Dois;UNIDADEXXXXX;S',
      'P204;Produto Valido Tres;UN;S',
    ]);
    assert.equal(r.status, 200);
    assert.equal(r.data.carga.status, 'PARCIAL');
    assert.deepEqual([r.data.carga.lidos, r.data.carga.inseridos, r.data.carga.rejeitados], [6, 1, 5]);
    const erros = r.data.ocorrencias.filter((o) => o.nivel === 'ERRO');
    assert.deepEqual(erros.map((o) => o.linha), [2, 3, 4, 5, 6]);
    // chave repetida: as duas ocorrências são rejeitadas
    assert.match(erros[0].mensagem, /P200 repetida no arquivo \(linhas 2, 5\); nenhuma/);
    assert.match(erros[1].mensagem, /obrigatório vazio: descricao/);
    assert.match(erros[2].mensagem, /Ativo inválido/);
    assert.match(erros[3].mensagem, /repetida no arquivo/);
    assert.match(erros[4].mensagem, /Unidade com mais de 10/);
    assert.equal(erros[2].chave, 'P202');
    assert.equal(await contar('produtos'), antes + 1);

    const corrigido = await enviar('PRODUTOS_e.csv', ['codigo;descricao;unidade;ativo', 'P200;Produto Valido Um;UN;S', 'P201;Produto Corrigido;UN;S', 'P202;Produto Ativo Certo;UN;S', 'P203;Produto Valido Dois;UN;S']);
    assert.equal(corrigido.data.carga.status, 'SUCESSO');
    assert.equal(corrigido.data.carga.inseridos, 4);
    assert.equal(await contar('produtos'), antes + 5);
  });

  test('preço com tabela ou produto inexistente é rejeitado com mensagem clara', async () => {
    const r = await enviar('PRECOS_f.csv', ['tabela;produto;preco', 'T01;P999X;10', 'TXX;P001;10', 'T01;P200;0', 'T01;P204;12,34']);
    assert.equal(r.data.carga.status, 'PARCIAL');
    const msgs = r.data.ocorrencias.filter((o) => o.nivel === 'ERRO').map((o) => o.mensagem);
    assert.match(msgs[0], /Produto P999X não cadastrado/);
    assert.match(msgs[1], /Tabela de preço TXX não cadastrada/);
    assert.match(msgs[2], /Preço inválido/);
    assert.equal(r.data.carga.inseridos, 1);
  });

  test('falha estrutural não grava nada; arquivo vai para "erro" e pode ser reprocessado depois de corrigido', async () => {
    const antes = await contar('clientes');
    const r = await enviar('CLIENTES_g.csv', ['codigo;nome', 'CZ1;Sem razão social']);
    assert.equal(r.data.carga.status, 'FALHA');
    assert.match(r.data.carga.mensagem, /obrigatória\(s\) ausente\(s\): razao_social/);
    assert.match(r.data.carga.arquivo_guardado, /^erro\//);
    await access(join(api.sapDir, 'cadastros', r.data.carga.arquivo_guardado));
    assert.equal(await contar('clientes'), antes);

    const vazio = await enviar('CLIENTES_h.csv', ['codigo;razao_social']);
    assert.equal(vazio.data.carga.status, 'FALHA');
    const truncado = await enviar('CLIENTES_i.csv', ['codigo;razao_social', 'CZ2;"Cliente com aspas abertas']);
    assert.equal(truncado.data.carga.status, 'FALHA');
    assert.match(truncado.data.carga.mensagem, /Aspas não fechadas/);

    // linha que falha no banco no meio do arquivo: só ela é rejeitada
    const misto = await enviar('CLIENTES_j.csv', ['codigo;razao_social;uf;tabela_preco', 'CZ3;Cliente Bom;PR;T01', 'CZ4;Cliente UF Ruim;PRR;T01', 'CZ5;Cliente Tabela Ruim;PR;T99']);
    assert.equal(misto.data.carga.status, 'PARCIAL');
    assert.equal(misto.data.carga.inseridos, 1);
    assert.equal(await contar('clientes'), antes + 1);

    const corrigido = await enviar('CLIENTES_j.csv', ['codigo;razao_social;uf;tabela_preco', 'CZ3;Cliente Bom;PR;T01', 'CZ4;Cliente UF Ruim;PR;T01', 'CZ5;Cliente Tabela Ruim;PR;T02']);
    assert.equal(corrigido.data.carga.status, 'SUCESSO');
    assert.deepEqual([corrigido.data.carga.inseridos, corrigido.data.carga.inalterados], [2, 1]);
    assert.equal(await contar('clientes'), antes + 3);
  });

  test('nome de arquivo inválido ou sem tipo é recusado', async () => {
    // caminho no nome é descartado: grava só dentro da pasta de cadastros
    const comCaminho = await enviar('../../CLIENTES_k.csv', ['codigo;razao_social', 'CZ9;Cliente K']);
    assert.equal(comCaminho.status, 200);
    assert.equal(comCaminho.data.carga.arquivo, 'CLIENTES_k.csv');
    assert.match(comCaminho.data.carga.arquivo_guardado, /^processados\/\d+_CLIENTES_k\.csv$/);
    assert.equal((await enviar('qualquer.csv', ['a;b'])).status, 400);
    assert.equal((await enviar('CLIENTES_x.exe', ['a;b'])).status, 400);
  });

  test('cliente existente sem carteira e representante desconhecido: aviso correto, sem falsa divergência', async () => {
    const r = await enviar('CLIENTES_semcarteira.csv', ['codigo;razao_social;representante', 'CN2;Cliente Novo Dois;R99']);
    assert.equal(r.status, 200);
    const det = await api.api('GET', `/api/sap/cadastros/cargas/${r.data.carga.id}`, { token: tokAdm });
    const msgs = det.data.ocorrencias.map((o) => o.mensagem).join('\n');
    assert.doesNotMatch(msgs, /Divergência/);
    assert.match(msgs, /continua sem carteira/);
    const [cn2] = await sql("SELECT vendedor_id FROM clientes WHERE codigo_sap = 'CN2'");
    assert.equal(cn2.vendedor_id, null);
  });

  test('todas as linhas rejeitadas: FALHA com mensagem de que nada foi gravado', async () => {
    const [antes] = await sql("SELECT tpi.preco_base FROM tabela_preco_itens tpi JOIN tabelas_preco t ON t.id = tpi.tabela_preco_id JOIN produtos p ON p.id = tpi.produto_id WHERE t.codigo_sap = 'T01' AND p.codigo_sap = 'P001'");
    const r = await enviar('PRECOS_dup.csv', ['tabela;produto;preco', 'T01;P001;200', 'T01;P001;300']);
    assert.equal(r.data.carga.status, 'FALHA');
    assert.match(r.data.carga.mensagem, /nada foi gravado/);
    const [depois] = await sql("SELECT tpi.preco_base FROM tabela_preco_itens tpi JOIN tabelas_preco t ON t.id = tpi.tabela_preco_id JOIN produtos p ON p.id = tpi.produto_id WHERE t.codigo_sap = 'T01' AND p.codigo_sap = 'P001'");
    assert.equal(depois.preco_base, antes.preco_base);
  });
});
