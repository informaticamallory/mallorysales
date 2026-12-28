// Condições de pagamento (cadastro do Admin) e configurações do "repetir pedido".
//
// Condição: código SAP, descrição, prazo médio em dias, ordem e situação. O pedido guarda a descrição (texto), por isso
// a descrição de uma condição já usada em pedidos não pode ser trocada: inative e cadastre outra.
// Prazo médio: se o Admin não informar, vale a média dos números da descrição (30/60/90 → 60; À VISTA → 0).
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, conflict, notFound } from '../utils/http.js';
import { exigirAdmin } from './acesso.js';
import { registrarEvento } from './adminCadastrosService.js';

const texto = (v) => (v == null ? '' : String(v).trim());

export function prazoMedio(descricao) {
  const numeros = String(descricao ?? '').match(/\d+/g)?.map(Number).filter((n) => n <= 720) ?? [];
  return numeros.length ? Math.round(numeros.reduce((s, n) => s + n, 0) / numeros.length) : 0;
}

function inteiro(v, nome, min, max) {
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isInteger(n) || n < min || n > max) throw badRequest(`${nome} deve ser um número inteiro de ${min} a ${max}.`);
  return n;
}

const saida = (r) => ({
  id: r.id, codigo_sap: r.codigo_sap, descricao: r.descricao, prazo_medio_dias: r.prazo_medio_dias == null ? null : Number(r.prazo_medio_dias),
  ordem: Number(r.ordem), ativa: Boolean(r.ativa), pedidos: Number(r.pedidos ?? 0),
});

export async function listarCondicoes(usuario) {
  exigirAdmin(usuario);
  const [rows] = await getPool().query(
    `SELECT c.*, (SELECT COUNT(*) FROM pedidos p WHERE p.condicao_pagamento = c.descricao) AS pedidos
       FROM condicoes_pagamento c ORDER BY c.ativa DESC, c.ordem, c.descricao`);
  return { condicoes: rows.map(saida) };
}

function entrada(body, atual) {
  const out = {};
  if (!atual || body.descricao !== undefined) {
    out.descricao = texto(body.descricao).toUpperCase();
    if (!out.descricao) throw badRequest('Informe a descrição.');
    if (out.descricao.length > 80) throw badRequest('Descrição aceita no máximo 80 caracteres.');
  }
  if (!atual || body.codigo_sap !== undefined) {
    out.codigo_sap = texto(body.codigo_sap) || null;
    if (out.codigo_sap && out.codigo_sap.length > 40) throw badRequest('Código SAP aceita no máximo 40 caracteres.');
  }
  if (body.prazo_medio_dias !== undefined && body.prazo_medio_dias !== null && body.prazo_medio_dias !== '') {
    out.prazo_medio_dias = inteiro(body.prazo_medio_dias, 'Prazo médio', 0, 720);
  } else if (!atual) {
    out.prazo_medio_dias = prazoMedio(out.descricao);
  }
  if (body.ordem !== undefined && body.ordem !== '') out.ordem = inteiro(body.ordem, 'Ordem', 0, 9999);
  if (body.ativa !== undefined) out.ativa = body.ativa === true || body.ativa === 1 || body.ativa === '1' || body.ativa === 'true' ? 1 : 0;
  return out;
}

function duplicado(error) {
  if (error?.code !== 'ER_DUP_ENTRY') return error;
  return conflict(String(error.sqlMessage ?? '').includes('codigo_sap') ? 'Já existe condição com este código SAP.' : 'Já existe condição com esta descrição.');
}

export async function criarCondicao(usuario, body) {
  exigirAdmin(usuario);
  const dados = entrada(body ?? {}, null);
  return withTransaction(async (conn) => {
    const [r] = await conn.query(
      'INSERT INTO condicoes_pagamento (codigo_sap, descricao, prazo_medio_dias, ordem, ativa) VALUES (?, ?, ?, ?, ?)',
      [dados.codigo_sap, dados.descricao, dados.prazo_medio_dias, dados.ordem ?? 500, dados.ativa ?? 1]).catch((e) => { throw duplicado(e); });
    await registrarEvento(conn, usuario, 'condicao_pagamento', r.insertId, 'CRIADO', null, dados);
    const [[row]] = await conn.query('SELECT * FROM condicoes_pagamento WHERE id = ?', [r.insertId]);
    return saida(row);
  });
}

