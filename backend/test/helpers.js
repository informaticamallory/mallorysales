// Utilitários dos testes. Cada arquivo de teste cria um banco próprio "crm_teste_<sufixo>"
// no MySQL configurado (TEST_DB_HOST/PORT/USER/PASSWORD ou DB_*), e o apaga no final.
// Nunca toca em bancos com outro prefixo.
import mysql from 'mysql2/promise';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

export const SENHA_TESTE = `t-${randomBytes(9).toString('base64url')}`;

export function configBase() {
  return {
    host: process.env.TEST_DB_HOST ?? process.env.DB_HOST ?? 'localhost',
    port: Number(process.env.TEST_DB_PORT ?? process.env.DB_PORT ?? 3306),
    user: process.env.TEST_DB_USER ?? process.env.DB_USER ?? 'root',
    password: process.env.TEST_DB_PASSWORD ?? process.env.DB_PASSWORD ?? '',
  };
}

export function nomeBancoTeste(rotulo) {
  return `crm_teste_${rotulo}_${randomBytes(3).toString('hex')}`;
}

export async function conexaoAdmin() {
  return mysql.createConnection({ ...configBase(), multipleStatements: true, decimalNumbers: true, dateStrings: true });
}

export async function criarBancoVazio(nome) {
  const conn = await conexaoAdmin();
  await conn.query(`CREATE DATABASE \`${nome}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
  await conn.end();
}

export async function apagarBanco(nome) {
  if (!nome.startsWith('crm_teste_')) throw new Error(`Recusando apagar ${nome}`);
  const conn = await conexaoAdmin();
  await conn.query(`DROP DATABASE IF EXISTS \`${nome}\``);
  await conn.end();
}

export async function conexaoBanco(nome) {
  return mysql.createConnection({ ...configBase(), database: nome, multipleStatements: true, decimalNumbers: true, dateStrings: true });
}

