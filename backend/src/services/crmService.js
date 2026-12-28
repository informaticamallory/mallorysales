// Fase 1 — CRM do dia a dia: carteira, ficha do cliente, interações e agenda de retornos.
// Toda consulta e gravação passa pela carteira do usuário autenticado (clientes.vendedor_id);
// GERENTE vê a própria carteira e a da equipe; ADMIN vê todas.
import { pode } from '../auth/permissoes.js';
import { getPool, withTransaction } from '../db/pool.js';
import { agoraOperacao, dataValida, diasEntre, HORA_RE, hojeOperacao } from '../utils/datas.js';
import { badRequest, conflict, notFound } from '../utils/http.js';
import { clienteDaCarteira, exigirAdmin, filtroCarteiraClientes, filtroCarteiraPedidos } from './acesso.js';
import { rotuloVendedor } from './comercialService.js';
import { ultimoPedidoRepetivel } from './pedidoService.js';

export const RESULTADOS = [
  { codigo: 'VENDA', descricao: 'Venda realizada', exigeMotivo: false },
  { codigo: 'SEM_VENDA', descricao: 'Sem venda', exigeMotivo: true },
  { codigo: 'NAO_ATENDEU', descricao: 'Não atendeu / indisponível', exigeMotivo: false },
  { codigo: 'ACOMPANHAMENTO', descricao: 'Acompanhamento / informativo', exigeMotivo: false },
];
const CODIGOS_RESULTADO = new Set(RESULTADOS.map((r) => r.codigo));
export const DIAS_SEM_COMPRA_PADRAO = 90;

const texto = (v) => (v == null ? '' : String(v).trim());
const idPositivo = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const semAcento = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const soDigitos = (v) => texto(v).replace(/\D/g, '');

// ─── Listas ──────────────────────────────────────────────────────────────────

export async function listasCrm(usuario, { todos = false } = {}) {
  const incluirInativos = todos && usuario.isAdmin;
  const [canais] = await getPool().query(
    `SELECT codigo, descricao, ordem, ativo FROM canais_contato ${incluirInativos ? '' : 'WHERE ativo = 1'} ORDER BY ordem, descricao`);
  const [motivos] = await getPool().query(
    `SELECT id, descricao, ordem, ativo FROM motivos_nao_venda ${incluirInativos ? '' : 'WHERE ativo = 1'} ORDER BY ordem, descricao`);
  const bool = (rows) => rows.map((r) => ({ ...r, ativo: Boolean(r.ativo) }));
  return { canais: bool(canais), motivos: bool(motivos), resultados: RESULTADOS, hoje: hojeOperacao() };
}

export async function salvarMotivo(usuario, id, body) {
  exigirAdmin(usuario);
  const descricao = texto(body.descricao);
  if (body.descricao !== undefined && (!descricao || descricao.length > 120)) throw badRequest('Informe a descrição do motivo (até 120 caracteres).');
  if (!id) {
    if (!descricao) throw badRequest('Informe a descrição do motivo.');
    const [r] = await getPool().query('INSERT INTO motivos_nao_venda (descricao, ordem) VALUES (?, ?)', [descricao, Number(body.ordem) || 500]);
    id = r.insertId;
  } else {
    const campos = [];
    const valores = [];
    if (descricao) { campos.push('descricao = ?'); valores.push(descricao); }
    if (body.ativo !== undefined) { campos.push('ativo = ?'); valores.push(body.ativo ? 1 : 0); }
    if (body.ordem !== undefined) { campos.push('ordem = ?'); valores.push(Number(body.ordem) || 0); }
    if (!campos.length) throw badRequest('Nada para alterar.');
    const [r] = await getPool().query(`UPDATE motivos_nao_venda SET ${campos.join(', ')} WHERE id = ?`, [...valores, id]);
    if (!r.affectedRows) throw notFound('Motivo não encontrado.');
  }
  const [[motivo]] = await getPool().query('SELECT id, descricao, ordem, ativo FROM motivos_nao_venda WHERE id = ?', [id]);
  return { ...motivo, ativo: Boolean(motivo.ativo) };
}

export async function salvarCanal(usuario, codigoAtual, body) {
  exigirAdmin(usuario);
  const descricao = texto(body.descricao);
  if (body.descricao !== undefined && (!descricao || descricao.length > 80)) throw badRequest('Informe a descrição do canal (até 80 caracteres).');
  let codigo = codigoAtual;
  if (!codigoAtual) {
    codigo = texto(body.codigo).toUpperCase().replace(/[^A-Z0-9_]/g, '_');
    if (!codigo || codigo.length > 30 || !descricao) throw badRequest('Informe código (até 30 caracteres) e descrição do canal.');
    await getPool().query('INSERT INTO canais_contato (codigo, descricao, ordem) VALUES (?, ?, ?)', [codigo, descricao, Number(body.ordem) || 500]);
  } else {
    const campos = [];
    const valores = [];
    if (descricao) { campos.push('descricao = ?'); valores.push(descricao); }
    if (body.ativo !== undefined) { campos.push('ativo = ?'); valores.push(body.ativo ? 1 : 0); }
    if (body.ordem !== undefined) { campos.push('ordem = ?'); valores.push(Number(body.ordem) || 0); }
    if (!campos.length) throw badRequest('Nada para alterar.');
    const [r] = await getPool().query(`UPDATE canais_contato SET ${campos.join(', ')} WHERE codigo = ?`, [...valores, codigoAtual]);
    if (!r.affectedRows) throw notFound('Canal não encontrado.');
  }
  const [[canal]] = await getPool().query('SELECT codigo, descricao, ordem, ativo FROM canais_contato WHERE codigo = ?', [codigo]);
  return { ...canal, ativo: Boolean(canal.ativo) };
}

