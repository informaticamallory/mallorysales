// Etapa 1 — cadastros exclusivos do Admin: Produtos (+ NCM), Preços, NCM/IPI por vigência e
// alíquotas de CBS/IBS. Toda gravação exige perfil ADMIN (conferido no servidor) e fica registrada
// em cadastro_eventos com o estado anterior e o novo.
//
// Comercial e Representante não usam estas rotas: consultam produtos e preços aplicáveis ao cliente
// pela Entrada de Pedidos (/api/comercial/opcoes-pedido), que já respeita a carteira.
import { getPool, withTransaction } from '../db/pool.js';
import { badRequest, conflict, notFound } from '../utils/http.js';
import { dataValida, hojeOperacao } from '../utils/datas.js';
import { exigirAdmin } from './acesso.js';
import { CAMPOS_MEDIDAS, igualMedida, saidaMedida, valorMedida } from './produtoMedidas.js';
import { descontoNaData } from './comercialService.js';

const texto = (v) => (v == null ? '' : String(v).trim());
const textoOuNull = (v) => texto(v) || null;

function idPositivo(v, nome = 'Registro') {
  const id = Number(v);
  if (!Number.isInteger(id) || id <= 0) throw notFound(`${nome} não encontrado.`);
  return id;
}

function booleano(v, padrao) {
  if (v === undefined) return padrao;
  return v === true || v === 1 || v === '1' || v === 'true';
}

function numero(v, nome, { min = 0, max = Infinity, casas = 2, obrigatorio = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw badRequest(`Informe ${nome}.`);
    return null;
  }
  const n = Number(String(v).replace(',', '.'));
  if (!Number.isFinite(n)) throw badRequest(`Valor inválido para ${nome}.`);
  if (n < min || n > max) throw badRequest(`Valor fora do permitido para ${nome}: use de ${min.toLocaleString('pt-BR')} a ${max.toLocaleString('pt-BR')}.`);
  const fator = 10 ** casas;
  if (Math.round(n * fator) / fator !== n) throw badRequest(`Use no máximo ${casas} casas decimais para ${nome}.`);
  return n;
}

function data(v, nome, { obrigatorio = true } = {}) {
  if (v === undefined || v === null || v === '') {
    if (obrigatorio) throw badRequest(`Informe ${nome}.`);
    return null;
  }
  if (!dataValida(v)) throw badRequest(`Data inválida para ${nome} (use AAAA-MM-DD).`);
  return String(v);
}

const dataBr = (d) => (d ? d.split('-').reverse().join('/') : 'sem fim');

export async function registrarEvento(conn, usuario, entidade, entidadeId, acao, antes, depois) {
  await conn.query(
    'INSERT INTO cadastro_eventos (entidade, entidade_id, acao, antes, depois, usuario_id) VALUES (?, ?, ?, ?, ?, ?)',
    [entidade, String(entidadeId), acao, antes ? JSON.stringify(antes) : null, depois ? JSON.stringify(depois) : null, usuario?.id ?? null],
  );
}

export async function historicoCadastro(usuario, entidade, entidadeId) {
  exigirAdmin(usuario);
  const [rows] = await getPool().query(
    `SELECT e.id, e.acao, e.antes, e.depois, e.criado_em, u.nome AS usuario_nome
       FROM cadastro_eventos e LEFT JOIN usuarios u ON u.id = e.usuario_id
      WHERE e.entidade = ? AND e.entidade_id = ? ORDER BY e.id DESC LIMIT 200`,
    [entidade, String(entidadeId)],
  );
  return { eventos: rows };
}

// ── NCM ──────────────────────────────────────────────────────────────────

export function normalizarNcm(v, { obrigatorio = true } = {}) {
  const digitos = texto(v).replace(/\D/g, '');
  if (!digitos) {
    if (obrigatorio) throw badRequest('Informe o NCM.');
    return null;
  }
  if (digitos.length !== 8) throw badRequest('NCM deve ter 8 dígitos.');
  return digitos;
}

async function ncmExistente(conn, codigo, { travar = false } = {}) {
  const [[row]] = await conn.query(`SELECT * FROM ncm WHERE codigo = ?${travar ? ' FOR UPDATE' : ''}`, [codigo]);
  if (!row) throw notFound('NCM não encontrado.');
  return row;
}

export async function listarNcm(usuario, searchParams) {
  exigirAdmin(usuario);
  const hoje = hojeOperacao();
  const busca = texto(searchParams.get('busca'));
  const params = [hoje, hoje];
  let filtro = '';
  if (busca) {
    filtro = 'WHERE n.codigo LIKE ? OR n.descricao LIKE ?';
    params.push(`${busca.replace(/\D/g, '') || busca}%`, `%${busca}%`);
  }
  const [rows] = await getPool().query(
    `SELECT n.codigo, n.descricao, n.ativo,
            (SELECT COUNT(*) FROM produtos p WHERE p.ncm_codigo = n.codigo) AS produtos,
            (SELECT v.aliquota FROM ncm_ipi_vigencias v
              WHERE v.ncm_codigo = n.codigo AND v.vigencia_inicio <= ? AND (v.vigencia_fim IS NULL OR v.vigencia_fim >= ?)
              ORDER BY v.vigencia_inicio DESC LIMIT 1) AS ipi_vigente
       FROM ncm n ${filtro} ORDER BY n.codigo LIMIT 1000`,
    params,
  );
  return { ncm: rows.map((r) => ({ ...r, ativo: Boolean(r.ativo), ipi_vigente: r.ipi_vigente == null ? null : Number(r.ipi_vigente) })) };
}