// Sobe a API (com banco já migrado) numa porta livre e devolve um cliente HTTP.
export async function subirApi(nomeBanco) {
  const sapDir = await mkdtemp(join(tmpdir(), 'crm-sap-'));
  // Mesma estrutura da pasta /pedidos da VPS (o código não cria pastas).
  for (const p of ['pendentes', 'processados', 'com_erro', 'retorno/processados', 'retorno/com_erro']) await mkdir(join(sapDir, p), { recursive: true });
  const base = configBase();
  Object.assign(process.env, {
    DB_HOST: base.host, DB_PORT: String(base.port), DB_USER: base.user, DB_PASSWORD: base.password,
    DB_NAME: nomeBanco, SAP_DIR: sapDir, ANEXOS_DIR: join(sapDir, '_anexos'),
  });
  const { criarServidor, verificarBanco } = await import('../src/app.js');
  await verificarBanco();
  const server = criarServidor();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;

  async function api(metodo, caminho, { token, body, headers } = {}) {
    const resp = await fetch(`${url}${caminho}`, {
      method: metodo,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(headers ?? {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const texto = await resp.text();
    return { status: resp.status, data: texto ? JSON.parse(texto) : {} };
  }

  async function login(loginNome, senha = SENHA_TESTE) {
    const r = await api('POST', '/api/auth/login', { body: { login: loginNome, password: senha } });
    if (r.status !== 200) throw new Error(`login ${loginNome} falhou: ${r.status} ${JSON.stringify(r.data)}`);
    return r.data.token;
  }

  async function encerrar() {
    await new Promise((resolve) => server.close(resolve));
    const { closePool } = await import('../src/db/pool.js');
    await closePool();
    await rm(sapDir, { recursive: true, force: true });
  }

  return { url, api, login, encerrar, sapDir };
}

export async function migrar(nomeBanco) {
  const { aplicarMigracoes } = await import('../src/db/migrator.js');
  return aplicarMigracoes({ ...configBase(), database: nomeBanco }, { log: () => {} });
}

// Dados comerciais de teste: 2 representantes com carteiras diferentes, 1 admin,
// 1 tabela com 3 produtos e clientes em cada carteira.
// Fase 2: por padrão as regras de "dado indisponível" do SAP ficam como AVISO, para que os testes
// das Fases 0/1 não dependam de cargas de estoque/crédito/títulos. Use { regrasPadrao: true } para
// manter a configuração de fábrica (tudo APROVACAO).
export async function semearCenario(nomeBanco, { regrasPadrao = false, codigoCondicao = 'AV' } = {}) {
  const { hashSenha } = await import('../src/auth/senha.js');
  const conn = await conexaoBanco(nomeBanco);
  const hash = await hashSenha(SENHA_TESTE);
  const ins = async (sql, params) => (await conn.query(sql, params))[0].insertId;

  const admin = await ins("INSERT INTO usuarios (login, senha_hash, nome, perfil) VALUES ('adm', ?, 'Admin', 'ADMIN')", [hash]);
  const repA = await ins("INSERT INTO usuarios (login, senha_hash, codigo_representante_sap, nome, perfil) VALUES ('rep_a', ?, 'RA1', 'Rep A', 'VENDEDOR')", [hash]);
  const repB = await ins("INSERT INTO usuarios (login, senha_hash, codigo_representante_sap, nome, perfil) VALUES ('rep_b', ?, 'RB1', 'Rep B', 'VENDEDOR')", [hash]);
  const repSemCodigo = await ins("INSERT INTO usuarios (login, senha_hash, nome, perfil) VALUES ('rep_sem_codigo', ?, 'Rep Sem Codigo', 'VENDEDOR')", [hash]);

  const tabela = await ins("INSERT INTO tabelas_preco (nome, vigencia_inicio, ativa) VALUES ('Tabela Teste', '2026-01-01', 1)");
  const p1 = await ins("INSERT INTO produtos (codigo_sap, descricao, categoria, ativo) VALUES ('P001', 'Produto Um', 'GRUPO A', 1)");
  const p2 = await ins("INSERT INTO produtos (codigo_sap, descricao, categoria, ativo) VALUES ('P002', 'Produto Dois', 'GRUPO A', 1)");
  const p3 = await ins("INSERT INTO produtos (codigo_sap, descricao, categoria, ativo) VALUES ('P003', 'Produto Tres', 'GRUPO B', 1)");
  const pFora = await ins("INSERT INTO produtos (codigo_sap, descricao, categoria, ativo) VALUES ('P999', 'Fora da Tabela', 'GRUPO B', 1)");
  await conn.query(
    `INSERT INTO tabela_preco_itens (tabela_preco_id, produto_id, preco_base, desconto_max_pct)
     VALUES (?, ?, 100.00, 10.00), (?, ?, 50.00, 5.00), (?, ?, 20.00, 0.00)`,
    [tabela, p1, tabela, p2, tabela, p3],
  );

  const cliA1 = await ins("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id, tabela_preco_id) VALUES ('CA1', 'Cliente A1', 'Cliente A1', ?, ?)", [repA, tabela]);
  const cliA2 = await ins("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id, tabela_preco_id) VALUES ('CA2', 'Cliente A2', 'Cliente A2', ?, ?)", [repA, tabela]);
  const cliB1 = await ins("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id, tabela_preco_id) VALUES ('CB1', 'Cliente B1', 'Cliente B1', ?, ?)", [repB, tabela]);
  const cliASemTabela = await ins("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id) VALUES ('CA3', 'Cliente A Sem Tabela', 'Cliente A Sem Tabela', ?)", [repA]);
  const cliSemCodigoRep = await ins("INSERT INTO clientes (codigo_sap, razao_social, nome, vendedor_id, tabela_preco_id) VALUES ('CS1', 'Cliente do Rep Sem Codigo', 'X', ?, ?)", [repSemCodigo, tabela]);
  // A condição usada nos testes precisa de código SAP para o arquivo de envio.
  if (codigoCondicao) await conn.query("UPDATE condicoes_pagamento SET codigo_sap = ? WHERE descricao = 'À VISTA' AND codigo_sap IS NULL", [codigoCondicao]);
  if (!regrasPadrao) {
    await conn.query("UPDATE regras_comerciais SET efeito = 'AVISO' WHERE codigo IN ('ESTOQUE_INDISPONIVEL','CREDITO_INDISPONIVEL','TITULOS_INDISPONIVEL')");
  }
  await conn.end();
  return { admin, repA, repB, repSemCodigo, tabela, p1, p2, p3, pFora, cliA1, cliA2, cliB1, cliASemTabela, cliSemCodigoRep };
}

export function pedidoValido(ids, extra = {}) {
  return {
    numero_interno: `T${randomBytes(4).toString('hex')}`,
    cliente_id: ids.cliA1,
    condicao_pagamento: 'À VISTA',
    tipo_pedido: '1-Nac Normal',
    tipo_frete: 'CIF',
    data_faturamento: '2026-12-15',
    data_entrega: '2026-12-20',
    itens: [
      { produto_id: ids.p1, quantidade: 2, preco_unitario: 95 },
      { produto_id: ids.p2, quantidade: 3 },
      { produto_id: ids.p3, quantidade: 2, preco_unitario: 20 },
    ],
    ...extra,
  };
}