// ─── Situação de compra ─────────────────────────────────────────────────────
// Fontes: pedidos gravados no CRM (não orçamento, não cancelados) e a data de última compra
// enviada pelo SAP. Sem data e sem confirmação do SAP, o histórico é "indisponível" (não
// significa que o cliente nunca comprou).
function situacaoCompra(row, hoje) {
  const crm = row.ultimo_pedido_crm ? String(row.ultimo_pedido_crm).slice(0, 10) : null;
  const sap = row.ultima_compra_sap ? String(row.ultima_compra_sap).slice(0, 10) : null;
  let data = null;
  let origem = null;
  if (crm && (!sap || crm >= sap)) { data = crm; origem = 'CRM'; } else if (sap) { data = sap; origem = 'SAP'; }
  if (data) return { situacao: 'COM_COMPRA', ultima_compra: data, origem, dias_sem_compra: Math.max(0, diasEntre(data, hoje)) };
  if (row.historico_compras_sap_em) return { situacao: 'SEM_COMPRA', ultima_compra: null, origem: 'SAP', dias_sem_compra: null };
  return { situacao: 'INDISPONIVEL', ultima_compra: null, origem: null, dias_sem_compra: null };
}

export function situacaoRetorno(data, hoje) {
  const d = String(data).slice(0, 10);
  if (d < hoje) return 'ATRASADO';
  if (d === hoje) return 'HOJE';
  return 'PROXIMO';
}

export const horaCurta = (h) => (h ? String(h).slice(0, 5) : null);

// ─── Minha carteira ──────────────────────────────────────────────────────────

export const FILTROS_CARTEIRA = ['todos', 'atrasados', 'hoje', 'sem_compra', 'indisponivel', 'orcamentos', 'sem_retorno'];