export async function salvarNcm(usuario, codigoUrl, body) {
  exigirAdmin(usuario);
  const descricao = texto(body.descricao);
  if (!descricao) throw badRequest('Informe a descrição do NCM.');
  if (descricao.length > 255) throw badRequest('Descrição do NCM com no máximo 255 caracteres.');
  return withTransaction(async (conn) => {
    if (codigoUrl == null) {
      const codigo = normalizarNcm(body.codigo);
      const [[existe]] = await conn.query('SELECT codigo FROM ncm WHERE codigo = ? FOR UPDATE', [codigo]);
      if (existe) throw conflict(`O NCM ${codigo} já está cadastrado.`);
      const novo = { codigo, descricao, ativo: booleano(body.ativo, true) ? 1 : 0 };
      await conn.query('INSERT INTO ncm (codigo, descricao, ativo) VALUES (?, ?, ?)', [novo.codigo, novo.descricao, novo.ativo]);
      await registrarEvento(conn, usuario, 'ncm', codigo, 'CRIADO', null, novo);
      return { ncm: { ...novo, ativo: Boolean(novo.ativo) } };
    }
    const codigo = normalizarNcm(codigoUrl);
    const atual = await ncmExistente(conn, codigo, { travar: true });
    const novo = { descricao, ativo: booleano(body.ativo, Boolean(atual.ativo)) ? 1 : 0 };
    await conn.query('UPDATE ncm SET descricao = ?, ativo = ? WHERE codigo = ?', [novo.descricao, novo.ativo, codigo]);
    await registrarEvento(conn, usuario, 'ncm', codigo, 'ALTERADO', { descricao: atual.descricao, ativo: atual.ativo }, novo);
    return { ncm: { codigo, ...novo, ativo: Boolean(novo.ativo) } };
  });
}

// ── Vigências (IPI por NCM e CBS/IBS) ─────────────────────────────────────
// Regras comuns, para preservar o histórico:
//   - períodos da mesma chave não se sobrepõem;
//   - nova vigência sem fim que começa depois de uma vigência aberta encerra a anterior no dia anterior;
//   - vigência que já começou só tem o fim e a observação alterados; a alíquota e o início ficam como estão;
//   - só vigência que ainda não começou pode ser excluída.

const VIGENCIAS = {
  ipi: {
    tabela: 'ncm_ipi_vigencias',
    entidade: 'ipi',
    chave: (row) => ({ sql: 'ncm_codigo = ?', params: [row.ncm_codigo] }),
    rotulo: (row) => `IPI do NCM ${row.ncm_codigo}`,
  },
  cbs_ibs: {
    tabela: 'aliquotas_cbs_ibs',
    entidade: 'cbs_ibs',
    chave: (row) => ({ sql: 'tributo = ? AND ncm_codigo <=> ?', params: [row.tributo, row.ncm_codigo] }),
    rotulo: (row) => `${ROTULO_TRIBUTO[row.tributo] ?? row.tributo} ${row.ncm_codigo ? `do NCM ${row.ncm_codigo}` : 'geral'}`,
  },
  icms: {
    tabela: 'aliquotas_icms',
    entidade: 'icms',
    chave: (row) => ({ sql: 'uf_origem = ? AND uf_destino = ?', params: [row.uf_origem, row.uf_destino] }),
    rotulo: (row) => `ICMS ${row.uf_origem} → ${row.uf_destino}`,
    trava: (row) => `crm_vig_icms_${row.uf_origem}_${row.uf_destino}`,
  },
  // Preço do produto na tabela (migração 020). Mesmas regras; o valor é "preco" (R$), não alíquota.
  preco: {
    tabela: 'tabela_preco_vigencias',
    entidade: 'preco_vigencia',
    campo: 'preco',
    nomeValor: 'o preço',
    chave: (row) => ({ sql: 'item_id = ?', params: [row.item_id] }),
    rotulo: () => 'O preço deste produto nesta tabela',
    trava: (row) => `crm_vig_preco_${row.item_id}`,
  },
};

const formatarVigencia = (r, hoje) => ({
  ...r,
  ...(r.aliquota != null ? { aliquota: Number(r.aliquota) } : {}),
  ...(r.preco != null ? { preco: Number(r.preco) } : {}),
  situacao: r.vigencia_inicio > hoje ? 'FUTURA' : (r.vigencia_fim && r.vigencia_fim < hoje ? 'ENCERRADA' : 'VIGENTE'),
});

async function travarChave(conn, cfg, row) {
  const nome = cfg.trava ? cfg.trava(row) : `crm_vig_${cfg.entidade}_${row.tributo ?? ''}_${row.ncm_codigo ?? 'geral'}`;
  const [[r]] = await conn.query('SELECT GET_LOCK(?, 10) AS ok', [nome]);
  if (!r.ok) throw conflict('Outra alteração desta alíquota está em andamento. Tente novamente.');
  return async () => { await conn.query('SELECT RELEASE_LOCK(?)', [nome]); };
}

async function conferirSobreposicao(conn, cfg, row, { ignorarId = null } = {}) {
  const chave = cfg.chave(row);
  const [conflitos] = await conn.query(
    `SELECT id, vigencia_inicio, vigencia_fim FROM ${cfg.tabela}
      WHERE ${chave.sql} AND id <> ? AND vigencia_inicio <= ? AND (vigencia_fim IS NULL OR vigencia_fim >= ?)
      ORDER BY vigencia_inicio LIMIT 1`,
    [...chave.params, ignorarId ?? 0, row.vigencia_fim ?? '9999-12-31', row.vigencia_inicio],
  );
  if (conflitos.length) {
    const c = conflitos[0];
    throw conflict(`${cfg.rotulo(row)} já tem vigência de ${dataBr(c.vigencia_inicio)} a ${dataBr(c.vigencia_fim)} nesse período.`, { vigencia_id: c.id });
  }
}

function diaAnterior(d) {
  const dt = new Date(`${d}T00:00:00Z`);
  dt.setUTCDate(dt.getUTCDate() - 1);
  return dt.toISOString().slice(0, 10);
}

function dadosVigencia(body, { exigirTudo = true } = {}) {
  const aliquota = numero(body.aliquota, 'a alíquota (%)', { min: 0, max: 100, casas: 4, obrigatorio: exigirTudo });
  const vigencia_inicio = data(body.vigencia_inicio, 'o início da vigência', { obrigatorio: exigirTudo });
  const vigencia_fim = data(body.vigencia_fim, 'o fim da vigência', { obrigatorio: false });
  const observacao = textoOuNull(body.observacao);
  if (observacao && observacao.length > 255) throw badRequest('Observação com no máximo 255 caracteres.');
  return { aliquota, vigencia_inicio, vigencia_fim, observacao };
}

function dadosPreco(body, { exigirTudo = true } = {}) {
  const { aliquota: _a, ...resto } = dadosVigencia({ ...body, aliquota: 0 }, { exigirTudo });
  const preco = numero(body.preco, 'o preço', { min: 0.01, max: 9999999999, casas: 2, obrigatorio: exigirTudo });
  return { preco, ...resto };
}

