// Cadastro completo de produto (abas Geral, Caixa individual, Caixa master) e importação da planilha CADASTRO DE PRODUTOS.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { apagarBanco, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, semearCenario, subirApi } from './helpers.js';

const banco = nomeBancoTeste('produtos_completo');
let api;
let db;
const tok = {};
const req = (metodo, caminho, quem, body) => api.api(metodo, caminho, { token: tok[quem], body });
const sql = async (q, p) => (await db.query(q, p))[0];

// Mesmo formato da planilha real: linha de seção, linha com nomes do SAP e o cabeçalho com "Cód. SAP".
const SECAO = ['', '', '', '', '', '', '', '', '', '', '', 'CAIXA INDIVIDUAL', '', '', '', '', '', '', '', '', '', 'CAIXA MASTER (COLETIVA)'];
const SAP = ['Material', 'Txt.brv.material', 'Grupo de mercadorias'];
const CAB = ['Cód. SAP', 'Produto', 'Cód. Grupo', 'Grupo de Mercadorias', 'Centro', 'UM Produto', 'Linha de Produtos', 'Família de Produtos',
  'Curva ABC', 'Desc. Curva ABC', 'Fabricado', 'Cód. EAN/GTIN 13', 'Peso líq. Unit.', 'Peso bruto Unit.', 'UM Peso', 'Comprimento Unit.',
  'Largura Unit.', 'Altura Unit.', 'UM Dimensões', 'Volume Unit.', 'UM Volume', 'Cód. EAN/GTIN 128', 'Unid. por caixa', 'Peso líq. Cx Master',
  'Peso bruto Cx Master', 'UM Peso', 'Comprimento Cx Master', 'Largura Cx Master', 'Altura Cx Master', 'UM Dimensões', 'Volume Cx Master', 'UM Volume'];
const linha = (cod, nome, centro, fab, extra = {}) => {
  const base = [cod, nome, 'B900', 'SECADORES', centro, 'UN', 'CUIDADOS PESSOAIS', 'SECADORES', 'N', 'Lançamento', fab, '7896443141539',
    '0.68', '0.8', 'KG', '22', '10', '29.3', 'CM', '6.4459999999999997', 'L', '17896443141536', '12', '0.68', '10.4', 'KG',
    '45.5', '31.5', '60.6', 'CM', '86.853999999999999', 'L'];
  for (const [i, v] of Object.entries(extra)) base[Number(i)] = v;
  return base;
};
const csv = (linhas) => ({
  nome_arquivo: 'produtos.csv',
  conteudo_base64: Buffer.from([SECAO, SAP, CAB, ...linhas].map((l) => l.join(';')).join('\r\n'), 'utf8').toString('base64'),
});