export async function carteira(usuario, searchParams) {
  const hoje = hojeOperacao();
  const dias = Math.min(Math.max(Number(searchParams.get('dias')) || DIAS_SEM_COMPRA_PADRAO, 1), 3650);
  const filtro = FILTROS_CARTEIRA.includes(searchParams.get('filtro')) ? searchParams.get('filtro') : 'todos';
  const busca = semAcento(searchParams.get('busca'));
  const buscaDigitos = soDigitos(searchParams.get('busca'));

  const escopo = filtroCarteiraClientes(usuario, 'c');
  const condicoes = [];
  const params = [];
  if (escopo.sql) { condicoes.push(escopo.sql); params.push(...escopo.params); }
  const vendedorFiltro = (usuario.visaoTotal || pode(usuario, 'filtrar_representante')) ? idPositivo(searchParams.get('vendedor_id')) : null;
  if (vendedorFiltro) { condicoes.push('c.vendedor_id = ?'); params.push(vendedorFiltro); }
  if (searchParams.get('inativos') !== '1') condicoes.push('c.ativo = 1');

  const pedidosEscopo = filtroCarteiraPedidos(usuario, 'po');
  const [rows] = await getPool().query(
    `SELECT c.id, c.codigo_sap, c.razao_social, c.nome_fantasia, c.cnpj, c.documento, c.cidade, c.uf, c.telefone, c.email,
            c.ativo, c.bloqueado, c.vendedor_id, c.ultima_compra_sap, c.historico_compras_sap_em,
            u.nome AS vendedor_nome, u.codigo_representante_sap AS vendedor_codigo,
            (SELECT MAX(DATE(COALESCE(p.created_at, p.criado_em))) FROM pedidos p
              WHERE p.cliente_id = c.id AND COALESCE(p.pedido_orcamento, 0) = 0 AND p.status IN ('AGUARDANDO_APROVACAO','PENDENTE_TXT','TXT_GERADO','ENVIADO_SAP','IMPORTADO','ERRO_SAP')) AS ultimo_pedido_crm,
            (SELECT COUNT(*) FROM pedidos po WHERE po.cliente_id = c.id AND po.pedido_orcamento = 1 AND po.status = 'ORCAMENTO'
              ${pedidosEscopo.sql ? `AND ${pedidosEscopo.sql}` : ''}) AS orcamentos_abertos,
            (SELECT MAX(i.data_hora) FROM interacoes i WHERE i.cliente_id = c.id) AS ultima_interacao
       FROM clientes c LEFT JOIN usuarios u ON u.id = c.vendedor_id
      ${condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : ''}
      ORDER BY c.razao_social, c.id`,
    [...pedidosEscopo.params, ...params],
  );

  // Retornos pendentes dos clientes da carteira (próxima ação = o mais antigo pendente).
  const ids = rows.map((r) => r.id);
  const pendentes = new Map();
  if (ids.length) {
    const [retornos] = await getPool().query(
      `SELECT r.id, r.cliente_id, r.data, r.hora, r.canal, cc.descricao AS canal_descricao, r.descricao, r.responsavel_id
         FROM retornos r JOIN canais_contato cc ON cc.codigo = r.canal
        WHERE r.status = 'PENDENTE' AND r.cliente_id IN (?)
        ORDER BY r.data, r.hora IS NULL, r.hora, r.id`,
      [ids],
    );
    for (const r of retornos) {
      const lista = pendentes.get(r.cliente_id) ?? [];
      lista.push(r);
      pendentes.set(r.cliente_id, lista);
    }
  }

  const contadores = { total: 0, atrasados: 0, hoje: 0, sem_compra: 0, indisponivel: 0, orcamentos: 0, sem_retorno: 0 };
  const todos = rows.map((row) => {
    const compra = situacaoCompra(row, hoje);
    const lista = pendentes.get(row.id) ?? [];
    const atrasados = lista.filter((r) => situacaoRetorno(r.data, hoje) === 'ATRASADO').length;
    const deHoje = lista.filter((r) => situacaoRetorno(r.data, hoje) === 'HOJE').length;
    const proxima = lista[0]
      ? { ...lista[0], hora: horaCurta(lista[0].hora), situacao: situacaoRetorno(lista[0].data, hoje) }
      : null;
    const semCompraRecente = compra.situacao === 'SEM_COMPRA'
      || (compra.situacao === 'COM_COMPRA' && compra.dias_sem_compra > dias);
    const item = {
      id: row.id,
      codigo_sap: row.codigo_sap,
      razao_social: row.razao_social,
      nome_fantasia: row.nome_fantasia,
      cnpj: row.cnpj ?? row.documento,
      cidade: row.cidade,
      uf: row.uf,
      telefone: row.telefone,
      email: row.email,
      ativo: Boolean(row.ativo),
      bloqueado: Boolean(row.bloqueado),
      vendedor_id: row.vendedor_id,
      vendedor: row.vendedor_id ? rotuloVendedor({ codigo_representante_sap: row.vendedor_codigo, nome: row.vendedor_nome }) : null,
      compra,
      sem_compra_recente: semCompraRecente,
      proxima_acao: proxima,
      retornos_atrasados: atrasados,
      retornos_hoje: deHoje,
      retornos_pendentes: lista.length,
      orcamentos_abertos: Number(row.orcamentos_abertos),
      ultima_interacao: row.ultima_interacao,
    };
    contadores.total += 1;
    if (atrasados) contadores.atrasados += 1;
    if (deHoje) contadores.hoje += 1;
    if (semCompraRecente) contadores.sem_compra += 1;
    if (compra.situacao === 'INDISPONIVEL') contadores.indisponivel += 1;
    if (item.orcamentos_abertos) contadores.orcamentos += 1;
    if (!lista.length) contadores.sem_retorno += 1;
    return item;
  });

  const passaFiltro = {
    todos: () => true,
    atrasados: (c) => c.retornos_atrasados > 0,
    hoje: (c) => c.retornos_hoje > 0,
    sem_compra: (c) => c.sem_compra_recente,
    indisponivel: (c) => c.compra.situacao === 'INDISPONIVEL',
    orcamentos: (c) => c.orcamentos_abertos > 0,
    sem_retorno: (c) => c.retornos_pendentes === 0,
  }[filtro];
  const passaBusca = (c) => {
    if (!busca) return true;
    const campos = [c.razao_social, c.nome_fantasia, c.codigo_sap, c.cidade].map(semAcento);
    if (campos.some((v) => v.includes(busca))) return true;
    return buscaDigitos.length >= 3 && soDigitos(c.cnpj).includes(buscaDigitos);
  };
  let clientes = todos.filter((c) => passaFiltro(c) && passaBusca(c));
  // Ordem de trabalho: atrasados, retornos de hoje, depois os demais por nome.
  clientes.sort((a, b) => (b.retornos_atrasados > 0) - (a.retornos_atrasados > 0)
    || (b.retornos_hoje > 0) - (a.retornos_hoje > 0)
    || String(a.razao_social).localeCompare(String(b.razao_social), 'pt-BR'));
  const totalFiltrado = clientes.length;
  const limite = 500;
  clientes = clientes.slice(0, limite);
  return { hoje, dias, filtro, contadores, total_filtrado: totalFiltrado, limite, clientes };
}

// ─── Ficha do cliente ────────────────────────────────────────────────────────