async function criarVigencia(usuario, cfg, row, connExterna = null) {
  if (row.vigencia_fim && row.vigencia_fim < row.vigencia_inicio) throw badRequest('O fim da vigência não pode ser anterior ao início.');
  const executar = async (conn) => {
    const liberar = await travarChave(conn, cfg, row);
    try {
      const chave = cfg.chave(row);
      // Nova vigência sem fim (troca de alíquota) encerra a vigência aberta que começou antes, no dia anterior.
      // Vigência com fim dentro de uma aberta é sobreposição: não encerra nada automaticamente.
      const [[aberta]] = row.vigencia_fim ? [[null]] : await conn.query(
        `SELECT * FROM ${cfg.tabela} WHERE ${chave.sql} AND vigencia_fim IS NULL AND vigencia_inicio < ?
          ORDER BY vigencia_inicio DESC LIMIT 1`,
        [...chave.params, row.vigencia_inicio],
      );
      if (aberta) {
        const fim = diaAnterior(row.vigencia_inicio);
        await conn.query(`UPDATE ${cfg.tabela} SET vigencia_fim = ?, atualizado_por = ? WHERE id = ?`, [fim, usuario.id, aberta.id]);
        await registrarEvento(conn, usuario, cfg.entidade, aberta.id, 'ENCERRADO', { vigencia_fim: null }, { vigencia_fim: fim, motivo: 'nova vigência' });
      }
      await conferirSobreposicao(conn, cfg, row);
      const colunas = Object.keys(row);
      const [r] = await conn.query(
        `INSERT INTO ${cfg.tabela} (${colunas.join(', ')}, criado_por, atualizado_por) VALUES (${colunas.map(() => '?').join(', ')}, ?, ?)`,
        [...colunas.map((c) => row[c]), usuario.id, usuario.id],
      );
      await registrarEvento(conn, usuario, cfg.entidade, r.insertId, 'CRIADO', null, row);
      const [[criado]] = await conn.query(`SELECT * FROM ${cfg.tabela} WHERE id = ?`, [r.insertId]);
      return { vigencia: formatarVigencia(criado, hojeOperacao()), encerrou_anterior_id: aberta?.id ?? null };
    } finally {
      await liberar();
    }
  };
  return connExterna ? executar(connExterna) : withTransaction(executar);
}

async function alterarVigencia(usuario, cfg, id, body) {
  const vigenciaId = idPositivo(id, 'Vigência');
  return withTransaction(async (conn) => {
    const [[atual]] = await conn.query(`SELECT * FROM ${cfg.tabela} WHERE id = ? FOR UPDATE`, [vigenciaId]);
    if (!atual) throw notFound('Vigência não encontrada.');
    const liberar = await travarChave(conn, cfg, atual);
    try {
      const hoje = hojeOperacao();
      const campo = cfg.campo ?? 'aliquota';
      const entrada = (campo === 'preco' ? dadosPreco : dadosVigencia)(body, { exigirTudo: false });
      const iniciada = atual.vigencia_inicio <= hoje;
      const novo = {
        [campo]: Number(atual[campo]),
        vigencia_inicio: atual.vigencia_inicio,
        vigencia_fim: 'vigencia_fim' in body ? entrada.vigencia_fim : atual.vigencia_fim,
        observacao: 'observacao' in body ? entrada.observacao : atual.observacao,
      };
      if (iniciada) {
        const mudouAliquota = entrada[campo] != null && entrada[campo] !== Number(atual[campo]);
        const mudouInicio = entrada.vigencia_inicio != null && entrada.vigencia_inicio !== atual.vigencia_inicio;
        if (mudouAliquota || mudouInicio) {
          throw conflict(`Esta vigência já começou: ${cfg.nomeValor ?? 'a alíquota'} e o início ficam preservados no histórico. Encerre-a e cadastre uma nova vigência.`);
        }
      } else {
        if (entrada[campo] != null) novo[campo] = entrada[campo];
        if (entrada.vigencia_inicio != null) novo.vigencia_inicio = entrada.vigencia_inicio;
      }
      if (novo.vigencia_fim && novo.vigencia_fim < novo.vigencia_inicio) throw badRequest('O fim da vigência não pode ser anterior ao início.');
      await conferirSobreposicao(conn, cfg, { ...atual, ...novo }, { ignorarId: atual.id });
      await conn.query(
        `UPDATE ${cfg.tabela} SET ${campo} = ?, vigencia_inicio = ?, vigencia_fim = ?, observacao = ?, atualizado_por = ? WHERE id = ?`,
        [novo[campo], novo.vigencia_inicio, novo.vigencia_fim, novo.observacao, usuario.id, atual.id],
      );
      const antes = { [campo]: Number(atual[campo]), vigencia_inicio: atual.vigencia_inicio, vigencia_fim: atual.vigencia_fim, observacao: atual.observacao };
      await registrarEvento(conn, usuario, cfg.entidade, atual.id, 'ALTERADO', antes, novo);
      const [[salvo]] = await conn.query(`SELECT * FROM ${cfg.tabela} WHERE id = ?`, [atual.id]);
      return { vigencia: formatarVigencia(salvo, hoje) };
    } finally {
      await liberar();
    }
  });
}

async function excluirVigencia(usuario, cfg, id) {
  const vigenciaId = idPositivo(id, 'Vigência');
  return withTransaction(async (conn) => {
    const [[atual]] = await conn.query(`SELECT * FROM ${cfg.tabela} WHERE id = ? FOR UPDATE`, [vigenciaId]);
    if (!atual) throw notFound('Vigência não encontrada.');
    if (atual.vigencia_inicio <= hojeOperacao()) {
      throw conflict('Só uma vigência que ainda não começou pode ser excluída. Para esta, informe o fim da vigência.');
    }
    await conn.query(`DELETE FROM ${cfg.tabela} WHERE id = ?`, [atual.id]);
    const campo = cfg.campo ?? 'aliquota';
    await registrarEvento(conn, usuario, cfg.entidade, atual.id, 'EXCLUIDO', { ...atual, [campo]: Number(atual[campo]) }, null);
    return { ok: true };
  });
}

// IPI por NCM
export async function listarIpi(usuario, ncmCodigo) {
  exigirAdmin(usuario);
  const codigo = normalizarNcm(ncmCodigo);
  const ncm = await ncmExistente(getPool(), codigo);
  const hoje = hojeOperacao();
  const [rows] = await getPool().query(
    `SELECT v.*, u.nome AS atualizado_por_nome FROM ncm_ipi_vigencias v LEFT JOIN usuarios u ON u.id = v.atualizado_por
      WHERE v.ncm_codigo = ? ORDER BY v.vigencia_inicio DESC`,
    [codigo],
  );
  return { ncm: { ...ncm, ativo: Boolean(ncm.ativo) }, vigencias: rows.map((r) => formatarVigencia(r, hoje)) };
}

