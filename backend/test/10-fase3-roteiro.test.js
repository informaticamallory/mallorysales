// Fase 3 — roteiro de visitas e atendimento em campo (critérios 1, 2, 3, 5 e 8 pela API).
// Cenário: rep_a e rep_b com carteiras diferentes, gerente "ger" com rep_a na equipe, "ger2" sem equipe, admin.
import { after, before, describe, test } from 'node:test';
// Etapa 1: Agenda e Roteiro saíram do fluxo (rotas respondem 410). Estes testes cobrem o mecanismo preservado.
process.env.AGENDA = 'ativa';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, SENHA_TESTE, semearCenario, subirApi } from './helpers.js';
import { hojeOperacao } from '../src/utils/datas.js';

const banco = nomeBancoTeste('f3rot');
let api;
let ids;
const tok = {};
const hoje = hojeOperacao();
const diasDepois = (d) => hojeOperacao(new Date(Date.now() + d * 86400e3));
const amanha = diasDepois(1);
const ontem = hojeOperacao(new Date(Date.now() - 86400e3));

async function sql(query, params) {
  const conn = await conexaoBanco(banco);
  const [rows] = await conn.query(query, params);
  await conn.end();
  return rows;
}

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  const { hashSenha } = await import('../src/auth/senha.js');
  const hash = await hashSenha(SENHA_TESTE);
  ids.ger = (await sql("INSERT INTO usuarios (login, senha_hash, nome, perfil) VALUES ('ger', ?, 'Gerente A', 'GERENTE')", [hash])).insertId;
  ids.ger2 = (await sql("INSERT INTO usuarios (login, senha_hash, nome, perfil) VALUES ('ger2', ?, 'Gerente Sem Equipe', 'GERENTE')", [hash])).insertId;
  await sql('UPDATE usuarios SET gerente_id = ? WHERE id = ?', [ids.ger, ids.repA]);
  ids.cliA4 = (await sql("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id, tabela_preco_id) VALUES ('CA4', 'Cliente A4', 'Cliente A4', ?, ?)", [ids.repA, ids.tabela])).insertId;
  await sql("UPDATE clientes SET rua = 'Rua das Flores', numero = '100', bairro = 'Centro', cidade = 'Campinas', uf = 'SP', cep = '13000-000' WHERE id = ?", [ids.cliA1]);
  await sql("UPDATE clientes SET endereco = 'Av. Brasil 2000', cidade = 'Campinas', uf = 'SP' WHERE id = ?", [ids.cliASemTabela]);
  await sql('UPDATE clientes SET rua = NULL, endereco = NULL WHERE id = ?', [ids.cliA2]);
  api = await subirApi(banco);
  for (const login of ['rep_a', 'rep_b', 'ger', 'ger2', 'adm']) tok[login] = await api.login(login);
});
after(async () => {
  await api?.encerrar();
  await apagarBanco(banco);
});

const chamar = (metodo, caminho, token, body) => api.api(metodo, caminho, { token: tok[token], body });
const post = (caminho, token, body) => chamar('POST', caminho, token, body);
const get = (caminho, token) => chamar('GET', caminho, token);
const roteiroDe = async (token, data = hoje, extra = '') => (await get(`/api/roteiro?data=${data}${extra}`, token)).data;

const v = {};

