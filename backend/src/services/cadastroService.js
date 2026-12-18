import { getPool } from '../db/pool.js';
import { badRequest, conflict, forbidden, notFound } from '../utils/http.js';
import { clienteDaCarteira, idsCarteira } from './acesso.js';

// CRUD dos cadastros usados pelas telas (clientes, contatos, negócios, produtos).
// Pedidos e itens NÃO passam por aqui: têm rotas próprias com transação e validação.

const CAMPOS_CLIENTE = ['nome', 'documento', 'email', 'telefone', 'cidade', 'uf', 'status', 'observacoes', 'razao_social',
  'nome_fantasia', 'cnpj', 'endereco', 'inscricao_estadual', 'inscricao_suframa', 'contribuinte_icms', 'tipo_tributacao',
  'data_fundacao', 'cep', 'rua', 'numero', 'complemento', 'bairro', 'capital_interior', 'regime_especial',
  'substituicao_tributaria', 'atividade_cliente', 'cnae_primario', 'cnae_secundario', 'contato_nome', 'email_xml',
  'responsavel_financeiro', 'email_financeiro', 'condicao_pagamento', 'observacoes_financeiro', 'forma_pagamento',
  'limite_credito', 'linha_credito', 'telefone_financeiro', 'responsavel_agendamento', 'email_agendamento',
  'telefone_agendamento', 'tipo_agendamento', 'paletizado', 'mesmo_endereco_entrega', 'entrega_cep', 'entrega_rua',
  'entrega_numero', 'entrega_complemento', 'entrega_bairro', 'entrega_cidade', 'entrega_uf', 'entrega_capital_interior',
  'data_cadastro', 'vpc', 'referencia_empresa', 'referencia_contato', 'copiar_destinatarios_email'];

// Campos de carteira e de cadastro comercial: só ADMIN/GERENTE alteram.
const CAMPOS_CLIENTE_GESTAO = ['codigo_sap', 'vendedor_id', 'tabela_preco_id', 'ativo', 'bloqueado'];

export const TABELAS = {
  clientes: {
    ordem: 'razao_social',
    leitura: [...CAMPOS_CLIENTE, ...CAMPOS_CLIENTE_GESTAO, 'user_id'],
    escrita: (usuario) => (usuario.visaoTotal ? [...CAMPOS_CLIENTE, ...CAMPOS_CLIENTE_GESTAO] : CAMPOS_CLIENTE),
    escopo: (usuario) => (usuario.visaoTotal ? null : { sql: 'vendedor_id IN (?)', params: [idsCarteira(usuario)] }),
    aoCriar: (usuario, row) => {
      const preenchido = (v) => String(v ?? '').trim() !== '';
      if (!preenchido(row.razao_social) && !preenchido(row.nome)) throw badRequest('Razão social é obrigatória.');
      if (!preenchido(row.nome_fantasia)) throw badRequest('Nome fantasia é obrigatório.');
      if (!preenchido(row.cnpj) && !preenchido(row.documento)) throw badRequest('CNPJ é obrigatório.');
      row.user_id = usuario.id;
      if (!usuario.visaoTotal) row.vendedor_id = usuario.id;
    },
  },
  contatos: {
    ordem: 'nome',
    leitura: ['user_id', 'cliente_id', 'nome', 'cargo', 'email', 'telefone'],
    escrita: () => ['cliente_id', 'nome', 'cargo', 'email', 'telefone'],
    // Contato de cliente acompanha a carteira do cliente; contato avulso fica com quem criou.
    escopo: (usuario) => (usuario.visaoTotal ? null : {
      sql: '(cliente_id IN (SELECT id FROM clientes WHERE vendedor_id IN (?)) OR (cliente_id IS NULL AND user_id = ?))',
      params: [idsCarteira(usuario), usuario.id],
    }),
    aoCriar: (usuario, row) => { row.user_id = usuario.id; },
    clienteVinculado: true,
  },
  negocios: {
    ordem: 'created_at',
    leitura: ['user_id', 'cliente_id', 'titulo', 'valor', 'estagio', 'probabilidade', 'proxima_acao', 'data_fechamento', 'observacoes'],
    escrita: () => ['cliente_id', 'titulo', 'valor', 'estagio', 'probabilidade', 'proxima_acao', 'data_fechamento', 'observacoes'],
    escopo: (usuario) => (usuario.visaoTotal ? null : { sql: 'user_id = ?', params: [usuario.id] }),
    aoCriar: (usuario, row) => { row.user_id = usuario.id; },
    clienteVinculado: true,
  },
  produtos: {
    ordem: 'descricao',
    leitura: ['codigo_sap', 'sku', 'nome', 'descricao', 'unidade', 'categoria', 'preco', 'estoque', 'estoque_atual', 'ativo'],
    escrita: (usuario) => (usuario.isAdmin ? ['codigo_sap', 'sku', 'nome', 'descricao', 'unidade', 'categoria', 'preco', 'estoque', 'estoque_atual', 'ativo'] : []),
    escopo: () => null,
    somenteAdminEscreve: true,
    // Etapa 1: produto só é gravado por Administração > Produtos (/api/admin/produtos), que valida o NCM,
    // não exclui (inativa) e registra a trilha de alterações. Esta rota fica só para leitura.
    gravacaoNaAdministracao: 'Produtos são mantidos em Administração > Produtos (+ NCM), com histórico de alterações.',
    aoCriar: (usuario, row) => {
      row.descricao ??= row.nome;
      row.codigo_sap ??= row.sku;
    },
  },
};

