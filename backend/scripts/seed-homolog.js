// Cria (ou atualiza) perfis e dados de TESTE para o roteiro de homologação.
// Não usar em produção. A senha vem da variável SEED_SENHA (nunca fica no código).
//
// Uso (PowerShell):
//   $env:SEED_SENHA = '<senha de teste>'; npm run db:seed-homolog
//
// Cria: teste_admin (ADMIN), teste_rep_a (VENDEDOR, código TRA), teste_rep_b (VENDEDOR, código TRB),
// a tabela "Tabela Homologação" com os produtos ativos já cadastrados e dois clientes por carteira.
// Fase 1: um contato e três retornos de exemplo (atrasado em HML-A1, hoje em HML-A2, próximo em HML-B1).
// Fase 2: teste_gerente (GERENTE, sem carteira própria) com teste_rep_a na equipe; teste_rep_b fica sem gerente
// (os pedidos dele só o admin aprova), para provar que o gerente não vê nem decide fora da equipe.
// Fase 3: cliente HML-A3, endereços (HML-A2 sem endereço) e um retorno de visita já agendado em HML-A3.
import mysql from 'mysql2/promise';
import { DB_CONFIG } from '../src/config.js';
import { hashSenha } from '../src/auth/senha.js';
import { hojeOperacao } from '../src/utils/datas.js';

if (/^(db_crm)$/i.test(DB_CONFIG.database) && process.env.SEED_PERMITIR_BASE_PRINCIPAL !== 'sim') {
  console.error(`ERRO: recusando semear dados de teste em ${DB_CONFIG.database}. Use o banco de homologação.`);
  process.exit(1);
}
const senha = process.env.SEED_SENHA ?? '';
if (senha.length < 8) {
  console.error('ERRO: defina SEED_SENHA com pelo menos 8 caracteres.');
  process.exit(1);
}

