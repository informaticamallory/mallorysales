// Importação da planilha de representantes, analistas e gerentes (Admin → Representantes).
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, SENHA_TESTE, subirApi } from './helpers.js';
import { montarZip } from '../src/utils/xlsx.js';

const banco = nomeBancoTeste('importacao');
let api;
let ids;
let db;
const tok = {};
const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];

const CAB = ['RESP.', 'NOME REPRESENTAÇÃO', 'GRUP. SUP', 'CÓD.', 'EQUIPE DE VENDAS', 'GERENTE/REPRESENTANTE', 'CARGO', 'UF / REGIÃO', 'CONTATO', 'E-MAIL'];
const LINHAS = [
  ['', 'Diretoria Nordeste', 'NE', 'G01', 'Nordeste', 'Gerson Gerente', 'Gerente', 'NE', '(85) 9999-0001', 'gerson@homolog.local'],
  ['G01', 'Analista CE', 'NE', 'AN1', 'Nordeste', 'Ana Analista', 'Analista', 'CE', '', 'ana@homolog.local'],
  ['Ana Analista', 'Rep Fortaleza Ltda', 'NE', 'R10', 'Nordeste', 'João Representante', 'Representante', 'CE', '(85) 9999-0002', 'joao@homolog.local'],
  ['AN1', 'Rep A (atualizado)', 'NE', 'RA1', 'Nordeste', 'Rep A Contato', 'Representante', 'CE', '', ''],
  ['G01', 'Linha ruim', '', 'X99', '', '', 'Diretor', '', '', ''],
];

// .xlsx no formato que o Excel salva: textos em sharedStrings, cabeçalho na linha 1.
function xlsxComSharedStrings(linhas) {
  const textos = [];
  const idx = (t) => { let i = textos.indexOf(t); if (i < 0) { textos.push(t); i = textos.length - 1; } return i; };
  const col = (i) => String.fromCharCode(65 + i);
  const rows = linhas.map((l, r) => `<row r="${r + 1}">${l.map((v, c) => (v === '' ? '' : `<c r="${col(c)}${r + 1}" t="s"><v>${idx(v)}</v></c>`)).join('')}</row>`).join('');
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
  return montarZip([
    { nome: '[Content_Types].xml', conteudo: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { nome: 'xl/workbook.xml', conteudo: '<workbook xmlns:r="r"><sheets><sheet name="Reps" sheetId="1" r:id="rId7"/></sheets></workbook>' },
    { nome: 'xl/_rels/workbook.xml.rels', conteudo: '<Relationships><Relationship Id="rId7" Type="worksheet" Target="worksheets/planilha.xml"/></Relationships>' },
    { nome: 'xl/sharedStrings.xml', conteudo: `<sst>${textos.map((t) => `<si><t>${esc(t)}</t></si>`).join('')}</sst>` },
    { nome: 'xl/worksheets/planilha.xml', conteudo: `<worksheet><sheetData>${rows}</sheetData></worksheet>` },
  ]);
}
const corpo = (buf, nome = 'reps.xlsx') => ({ nome_arquivo: nome, conteudo_base64: buf.toString('base64') });
const XLSX = () => corpo(xlsxComSharedStrings([CAB, ...LINHAS]));

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  ids = await semearCenario(banco);
  api = await subirApi(banco);
  db = await conexaoBanco(banco);
  tok.adm = await api.login('adm');
  tok.rep_a = await api.login('rep_a');
});
after(async () => {
  await db?.end();
  await api?.encerrar();
  await apagarBanco(banco);
});