const NUMERICOS = new Set(['preco', 'estoque', 'estoque_atual', 'valor', 'limite_credito', 'vpc', 'probabilidade']);

function normalizarLinhas(rows) {
  return rows.map((row) => {
    const out = { ...row };
    for (const campo of NUMERICOS) if (out[campo] != null) out[campo] = Number(out[campo]);
    if (out.ativo != null) out.ativo = Boolean(out.ativo);
    if (out.bloqueado != null) out.bloqueado = Boolean(out.bloqueado);
    return out;
  });
}

export function selecionarCampos(body, campos) {
  const out = {};
  for (const campo of campos) {
    if (!Object.prototype.hasOwnProperty.call(body ?? {}, campo)) continue;
    let valor = body[campo];
    if (typeof valor === 'string') valor = valor.trim();
    if (valor === '') valor = null; // campo vazio vira NULL (datas e números vazios não são aceitos pelo MySQL)
    if (typeof valor === 'boolean') valor = valor ? 1 : 0;
    out[campo] = valor;
  }
  return out;
}

function where(config, usuario, filtros = []) {
  const clauses = [];
  const params = [];
  for (const [campo, valor] of filtros) {
    clauses.push(`\`${campo}\` = ?`);
    params.push(valor === 'true' ? 1 : valor === 'false' ? 0 : valor);
  }
  const escopo = config.escopo(usuario);
  if (escopo) {
    clauses.push(escopo.sql);
    params.push(...escopo.params);
  }
  return { sql: clauses.length ? ` WHERE ${clauses.join(' AND ')}` : '', params };
}

function exigirGravacao(config, usuario) {
  if (config.somenteAdminEscreve && !usuario.isAdmin) throw forbidden('Somente o administrador altera este cadastro.');
  if (config.gravacaoNaAdministracao) throw conflict(config.gravacaoNaAdministracao);
}