describe('Critério 1 — planejar o dia, ordenar, incluir retorno e abrir a ficha', () => {
  test('representante planeja três visitas; roteiro mostra cliente, endereço, horário e situação', async () => {
    const r1 = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA1, data: hoje, hora: '09:00', objetivo: 'Apresentar tabela nova', chave_idempotencia: randomUUID() });
    assert.equal(r1.status, 201, JSON.stringify(r1.data));
    const r2 = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA2, data: hoje, objetivo: 'Cobrar retorno do orçamento', chave_idempotencia: randomUUID() });
    const r3 = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliASemTabela, data: hoje, hora: '14:30', chave_idempotencia: randomUUID() });
    assert.equal(r2.status, 201);
    assert.equal(r3.status, 201);
    Object.assign(v, { a1: r1.data.visita.id, a2: r2.data.visita.id, a3: r3.data.visita.id });

    const rot = await roteiroDe('rep_a');
    assert.deepEqual(rot.visitas.map((x) => x.id), [v.a1, v.a2, v.a3]);
    const [p1, p2, p3] = rot.visitas;
    assert.equal(p1.endereco, 'Rua das Flores, 100 - Centro - Campinas/SP - 13000-000');
    assert.equal(p1.hora, '09:00');
    assert.equal(p1.objetivo, 'Apresentar tabela nova');
    assert.equal(p1.situacao, 'HOJE');
    assert.equal(p2.endereco, null, 'cliente sem endereço');
    assert.equal(p3.endereco, 'Av. Brasil 2000 - Campinas/SP');
    assert.equal(rot.resumo.total, 3);
    assert.equal(rot.resumo.sem_endereco, 1);
    assert.equal(rot.proxima_visita_id, v.a1);
    assert.equal(rot.editavel, true);
    // A visita é um retorno da agenda (mesmo registro).
    const agenda = (await get('/api/agenda?situacao=hoje', 'rep_a')).data;
    assert.ok([v.a1, v.a2, v.a3].every((id) => agenda.retornos.some((r) => r.id === id && r.canal === 'VISITA')));
  });

  test('clique repetido não duplica; mesmo cliente duas vezes no dia é recusado', async () => {
    const chave = randomUUID();
    const corpo = { cliente_id: ids.cliA4, data: amanha, objetivo: 'Teste duplo', chave_idempotencia: chave };
    const [x, y] = await Promise.all([post('/api/roteiro/visitas', 'rep_a', corpo), post('/api/roteiro/visitas', 'rep_a', corpo)]);
    assert.deepEqual([x.status, y.status].sort(), [200, 201]);
    assert.equal(x.data.visita.id, y.data.visita.id);
    assert.equal((await sql('SELECT COUNT(*) n FROM retornos WHERE chave_idempotencia = ?', [chave]))[0].n, 1);
    const outra = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA4, data: amanha, chave_idempotencia: randomUUID() });
    assert.equal(outra.status, 409);
    assert.match(outra.data.error ?? outra.data.message ?? JSON.stringify(outra.data), /já tem visita pendente/);
    v.a4Amanha = x.data.visita.id;
  });

  test('data passada e cliente de outra carteira são recusados', async () => {
    const passada = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA4, data: ontem });
    assert.equal(passada.status, 400);
    const alheio = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliB1, data: hoje });
    assert.equal(alheio.status, 404);
  });

  test('ordem manual das paradas', async () => {
    const nova = [v.a3, v.a1, v.a2];
    const r = await chamar('PUT', '/api/roteiro/ordem', 'rep_a', { data: hoje, ids: nova });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.visitas.map((x) => x.id), nova);
    assert.deepEqual((await roteiroDe('rep_a')).visitas.map((x) => x.id), nova);
    // Lista incompleta (o roteiro mudou em outro aparelho) → 409, nada muda.
    const parcial = await chamar('PUT', '/api/roteiro/ordem', 'rep_a', { data: hoje, ids: [v.a1, v.a3] });
    assert.equal(parcial.status, 409);
    const repetida = await chamar('PUT', '/api/roteiro/ordem', 'rep_a', { data: hoje, ids: [v.a1, v.a1, v.a2] });
    assert.equal(repetida.status, 400);
    assert.deepEqual((await roteiroDe('rep_a')).visitas.map((x) => x.id), nova);
  });

  test('retorno de visita já agendado entra no roteiro sem novo cadastro', async () => {
    const rot = await roteiroDe('rep_a');
    const cand = rot.candidatos.find((c) => c.id === v.a4Amanha);
    assert.ok(cand, 'retorno de visita de amanhã aparece como candidato');
    const lig = await post('/api/agenda', 'rep_a', { cliente_id: ids.cliA4, data: amanha, canal: 'LIGACAO', descricao: 'ligar' });
    assert.equal(lig.status, 201);
    assert.ok(!rot.candidatos.some((c) => c.id === lig.data.retorno.id));
    const naoVisita = await post('/api/roteiro/incluir', 'rep_a', { retorno_id: lig.data.retorno.id, data: hoje });
    assert.equal(naoVisita.status, 400);

    const antes = (await sql('SELECT COUNT(*) n FROM retornos'))[0].n;
    const inc = await post('/api/roteiro/incluir', 'rep_a', { retorno_id: v.a4Amanha, data: hoje });
    assert.equal(inc.status, 200, JSON.stringify(inc.data));
    assert.equal((await sql('SELECT COUNT(*) n FROM retornos'))[0].n, antes, 'nenhum retorno novo');
    const depois = await roteiroDe('rep_a');
    assert.equal(depois.visitas.at(-1).id, v.a4Amanha, 'entra no fim do roteiro');
    assert.equal(depois.visitas.length, 4);
    const [ev] = await sql("SELECT observacao FROM retornos_eventos WHERE retorno_id = ? AND acao = 'REAGENDADO'", [v.a4Amanha]);
    assert.match(ev.observacao, /Incluído no roteiro/);
    // Trazer para o roteiro é planejamento: não conta como reagendamento do cliente.
    assert.equal(depois.visitas.at(-1).reagendamentos, 0);
  });

  test('ficha da visita abre com o cliente, posição no dia e a próxima parada', async () => {
    const r = await get(`/api/visitas/${v.a3}`, 'rep_a');
    assert.equal(r.status, 200);
    assert.equal(r.data.visita.cliente_id, ids.cliASemTabela);
    assert.equal(r.data.visita.posicao, 1);
    assert.equal(r.data.visita.total_do_dia, 4);
    assert.equal(r.data.visita.proxima_visita.id, v.a1);
    const lig = await sql("SELECT id FROM retornos WHERE canal = 'LIGACAO' LIMIT 1");
    assert.equal((await get(`/api/visitas/${lig[0].id}`, 'rep_a')).status, 404, 'retorno que não é visita não abre como visita');
  });
});