const conn = await mysql.createConnection(DB_CONFIG);
const tabelaExiste = async (nome) => {
  const [[r]] = await conn.query('SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = ?', [nome]);
  return Number(r.n) > 0;
};
try {
  await conn.beginTransaction();
  const hash = await hashSenha(senha);
  const usuarios = [
    ['teste_admin', null, 'Admin de Teste', 'ADMIN'],
    ['teste_rep_a', 'TRA', 'Representante Teste A', 'VENDEDOR'],
    ['teste_rep_b', 'TRB', 'Representante Teste B', 'VENDEDOR'],
    ['teste_gerente', null, 'Gerente de Teste', 'GERENTE'],
  ];
  const ids = {};
  for (const [login, codigo, nome, perfil] of usuarios) {
    await conn.query(
      `INSERT INTO usuarios (login, senha_hash, codigo_representante_sap, nome, perfil, ativo) VALUES (?, ?, ?, ?, ?, 1)
       ON DUPLICATE KEY UPDATE senha_hash = VALUES(senha_hash), nome = VALUES(nome), perfil = VALUES(perfil), ativo = 1`,
      [login, hash, codigo, nome, perfil],
    );
    const [[row]] = await conn.query('SELECT id FROM usuarios WHERE login = ?', [login]);
    ids[login] = row.id;
  }

  const [[colGerente]] = await conn.query(
    "SELECT COUNT(*) AS n FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'usuarios' AND column_name = 'gerente_id'");
  if (Number(colGerente.n) > 0) {
    await conn.query('UPDATE usuarios SET gerente_id = ? WHERE id = ?', [ids.teste_gerente, ids.teste_rep_a]);
    await conn.query('UPDATE usuarios SET gerente_id = NULL WHERE id IN (?, ?)', [ids.teste_rep_b, ids.teste_gerente]);
  }

  let [[tabela]] = await conn.query("SELECT id FROM tabelas_preco WHERE nome = 'Tabela Homologação' LIMIT 1");
  if (!tabela) {
    const [r] = await conn.query(
      "INSERT INTO tabelas_preco (nome, vigencia_inicio, vigencia_fim, ativa) VALUES ('Tabela Homologação', CURDATE(), NULL, 1)");
    tabela = { id: r.insertId };
  }
  // Copia preços de uma tabela existente quando houver; senão usa 100,00 com 10% de desconto máximo.
  await conn.query(
    `INSERT IGNORE INTO tabela_preco_itens (tabela_preco_id, produto_id, preco_base, desconto_max_pct)
     SELECT ?, p.id,
            COALESCE((SELECT MAX(t.preco_base) FROM tabela_preco_itens t WHERE t.produto_id = p.id), 100.00),
            COALESCE((SELECT MAX(t.desconto_max_pct) FROM tabela_preco_itens t WHERE t.produto_id = p.id), 10.00)
       FROM produtos p WHERE p.ativo = 1`,
    [tabela.id],
  );

  const clientes = [
    ['HML-A1', 'Cliente Homologação A1 Ltda', 'teste_rep_a'],
    ['HML-A2', 'Cliente Homologação A2 Ltda', 'teste_rep_a'],
    ['HML-A3', 'Cliente Homologação A3 Ltda', 'teste_rep_a'],
    ['HML-B1', 'Cliente Homologação B1 Ltda', 'teste_rep_b'],
    ['HML-B2', 'Cliente Homologação B2 Ltda', 'teste_rep_b'],
  ];
  for (const [codigo, razao, login] of clientes) {
    await conn.query(
      `INSERT INTO clientes (codigo_sap, razao_social, nome, nome_fantasia, vendedor_id, tabela_preco_id, ativo, bloqueado, status, user_id)
       VALUES (?, ?, ?, ?, ?, ?, 1, 0, 'ativo', ?)
       ON DUPLICATE KEY UPDATE razao_social = VALUES(razao_social), vendedor_id = VALUES(vendedor_id),
                               tabela_preco_id = VALUES(tabela_preco_id), ativo = 1`,
      [codigo, razao, razao, razao, ids[login], tabela.id, ids[login]],
    );
  }
  // Fase 1: um contato e retornos de exemplo (atrasado, hoje, próximo), só para cliente ainda sem histórico.
  if (await tabelaExiste('retornos')) {
    const hoje = hojeOperacao();
    const dia = (n) => { const d = new Date(`${hoje}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
    const [[motivo]] = await conn.query("SELECT id FROM motivos_nao_venda WHERE descricao = 'Cliente com estoque suficiente'");
    const exemplos = [
      ['HML-A1', 'teste_rep_a', -2, 'Retomar proposta (exemplo atrasado)', true],
      ['HML-A2', 'teste_rep_a', 0, 'Ligar para apresentar a tabela (exemplo de hoje)', false],
      ['HML-B1', 'teste_rep_b', 3, 'Visita de rotina (exemplo próximo)', true],
    ];
    for (const [codigo, login, deslocamento, descricao, comContato] of exemplos) {
      const [[cli]] = await conn.query('SELECT id FROM clientes WHERE codigo_sap = ?', [codigo]);
      const [[ja]] = await conn.query(
        'SELECT (SELECT COUNT(*) FROM retornos WHERE cliente_id = ?) + (SELECT COUNT(*) FROM interacoes WHERE cliente_id = ?) AS n', [cli.id, cli.id]);
      if (Number(ja.n) > 0) continue;
      let interacaoId = null;
      if (comContato) {
        const [r] = await conn.query(
          `INSERT INTO interacoes (cliente_id, usuario_id, canal, resultado, motivo_nao_venda_id, data_hora, observacao)
           VALUES (?, ?, 'LIGACAO', 'SEM_VENDA', ?, ?, 'Contato de exemplo criado pelo seed de homologação.')`,
          [cli.id, ids[login], motivo?.id ?? null, `${dia(-5)} 10:00:00`]);
        interacaoId = r.insertId;
      }
      const [r] = await conn.query(
        `INSERT INTO retornos (cliente_id, responsavel_id, data, canal, descricao, status, interacao_origem_id, criado_por)
         VALUES (?, ?, ?, 'LIGACAO', ?, 'PENDENTE', ?, ?)`,
        [cli.id, ids[login], dia(deslocamento), descricao, interacaoId, ids[login]]);
      await conn.query("INSERT INTO retornos_eventos (retorno_id, usuario_id, acao, data_nova) VALUES (?, ?, 'CRIADO', ?)",
        [r.insertId, ids[login], dia(deslocamento)]);
    }
  }
  // Fase 3: endereços para o roteiro (HML-A2 fica sem endereço de propósito) e um retorno de visita
  // já agendado (HML-A3, daqui a 2 dias) para testar "trazer para o roteiro". Não sobrescreve endereço existente.
  if (await tabelaExiste('retornos')) {
    const enderecos = [
      ['HML-A1', 'Rua Barão de Jaguara', '1000', 'Centro', 'Campinas', 'SP', '13015-002'],
      ['HML-A3', 'Avenida Norte-Sul', '500', 'Cambuí', 'Campinas', 'SP', '13025-320'],
      ['HML-B1', 'Rua XV de Novembro', '200', 'Centro', 'Jundiaí', 'SP', '13201-005'],
    ];
    for (const [codigo, rua, numero, bairro, cidade, uf, cep] of enderecos) {
      await conn.query(
        `UPDATE clientes SET rua = ?, numero = ?, bairro = ?, cidade = ?, uf = ?, cep = ?
          WHERE codigo_sap = ? AND rua IS NULL AND (endereco IS NULL OR endereco = '')`,
        [rua, numero, bairro, cidade, uf, cep, codigo]);
    }
    await conn.query("UPDATE clientes SET cidade = COALESCE(cidade, 'Campinas'), uf = COALESCE(uf, 'SP') WHERE codigo_sap = 'HML-A2'");
    const [[a3]] = await conn.query("SELECT id FROM clientes WHERE codigo_sap = 'HML-A3'");
    const [[jaVisita]] = await conn.query("SELECT COUNT(*) AS n FROM retornos WHERE cliente_id = ? AND canal = 'VISITA'", [a3.id]);
    if (Number(jaVisita.n) === 0) {
      const hoje = hojeOperacao();
      const d = new Date(`${hoje}T12:00:00Z`);
      d.setUTCDate(d.getUTCDate() + 2);
      const data = d.toISOString().slice(0, 10);
      const [r] = await conn.query(
        `INSERT INTO retornos (cliente_id, responsavel_id, data, canal, descricao, status, criado_por)
         VALUES (?, ?, ?, 'VISITA', 'Visita de rotina (exemplo de retorno de visita)', 'PENDENTE', ?)`,
        [a3.id, ids.teste_rep_a, data, ids.teste_rep_a]);
      await conn.query("INSERT INTO retornos_eventos (retorno_id, usuario_id, acao, data_nova) VALUES (?, ?, 'CRIADO', ?)",
        [r.insertId, ids.teste_rep_a, data]);
    }
  }
  await conn.commit();
  console.log('Dados de homologação prontos: teste_admin, teste_gerente (equipe: teste_rep_a), teste_rep_a (clientes HML-A*), teste_rep_b (clientes HML-B*, sem gerente).');
} catch (error) {
  await conn.rollback();
  console.error(`ERRO: ${error.message}`);
  process.exitCode = 1;
} finally {
  await conn.end();
}