export async function listar(tabela, usuario, searchParams) {
  const config = TABELAS[tabela];
  const filtros = [];
  for (const [campo, valor] of searchParams.entries()) {
    if (['order', 'ascending', 'limit'].includes(campo)) continue;
    if (campo === 'id' || config.leitura.includes(campo)) filtros.push([campo, valor]);
  }
  const pedido = searchParams.get('order');
  const ordem = pedido === 'id' || config.leitura.includes(pedido) || ['created_at'].includes(pedido) ? pedido : config.ordem;
  const direcao = searchParams.get('ascending') === 'false' ? 'DESC' : 'ASC';
  const limite = Math.min(Math.max(Number(searchParams.get('limit') ?? 1000) || 1000, 1), 5000);
  const { sql, params } = where(config, usuario, filtros);
  const [rows] = await getPool().query(`SELECT * FROM \`${tabela}\`${sql} ORDER BY \`${ordem}\` ${direcao} LIMIT ?`, [...params, limite]);
  return normalizarLinhas(rows);
}

// Busca de clientes no servidor (tela Clientes e campo de cliente do pedido): a carteira tem milhares de clientes,
// então a tela pede só os que batem com o texto digitado, com o total e os contadores da situação do cadastro.
// Parâmetros: q (texto), grupo (id ou "sem"), situacao, ativos=1, limite (padrão 100, máx. 500), offset (paginação).
export async function pesquisarClientes(usuario, searchParams) {
  const config = TABELAS.clientes;
  const base = where(config, usuario); // só a carteira do usuário
  const cond = [];
  const params = [];
  const grupo = searchParams.get('grupo');
  if (grupo === 'sem') cond.push('grupo_id IS NULL');
  else if (grupo && /^\d+$/.test(grupo)) { cond.push('grupo_id = ?'); params.push(Number(grupo)); }
  const situacao = searchParams.get('situacao');
  if (situacao) { cond.push('cadastro_situacao = ?'); params.push(situacao); }
  if (searchParams.get('ativos') === '1') cond.push('ativo = 1');
  const q = String(searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q) {
    const like = `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    const campos = ['razao_social', 'nome', 'nome_fantasia', 'codigo_sap', 'cnpj', 'documento', 'inscricao_estadual', 'cidade', 'email'];
    const partes = campos.map((c) => `${c} LIKE ?`);
    const valores = campos.map(() => like);
    const digitos = q.replace(/\D/g, '');
    if (digitos.length >= 3) { partes.push("REPLACE(REPLACE(REPLACE(cnpj, '.', ''), '/', ''), '-', '') LIKE ?"); valores.push(`%${digitos}%`); }
    partes.push('grupo_id IN (SELECT id FROM grupos_clientes WHERE nome LIKE ?)'); valores.push(like);
    cond.push(`(${partes.join(' OR ')})`);
    params.push(...valores);
  }
  const todas = [base.sql.replace(/^ WHERE /, ''), ...cond].filter(Boolean);
  const sql = todas.length ? ` WHERE ${todas.join(' AND ')}` : '';
  const todosParams = [...base.params, ...params];
  const limite = Math.min(Math.max(Number(searchParams.get('limite')) || 100, 1), 500);
  const offset = Math.max(Math.floor(Number(searchParams.get('offset')) || 0), 0);
  const pool = getPool();
  const [rows] = await pool.query(`SELECT * FROM clientes${sql} ORDER BY razao_social, id LIMIT ? OFFSET ?`, [...todosParams, limite, offset]);
  const [[{ total }]] = await pool.query(`SELECT COUNT(*) AS total FROM clientes${sql}`, todosParams);
  const [porSituacao] = await pool.query(
    `SELECT cadastro_situacao AS situacao, COUNT(*) AS n FROM clientes${base.sql} GROUP BY cadastro_situacao`, base.params);
  const contadores = Object.fromEntries(porSituacao.filter((r) => r.situacao).map((r) => [r.situacao, Number(r.n)]));
  const totalCarteira = porSituacao.reduce((s, r) => s + Number(r.n), 0);
  return { clientes: normalizarLinhas(rows), total: Number(total), total_carteira: totalCarteira, contadores };
}

export async function validarVinculos(tabela, config, usuario, row) {
  if (config.clienteVinculado && row.cliente_id != null) {
    await clienteDaCarteira(getPool(), usuario, row.cliente_id);
  }
  if (tabela === 'clientes' && row.vendedor_id != null) {
    const [[vendedor]] = await getPool().query('SELECT id FROM usuarios WHERE id = ? AND ativo = 1', [row.vendedor_id]);
    if (!vendedor) throw badRequest('Representante informado não existe ou está inativo.');
  }
}

export async function criar(tabela, usuario, body) {
  const config = TABELAS[tabela];
  exigirGravacao(config, usuario);
  const entradas = Array.isArray(body) ? body : [body];
  const criados = [];
  for (const entrada of entradas) {
    const row = selecionarCampos(entrada, config.escrita(usuario));
    config.aoCriar?.(usuario, row);
    if (tabela === 'clientes') {
      if (!row.razao_social && row.nome) row.razao_social = row.nome;
      if (!row.razao_social) throw badRequest('Razão social é obrigatória.');
    }
    await validarVinculos(tabela, config, usuario, row);
    const colunas = Object.keys(row);
    if (!colunas.length) throw badRequest('Nenhum campo informado.');
    const [result] = await getPool().query(
      `INSERT INTO \`${tabela}\` (${colunas.map((c) => `\`${c}\``).join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`,
      colunas.map((c) => row[c]),
    );
    const [[criado]] = await getPool().query(`SELECT * FROM \`${tabela}\` WHERE id = ?`, [result.insertId]);
    criados.push(normalizarLinhas([criado])[0]);
  }
  return criados.length === 1 ? criados[0] : criados;
}