export async function fichaCliente(usuario, clienteId) {
  const conn = getPool();
  const cliente = await clienteDaCarteira(conn, usuario, clienteId);
  const hoje = hojeOperacao();
  const [[extras]] = await conn.query(
    `SELECT tp.nome AS tabela_nome, tp.codigo_sap AS tabela_codigo, u.nome AS vendedor_nome, g.nome AS grupo_nome,
            u.codigo_representante_sap AS vendedor_codigo,
            (SELECT MAX(DATE(COALESCE(p.created_at, p.criado_em))) FROM pedidos p
              WHERE p.cliente_id = ? AND COALESCE(p.pedido_orcamento, 0) = 0 AND p.status IN ('AGUARDANDO_APROVACAO','PENDENTE_TXT','TXT_GERADO','ENVIADO_SAP','IMPORTADO','ERRO_SAP')) AS ultimo_pedido_crm
       FROM clientes c LEFT JOIN tabelas_preco tp ON tp.id = c.tabela_preco_id LEFT JOIN usuarios u ON u.id = c.vendedor_id
       LEFT JOIN grupos_clientes g ON g.id = c.grupo_id
      WHERE c.id = ?`,
    [cliente.id, cliente.id],
  );
  const [contatos] = await conn.query('SELECT id, nome, cargo, email, telefone FROM contatos WHERE cliente_id = ? ORDER BY nome', [cliente.id]);
  const [interacoes] = await conn.query(
    `SELECT i.id, i.data_hora, i.canal, cc.descricao AS canal_descricao, i.resultado, i.motivo_nao_venda_id,
            m.descricao AS motivo_descricao, i.observacao, i.usuario_id, u.nome AS usuario_nome, i.contato_id, ct.nome AS contato_nome,
            (SELECT r.id FROM retornos r WHERE r.interacao_origem_id = i.id ORDER BY r.id LIMIT 1) AS retorno_gerado_id
       FROM interacoes i
       JOIN canais_contato cc ON cc.codigo = i.canal
       JOIN usuarios u ON u.id = i.usuario_id
       LEFT JOIN motivos_nao_venda m ON m.id = i.motivo_nao_venda_id
       LEFT JOIN contatos ct ON ct.id = i.contato_id
      WHERE i.cliente_id = ? ORDER BY i.data_hora DESC, i.id DESC LIMIT 200`,
    [cliente.id],
  );
  const retornos = await listarRetornosBase(conn, { clienteId: cliente.id, hoje, limite: 100, incluirFechados: true });
  const pedidosEscopo = filtroCarteiraPedidos(usuario, 'p');
  const [pedidos] = await conn.query(
    `SELECT p.id, p.numero_interno, p.numero_sap, p.status, p.situacao_sap, p.valor_total, p.pedido_orcamento, p.data_faturamento, p.condicao_pagamento,
            p.validade_orcamento, p.orcamento_origem_id, p.repete_pedido_id, p.pedido_convertido_id,
            COALESCE(p.created_at, p.criado_em) AS created_at
       FROM pedidos p WHERE p.cliente_id = ? ${pedidosEscopo.sql ? `AND ${pedidosEscopo.sql}` : ''}
      ORDER BY COALESCE(p.created_at, p.criado_em) DESC, p.id DESC LIMIT 100`,
    [cliente.id, ...pedidosEscopo.params],
  );
  const compra = situacaoCompra({ ...cliente, ultimo_pedido_crm: extras.ultimo_pedido_crm }, hoje);
  const [[fin]] = await conn.query(
    `SELECT COALESCE(SUM(saldo), 0) AS saldo_aberto, COUNT(*) AS titulos,
            COALESCE(SUM(CASE WHEN saldo > 0 AND vencimento < ? THEN saldo END), 0) AS saldo_vencido,
            SUM(CASE WHEN saldo > 0 AND vencimento < ? THEN 1 ELSE 0 END) AS vencidos
       FROM titulos_abertos WHERE cliente_id = ?`, [hoje, hoje, cliente.id]);
  const ultimoRepetivel = await ultimoPedidoRepetivel(conn, cliente.id);
  const ultimoVisivel = ultimoRepetivel && pedidos.some((p) => p.id === ultimoRepetivel.id) ? ultimoRepetivel : null;
  const divergencia = cliente.representante_sap && cliente.representante_sap !== extras.vendedor_codigo
    ? `O SAP informa o representante ${cliente.representante_sap}, mas o cliente está na carteira de `
      + `${extras.vendedor_codigo ?? extras.vendedor_nome ?? 'ninguém'}. A carteira não foi alterada.`
    : null;
  const dados = cliente;
  return {
    hoje,
    cliente: {
      ...dados,
      ativo: Boolean(cliente.ativo),
      bloqueado: Boolean(cliente.bloqueado),
      tabela_nome: extras.tabela_nome,
      tabela_codigo: extras.tabela_codigo,
      grupo_nome: extras.grupo_nome ?? null,
      vendedor: cliente.vendedor_id ? rotuloVendedor({ codigo_representante_sap: extras.vendedor_codigo, nome: extras.vendedor_nome }) : null,
      divergencia_representante: usuario.visaoTotal ? divergencia : (divergencia ? 'O SAP informa outro representante para este cliente. O administrador foi avisado.' : null),
    },
    compra,
    financeiro: {
      limite_credito: cliente.limite_credito == null ? null : Number(cliente.limite_credito),
      credito_atualizado_em: cliente.credito_atualizado_em ?? null,
      saldo_aberto: Number(fin.saldo_aberto),
      saldo_vencido: Number(fin.saldo_vencido),
      titulos_vencidos: Number(fin.vencidos ?? 0),
      titulos_atualizado_em: cliente.titulos_atualizado_em ?? null,
    },
    ultimo_pedido_repetivel: ultimoVisivel,
    contatos,
    interacoes,
    retornos,
    pedidos: pedidos.map((p) => ({ ...p, valor_total: Number(p.valor_total ?? 0), pedido_orcamento: Boolean(p.pedido_orcamento) })),
  };
}

// ─── Retornos (agenda) ───────────────────────────────────────────────────────