export async function criarIpi(usuario, ncmCodigo, body) {
  exigirAdmin(usuario);
  const codigo = normalizarNcm(ncmCodigo);
  await ncmExistente(getPool(), codigo);
  const dados = dadosVigencia(body);
  return criarVigencia(usuario, VIGENCIAS.ipi, { ncm_codigo: codigo, ...dados });
}

export async function alterarIpi(usuario, id, body) {
  exigirAdmin(usuario);
  return alterarVigencia(usuario, VIGENCIAS.ipi, id, body);
}

export async function excluirIpi(usuario, id) {
  exigirAdmin(usuario);
  return excluirVigencia(usuario, VIGENCIAS.ipi, id);
}

// CBS e IBS
// IBS: Estadual (IBS_UF) e Municipal (IBS_MUN) têm cadastro próprio; no cálculo, IBS = IBS_UF + IBS_MUN.
// 'IBS' (sem esfera) só existe em registros antigos: não é aceito em novos cadastros.
const TRIBUTOS = ['CBS', 'IBS_UF', 'IBS_MUN'];
const ROTULO_TRIBUTO = { CBS: 'CBS', IBS_UF: 'IBS Estadual', IBS_MUN: 'IBS Municipal', IBS: 'IBS' };

export async function listarCbsIbs(usuario, searchParams) {
  exigirAdmin(usuario);
  const hoje = hojeOperacao();
  const where = [];
  const params = [];
  const tributo = texto(searchParams.get('tributo')).toUpperCase();
  if (tributo) {
    // "IBS" no filtro traz as duas esferas (e registros antigos sem esfera).
    if (tributo === 'IBS') where.push("a.tributo IN ('IBS', 'IBS_UF', 'IBS_MUN')");
    else if (TRIBUTOS.includes(tributo)) { where.push('a.tributo = ?'); params.push(tributo); }
    else throw badRequest('Tributo inválido (use CBS, IBS_UF ou IBS_MUN).');
  }
  const ncm = texto(searchParams.get('ncm'));
  if (ncm === 'geral') where.push('a.ncm_codigo IS NULL');
  else if (ncm) { where.push('a.ncm_codigo = ?'); params.push(normalizarNcm(ncm)); }
  const situacao = texto(searchParams.get('situacao')).toUpperCase();
  if (situacao === 'VIGENTE') { where.push('a.vigencia_inicio <= ? AND (a.vigencia_fim IS NULL OR a.vigencia_fim >= ?)'); params.push(hoje, hoje); }
  const [rows] = await getPool().query(
    `SELECT a.*, n.descricao AS ncm_descricao, u.nome AS atualizado_por_nome
       FROM aliquotas_cbs_ibs a LEFT JOIN ncm n ON n.codigo = a.ncm_codigo LEFT JOIN usuarios u ON u.id = a.atualizado_por
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY a.tributo, a.ncm_codigo IS NOT NULL, a.ncm_codigo, a.vigencia_inicio DESC LIMIT 2000`,
    params,
  );
  return { aliquotas: rows.map((r) => formatarVigencia(r, hoje)) };
}

export async function criarCbsIbs(usuario, body) {
  exigirAdmin(usuario);
  const tributo = texto(body.tributo).toUpperCase();
  if (!TRIBUTOS.includes(tributo)) throw badRequest('Informe o tributo: CBS, IBS Estadual (IBS_UF) ou IBS Municipal (IBS_MUN).');
  const ncm_codigo = normalizarNcm(body.ncm_codigo, { obrigatorio: false });
  if (ncm_codigo) await ncmExistente(getPool(), ncm_codigo);
  return criarVigencia(usuario, VIGENCIAS.cbs_ibs, { tributo, ncm_codigo, ...dadosVigencia(body) });
}

export async function alterarCbsIbs(usuario, id, body) {
  exigirAdmin(usuario);
  return alterarVigencia(usuario, VIGENCIAS.cbs_ibs, id, body);
}

export async function excluirCbsIbs(usuario, id) {
  exigirAdmin(usuario);
  return excluirVigencia(usuario, VIGENCIAS.cbs_ibs, id);
}

// ICMS por UF de origem × UF de destino
const UFS = ['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI', 'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SP', 'SE', 'TO'];
function ufValida(valor, rotulo, { obrigatorio = true } = {}) {
  const uf = texto(valor).toUpperCase();
  if (!uf && !obrigatorio) return null;
  if (!UFS.includes(uf)) throw badRequest(`Informe a UF de ${rotulo}.`);
  return uf;
}

export async function listarIcms(usuario, searchParams) {
  exigirAdmin(usuario);
  const hoje = hojeOperacao();
  const where = [];
  const params = [];
  const origem = ufValida(searchParams.get('origem'), 'origem', { obrigatorio: false });
  if (origem) { where.push('a.uf_origem = ?'); params.push(origem); }
  const destino = ufValida(searchParams.get('destino'), 'destino', { obrigatorio: false });
  if (destino) { where.push('a.uf_destino = ?'); params.push(destino); }
  const situacao = texto(searchParams.get('situacao')).toUpperCase();
  if (situacao === 'VIGENTE') { where.push('a.vigencia_inicio <= ? AND (a.vigencia_fim IS NULL OR a.vigencia_fim >= ?)'); params.push(hoje, hoje); }
  const [rows] = await getPool().query(
    `SELECT a.*, u.nome AS atualizado_por_nome
       FROM aliquotas_icms a LEFT JOIN usuarios u ON u.id = a.atualizado_por
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY a.uf_origem, a.uf_destino, a.vigencia_inicio DESC LIMIT 3000`,
    params,
  );
  return { aliquotas: rows.map((r) => formatarVigencia(r, hoje)) };
}

export async function criarIcms(usuario, body) {
  exigirAdmin(usuario);
  const uf_origem = ufValida(body.uf_origem, 'origem');
  const uf_destino = ufValida(body.uf_destino, 'destino');
  return criarVigencia(usuario, VIGENCIAS.icms, { uf_origem, uf_destino, ...dadosVigencia(body) });
}