describe('Importação de representantes', () => {
  test('só o Admin importa', async () => {
    const r = await req('POST', '/api/users/importar', 'rep_a', XLSX());
    assert.equal(r.status, 403);
  });

  test('prévia mostra criar/atualizar/erro e não grava nada', async () => {
    const antes = (await sql('SELECT COUNT(*) n FROM usuarios'))[0].n;
    const r = await req('POST', '/api/users/importar?modo=previa', 'adm', XLSX());
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.resumo, { total: 5, criar: 3, atualizar: 1, sem_mudanca: 0, erro: 1, juntar: 0, equipe: 0 });
    const ruim = r.data.linhas.find((l) => l.codigo === 'X99');
    assert.match(ruim.erros.join(' '), /CARGO "Diretor"/);
    assert.equal(r.data.linhas.find((l) => l.codigo === 'R10').login, 'r10_joao');
    assert.equal((await sql('SELECT COUNT(*) n FROM usuarios'))[0].n, antes);
  });

  test('aplicar cria sem acesso, atualiza, liga a equipe e registra a trilha', async () => {
    const r = await req('POST', '/api/users/importar?modo=aplicar', 'adm', XLSX());
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const u = Object.fromEntries((await sql("SELECT * FROM usuarios WHERE codigo_representante_sap IN ('G01','AN1','R10','RA1','X99')")).map((x) => [x.codigo_representante_sap, x]));
    assert.equal(u.X99, undefined);
    assert.equal(u.G01.perfil, 'GERENTE'); assert.equal(u.G01.cargo, 'Gerente');
    assert.equal(u.AN1.perfil, 'GERENTE'); assert.equal(u.AN1.cargo, 'Analista');
    assert.equal(u.R10.perfil, 'VENDEDOR'); assert.equal(u.R10.senha_pendente, 1);
    assert.equal(u.AN1.gerente_id, u.G01.id);
    assert.equal(u.R10.gerente_id, u.AN1.id); // RESP. pelo nome do contato
    assert.equal(u.RA1.gerente_id, u.AN1.id);
    assert.equal(u.RA1.nome, 'Rep A (atualizado)');
    assert.equal(u.RA1.senha_pendente, 0); // existente continua entrando
    assert.equal(u.R10.uf_regiao, 'CE'); assert.equal(u.R10.telefone, '(85) 9999-0002');
    const trilha = await sql("SELECT COUNT(*) n FROM cadastro_eventos WHERE acao = 'IMPORTADO'");
    assert.ok(trilha[0].n >= 4);
  });

  test('usuário importado só entra depois que o Admin define a senha', async () => {
    const r10 = (await sql("SELECT id FROM usuarios WHERE codigo_representante_sap = 'R10'"))[0].id;
    const negado = await api.api('POST', '/api/auth/login', { body: { login: 'r10_joao', password: SENHA_TESTE } });
    assert.equal(negado.status, 401);
    const p = await req('PATCH', `/api/users/${r10}`, 'adm', { password: SENHA_TESTE });
    assert.equal(p.status, 200);
    assert.equal(p.data.user.senhaPendente, false);
    assert.ok(await api.login('r10_joao'));
  });

  test('Gerente vê a área inteira (Analista e representantes dele); Analista vê só a própria equipe', async () => {
    for (const cod of ['G01', 'AN1']) {
      const { id, login } = (await sql('SELECT id, login FROM usuarios WHERE codigo_representante_sap = ?', [cod]))[0];
      await req('PATCH', `/api/users/${id}`, 'adm', { password: SENHA_TESTE });
      tok[cod] = await api.login(login);
    }
    const gerente = await req('GET', `/api/clientes/${ids.cliA1}/cadastro`, 'G01');
    assert.equal(gerente.status, 200, 'Gerente vê cliente do representante do Analista');
    const analista = await req('GET', `/api/clientes/${ids.cliA1}/cadastro`, 'AN1');
    assert.equal(analista.status, 200);
    const fora = await req('GET', `/api/clientes/${ids.cliB1}/cadastro`, 'G01');
    assert.equal(fora.status, 404, 'cliente de representante fora da área');
  });

  test('importar de novo não muda nada; CSV com ; também é aceito', async () => {
    const r = await req('POST', '/api/users/importar?modo=previa', 'adm', XLSX());
    assert.equal(r.data.resumo.sem_mudanca, 4, JSON.stringify(r.data.linhas.filter((l) => l.acao !== 'SEM_MUDANCA')));
    const csv = [CAB, ...LINHAS.slice(0, 3)].map((l) => l.map((v) => (v.includes(';') ? `"${v}"` : v)).join(';')).join('\r\n');
    const c = await req('POST', '/api/users/importar?modo=previa', 'adm', corpo(Buffer.from(`﻿${csv}`, 'utf8'), 'reps.csv'));
    assert.equal(c.status, 200, JSON.stringify(c.data));
    assert.equal(c.data.resumo.sem_mudanca, 3);
  });

  test('vários e-mails na célula, caixa compartilhada e Key Account entram (com aviso), sem erro', async () => {
    const linhas = [
      ['', 'Rep Multi', 'NE', 'M01', 'Norte', 'Mia', 'Representante', 'PA', '(91) 1111-1111 / (91) 2222-2222 / (91) 3333-3333 / (91) 4444-4444 / (91) 5555-5555', 'mia@homolog.local; mia2@homolog.local'],
      ['', 'Rep Comp 1', 'NE', 'M02', 'Norte', 'Caio', 'Representante', 'PA', '', 'caixa@homolog.local'],
      ['', 'Rep Comp 2', 'NE', 'M03', 'Norte', 'Duda', 'Representante', 'PA', '', 'caixa@homolog.local'],
      ['', 'Key Norte', 'NE', 'M04', 'Norte', 'Kaká', 'KEY ACCOUNT', 'PA', '', ''],
    ];
    const r = await req('POST', '/api/users/importar?modo=previa', 'adm', corpo(xlsxComSharedStrings([CAB, ...linhas])));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.resumo.erro, 0, JSON.stringify(r.data.linhas.map((l) => l.erros)));
    const por = (c) => r.data.linhas.find((l) => l.codigo === c);
    assert.match(por('M01').avisos.join(' '), /usado mia@homolog\.local/);
    assert.match(por('M03').avisos.join(' '), /já usado na linha/);
    assert.equal(por('M04').cargo, 'Gerente');
    const ap = await req('POST', '/api/users/importar?modo=aplicar', 'adm', corpo(xlsxComSharedStrings([CAB, ...linhas])));
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    const gravados = await sql("SELECT codigo_representante_sap c, email, telefone FROM usuarios WHERE codigo_representante_sap IN ('M01','M02','M03') ORDER BY c");
    assert.deepEqual(gravados.map((g) => g.email), ['mia@homolog.local', 'caixa@homolog.local', null]);
    assert.ok(gravados[0].telefone.length > 60);
  });

  test('planilha sem as colunas do modelo é recusada com mensagem clara', async () => {
    const r = await req('POST', '/api/users/importar?modo=previa', 'adm', corpo(Buffer.from('a;b\n1;2'), 'x.csv'));
    assert.equal(r.status, 400);
    assert.match(r.data.error ?? r.data.message ?? JSON.stringify(r.data), /CÓD\./);
  });
});