describe('Critério 2 — reagendar, cancelar e cliente sem endereço', () => {
  test('visita reagendada sai do dia, aparece no novo dia e na agenda', async () => {
    const r = await post(`/api/agenda/${v.a4Amanha}/reagendar`, 'rep_a', { data: diasDepois(2), observacao: 'Cliente pediu outra data' });
    assert.equal(r.status, 200);
    const hojeRot = await roteiroDe('rep_a');
    assert.ok(!hojeRot.visitas.some((x) => x.id === v.a4Amanha));
    const saida = hojeRot.reagendadas.find((x) => x.id === v.a4Amanha);
    assert.equal(saida?.data, diasDepois(2));
    const novoDia = await roteiroDe('rep_a', diasDepois(2));
    assert.ok(novoDia.visitas.some((x) => x.id === v.a4Amanha && x.situacao === 'PROXIMO'));
    const agenda = (await get('/api/agenda?situacao=proximos', 'rep_a')).data;
    assert.ok(agenda.retornos.some((x) => x.id === v.a4Amanha && x.data === diasDepois(2)));
  });

  test('reagendar para um dia em que o cliente já tem visita pendente é recusado (D2 do agente de testes)', async () => {
    const outra = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA4, data: diasDepois(5), chave_idempotencia: randomUUID() });
    assert.equal(outra.status, 201);
    const r = await post(`/api/agenda/${outra.data.visita.id}/reagendar`, 'rep_a', { data: diasDepois(2) });
    assert.equal(r.status, 409);
    assert.match(r.data.message, /já tem visita pendente/);
    assert.equal((await roteiroDe('rep_a', diasDepois(2))).visitas.filter((x) => x.cliente_id === ids.cliA4).length, 1);
    // Retorno que não é visita continua podendo ir para o mesmo dia.
    const lig = await post('/api/agenda', 'rep_a', { cliente_id: ids.cliA4, data: diasDepois(6), canal: 'LIGACAO' });
    assert.equal((await post(`/api/agenda/${lig.data.retorno.id}/reagendar`, 'rep_a', { data: diasDepois(2) })).status, 200);
  });

  test('visita não se conclui pela agenda sem registrar o atendimento (D1 do agente de testes)', async () => {
    const r = await post(`/api/agenda/${v.a2}/concluir`, 'rep_a', { observacao: 'feito' });
    assert.equal(r.status, 409);
    assert.match(r.data.message, /registre o atendimento/);
    const [row] = await sql('SELECT status FROM retornos WHERE id = ?', [v.a2]);
    assert.equal(row.status, 'PENDENTE');
  });

  test('visita cancelada continua no roteiro como cancelada, com motivo, e aparece na agenda', async () => {
    const semMotivo = await post(`/api/agenda/${v.a1}/cancelar`, 'rep_a', { motivo: '' });
    assert.equal(semMotivo.status, 400);
    const r = await post(`/api/agenda/${v.a1}/cancelar`, 'rep_a', { motivo: 'Cliente fechado para balanço' });
    assert.equal(r.status, 200);
    const rot = await roteiroDe('rep_a');
    const c = rot.visitas.find((x) => x.id === v.a1);
    assert.equal(c.situacao, 'CANCELADO');
    assert.equal(c.motivo_cancelamento, 'Cliente fechado para balanço');
    assert.equal(rot.resumo.canceladas, 1);
    const canc = (await get('/api/agenda?situacao=cancelados', 'rep_a')).data;
    assert.ok(canc.retornos.some((x) => x.id === v.a1));
    const atend = await post(`/api/visitas/${v.a1}/atendimento`, 'rep_a', { resultado: 'VENDA', chave_idempotencia: randomUUID() });
    assert.equal(atend.status, 409);
  });

  test('cliente sem endereço: atendimento registrado normalmente', async () => {
    const r = await post(`/api/visitas/${v.a2}/atendimento`, 'rep_a', { resultado: 'NAO_ATENDEU', observacao: 'Responsável ausente', chave_idempotencia: randomUUID() });
    assert.equal(r.status, 201, JSON.stringify(r.data));
    assert.equal(r.data.visita.status, 'CONCLUIDO');
    assert.equal(r.data.visita.endereco, null);
  });
});