before(async () => {
  await criarBancoVazio(banco);
  await migrar(banco);
  await semearCenario(banco);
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

describe('Produtos: cadastro completo', () => {
  test('só o Admin importa', async () => {
    assert.equal((await req('POST', '/api/admin/produtos/importar', 'rep_a', csv([linha('P1', 'Secador', 'B112', '')]))).status, 403);
  });

  test('prévia junta o mesmo código por centro, aponta erros e não grava', async () => {
    const r = await req('POST', '/api/admin/produtos/importar?modo=previa', 'adm', csv([
      linha('P1', 'Secador 127V', 'B102', 'X'), linha('P1', 'Secador 127V', 'B112', ''),
      linha('P2', 'Secador 220V', 'B112', '', { 12: 'abc' }),
      linha('P3', 'Outro', 'B112', ''), linha('P3', 'Outro nome', 'B102', ''),
    ]));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.deepEqual(r.data.resumo, { total: 4, criar: 2, atualizar: 0, sem_mudanca: 0, erro: 2 });
    const por = (c) => r.data.linhas.filter((l) => l.codigo === c);
    assert.match(por('P1')[0].avisos.join(' '), /B102, B112/);
    assert.match(por('P2')[0].erros.join(' '), /Peso líquido inválido/);
    assert.match(por('P3')[1].erros.join(' '), /dados diferentes em: Produto/);
    assert.equal((await sql("SELECT COUNT(*) n FROM produtos WHERE codigo_sap IN ('P1','P2','P3')"))[0].n, 0);
  });

  test('aplicar grava as três partes; importar de novo não muda; célula em branco mantém o valor', async () => {
    const ap = await req('POST', '/api/admin/produtos/importar?modo=aplicar', 'adm', csv([linha('P1', 'Secador 127V', 'B102', 'X'), linha('P1', 'Secador 127V', 'B112', '')]));
    assert.equal(ap.status, 200, JSON.stringify(ap.data));
    const [p] = await sql("SELECT * FROM produtos WHERE codigo_sap = 'P1'");
    assert.equal(p.centro, 'B102, B112');
    assert.equal(p.fabricado, 'B102');
    assert.equal(Number(p.volume), 6.446);
    assert.equal(Number(p.master_peso_bruto), 10.4);
    assert.equal(p.master_unidade_volume, 'L');
    assert.equal(p.unidades_caixa_master, 12);
    assert.equal(p.ativo, 1);

    const de_novo = await req('POST', '/api/admin/produtos/importar?modo=previa', 'adm', csv([linha('P1', 'Secador 127V', 'B102', 'X'), linha('P1', 'Secador 127V', 'B112', '')]));
    assert.equal(de_novo.data.resumo.sem_mudanca, 1, JSON.stringify(de_novo.data.linhas));

    const branco = await req('POST', '/api/admin/produtos/importar?modo=aplicar', 'adm', csv([linha('P1', 'Secador 127V', 'B102', 'X', { 12: '', 24: '11' })]));
    assert.deepEqual(branco.data.linhas[0].mudancas, ['Centros', 'Peso bruto (master)']);
    const [d] = await sql("SELECT peso_liquido, master_peso_bruto FROM produtos WHERE codigo_sap = 'P1'");
    assert.equal(Number(d.peso_liquido), 0.68, 'célula em branco mantém');
    assert.equal(Number(d.master_peso_bruto), 11);
    const trilha = await sql("SELECT acao FROM cadastro_eventos WHERE entidade = 'produto' AND entidade_id = ?", [String(p.id)]);
    assert.ok(trilha.length >= 2 && trilha.every((t) => t.acao === 'IMPORTADO'));
  });

  test('cadastro manual aceita e devolve os campos das abas; número inválido é recusado', async () => {
    const novo = await req('POST', '/api/admin/produtos', 'adm', {
      codigo: 'M1', descricao: 'Manual', peso_bruto: '1,25', unidade_peso: 'kg', gtin_master: '17890000000001', unidades_caixa_master: '6', linha_produto: 'Linha X',
    });
    assert.equal(novo.status, 201, JSON.stringify(novo.data));
    assert.equal(novo.data.produto.peso_bruto, 1.25);
    assert.equal(novo.data.produto.unidade_peso, 'KG');
    assert.equal(novo.data.produto.unidades_caixa_master, 6);
    const ruim = await req('PATCH', `/api/admin/produtos/${novo.data.produto.id}`, 'adm', { master_volume: '-3' });
    assert.equal(ruim.status, 400);
    const fracao = await req('PATCH', `/api/admin/produtos/${novo.data.produto.id}`, 'adm', { unidades_caixa_master: '2.5' });
    assert.equal(fracao.status, 400);
    const sem = await req('PATCH', `/api/admin/produtos/${novo.data.produto.id}`, 'adm', { peso_bruto: '1.2500' });
    assert.equal(sem.status, 200);
    const eventos = await sql("SELECT COUNT(*) n FROM cadastro_eventos WHERE entidade = 'produto' AND entidade_id = ? AND acao = 'ALTERADO'", [String(novo.data.produto.id)]);
    assert.equal(eventos[0].n, 0, '1,25 e 1.2500 são o mesmo valor: não registra alteração');
  });

  test('imagem do produto: só Admin envia; leitura pública; troca apaga a anterior; formato errado é recusado', async () => {
    const { existsSync } = await import('node:fs');
    const { join } = await import('node:path');
    const [p] = await sql("SELECT id FROM produtos WHERE codigo_sap = 'M1'");
    const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(32, 1)]);
    const corpo = (buf) => ({ nome_arquivo: 'foto.png', conteudo_base64: buf.toString('base64') });
    assert.equal((await req('PUT', `/api/admin/produtos/${p.id}/imagem`, 'rep_a', corpo(png))).status, 403);
    assert.equal((await req('PUT', `/api/admin/produtos/${p.id}/imagem`, 'adm', corpo(Buffer.from('%PDF-1.4 falso')))).status, 400);
    const um = await req('PUT', `/api/admin/produtos/${p.id}/imagem`, 'adm', corpo(png));
    assert.equal(um.status, 200, JSON.stringify(um.data));
    const lida = await fetch(`${api.url}${um.data.imagem_url}`);
    assert.equal(lida.status, 200);
    assert.equal(lida.headers.get('content-type'), 'image/png');
    assert.ok(Buffer.from(await lida.arrayBuffer()).equals(png));
    const primeiro = new URL(um.data.imagem_url, 'http://x').searchParams.get('v');
    const dir = join(api.sapDir, 'imagens-produtos');
    assert.ok(existsSync(join(dir, primeiro)));
    const dois = await req('PUT', `/api/admin/produtos/${p.id}/imagem`, 'adm', corpo(png));
    assert.equal(existsSync(join(dir, primeiro)), false, 'a imagem anterior é apagada');
    assert.equal((await fetch(`${api.url}${um.data.imagem_url}`)).status, 404, 'endereço antigo deixa de servir');
    assert.equal((await req('GET', '/api/admin/produtos?busca=M1', 'adm')).data.produtos[0].imagem_url, dois.data.imagem_url);
    assert.equal((await req('DELETE', `/api/admin/produtos/${p.id}/imagem`, 'adm')).status, 200);
    assert.equal((await fetch(`${api.url}${dois.data.imagem_url}`)).status, 404);
  });

  test('NCM da planilha: cadastrado entra no produto; não cadastrado só avisa; formato errado é erro', async () => {
    await sql("INSERT INTO ncm (codigo, descricao, ativo) VALUES ('85163100', 'Secadores de cabelo', 1)");
    const curto = (linhas) => ({
      nome_arquivo: 'ncm.csv',
      conteudo_base64: Buffer.from([['Cód. SAP', 'Produto', 'NCM'], ...linhas].map((l) => l.join(';')).join('\r\n'), 'utf8').toString('base64'),
    });
    const r = await req('POST', '/api/admin/produtos/importar?modo=aplicar', 'adm', curto([
      ['N1', 'Com NCM', '8516.31.00'], ['N2', 'NCM sem cadastro', '8509.40.10'], ['N3', 'NCM errado', '8516.31'],
    ]));
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const por = (c) => r.data.linhas.find((l) => l.codigo === c);
    assert.equal(por('N1').acao, 'CRIAR');
    assert.match(por('N2').avisos.join(' '), /NCM 8509.40.10 não está cadastrado/);
    assert.equal(por('N2').acao, 'CRIAR');
    assert.match(por('N3').erros.join(' '), /NCM inválido/);
    const ncm = Object.fromEntries((await sql("SELECT codigo_sap, ncm_codigo FROM produtos WHERE codigo_sap IN ('N1','N2')")).map((p) => [p.codigo_sap, p.ncm_codigo]));
    assert.deepEqual(ncm, { N1: '85163100', N2: null });
  });
});