export async function listarRetornosBase(conn, { retornoId, clienteId, usuario, hoje, situacao, responsavelId, incluirFechados = false, limite = 500 }) {
  const condicoes = [];
  const params = [];
  if (retornoId) { condicoes.push('r.id = ?'); params.push(retornoId); }
  if (clienteId) { condicoes.push('r.cliente_id = ?'); params.push(clienteId); }
  if (usuario) {
    const escopo = filtroCarteiraClientes(usuario, 'c');
    if (escopo.sql) { condicoes.push(escopo.sql); params.push(...escopo.params); }
  }
  if (responsavelId) { condicoes.push('r.responsavel_id = ?'); params.push(responsavelId); }
  if (situacao === 'atrasados') { condicoes.push("r.status = 'PENDENTE' AND r.data < ?"); params.push(hoje); }
  else if (situacao === 'hoje') { condicoes.push("r.status = 'PENDENTE' AND r.data = ?"); params.push(hoje); }
  else if (situacao === 'proximos') { condicoes.push("r.status = 'PENDENTE' AND r.data > ?"); params.push(hoje); }
  else if (situacao === 'concluidos') condicoes.push("r.status = 'CONCLUIDO'");
  else if (situacao === 'cancelados') condicoes.push("r.status = 'CANCELADO'");
  else if (!incluirFechados) condicoes.push("r.status = 'PENDENTE'");
  const fechados = ['concluidos', 'cancelados'].includes(situacao);
  const [rows] = await conn.query(
    `SELECT r.id, r.cliente_id, c.razao_social AS cliente_nome, c.nome_fantasia AS cliente_fantasia, c.codigo_sap AS cliente_codigo,
            c.cidade AS cliente_cidade, c.telefone AS cliente_telefone,
            r.responsavel_id, u.nome AS responsavel_nome, r.data, r.hora, r.canal, cc.descricao AS canal_descricao,
            r.descricao, r.status, r.reagendamentos, r.motivo_cancelamento, r.interacao_origem_id, r.interacao_conclusao_id,
            r.concluido_em, r.cancelado_em, r.criado_em
       FROM retornos r
       JOIN clientes c ON c.id = r.cliente_id
       JOIN usuarios u ON u.id = r.responsavel_id
       JOIN canais_contato cc ON cc.codigo = r.canal
      ${condicoes.length ? `WHERE ${condicoes.join(' AND ')}` : ''}
      ORDER BY ${fechados ? 'COALESCE(r.concluido_em, r.cancelado_em) DESC' : "r.status = 'PENDENTE' DESC, r.data, r.hora IS NULL, r.hora"}, r.id
      LIMIT ?`,
    [...params, limite],
  );
  return rows.map((r) => ({
    ...r,
    data: String(r.data).slice(0, 10),
    hora: horaCurta(r.hora),
    situacao: r.status === 'PENDENTE' ? situacaoRetorno(r.data, hoje) : r.status,
  }));
}

export async function agenda(usuario, searchParams) {
  const hoje = hojeOperacao();
  const situacoes = ['atrasados', 'hoje', 'proximos', 'pendentes', 'concluidos', 'cancelados'];
  const situacao = situacoes.includes(searchParams.get('situacao')) ? searchParams.get('situacao') : 'pendentes';
  const responsavelId = (usuario.visaoTotal || pode(usuario, 'filtrar_representante')) ? idPositivo(searchParams.get('responsavel_id')) : null;
  const clienteId = idPositivo(searchParams.get('cliente_id'));
  const conn = getPool();
  if (clienteId) await clienteDaCarteira(conn, usuario, clienteId);
  const retornos = await listarRetornosBase(conn, { usuario, clienteId, hoje, situacao, responsavelId });

  const escopo = filtroCarteiraClientes(usuario, 'c');
  const condicoes = ["r.status = 'PENDENTE'"];
  const params = [hoje, hoje, hoje];
  if (escopo.sql) { condicoes.push(escopo.sql); params.push(...escopo.params); }
  if (responsavelId) { condicoes.push('r.responsavel_id = ?'); params.push(responsavelId); }
  if (clienteId) { condicoes.push('r.cliente_id = ?'); params.push(clienteId); }
  const [[contagem]] = await conn.query(
    `SELECT COALESCE(SUM(r.data < ?), 0) AS atrasados, COALESCE(SUM(r.data = ?), 0) AS hoje, COALESCE(SUM(r.data > ?), 0) AS proximos
       FROM retornos r JOIN clientes c ON c.id = r.cliente_id WHERE ${condicoes.join(' AND ')}`,
    params,
  );
  return {
    hoje,
    situacao,
    contadores: { atrasados: Number(contagem.atrasados), hoje: Number(contagem.hoje), proximos: Number(contagem.proximos) },
    retornos,
  };
}

async function validarCanal(conn, canal) {
  const codigo = texto(canal).toUpperCase();
  const [[row]] = await conn.query('SELECT codigo FROM canais_contato WHERE codigo = ? AND ativo = 1', [codigo]);
  if (!row) throw badRequest('Canal de contato inválido ou inativo.');
  return row.codigo;
}

export function validarDataHoraRetorno(body, hoje) {
  const data = texto(body.data);
  if (!dataValida(data)) throw badRequest('Informe uma data válida para o retorno.');
  if (data < hoje) throw badRequest('A data do retorno não pode ser anterior a hoje.');
  const horaTexto = texto(body.hora);
  if (horaTexto && !HORA_RE.test(horaTexto)) throw badRequest('Horário inválido. Use HH:MM.');
  return { data, hora: horaTexto ? horaTexto.slice(0, 5) : null };
}