describe('Critério 3 — atendimento sem venda com motivo e retorno, sem duplicidade', () => {
  test('motivo obrigatório para sem venda', async () => {
    const r = await post(`/api/visitas/${v.a3}/atendimento`, 'rep_a', { resultado: 'SEM_VENDA', chave_idempotencia: randomUUID() });
    assert.equal(r.status, 400);
    assert.equal((await sql('SELECT COUNT(*) n FROM interacoes WHERE cliente_id = ?', [ids.cliASemTabela]))[0].n, 0);
  });

  test('conclui a visita, agenda retorno; cliques repetidos geram uma interação e um retorno', async () => {
    const [motivo] = await sql("SELECT id FROM motivos_nao_venda WHERE descricao = 'Cliente com estoque suficiente'");
    const chave = randomUUID();
    const corpo = {
      resultado: 'SEM_VENDA', motivo_nao_venda_id: motivo.id, observacao: 'Estoque cheio até o fim do mês',
      proxima_acao: { data: diasDepois(7), canal: 'LIGACAO', descricao: 'Ver giro do estoque' }, chave_idempotencia: chave,
    };
    const respostas = await Promise.all([1, 2, 3].map(() => post(`/api/visitas/${v.a3}/atendimento`, 'rep_a', corpo)));
    const status = respostas.map((r) => r.status).sort();
    assert.deepEqual(status, [200, 200, 201], JSON.stringify(respostas.map((r) => r.data)));
    const ok = respostas.find((r) => r.status === 201).data;
    assert.ok(respostas.every((r) => r.data.interacao.id === ok.interacao.id));
    assert.equal(ok.visita.status, 'CONCLUIDO');
    assert.equal(ok.visita.atendimento.resultado, 'SEM_VENDA');
    assert.equal(ok.visita.atendimento.motivo_nao_venda, 'Cliente com estoque suficiente');
    assert.equal(ok.visita.proximo_contato.data, diasDepois(7));

    assert.equal((await sql('SELECT COUNT(*) n FROM interacoes WHERE cliente_id = ?', [ids.cliASemTabela]))[0].n, 1);
    assert.equal((await sql('SELECT COUNT(*) n FROM retornos WHERE interacao_origem_id = ?', [ok.interacao.id]))[0].n, 1);

    // Reenvio depois (ex.: resposta perdida na rede) devolve o mesmo registro.
    const tarde = await post(`/api/visitas/${v.a3}/atendimento`, 'rep_a', corpo);
    assert.equal(tarde.status, 200);
    assert.equal(tarde.data.repetido, true);
    // Outro envio (outra chave) para visita já concluída é recusado.
    const outro = await post(`/api/visitas/${v.a3}/atendimento`, 'rep_a', { ...corpo, chave_idempotencia: randomUUID() });
    assert.equal(outro.status, 409);

    const ficha = (await get(`/api/carteira/clientes/${ids.cliASemTabela}`, 'rep_a')).data;
    const visitas = ficha.interacoes.filter((i) => i.canal === 'VISITA');
    assert.equal(visitas.length, 1, 'interação aparece uma única vez no histórico');
    assert.equal(visitas[0].motivo_descricao, 'Cliente com estoque suficiente');
    const proximos = (await get('/api/agenda?situacao=proximos', 'rep_a')).data;
    assert.equal(proximos.retornos.filter((r) => r.cliente_id === ids.cliASemTabela && r.data === diasDepois(7)).length, 1);
    const rot = await roteiroDe('rep_a');
    assert.equal(rot.visitas.find((x) => x.id === v.a3).situacao, 'CONCLUIDO');
  });

  test('próximo contato do tipo visita não cria segunda visita do cliente no mesmo dia (O5 do agente de testes)', async () => {
    const dia = diasDepois(9);
    const existente = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA1, data: dia, chave_idempotencia: randomUUID() });
    assert.equal(existente.status, 201);
    const atual = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA1, data: diasDepois(8), chave_idempotencia: randomUUID() });
    const antes = (await sql('SELECT COUNT(*) n FROM interacoes WHERE cliente_id = ?', [ids.cliA1]))[0].n;
    const r = await post(`/api/visitas/${atual.data.visita.id}/atendimento`, 'rep_a', {
      resultado: 'ACOMPANHAMENTO', proxima_acao: { data: dia, canal: 'VISITA' }, chave_idempotencia: randomUUID(),
    });
    assert.equal(r.status, 409);
    assert.match(r.data.message, /já tem visita pendente/);
    // Nada foi gravado (transação desfeita): a visita continua pendente e não há interação nova.
    assert.equal((await sql('SELECT COUNT(*) n FROM interacoes WHERE cliente_id = ?', [ids.cliA1]))[0].n, antes);
    assert.equal((await sql('SELECT status FROM retornos WHERE id = ?', [atual.data.visita.id]))[0].status, 'PENDENTE');
    // Pela agenda ("Novo retorno" do tipo visita) também.
    assert.equal((await post('/api/agenda', 'rep_a', { cliente_id: ids.cliA1, data: dia, canal: 'VISITA' })).status, 409);
    assert.equal((await post('/api/agenda', 'rep_a', { cliente_id: ids.cliA1, data: dia, canal: 'LIGACAO' })).status, 201);
  });

  test('horário do atendimento informado é gravado; futuro é recusado', async () => {
    const nova = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA4, data: hoje, chave_idempotencia: randomUUID() });
    assert.equal(nova.status, 201);
    const futuro = await post(`/api/visitas/${nova.data.visita.id}/atendimento`, 'rep_a', { resultado: 'VENDA', data_hora: `${diasDepois(1)} 10:00` });
    assert.equal(futuro.status, 400);
    const ok = await post(`/api/visitas/${nova.data.visita.id}/atendimento`, 'rep_a', { resultado: 'VENDA', data_hora: `${hoje} 00:05`, chave_idempotencia: randomUUID() });
    assert.equal(ok.status, 201);
    assert.equal(ok.data.visita.atendimento.data_hora, `${hoje} 00:05:00`);
  });

  test('registrar contato pela ficha também é idempotente', async () => {
    const chave = randomUUID();
    const corpo = { canal: 'LIGACAO', resultado: 'ACOMPANHAMENTO', chave_idempotencia: chave };
    const a = await post(`/api/carteira/clientes/${ids.cliA1}/interacoes`, 'rep_a', corpo);
    const b = await post(`/api/carteira/clientes/${ids.cliA1}/interacoes`, 'rep_a', corpo);
    assert.equal(a.status, 201);
    assert.equal(b.data.interacao.id, a.data.interacao.id);
    assert.equal((await sql('SELECT COUNT(*) n FROM interacoes WHERE chave_idempotencia = ?', [chave]))[0].n, 1);
    // A chave de outro usuário não devolve o registro dele.
    const alheia = await post(`/api/carteira/clientes/${ids.cliB1}/interacoes`, 'rep_b', corpo);
    assert.equal(alheia.status, 409);
  });
});