async function buscarComEscopo(tabela, config, usuario, id) {
  const { sql, params } = where(config, usuario, [['id', id]]);
  const [[row]] = await getPool().query(`SELECT * FROM \`${tabela}\`${sql} LIMIT 1`, params);
  if (!row) throw notFound();
  return row;
}

export async function atualizar(tabela, usuario, id, body) {
  const config = TABELAS[tabela];
  exigirGravacao(config, usuario);
  const atual = await buscarComEscopo(tabela, config, usuario, id);
  const row = selecionarCampos(body, config.escrita(usuario));
  await validarVinculos(tabela, config, usuario, row);
  // Fase 2: o limite de crédito que vale para as regras é o do SAP. Alterado aqui (ex.: "sugestão de limite"
  // do cadastro), deixa de contar como informado pelo SAP até a próxima carga: a regra o trata como indisponível.
  if (tabela === 'clientes' && 'limite_credito' in row && 'credito_atualizado_em' in atual
      && Number(row.limite_credito ?? NaN) !== Number(atual.limite_credito ?? NaN)
      && !(row.limite_credito == null && atual.limite_credito == null)) {
    row.credito_atualizado_em = null;
  }
  if (tabela === 'clientes') {
    if ('vendedor_id' in row && Number(row.vendedor_id ?? 0) !== Number(atual.vendedor_id ?? 0)) row.vendedor_pelo_grupo = 0;
    if ('tabela_preco_id' in row && Number(row.tabela_preco_id ?? 0) !== Number(atual.tabela_preco_id ?? 0)) row.tabela_pelo_grupo = 0;
  }
  const colunas = Object.keys(row);
  if (colunas.length) {
    await getPool().query(
      `UPDATE \`${tabela}\` SET ${colunas.map((c) => `\`${c}\` = ?`).join(', ')} WHERE id = ?`,
      [...colunas.map((c) => row[c]), id],
    );
  }
  return normalizarLinhas([await buscarComEscopo(tabela, config, usuario, id)])[0];
}

export async function excluir(tabela, usuario, id) {
  const config = TABELAS[tabela];
  exigirGravacao(config, usuario);
  await buscarComEscopo(tabela, config, usuario, id);
  await getPool().query(`DELETE FROM \`${tabela}\` WHERE id = ?`, [id]);
}
