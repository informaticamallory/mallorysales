// Critérios 1 e 2: instalação em banco vazio e migração de base no formato em uso.
import { after, before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  apagarBanco, configBase, conexaoBanco, criarBancoVazio, migrar, nomeBancoTeste, subirApi,
} from './helpers.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
const bancos = [];
const novoBanco = (rotulo) => { const n = nomeBancoTeste(rotulo); bancos.push(n); return n; };

after(async () => { for (const b of bancos) await apagarBanco(b); });

async function tabelas(conn) {
  const [rows] = await conn.query('SHOW TABLES');
  return rows.map((r) => Object.values(r)[0]).sort();
}

describe('Critério 1 — instalação em banco vazio', () => {
  test('cria o banco do zero, aplica as migrações e a API sobe', async () => {
    const nome = novoBanco('vazio');
    const { aplicarMigracoes } = await import('../src/db/migrator.js');
    const aplicadas = await aplicarMigracoes({ ...configBase(), database: nome }, { criarBanco: true, log: () => {} });
    assert.deepEqual(aplicadas, ['001_estrutura_base.js', '002_consolidacao_fase0.js', '003_senhas_com_hash.js', '004_crm_carteira_e_cargas_sap.js', '005_orcamentos_aprovacao_envio_sap.js', '006_roteiro_de_visitas.js', '007_cadastros_admin.js', '008_grupos_polos_notificacoes.js', '009_pedidos_operacao_email.js', '010_metas.js', '011_usuarios_importacao.js', '012_perfis_areas.js', '013_telefone_maior.js', '014_ibs_estadual_municipal.js', '015_produtos_cadastro_completo.js', '016_grupo_representante_tabela.js', '017_gerente_equipes_troca_senha.js', '018_obs_interna_prazo_repeticao.js', '019_aliquotas_icms.js', '020_precos_vigencia_busca.js', '021_cliente_hierarquia_preco.js', '022_etapa_orcamento.js', '023_integracao_sap_json.js', '024_local_do_frete.js', '025_entrega_por_item.js']);

    const conn = await conexaoBanco(nome);
    const lista = await tabelas(conn);
    for (const t of ['usuarios', 'clientes', 'produtos', 'tabelas_preco', 'tabela_preco_itens', 'pedidos', 'pedido_itens',
      'integracao_logs', 'condicoes_pagamento', 'tipos_pedido', 'sessoes', 'schema_migrations', 'contatos', 'negocios']) {
      assert.ok(lista.includes(t), `tabela ${t} deveria existir`);
    }
    assert.ok(!lista.includes('itens_pedido'), 'itens_pedido não deve existir em instalação nova');
    const [[cond]] = await conn.query('SELECT COUNT(*) n FROM condicoes_pagamento');
    assert.equal(cond.n, 4);
    await conn.end();

    // segunda execução não faz nada
    assert.deepEqual(await migrar(nome), []);

    const api = await subirApi(nome);
    try {
      const r = await api.api('GET', '/api/health');
      assert.equal(r.status, 200);
      assert.equal(r.data.banco, nome);
    } finally {
      await api.encerrar();
    }
  });
});