export async function alterarCondicao(usuario, id, body) {
  exigirAdmin(usuario);
  return withTransaction(async (conn) => {
    const [[atual]] = await conn.query('SELECT * FROM condicoes_pagamento WHERE id = ? FOR UPDATE', [Number(id)]);
    if (!atual) throw notFound('Condição de pagamento não encontrada.');
    const dados = entrada(body ?? {}, atual);
    if (dados.descricao !== undefined && dados.descricao !== atual.descricao) {
      const [[uso]] = await conn.query('SELECT COUNT(*) AS n FROM pedidos WHERE condicao_pagamento = ?', [atual.descricao]);
      if (Number(uso.n) > 0) throw conflict(`A descrição não pode mudar: ${uso.n} pedido(s) usam "${atual.descricao}". Inative esta condição e cadastre outra.`);
    }
    const campos = Object.keys(dados).filter((k) => dados[k] !== atual[k]);
    if (campos.length) {
      await conn.query(`UPDATE condicoes_pagamento SET ${campos.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`,
        [...campos.map((k) => dados[k]), atual.id]).catch((e) => { throw duplicado(e); });
      const antes = Object.fromEntries(campos.map((k) => [k, atual[k]]));
      const depois = Object.fromEntries(campos.map((k) => [k, dados[k]]));
      await registrarEvento(conn, usuario, 'condicao_pagamento', atual.id, 'ALTERADO', antes, depois);
    }
    const [[row]] = await conn.query('SELECT * FROM condicoes_pagamento WHERE id = ?', [atual.id]);
    return saida(row);
  });
}

// ── Configurações do repetir pedido ─────────────────────────────────────────

export const CONFIG_REPETIR = {
  // Vale para preço, desconto e condição de pagamento do pedido de origem. O desconto em si segue a vigência
  // cadastrada em Preços (regra DESCONTO_FORA_VIGENCIA).
  repetir_validade_dias: { rotulo: 'Repetir pedido vale por', padrao: 60 },
};

export async function configRepetir(conn = getPool()) {
  const [rows] = await conn.query('SELECT chave, valor FROM configuracoes WHERE chave IN (?)', [Object.keys(CONFIG_REPETIR)]);
  const valores = new Map(rows.map((r) => [r.chave, Number(r.valor)]));
  return Object.fromEntries(Object.entries(CONFIG_REPETIR).map(([k, c]) => [k, Number.isInteger(valores.get(k)) ? valores.get(k) : c.padrao]));
}

export async function obterConfigRepetir(usuario) {
  exigirAdmin(usuario);
  return { config: await configRepetir(), rotulos: Object.fromEntries(Object.entries(CONFIG_REPETIR).map(([k, c]) => [k, c.rotulo])) };
}

export async function salvarConfigRepetir(usuario, body) {
  exigirAdmin(usuario);
  const atual = await configRepetir();
  const novo = { ...atual };
  for (const chave of Object.keys(CONFIG_REPETIR)) {
    if (body?.[chave] !== undefined) novo[chave] = inteiro(body[chave], CONFIG_REPETIR[chave].rotulo, 1, 3650);
  }
  await withTransaction(async (conn) => {
    for (const chave of Object.keys(CONFIG_REPETIR)) {
      if (novo[chave] === atual[chave]) continue;
      await conn.query(
        'INSERT INTO configuracoes (chave, valor, atualizado_por) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE valor = VALUES(valor), atualizado_por = VALUES(atualizado_por)',
        [chave, String(novo[chave]), usuario.id]);
      await registrarEvento(conn, usuario, 'configuracao', chave, 'ALTERADO', { valor: atual[chave] }, { valor: novo[chave] });
    }
  });
  return obterConfigRepetir(usuario);
}

// ── Tipos de pedido: código SAP do tipo de ordem (integração JSON) ──────────

export async function listarTiposPedido(usuario) {
  exigirAdmin(usuario);
  const [rows] = await getPool().query('SELECT id, descricao, codigo_sap, ativo FROM tipos_pedido ORDER BY ordem, descricao');
  return { tipos: rows.map((r) => ({ id: r.id, descricao: r.descricao, codigo_sap: r.codigo_sap ?? null, ativo: Boolean(r.ativo) })) };
}

export async function alterarCodigoTipoPedido(usuario, id, body) {
  exigirAdmin(usuario);
  const codigo = texto(body?.codigo_sap).toUpperCase();
  if (!/^[A-Z0-9]{1,4}$/.test(codigo)) throw badRequest('Código SAP do tipo de pedido: de 1 a 4 letras ou números (ex.: ZBNA).');
  await withTransaction(async (conn) => {
    const [[atual]] = await conn.query('SELECT id, descricao, codigo_sap FROM tipos_pedido WHERE id = ? FOR UPDATE', [id]);
    if (!atual) throw notFound('Tipo de pedido não encontrado.');
    if ((atual.codigo_sap ?? '') === codigo) return;
    await conn.query('UPDATE tipos_pedido SET codigo_sap = ? WHERE id = ?', [codigo, atual.id]);
    await registrarEvento(conn, usuario, 'tipo_pedido', atual.id, 'ALTERADO', { codigo_sap: atual.codigo_sap }, { codigo_sap: codigo });
  });
  return listarTiposPedido(usuario);
}