export async function alterarIcms(usuario, id, body) {
  exigirAdmin(usuario);
  return alterarVigencia(usuario, VIGENCIAS.icms, id, body);
}

export async function excluirIcms(usuario, id) {
  exigirAdmin(usuario);
  return excluirVigencia(usuario, VIGENCIAS.icms, id);
}

// ── Produtos ─────────────────────────────────────────────────────────────

const CAMPOS_PRODUTO = ['codigo_sap', 'descricao', 'unidade', 'categoria', 'ncm_codigo', 'ativo'];

function produtoSaida(r) {
  return {
    id: r.id,
    codigo: r.codigo_sap,
    descricao: r.descricao ?? r.nome,
    unidade: r.unidade,
    categoria: r.categoria,
    ncm_codigo: r.ncm_codigo,
    ncm_descricao: r.ncm_descricao ?? null,
    imagem_url: r.imagem_url ?? null,
    ativo: Boolean(r.ativo),
    ...Object.fromEntries(CAMPOS_MEDIDAS.map((m) => [m.c, saidaMedida(m, r[m.c])])),
    // PVP e custo standard (aba "Preço e custo"): só nesta saída do cadastro do Admin; nenhuma outra tela os lê.
    pvp: r.pvp == null ? null : Number(r.pvp),
    custo_standard: r.custo_standard == null ? null : Number(r.custo_standard),
    tabelas: r.tabelas == null ? undefined : Number(r.tabelas),
    atualizado_em: r.atualizado_em,
  };
}

export async function listarProdutos(usuario, searchParams) {
  exigirAdmin(usuario);
  const where = [];
  const params = [];
  const busca = texto(searchParams.get('busca'));
  if (busca) {
    where.push('(p.codigo_sap LIKE ? OR p.descricao LIKE ? OR p.nome LIKE ? OR p.ncm_codigo LIKE ?)');
    params.push(`%${busca}%`, `%${busca}%`, `%${busca}%`, `${busca.replace(/\D/g, '') || busca}%`);
  }
  const situacao = texto(searchParams.get('situacao')).toUpperCase();
  if (situacao === 'ATIVO') where.push('p.ativo = 1');
  if (situacao === 'INATIVO') where.push('p.ativo = 0');
  if (searchParams.get('sem_ncm') === '1') where.push('p.ncm_codigo IS NULL');
  const [rows] = await getPool().query(
    `SELECT p.*, n.descricao AS ncm_descricao,
            (SELECT COUNT(*) FROM tabela_preco_itens t WHERE t.produto_id = p.id AND t.ativo = 1) AS tabelas
       FROM produtos p LEFT JOIN ncm n ON n.codigo = p.ncm_codigo
      ${where.length ? `WHERE ${where.join(' AND ')}` : ''}
      ORDER BY COALESCE(p.descricao, p.nome) LIMIT 2000`,
    params,
  );
  return { produtos: rows.map(produtoSaida) };
}

export async function dadosProduto(conn, body, { criando }) {
  const row = {};
  const codigo = body.codigo ?? body.codigo_sap;
  if (codigo !== undefined || criando) {
    row.codigo_sap = texto(codigo);
    if (!row.codigo_sap) throw badRequest('Informe o código do produto.');
    if (row.codigo_sap.length > 40) throw badRequest('Código do produto com no máximo 40 caracteres.');
  }
  if (body.descricao !== undefined || criando) {
    row.descricao = texto(body.descricao);
    if (!row.descricao) throw badRequest('Informe a descrição do produto.');
    if (row.descricao.length > 180) throw badRequest('Descrição com no máximo 180 caracteres.');
  }
  if (body.unidade !== undefined) row.unidade = textoOuNull(body.unidade)?.toUpperCase().slice(0, 10) ?? null;
  if (body.categoria !== undefined) row.categoria = textoOuNull(body.categoria)?.slice(0, 100) ?? null;
  if (body.ncm_codigo !== undefined) {
    row.ncm_codigo = normalizarNcm(body.ncm_codigo, { obrigatorio: false });
    if (row.ncm_codigo) await ncmExistente(conn, row.ncm_codigo);
  }
  if (body.ativo !== undefined || criando) row.ativo = booleano(body.ativo, true) ? 1 : 0;
  if (body.pvp !== undefined) row.pvp = numero(body.pvp, 'o PVP', { max: 999999999, obrigatorio: false });
  if (body.custo_standard !== undefined) row.custo_standard = numero(body.custo_standard, 'o custo standard', { max: 999999999, obrigatorio: false });
  for (const m of CAMPOS_MEDIDAS) {
    try {
      const v = valorMedida(m, body[m.c]);
      if (v !== undefined) row[m.c] = v;
    } catch (e) {
      throw badRequest(e.message);
    }
  }
  return row;
}

// Números comparados pelo valor (o banco devolve DECIMAL como "0.6800").
const MEDIDA_POR_COLUNA = new Map(CAMPOS_MEDIDAS.map((m) => [m.c, m]));
export function igualCampoProduto(c, novo, atual) {
  if (c === 'pvp' || c === 'custo_standard') return (novo == null ? null : Number(novo)) === (atual == null ? null : Number(atual));
  const m = MEDIDA_POR_COLUNA.get(c);
  return m ? igualMedida(m, novo, atual) : String(novo ?? '') === String(atual ?? '');
}