// Responsável: o próprio usuário ou o dono da carteira do cliente (admin pode escolher entre os dois).
async function responsavelDoRetorno(conn, usuario, cliente, responsavelId) {
  const id = idPositivo(responsavelId) ?? usuario.id;
  if (id !== usuario.id && id !== Number(cliente.vendedor_id)) {
    throw badRequest('O responsável deve ser você ou o representante da carteira do cliente.');
  }
  const [[u]] = await conn.query('SELECT id FROM usuarios WHERE id = ? AND ativo = 1', [id]);
  if (!u) throw badRequest('Responsável inexistente ou inativo.');
  return id;
}

// antesDeInserir(conn, { data, hora, canal, responsavelId }) devolve campos extras (ex.: ordem no roteiro)
// ou lança erro (ex.: cliente já está no roteiro do dia).
export async function inserirRetorno(conn, usuario, cliente, body, { hoje, interacaoOrigemId = null, chave = null, antesDeInserir = null } = {}) {
  const { data, hora } = validarDataHoraRetorno(body, hoje);
  const canal = await validarCanal(conn, body.canal);
  const descricao = texto(body.descricao);
  if (descricao.length > 255) throw badRequest('Descrição do retorno com até 255 caracteres.');
  const responsavelId = await responsavelDoRetorno(conn, usuario, cliente, body.responsavel_id);
  if (canal === 'VISITA') {
    // Uma visita pendente por cliente por dia, venha de onde vier (roteiro, agenda ou próximo contato).
    const [[dup]] = await conn.query(
      `SELECT id FROM retornos WHERE cliente_id = ? AND responsavel_id = ? AND data = ? AND canal = 'VISITA'
          AND status = 'PENDENTE' LIMIT 1 FOR UPDATE`,
      [cliente.id, responsavelId, data],
    );
    if (dup) {
      const [a, m, d] = data.split('-');
      throw conflict(`Este cliente já tem visita pendente em ${d}/${m}/${a}. Escolha outra data para a visita.`, { visita_id: dup.id });
    }
  }
  const extras = antesDeInserir ? await antesDeInserir(conn, { data, hora, canal, responsavelId }) : {};
  const [r] = await conn.query(
    `INSERT INTO retornos (cliente_id, responsavel_id, data, hora, ordem_roteiro, canal, descricao, interacao_origem_id, criado_por, chave_idempotencia)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [cliente.id, responsavelId, data, hora, extras.ordemRoteiro ?? null, canal, descricao || null, interacaoOrigemId, usuario.id, chave],
  );
  await conn.query(
    "INSERT INTO retornos_eventos (retorno_id, usuario_id, acao, data_nova, hora_nova) VALUES (?, ?, 'CRIADO', ?, ?)",
    [r.insertId, usuario.id, data, hora],
  );
  return r.insertId;
}

export async function obterRetorno(conn, id, hoje) {
  const [retorno] = await listarRetornosBase(conn, { retornoId: id, hoje, incluirFechados: true, limite: 1 });
  return retorno ?? null;
}

// Chave de idempotência enviada pela tela (uma por formulário aberto).
export function chaveIdempotencia(body) {
  const chave = texto(body?.chave_idempotencia);
  if (!chave) return null;
  if (chave.length > 64) throw badRequest('Chave de idempotência inválida.');
  return chave;
}

export const ehChaveDuplicada = (erro, indice) => erro?.code === 'ER_DUP_ENTRY' && String(erro.message).includes(indice);

// Carrega o retorno (com trava) se o cliente estiver na carteira do usuário; senão 404.
export async function retornoDaCarteira(conn, usuario, retornoId) {
  const id = idPositivo(retornoId);
  if (!id) throw notFound('Retorno não encontrado.');
  const [[retorno]] = await conn.query('SELECT * FROM retornos WHERE id = ? FOR UPDATE', [id]);
  if (!retorno) throw notFound('Retorno não encontrado.');
  try {
    await clienteDaCarteira(conn, usuario, retorno.cliente_id);
  } catch {
    throw notFound('Retorno não encontrado.');
  }
  return retorno;
}

// Retorno já gravado com a mesma chave (reenvio). Chave de outro usuário não é aceita.
// travar: leitura com trava (dentro de transação), para enxergar o que outra transação acabou de gravar.
export async function retornoPorChave(conn, usuario, chave, { travar = false } = {}) {
  if (!chave) return null;
  const [[row]] = await conn.query(`SELECT id, criado_por FROM retornos WHERE chave_idempotencia = ? LIMIT 1${travar ? ' FOR UPDATE' : ''}`, [chave]);
  if (!row) return null;
  if (Number(row.criado_por) !== Number(usuario.id)) throw conflict('Chave de idempotência já utilizada.');
  return row.id;
}

export async function criarRetorno(usuario, body) {
  const hoje = hojeOperacao();
  const chave = chaveIdempotencia(body);
  const existente = await retornoPorChave(getPool(), usuario, chave);
  if (existente) return obterRetorno(getPool(), existente, hoje);
  let id;
  try {
    id = await withTransaction(async (conn) => {
      const cliente = await clienteDaCarteira(conn, usuario, body.cliente_id);
      return inserirRetorno(conn, usuario, cliente, body, { hoje, chave });
    });
  } catch (e) {
    if (!ehChaveDuplicada(e, 'uk_retornos_chave_idempotencia')) throw e;
    id = await retornoPorChave(getPool(), usuario, chave);
  }
  return obterRetorno(getPool(), id, hoje);
}

export async function reagendarRetorno(usuario, retornoId, body) {
  const hoje = hojeOperacao();
  const id = await withTransaction(async (conn) => {
    const retorno = await retornoDaCarteira(conn, usuario, retornoId);
    if (retorno.status !== 'PENDENTE') throw conflict('Só é possível reagendar um retorno pendente.');
    const { data, hora } = validarDataHoraRetorno(body, hoje);
    const observacao = texto(body.observacao).slice(0, 255) || null;
    // Mudou de dia: sai da ordem do roteiro antigo e entra no fim do roteiro do novo dia.
    const mudouDia = String(retorno.data).slice(0, 10) !== data;
    if (mudouDia && retorno.canal === 'VISITA') {
      // Mesma regra de "Adicionar visita" e "Trazer": uma visita pendente por cliente no dia.
      const [[dup]] = await conn.query(
        `SELECT id FROM retornos WHERE cliente_id = ? AND responsavel_id = ? AND data = ? AND canal = 'VISITA'
            AND status = 'PENDENTE' AND id <> ? LIMIT 1 FOR UPDATE`,
        [retorno.cliente_id, retorno.responsavel_id, data, retorno.id],
      );
      if (dup) {
        const [a, m, d] = data.split('-');
        throw conflict(`Este cliente já tem visita pendente no roteiro de ${d}/${m}/${a}. Escolha outra data ou cancele uma delas.`, { visita_id: dup.id });
      }
    }
    await conn.query(
      `UPDATE retornos SET data = ?, hora = ?, reagendamentos = reagendamentos + 1${mudouDia ? ', ordem_roteiro = NULL' : ''} WHERE id = ?`,
      [data, hora, retorno.id],
    );
    await conn.query(
      `INSERT INTO retornos_eventos (retorno_id, usuario_id, acao, data_anterior, hora_anterior, data_nova, hora_nova, observacao)
       VALUES (?, ?, 'REAGENDADO', ?, ?, ?, ?, ?)`,
      [retorno.id, usuario.id, String(retorno.data).slice(0, 10), retorno.hora, data, hora, observacao],
    );
    return retorno.id;
  });
  return obterRetorno(getPool(), id, hoje);
}

async function concluirNaTransacao(conn, usuario, retorno, { observacao = null, interacaoId = null } = {}) {
  if (retorno.status !== 'PENDENTE') throw conflict('Este retorno já foi concluído ou cancelado.');
  await conn.query(
    "UPDATE retornos SET status = 'CONCLUIDO', concluido_em = ?, interacao_conclusao_id = ? WHERE id = ?",
    [agoraOperacao(), interacaoId, retorno.id],
  );
  await conn.query(
    "INSERT INTO retornos_eventos (retorno_id, usuario_id, acao, observacao) VALUES (?, ?, 'CONCLUIDO', ?)",
    [retorno.id, usuario.id, observacao],
  );
}

export async function concluirRetorno(usuario, retornoId, body) {
  const hoje = hojeOperacao();
  const id = await withTransaction(async (conn) => {
    const retorno = await retornoDaCarteira(conn, usuario, retornoId);
    // Visita só termina com o atendimento registrado (vai para o histórico do cliente, com motivo se sem venda).
    if (retorno.canal === 'VISITA' && retorno.status === 'PENDENTE') {
      throw conflict('Para concluir uma visita, registre o atendimento na tela da visita.', { visita_id: retorno.id });
    }
    await concluirNaTransacao(conn, usuario, retorno, { observacao: texto(body.observacao).slice(0, 255) || null });
    return retorno.id;
  });
  return obterRetorno(getPool(), id, hoje);
}

export async function cancelarRetorno(usuario, retornoId, body) {
  const hoje = hojeOperacao();
  const motivo = texto(body.motivo);
  if (motivo.length < 3) throw badRequest('Informe o motivo do cancelamento.');
  const id = await withTransaction(async (conn) => {
    const retorno = await retornoDaCarteira(conn, usuario, retornoId);
    if (retorno.status !== 'PENDENTE') throw conflict('Este retorno já foi concluído ou cancelado.');
    await conn.query(
      "UPDATE retornos SET status = 'CANCELADO', cancelado_em = ?, motivo_cancelamento = ? WHERE id = ?",
      [agoraOperacao(), motivo.slice(0, 255), retorno.id],
    );
    await conn.query(
      "INSERT INTO retornos_eventos (retorno_id, usuario_id, acao, observacao) VALUES (?, ?, 'CANCELADO', ?)",
      [retorno.id, usuario.id, motivo.slice(0, 255)],
    );
    return retorno.id;
  });
  return obterRetorno(getPool(), id, hoje);
}

// ─── Interações ──────────────────────────────────────────────────────────────

function dataHoraInteracao(valor) {
  const agora = agoraOperacao();
  const v = texto(valor).replace('T', ' ');
  if (!v) return agora;
  const m = /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})(:\d{2})?$/.exec(v);
  if (!m || !dataValida(m[1]) || !HORA_RE.test(m[2])) throw badRequest('Data e hora do contato inválidas.');
  const dataHora = `${m[1]} ${m[2]}${m[3] ?? ':00'}`;
  const limite = agoraOperacao(new Date(Date.now() + 15 * 60 * 1000));
  if (dataHora > limite) throw badRequest('A data e hora do contato não podem estar no futuro.');
  return dataHora;
}

// Interação já gravada com a mesma chave (clique repetido ou nova tentativa após falha de rede).
async function interacaoPorChave(conn, usuario, chave) {
  if (!chave) return null;
  const [[row]] = await conn.query('SELECT id, usuario_id FROM interacoes WHERE chave_idempotencia = ? LIMIT 1', [chave]);
  if (!row) return null;
  if (Number(row.usuario_id) !== Number(usuario.id)) throw conflict('Chave de idempotência já utilizada.');
  const [[ret]] = await conn.query('SELECT id FROM retornos WHERE interacao_origem_id = ? ORDER BY id LIMIT 1', [row.id]);
  return { interacaoId: row.id, retornoId: ret?.id ?? null };
}

async function montarRespostaInteracao(ids, hoje, repetido) {
  const [[interacao]] = await getPool().query(
    `SELECT i.*, cc.descricao AS canal_descricao, m.descricao AS motivo_descricao, u.nome AS usuario_nome
       FROM interacoes i JOIN canais_contato cc ON cc.codigo = i.canal JOIN usuarios u ON u.id = i.usuario_id
       LEFT JOIN motivos_nao_venda m ON m.id = i.motivo_nao_venda_id WHERE i.id = ?`,
    [ids.interacaoId],
  );
  const retorno = ids.retornoId ? await obterRetorno(getPool(), ids.retornoId, hoje) : null;
  return { interacao, retorno, repetido };
}

export async function registrarInteracao(usuario, clienteId, body) {
  const hoje = hojeOperacao();
  const chave = chaveIdempotencia(body);
  const anterior = await interacaoPorChave(getPool(), usuario, chave);
  if (anterior) return montarRespostaInteracao(anterior, hoje, true);

  const resultado = texto(body.resultado).toUpperCase();
  if (!CODIGOS_RESULTADO.has(resultado)) throw badRequest('Informe o resultado do contato.');
  const observacao = texto(body.observacao);
  if (observacao.length > 4000) throw badRequest('Observação com até 4000 caracteres.');
  const dataHora = dataHoraInteracao(body.data_hora);

  let ids;
  try {
    ids = await gravarInteracao(usuario, clienteId, body, { hoje, chave, resultado, observacao, dataHora });
  } catch (e) {
    // Dois envios simultâneos com a mesma chave: o segundo devolve o que o primeiro gravou.
    if (!ehChaveDuplicada(e, 'uk_interacoes_chave_idempotencia')) throw e;
    const gravada = await interacaoPorChave(getPool(), usuario, chave);
    if (!gravada) throw e;
    return montarRespostaInteracao(gravada, hoje, true);
  }
  return montarRespostaInteracao(ids, hoje, false);
}

async function gravarInteracao(usuario, clienteId, body, { hoje, chave, resultado, observacao, dataHora }) {
  return withTransaction(async (conn) => {
    const cliente = await clienteDaCarteira(conn, usuario, clienteId);
    const canal = await validarCanal(conn, body.canal);
    let motivoId = null;
    if (resultado === 'SEM_VENDA') {
      motivoId = idPositivo(body.motivo_nao_venda_id);
      if (!motivoId) throw badRequest('Informe o motivo da não venda.');
      const [[motivo]] = await conn.query('SELECT id FROM motivos_nao_venda WHERE id = ? AND ativo = 1', [motivoId]);
      if (!motivo) throw badRequest('Motivo de não venda inválido ou inativo.');
    }
    let contatoId = null;
    if (body.contato_id != null && body.contato_id !== '') {
      contatoId = idPositivo(body.contato_id);
      const [[contato]] = contatoId
        ? await conn.query('SELECT id FROM contatos WHERE id = ? AND cliente_id = ?', [contatoId, cliente.id])
        : [[null]];
      if (!contato) throw badRequest('Contato não pertence a este cliente.');
    }
    const [r] = await conn.query(
      `INSERT INTO interacoes (cliente_id, usuario_id, contato_id, canal, resultado, motivo_nao_venda_id, data_hora, observacao, chave_idempotencia)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [cliente.id, usuario.id, contatoId, canal, resultado, motivoId, dataHora, observacao || null, chave],
    );
    const interacaoId = r.insertId;

    // Conclui o retorno que motivou este contato (opcional).
    if (body.concluir_retorno_id != null && body.concluir_retorno_id !== '') {
      const retorno = await retornoDaCarteira(conn, usuario, body.concluir_retorno_id);
      if (Number(retorno.cliente_id) !== Number(cliente.id)) throw badRequest('O retorno informado é de outro cliente.');
      await concluirNaTransacao(conn, usuario, retorno, { interacaoId, observacao: 'Concluído pelo registro do contato.' });
    }

    let retornoId = null;
    if (body.proxima_acao && typeof body.proxima_acao === 'object') {
      retornoId = await inserirRetorno(conn, usuario, cliente, body.proxima_acao, { hoje, interacaoOrigemId: interacaoId });
    }
    return { interacaoId, retornoId };
  });
}