describe('Critério 2 — migração de base no formato em uso', () => {
  let nome;
  let antes;

  before(async () => {
    nome = novoBanco('legado');
    await criarBancoVazio(nome);
    const conn = await conexaoBanco(nome);
    await conn.query(await readFile(join(__dirname, 'fixtures', 'legado_hibrido.sql'), 'utf8'));
    const q = async (sql) => (await conn.query(sql))[0];
    antes = {
      pedidos: await q('SELECT id, numero_interno, cliente_id, vendedor_id, tabela_preco_id, status, valor_total FROM pedidos ORDER BY id'),
      itensNovos: await q('SELECT pedido_id, produto_id, quantidade, preco_unitario, valor_total FROM pedido_itens ORDER BY pedido_id, produto_id'),
      itensAntigos: await q('SELECT pedido_id, produto_id, quantidade, preco_unitario, subtotal AS valor_total FROM itens_pedido ORDER BY pedido_id, produto_id'),
      clientes: await q('SELECT id, codigo_sap, vendedor_id, tabela_preco_id FROM clientes ORDER BY id'),
      usuarios: await q('SELECT id, login, perfil FROM usuarios ORDER BY id'),
      logs: await q('SELECT COUNT(*) n FROM integracao_logs'),
    };
    await conn.end();
    await migrar(nome);
  });

  test('pedidos, clientes, usuários e logs preservados com os mesmos ids', async () => {
    const conn = await conexaoBanco(nome);
    const [pedidos] = await conn.query('SELECT id, numero_interno, cliente_id, vendedor_id, tabela_preco_id, status, valor_total FROM pedidos ORDER BY id');
    assert.deepEqual(pedidos, antes.pedidos);
    const [clientes] = await conn.query('SELECT id, codigo_sap, vendedor_id, tabela_preco_id FROM clientes ORDER BY id');
    assert.deepEqual(clientes, antes.clientes);
    const [usuarios] = await conn.query('SELECT id, login, perfil FROM usuarios ORDER BY id');
    assert.deepEqual(usuarios, antes.usuarios);
    const [[logs]] = await conn.query('SELECT COUNT(*) n FROM integracao_logs');
    assert.equal(logs.n, antes.logs[0].n);
    await conn.end();
  });

  test('itens das duas tabelas antigas estão em pedido_itens, com valores e vínculos', async () => {
    const conn = await conexaoBanco(nome);
    const [itens] = await conn.query(
      'SELECT pedido_id, produto_id, quantidade, preco_unitario, valor_total FROM pedido_itens ORDER BY pedido_id, produto_id');
    const esperado = [...antes.itensNovos, ...antes.itensAntigos]
      .map((i) => ({ ...i, quantidade: Number(i.quantidade) }))
      .sort((a, b) => a.pedido_id - b.pedido_id || a.produto_id - b.produto_id);
    assert.deepEqual(itens.map((i) => ({ ...i, quantidade: Number(i.quantidade) })), esperado);

    // soma dos itens confere com o total de cada pedido
    const [somas] = await conn.query(
      'SELECT p.id, p.valor_total, SUM(pi.valor_total) soma FROM pedidos p JOIN pedido_itens pi ON pi.pedido_id = p.id GROUP BY p.id ORDER BY p.id');
    for (const s of somas) assert.equal(Number(s.soma), Number(s.valor_total), `pedido ${s.id}`);

    // itens antigos ganharam descrição e código do produto
    const [[semDescricao]] = await conn.query('SELECT COUNT(*) n FROM pedido_itens WHERE descricao IS NULL OR codigo IS NULL');
    assert.equal(semDescricao.n, 0);

    const lista = await tabelas(conn);
    assert.ok(!lista.includes('itens_pedido'));
    assert.ok(lista.includes('legado_itens_pedido'), 'tabela antiga mantida para auditoria');
    await conn.end();
  });

  test('condições e tipos já usados nos pedidos entram nos cadastros', async () => {
    const conn = await conexaoBanco(nome);
    const [cond] = await conn.query("SELECT descricao FROM condicoes_pagamento WHERE descricao = '28 DDL'");
    assert.equal(cond.length, 1);
    const [tipo] = await conn.query("SELECT descricao FROM tipos_pedido WHERE descricao = '9-Tipo Antigo'");
    assert.equal(tipo.length, 1);
    await conn.end();
  });

  test('senhas viram hash e o usuário entra com a senha que já usava', async () => {
    const conn = await conexaoBanco(nome);
    const [rows] = await conn.query("SELECT COUNT(*) n FROM usuarios WHERE senha_hash NOT LIKE 'scrypt$%'");
    assert.equal(rows[0].n, 0);
    await conn.end();

    const api = await subirApi(nome);
    try {
      const ok = await api.api('POST', '/api/auth/login', { body: { login: 'rep_legado', password: 'senha-legada-1' } });
      assert.equal(ok.status, 200);
      // pedidos antigos continuam consultáveis, com itens
      const lista = await api.api('GET', '/api/pedidos', { token: ok.data.token });
      assert.deepEqual(lista.data.pedidos.map((p) => p.id).sort(), [2, 6]);
      const detalhe = await api.api('GET', '/api/pedidos/2', { token: ok.data.token });
      assert.equal(detalhe.status, 200);
      assert.equal(detalhe.data.pedido.itens.length, 3);
      assert.equal(detalhe.data.pedido.total, 6937.9);

      const adm = await api.login('admin_legado', 'senha-legada-2');
      const p8 = await api.api('GET', '/api/pedidos/8', { token: adm });
      assert.equal(p8.data.pedido.itens.length, 3);
      assert.equal(p8.data.pedido.total, 2399.3);
    } finally {
      await api.encerrar();
    }
  });

  test('rodar a migração de novo não altera nada', async () => {
    assert.deepEqual(await migrar(nome), []);
  });
});

describe('Bases criadas pelos scripts antigos (database/schema.sql e backend/schema.mysql.sql)', () => {
  test('base criada pelo antigo database/schema.sql (sem as colunas extras) é atualizada', async () => {
    const nome = novoBanco('schemasql');
    await criarBancoVazio(nome);
    const sql = (await readFile(join(__dirname, 'fixtures', 'schema_database_antigo.sql'), 'utf8'))
      .replace(/CREATE DATABASE[\s\S]*?;/i, '')
      .replace(/USE db_crm;/i, '');
    const conn = await conexaoBanco(nome);
    await conn.query(sql);
    await conn.query("INSERT INTO usuarios (login, nome, senha_hash, perfil) VALUES ('u1', 'U1', 'abc123', 'VENDEDOR')");
    await conn.end();
    await migrar(nome);
    const c2 = await conexaoBanco(nome);
    const [cols] = await c2.query("SHOW COLUMNS FROM pedidos LIKE 'tipo_frete'");
    assert.equal(cols.length, 1);
    const [cols2] = await c2.query("SHOW COLUMNS FROM clientes LIKE 'email_xml'");
    assert.equal(cols2.length, 1);
    await c2.end();
  });

  test('base de backend/schema.mysql.sql é recusada com mensagem clara', async () => {
    const nome = novoBanco('antigo');
    await criarBancoVazio(nome);
    const conn = await conexaoBanco(nome);
    await conn.query('CREATE TABLE clientes (id INT AUTO_INCREMENT PRIMARY KEY, nome VARCHAR(180) NOT NULL)');
    await conn.query("INSERT INTO clientes (nome) VALUES ('X')");
    await conn.end();
    await assert.rejects(() => migrar(nome), /backend\/schema\.mysql\.sql/);
  });
});