export async function salvarProduto(usuario, id, body) {
  exigirAdmin(usuario);
  return withTransaction(async (conn) => {
    const criando = id == null;
    const row = await dadosProduto(conn, body, { criando });
    if (row.codigo_sap) {
      const [[dup]] = await conn.query('SELECT id FROM produtos WHERE codigo_sap = ? AND id <> ? LIMIT 1', [row.codigo_sap, criando ? 0 : Number(id)]);
      if (dup) throw conflict(`Já existe produto com o código ${row.codigo_sap}.`);
    }
    if (criando) {
      row.nome = row.descricao;
      const colunas = Object.keys(row);
      const [r] = await conn.query(
        `INSERT INTO produtos (${colunas.join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`,
        colunas.map((c) => row[c]),
      );
      await registrarEvento(conn, usuario, 'produto', r.insertId, 'CRIADO', null, row);
      const [[novo]] = await conn.query('SELECT p.*, n.descricao AS ncm_descricao FROM produtos p LEFT JOIN ncm n ON n.codigo = p.ncm_codigo WHERE p.id = ?', [r.insertId]);
      return { produto: produtoSaida(novo) };
    }
    const produtoId = idPositivo(id, 'Produto');
    const [[atual]] = await conn.query('SELECT * FROM produtos WHERE id = ? FOR UPDATE', [produtoId]);
    if (!atual) throw notFound('Produto não encontrado.');
    const mudancas = Object.fromEntries(Object.entries(row).filter(([c, v]) => !igualCampoProduto(c, v, atual[c])));
    if (Object.keys(mudancas).length) {
      const colunas = Object.keys(mudancas);
      await conn.query(`UPDATE produtos SET ${colunas.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...colunas.map((c) => mudancas[c]), produtoId]);
      const antes = Object.fromEntries(colunas.map((c) => [c, atual[c]]));
      await registrarEvento(conn, usuario, 'produto', produtoId, 'ALTERADO', antes, mudancas);
    }
    const [[salvo]] = await conn.query('SELECT p.*, n.descricao AS ncm_descricao FROM produtos p LEFT JOIN ncm n ON n.codigo = p.ncm_codigo WHERE p.id = ?', [produtoId]);
    return { produto: produtoSaida(salvo) };
  });
}

// ── Preços ───────────────────────────────────────────────────────────────

const TIPOS_SAP = ['A924', 'A925'];
const tabelaSaida = (r) => ({
  id: r.id,
  codigo: r.codigo_sap,
  tipo_sap: r.tipo_sap ?? null,
  nome: r.nome,
  vigencia_inicio: r.vigencia_inicio,
  vigencia_fim: r.vigencia_fim,
  ativa: Boolean(r.ativa),
  itens: r.itens == null ? undefined : Number(r.itens),
  clientes: r.clientes == null ? undefined : Number(r.clientes),
});

export async function listarTabelasPreco(usuario) {
  exigirAdmin(usuario);
  const [rows] = await getPool().query(
    `SELECT t.*,
            (SELECT COUNT(*) FROM tabela_preco_itens i WHERE i.tabela_preco_id = t.id AND i.ativo = 1) AS itens,
            (SELECT COUNT(*) FROM clientes c WHERE c.tabela_preco_id = t.id
                OR EXISTS (SELECT 1 FROM cliente_tabelas_preco ct WHERE ct.cliente_id = c.id AND ct.tabela_preco_id = t.id)) AS clientes
       FROM tabelas_preco t ORDER BY t.ativa DESC, t.nome`,
  );
  return { tabelas: rows.map(tabelaSaida) };
}

export async function salvarTabelaPreco(usuario, id, body) {
  exigirAdmin(usuario);
  return withTransaction(async (conn) => {
    const criando = id == null;
    let atual = null;
    if (!criando) {
      [[atual]] = await conn.query('SELECT * FROM tabelas_preco WHERE id = ? FOR UPDATE', [idPositivo(id, 'Tabela de preço')]);
      if (!atual) throw notFound('Tabela de preço não encontrada.');
    }
    const novo = {
      codigo_sap: body.codigo !== undefined ? textoOuNull(body.codigo) : (atual?.codigo_sap ?? null),
      tipo_sap: body.tipo_sap !== undefined ? (textoOuNull(body.tipo_sap)?.toUpperCase() ?? null) : (atual?.tipo_sap ?? null),
      nome: body.nome !== undefined ? texto(body.nome) : (atual?.nome ?? ''),
      vigencia_inicio: body.vigencia_inicio !== undefined ? data(body.vigencia_inicio, 'o início da vigência', { obrigatorio: false }) : (atual?.vigencia_inicio ?? null),
      vigencia_fim: body.vigencia_fim !== undefined ? data(body.vigencia_fim, 'o fim da vigência', { obrigatorio: false }) : (atual?.vigencia_fim ?? null),
      ativa: booleano(body.ativa, atual ? Boolean(atual.ativa) : true) ? 1 : 0,
    };
    if (novo.tipo_sap && !TIPOS_SAP.includes(novo.tipo_sap)) throw badRequest('Tipo da tabela inválido (use A924 = hierarquia ou A925 = cliente).');
    if (!novo.nome) throw badRequest('Informe o nome da tabela de preço.');
    if (novo.nome.length > 120) throw badRequest('Nome da tabela com no máximo 120 caracteres.');
    if (novo.vigencia_inicio && novo.vigencia_fim && novo.vigencia_fim < novo.vigencia_inicio) throw badRequest('O fim da vigência não pode ser anterior ao início.');
    if (novo.codigo_sap) {
      const [[dup]] = await conn.query('SELECT id FROM tabelas_preco WHERE codigo_sap = ? AND id <> ?', [novo.codigo_sap, atual?.id ?? 0]);
      if (dup) throw conflict(`Já existe tabela de preço com o código ${novo.codigo_sap}.`);
    }
    if (atual && atual.ativa && !novo.ativa) {
      const [[uso]] = await conn.query('SELECT COUNT(*) AS n FROM clientes WHERE tabela_preco_id = ? AND ativo = 1', [atual.id]);
      if (uso.n > 0 && !booleano(body.confirmar_inativacao, false)) {
        throw conflict(`${uso.n} cliente(s) ativo(s) usam esta tabela. Sem tabela ativa, eles não conseguem fazer pedidos. Confirme para inativar.`, { clientes: uso.n, exige_confirmacao: true });
      }
    }
    let tabelaId = atual?.id;
    if (criando) {
      const [r] = await conn.query(
        'INSERT INTO tabelas_preco (codigo_sap, tipo_sap, nome, vigencia_inicio, vigencia_fim, ativa) VALUES (?, ?, ?, ?, ?, ?)',
        [novo.codigo_sap, novo.tipo_sap, novo.nome, novo.vigencia_inicio, novo.vigencia_fim, novo.ativa],
      );
      tabelaId = r.insertId;
      await registrarEvento(conn, usuario, 'tabela_preco', tabelaId, 'CRIADO', null, novo);
    } else {
      await conn.query(
        'UPDATE tabelas_preco SET codigo_sap = ?, tipo_sap = ?, nome = ?, vigencia_inicio = ?, vigencia_fim = ?, ativa = ? WHERE id = ?',
        [novo.codigo_sap, novo.tipo_sap, novo.nome, novo.vigencia_inicio, novo.vigencia_fim, novo.ativa, tabelaId],
      );
      const antes = { codigo_sap: atual.codigo_sap, tipo_sap: atual.tipo_sap ?? null, nome: atual.nome, vigencia_inicio: atual.vigencia_inicio, vigencia_fim: atual.vigencia_fim, ativa: atual.ativa };
      await registrarEvento(conn, usuario, 'tabela_preco', tabelaId, 'ALTERADO', antes, novo);
    }
    const [[salva]] = await conn.query('SELECT * FROM tabelas_preco WHERE id = ?', [tabelaId]);
    return { tabela: tabelaSaida(salva) };
  });
}

export async function listarItensTabela(usuario, tabelaId) {
  exigirAdmin(usuario);
  const id = idPositivo(tabelaId, 'Tabela de preço');
  const [[tabela]] = await getPool().query('SELECT * FROM tabelas_preco WHERE id = ?', [id]);
  if (!tabela) throw notFound('Tabela de preço não encontrada.');
  const hoje = hojeOperacao();
  const [rows] = await getPool().query(
    `SELECT i.id, i.produto_id, i.preco_base, i.desconto_max_pct, i.desconto_inicio, i.desconto_fim, i.ativo, i.atualizado_em,
            p.codigo_sap AS produto_codigo, COALESCE(p.descricao, p.nome) AS produto_descricao, p.unidade, p.ativo AS produto_ativo
       FROM tabela_preco_itens i JOIN produtos p ON p.id = i.produto_id
      WHERE i.tabela_preco_id = ? ORDER BY produto_descricao`,
    [id],
  );
  const [vigs] = rows.length ? await getPool().query(
    `SELECT v.* FROM tabela_preco_vigencias v WHERE v.item_id IN (?) ORDER BY v.item_id, v.vigencia_inicio DESC`, [rows.map((r) => r.id)],
  ) : [[]];
  const porItem = new Map();
  for (const v of vigs) {
    if (!porItem.has(v.item_id)) porItem.set(v.item_id, []);
    porItem.get(v.item_id).push(formatarVigencia(v, hoje));
  }
  return {
    tabela: tabelaSaida(tabela),
    itens: rows.map((r) => ({
      ...r,
      // Com vigências, o preço que vale hoje é o da vigência VIGENTE (sem nenhuma: o produto está sem preço hoje).
      precos: porItem.get(r.id) ?? [],
      preco_vigente: porItem.has(r.id) ? (porItem.get(r.id).find((v) => v.situacao === 'VIGENTE')?.preco ?? null) : Number(r.preco_base),
      preco_base: Number(r.preco_base),
      desconto_max_pct: Number(r.desconto_max_pct),
      preco_minimo: Math.round(Number(r.preco_base) * (1 - Number(r.desconto_max_pct) / 100) * 100) / 100,
      desconto_inicio: r.desconto_inicio ? String(r.desconto_inicio).slice(0, 10) : null,
      desconto_fim: r.desconto_fim ? String(r.desconto_fim).slice(0, 10) : null,
      desconto_vigente: descontoNaData(r, hoje).desconto_vigente,
      ativo: Boolean(r.ativo),
      produto_ativo: Boolean(r.produto_ativo),
    })),
  };
}

// Inclui ou altera o preço de um produto na tabela. Pedidos já gravados guardam o próprio preço
// (pedido_itens.preco_tabela / preco_unitario) e não mudam.
export async function salvarItemTabela(usuario, tabelaId, body) {
  exigirAdmin(usuario);
  const id = idPositivo(tabelaId, 'Tabela de preço');
  const produtoId = idPositivo(body.produto_id, 'Produto');
  return withTransaction(async (conn) => {
    const [[tabela]] = await conn.query('SELECT id FROM tabelas_preco WHERE id = ? FOR UPDATE', [id]);
    if (!tabela) throw notFound('Tabela de preço não encontrada.');
    const [[produto]] = await conn.query('SELECT id, ativo FROM produtos WHERE id = ?', [produtoId]);
    if (!produto) throw notFound('Produto não encontrado.');
    const [[atual]] = await conn.query('SELECT * FROM tabela_preco_itens WHERE tabela_preco_id = ? AND produto_id = ? FOR UPDATE', [id, produtoId]);
    const novo = {
      preco_base: body.preco_base !== undefined ? numero(body.preco_base, 'o preço', { min: 0.01, max: 9999999999, casas: 2 }) : Number(atual?.preco_base ?? NaN),
      desconto_max_pct: body.desconto_max_pct !== undefined
        ? numero(body.desconto_max_pct, 'o desconto máximo (%)', { min: 0, max: 100, casas: 2 })
        : Number(atual?.desconto_max_pct ?? 0),
      // vigência do desconto máximo (vazio = vale sempre); fora dela o desconto máximo vale 0%
      desconto_inicio: body.desconto_inicio !== undefined ? data(body.desconto_inicio, 'o início do desconto', { obrigatorio: false })
        : (atual?.desconto_inicio ? String(atual.desconto_inicio).slice(0, 10) : null),
      desconto_fim: body.desconto_fim !== undefined ? data(body.desconto_fim, 'o fim do desconto', { obrigatorio: false })
        : (atual?.desconto_fim ? String(atual.desconto_fim).slice(0, 10) : null),
      ativo: booleano(body.ativo, atual ? Boolean(atual.ativo) : true) ? 1 : 0,
    };
    if (!Number.isFinite(novo.preco_base)) throw badRequest('Informe o preço.');
    // Preço com vigência (migração 020): com "vale de", o preço entra como nova vigência (a regra do IPI vale aqui).
    const precoInicio = data(body.preco_inicio, 'o início do preço', { obrigatorio: false });
    const precoFim = data(body.preco_fim, 'o fim do preço', { obrigatorio: false });
    const [[comVig]] = atual ? await conn.query('SELECT COUNT(*) AS n FROM tabela_preco_vigencias WHERE item_id = ?', [atual.id]) : [[{ n: 0 }]];
    if (!precoInicio && precoFim) throw badRequest('Informe também a partir de quando o preço vale.');
    if (!precoInicio && comVig.n > 0 && atual && Number(atual.preco_base) !== novo.preco_base) {
      throw badRequest('Este produto tem preço com vigência: informe a partir de quando vale o novo preço.');
    }
    if (novo.desconto_inicio && novo.desconto_fim && novo.desconto_fim < novo.desconto_inicio) throw badRequest('O fim do desconto não pode ser antes do início.');
    if (novo.ativo && !produto.ativo) throw badRequest('O produto está inativo. Ative o produto antes de colocá-lo à venda nesta tabela.');
    let itemId = atual?.id;
    if (!atual) {
      const [r] = await conn.query(
        'INSERT INTO tabela_preco_itens (tabela_preco_id, produto_id, preco_base, desconto_max_pct, desconto_inicio, desconto_fim, ativo) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [id, produtoId, novo.preco_base, novo.desconto_max_pct, novo.desconto_inicio, novo.desconto_fim, novo.ativo],
      );
      itemId = r.insertId;
      await registrarEvento(conn, usuario, 'preco', itemId, 'CRIADO', null, { tabela_preco_id: id, produto_id: produtoId, ...novo });
    } else {
      const antes = {
        preco_base: Number(atual.preco_base), desconto_max_pct: Number(atual.desconto_max_pct),
        desconto_inicio: atual.desconto_inicio ? String(atual.desconto_inicio).slice(0, 10) : null,
        desconto_fim: atual.desconto_fim ? String(atual.desconto_fim).slice(0, 10) : null, ativo: atual.ativo,
      };
      if (antes.preco_base !== novo.preco_base || antes.desconto_max_pct !== novo.desconto_max_pct || Number(antes.ativo) !== novo.ativo
          || antes.desconto_inicio !== novo.desconto_inicio || antes.desconto_fim !== novo.desconto_fim) {
        await conn.query('UPDATE tabela_preco_itens SET preco_base = ?, desconto_max_pct = ?, desconto_inicio = ?, desconto_fim = ?, ativo = ? WHERE id = ?',
          [novo.preco_base, novo.desconto_max_pct, novo.desconto_inicio, novo.desconto_fim, novo.ativo, itemId]);
        await registrarEvento(conn, usuario, 'preco', itemId, 'ALTERADO', { tabela_preco_id: id, produto_id: produtoId, ...antes }, novo);
      }
    }
    let vigencia = null;
    if (precoInicio) {
      vigencia = (await criarVigencia(usuario, VIGENCIAS.preco,
        { item_id: itemId, preco: novo.preco_base, vigencia_inicio: precoInicio, vigencia_fim: precoFim, observacao: textoOuNull(body.preco_observacao) }, conn)).vigencia;
    }
    return { item: { id: itemId, tabela_preco_id: id, produto_id: produtoId, ...novo, ativo: Boolean(novo.ativo) }, vigencia };
  });
}

// Vigências de preço já cadastradas: encerrar/anotar (iniciada) ou corrigir/excluir (futura).
export async function alterarPrecoVigencia(usuario, id, body) {
  exigirAdmin(usuario);
  return alterarVigencia(usuario, VIGENCIAS.preco, id, body);
}

export async function excluirPrecoVigencia(usuario, id) {
  exigirAdmin(usuario);
  return excluirVigencia(usuario, VIGENCIAS.preco, id);
}

// Consulta de preço: mostra a busca tabela por tabela (ordem do cliente) para um produto numa data.
export async function consultarPreco(usuario, searchParams) {
  exigirAdmin(usuario);
  const pool = getPool();
  const cod = texto(searchParams.get('cliente'));
  if (!cod) throw badRequest('Informe o cliente (código SAP).');
  const semZeros = (v) => (/^\d+$/.test(v) ? String(Number(v)) : v.toUpperCase());
  const [clientes] = await pool.query('SELECT id, codigo_sap, razao_social, tabela_preco_id FROM clientes WHERE codigo_sap IS NOT NULL');
  const cliente = clientes.find((c) => semZeros(String(c.codigo_sap).trim()) === semZeros(cod));
  if (!cliente) throw notFound(`Cliente ${cod} não encontrado.`);
  const prod = texto(searchParams.get('produto')).toUpperCase();
  if (!prod) throw badRequest('Informe o produto (código SAP).');
  const [[produto]] = await pool.query('SELECT id, codigo_sap, COALESCE(descricao, nome) AS descricao FROM produtos WHERE UPPER(codigo_sap) = ?', [prod]);
  if (!produto) throw notFound(`Produto ${prod} não encontrado.`);
  const dia = data(searchParams.get('data') || hojeOperacao(), 'a data');
  const [lista] = await pool.query(
    `SELECT t.id, t.codigo_sap, t.tipo_sap, t.nome, t.ativa, ct.ordem FROM cliente_tabelas_preco ct JOIN tabelas_preco t ON t.id = ct.tabela_preco_id
      WHERE ct.cliente_id = ? ORDER BY ct.ordem`, [cliente.id]);
  if (!lista.length && cliente.tabela_preco_id) {
    const [[t]] = await pool.query('SELECT id, codigo_sap, tipo_sap, nome, ativa FROM tabelas_preco WHERE id = ?', [cliente.tabela_preco_id]);
    if (t) lista.push({ ...t, ordem: 1 });
  }
  let achou = false;
  const passos = [];
  for (const t of lista) {
    const [[item]] = await pool.query('SELECT id, preco_base, ativo FROM tabela_preco_itens WHERE tabela_preco_id = ? AND produto_id = ?', [t.id, produto.id]);
    let preco = null; let periodo = null; let motivo = null;
    if (!t.ativa) motivo = 'tabela inativa';
    else if (!item) motivo = 'produto não está nesta tabela';
    else if (!item.ativo) motivo = 'produto fora de venda nesta tabela';
    else {
      const [vs] = await pool.query('SELECT preco, vigencia_inicio, vigencia_fim FROM tabela_preco_vigencias WHERE item_id = ?', [item.id]);
      if (!vs.length) { preco = Number(item.preco_base); periodo = 'sem vigência (vale sempre)'; }
      else {
        const v = vs.find((x) => x.vigencia_inicio <= dia && (!x.vigencia_fim || x.vigencia_fim >= dia));
        if (v) { preco = Number(v.preco); periodo = `${dataBr(v.vigencia_inicio)} a ${dataBr(v.vigencia_fim)}`; }
        else motivo = 'sem preço vigente nesta data';
      }
    }
    const usado = !achou && preco != null;
    if (usado) achou = true;
    passos.push({ ordem: passos.length + 1, tabela: t.codigo_sap || t.nome, tipo_sap: t.tipo_sap ?? null, preco, periodo, motivo, usado });
  }
  return {
    cliente: { codigo: cliente.codigo_sap, razao_social: cliente.razao_social },
    produto: { codigo: produto.codigo_sap, descricao: produto.descricao },
    data: dia,
    passos,
    preco: passos.find((p) => p.usado)?.preco ?? null,
  };
}