describe('Critério 5 — outra carteira não consulta nem altera visita, roteiro ou dados vinculados', () => {
  test('rep_b não vê nem altera as visitas do rep_a', async () => {
    const pend = await post('/api/roteiro/visitas', 'rep_a', { cliente_id: ids.cliA4, data: diasDepois(3), chave_idempotencia: randomUUID() });
    const id = pend.data.visita.id;
    assert.equal((await get(`/api/visitas/${id}`, 'rep_b')).status, 404);
    assert.equal((await post(`/api/visitas/${id}/atendimento`, 'rep_b', { resultado: 'VENDA' })).status, 404);
    assert.equal((await post(`/api/agenda/${id}/reagendar`, 'rep_b', { data: diasDepois(4) })).status, 404);
    assert.equal((await post(`/api/agenda/${id}/cancelar`, 'rep_b', { motivo: 'invasão' })).status, 404);
    assert.equal((await post('/api/roteiro/incluir', 'rep_b', { retorno_id: id, data: hoje })).status, 404);
    assert.equal((await get(`/api/roteiro?data=${diasDepois(3)}&responsavel_id=${ids.repA}`, 'rep_b')).status, 404);
    assert.equal((await chamar('PUT', '/api/roteiro/ordem', 'rep_b', { data: diasDepois(3), ids: [id] })).status, 409);
    assert.equal((await chamar('PUT', '/api/roteiro/ordem', 'rep_b', { data: diasDepois(3), ids: [id], responsavel_id: ids.repA })).status, 404);
    const proprio = await roteiroDe('rep_b', diasDepois(3));
    assert.equal(proprio.visitas.length, 0);
    assert.equal(proprio.candidatos.length, 0);
    // O responsavel_id do navegador não troca o usuário autenticado.
    const forjado = await post('/api/roteiro/visitas', 'rep_b', { cliente_id: ids.cliA1, data: hoje, responsavel_id: ids.repB });
    assert.equal(forjado.status, 404);
    const [row] = await sql('SELECT status, data FROM retornos WHERE id = ?', [id]);
    assert.equal(row.status, 'PENDENTE');
    assert.equal(String(row.data).slice(0, 10), diasDepois(3));
  });

  test('gerente vê o roteiro da equipe; gerente sem equipe não; admin vê todos', async () => {
    const ger = await get(`/api/roteiro?data=${hoje}&responsavel_id=${ids.repA}`, 'ger');
    assert.equal(ger.status, 200);
    assert.ok(ger.data.visitas.length >= 3);
    assert.equal((await get(`/api/roteiro?data=${hoje}&responsavel_id=${ids.repA}`, 'ger2')).status, 404);
    assert.equal((await get(`/api/visitas/${v.a3}`, 'ger2')).status, 404);
    assert.equal((await get(`/api/visitas/${v.a3}`, 'ger')).status, 200);
    assert.equal((await get(`/api/roteiro?data=${hoje}&responsavel_id=${ids.repA}`, 'adm')).status, 200);
  });
});
