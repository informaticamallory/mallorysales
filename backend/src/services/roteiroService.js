// Fase 3 — Roteiro de visitas e atendimento em campo.
//
// Uma visita é um retorno da agenda com canal VISITA: a agenda e o roteiro mostram o mesmo registro,
// e um retorno de visita já cadastrado entra no roteiro sem ser recadastrado.
//   - Roteiro do dia = visitas do responsável naquela data, na ordem manual (retornos.ordem_roteiro).
//   - Concluir a visita = registrar a interação (canal VISITA) que conclui o retorno, com o próximo
//     contato opcional, numa única transação e com chave de idempotência.
// Permissões: as mesmas da agenda (carteira do cliente). Fora da carteira responde 404.
import { getPool, withTransaction } from '../db/pool.js';
import { dataValida, hojeOperacao } from '../utils/datas.js';
import { badRequest, conflict, notFound } from '../utils/http.js';
import { clienteDaCarteira, filtroCarteiraClientes, idsCarteira, noEscopo } from './acesso.js';
import {
  chaveIdempotencia, ehChaveDuplicada, horaCurta, inserirRetorno, registrarInteracao, retornoDaCarteira,
  retornoPorChave, situacaoRetorno, validarDataHoraRetorno,
} from './crmService.js';

const CANAL_VISITA = 'VISITA';
const texto = (v) => (v == null ? '' : String(v).trim());
const idPositivo = (v) => {
  const n = Number(v);
  return Number.isInteger(n) && n > 0 ? n : null;
};
const dataBr = (iso) => {
  const [a, m, d] = String(iso).slice(0, 10).split('-');
  return `${d}/${m}/${a}`;
};

// Endereço para exibir e abrir no mapa. Sem rua e sem endereço livre, não há endereço utilizável
// (só a cidade não basta para navegar).
export function enderecoCliente(c) {
  const rua = [texto(c.rua), texto(c.numero)].filter(Boolean).join(', ');
  const base = rua || texto(c.endereco);
  if (!base) return null;
  const cidade = [texto(c.cidade), texto(c.uf)].filter(Boolean).join('/');
  return [base, texto(c.complemento), texto(c.bairro), cidade, texto(c.cep)].filter(Boolean).join(' - ');
}

function situacaoVisita(row, hoje) {
  if (row.status === 'PENDENTE') return situacaoRetorno(row.data, hoje);
  return row.status;
}

// De quem é o roteiro: o próprio usuário ou, para gerente/admin, um representante do seu escopo.
async function responsavelDoRoteiro(conn, usuario, valor) {
  const id = idPositivo(valor) ?? usuario.id;
  if (id !== usuario.id && !noEscopo(usuario, id)) throw notFound('Representante não encontrado.');
  const [[u]] = await conn.query('SELECT id, nome, codigo_representante_sap FROM usuarios WHERE id = ?', [id]);
  if (!u) throw notFound('Representante não encontrado.');
  return u;
}

const CAMPOS_VISITA = `
  r.id, r.cliente_id, r.responsavel_id, r.canal, r.data, r.hora, r.ordem_roteiro, r.descricao AS objetivo, r.status,
  r.reagendamentos, r.motivo_cancelamento, r.interacao_conclusao_id, r.concluido_em, r.cancelado_em,
  c.razao_social AS cliente_nome, c.nome_fantasia AS cliente_fantasia, c.codigo_sap AS cliente_codigo,
  c.telefone AS cliente_telefone, c.rua, c.numero, c.complemento, c.bairro, c.cidade, c.uf, c.cep, c.endereco,
  c.ativo AS cliente_ativo, c.bloqueado AS cliente_bloqueado, c.vendedor_id AS cliente_vendedor_id,
  i.resultado, i.data_hora AS atendimento_em, i.observacao AS atendimento_observacao, m.descricao AS motivo_nao_venda`;

const FROM_VISITA = `
  FROM retornos r
  JOIN clientes c ON c.id = r.cliente_id
  LEFT JOIN interacoes i ON i.id = r.interacao_conclusao_id
  LEFT JOIN motivos_nao_venda m ON m.id = i.motivo_nao_venda_id`;

function formatarVisita(row, hoje) {
  return {
    id: row.id,
    cliente_id: row.cliente_id,
    responsavel_id: row.responsavel_id,
    cliente_nome: row.cliente_nome,
    cliente_fantasia: row.cliente_fantasia,
    cliente_codigo: row.cliente_codigo,
    cliente_telefone: row.cliente_telefone,
    cliente_cidade: row.cidade,
    cliente_uf: row.uf,
    cliente_ativo: Boolean(row.cliente_ativo),
    cliente_bloqueado: Boolean(row.cliente_bloqueado),
    endereco: enderecoCliente(row),
    data: String(row.data).slice(0, 10),
    hora: horaCurta(row.hora),
    ordem: row.ordem_roteiro,
    objetivo: row.objetivo,
    status: row.status,
    situacao: situacaoVisita(row, hoje),
    reagendamentos: row.reagendamentos,
    motivo_cancelamento: row.motivo_cancelamento,
    concluido_em: row.concluido_em,
    cancelado_em: row.cancelado_em,
    atendimento: row.interacao_conclusao_id
      ? {
        interacao_id: row.interacao_conclusao_id,
        resultado: row.resultado,
        data_hora: row.atendimento_em,
        observacao: row.atendimento_observacao,
        motivo_nao_venda: row.motivo_nao_venda,
      }
      : null,
  };
}

const ORDEM_ROTEIRO = 'r.ordem_roteiro IS NULL, r.ordem_roteiro, r.hora IS NULL, r.hora, r.id';

async function visitasDoDia(conn, usuario, responsavelId, data, hoje) {
  const escopo = filtroCarteiraClientes(usuario, 'c');
  const [rows] = await conn.query(
    `SELECT ${CAMPOS_VISITA} ${FROM_VISITA}
      WHERE r.canal = ? AND r.responsavel_id = ? AND r.data = ? ${escopo.sql ? `AND ${escopo.sql}` : ''}
      ORDER BY ${ORDEM_ROTEIRO}`,
    [CANAL_VISITA, responsavelId, data, ...escopo.params],
  );
  return rows.map((r) => formatarVisita(r, hoje));
}

// ─── Roteiro do dia ──────────────────────────────────────────────────────────

export async function roteiro(usuario, searchParams) {
  const hoje = hojeOperacao();
  const data = texto(searchParams.get('data')) || hoje;
  if (!dataValida(data)) throw badRequest('Data inválida. Use AAAA-MM-DD.');
  const conn = getPool();
  const responsavel = await responsavelDoRoteiro(conn, usuario, searchParams.get('responsavel_id'));
  const visitas = await visitasDoDia(conn, usuario, responsavel.id, data, hoje);
  const escopo = filtroCarteiraClientes(usuario, 'c');
  const filtroEscopo = escopo.sql ? `AND ${escopo.sql}` : '';

  // Visitas que estavam neste dia e foram reagendadas para outro (o registro é preservado).
  const [saidas] = await conn.query(
    `SELECT r.id, r.cliente_id, c.razao_social AS cliente_nome, c.nome_fantasia AS cliente_fantasia, r.data, r.hora, r.status,
            MAX(e.criado_em) AS reagendado_em
       FROM retornos_eventos e JOIN retornos r ON r.id = e.retorno_id JOIN clientes c ON c.id = r.cliente_id
      WHERE e.acao = 'REAGENDADO' AND e.data_anterior = ? AND r.canal = ? AND r.responsavel_id = ? AND r.data <> ? ${filtroEscopo}
      GROUP BY r.id, r.cliente_id, c.razao_social, c.nome_fantasia, r.data, r.hora, r.status
      ORDER BY reagendado_em DESC`,
    [data, CANAL_VISITA, responsavel.id, data, ...escopo.params],
  );

  // Retornos de visita pendentes em outros dias, que podem ser trazidos para este roteiro.
  const [candidatos] = await conn.query(
    `SELECT r.id, r.cliente_id, c.razao_social AS cliente_nome, c.nome_fantasia AS cliente_fantasia, c.cidade AS cliente_cidade,
            r.data, r.hora, r.descricao AS objetivo
       FROM retornos r JOIN clientes c ON c.id = r.cliente_id
      WHERE r.canal = ? AND r.status = 'PENDENTE' AND r.responsavel_id = ? AND r.data <> ? ${filtroEscopo}
      ORDER BY r.data, r.hora IS NULL, r.hora, r.id LIMIT 100`,
    [CANAL_VISITA, responsavel.id, data, ...escopo.params],
  );

  const resumo = { total: visitas.length, pendentes: 0, concluidas: 0, canceladas: 0, sem_endereco: 0 };
  for (const v of visitas) {
    if (v.status === 'PENDENTE') resumo.pendentes += 1;
    else if (v.status === 'CONCLUIDO') resumo.concluidas += 1;
    else resumo.canceladas += 1;
    if (!v.endereco) resumo.sem_endereco += 1;
  }
  // Representantes cujo roteiro o usuário pode consultar (gerente: equipe; admin: todos).
  let responsaveis = [];
  if (usuario.visaoTotal || usuario.isGerente) {
    const [us] = await conn.query(
      `SELECT id, nome, codigo_representante_sap AS codigo FROM usuarios
        WHERE ativo = 1 AND perfil IN ('VENDEDOR','GERENTE') ${usuario.visaoTotal ? '' : 'AND id IN (?)'} ORDER BY nome`,
      usuario.visaoTotal ? [] : [idsCarteira(usuario)],
    );
    responsaveis = us;
  }
  return {
    hoje,
    data,
    responsaveis,
    editavel: data >= hoje,
    responsavel: { id: responsavel.id, nome: responsavel.nome, codigo: responsavel.codigo_representante_sap },
    resumo,
    proxima_visita_id: visitas.find((v) => v.status === 'PENDENTE')?.id ?? null,
    visitas,
    reagendadas: saidas.map((s) => ({ ...s, data: String(s.data).slice(0, 10), hora: horaCurta(s.hora) })),
    candidatos: candidatos.map((c) => ({
      ...c, data: String(c.data).slice(0, 10), hora: horaCurta(c.hora), situacao: situacaoRetorno(c.data, hoje),
    })),
  };
}

async function proximaOrdem(conn, responsavelId, data) {
  const [[row]] = await conn.query(
    'SELECT MAX(ordem_roteiro) AS maior, COUNT(*) AS n FROM retornos WHERE responsavel_id = ? AND data = ? AND canal = ?',
    [responsavelId, data, CANAL_VISITA],
  );
  return Math.max(Number(row.maior ?? 0), Number(row.n) * 10) + 10;
}

async function exigirSemVisitaNoDia(conn, clienteId, responsavelId, data, ignorarId = null) {
  const [[dup]] = await conn.query(
    `SELECT id FROM retornos WHERE cliente_id = ? AND responsavel_id = ? AND data = ? AND canal = ? AND status = 'PENDENTE'
       ${ignorarId ? 'AND id <> ?' : ''} LIMIT 1 FOR UPDATE`,
    [clienteId, responsavelId, data, CANAL_VISITA, ...(ignorarId ? [ignorarId] : [])],
  );
  if (dup) throw conflict(`Este cliente já tem visita pendente no roteiro de ${dataBr(data)}.`, { visita_id: dup.id });
}

// ─── Planejar: nova visita ───────────────────────────────────────────────────

export async function criarVisita(usuario, body) {
  const hoje = hojeOperacao();
  const chave = chaveIdempotencia(body);
  const objetivo = texto(body.objetivo ?? body.descricao);
  if (objetivo.length > 255) throw badRequest('Objetivo da visita com até 255 caracteres.');
  const existente = await retornoPorChave(getPool(), usuario, chave);
  if (existente) return { visita: await obterVisita(usuario, existente), repetido: true };
  let id;
  let repetido = false;
  try {
    id = await withTransaction(async (conn) => {
      // Trava o cliente: duas inclusões simultâneas do mesmo cliente não geram duas visitas no dia.
      const cliente = await clienteDaCarteira(conn, usuario, body.cliente_id, { paraAtualizar: true });
      // Envio simultâneo com a mesma chave: o primeiro já gravou enquanto este esperava a trava.
      const jaGravada = await retornoPorChave(conn, usuario, chave, { travar: true });
      if (jaGravada) {
        repetido = true;
        return jaGravada;
      }
      return inserirRetorno(conn, usuario, cliente,
        { data: body.data, hora: body.hora, canal: CANAL_VISITA, descricao: objetivo, responsavel_id: body.responsavel_id },
        {
          hoje,
          chave,
          antesDeInserir: async (c, { data, responsavelId }) => {
            await exigirSemVisitaNoDia(c, cliente.id, responsavelId, data);
            return { ordemRoteiro: await proximaOrdem(c, responsavelId, data) };
          },
        });
    });
  } catch (e) {
    if (!ehChaveDuplicada(e, 'uk_retornos_chave_idempotencia')) throw e;
    id = await retornoPorChave(getPool(), usuario, chave);
    return { visita: await obterVisita(usuario, id), repetido: true };
  }
  return { visita: await obterVisita(usuario, id), repetido };
}

// ─── Planejar: trazer um retorno de visita já agendado para o roteiro do dia ─

export async function incluirNoRoteiro(usuario, body) {
  const hoje = hojeOperacao();
  const { data } = validarDataHoraRetorno({ data: body.data }, hoje);
  const id = await withTransaction(async (conn) => {
    const retorno = await retornoDaCarteira(conn, usuario, body.retorno_id);
    if (retorno.canal !== CANAL_VISITA) throw badRequest('Só retornos do tipo visita entram no roteiro.');
    if (retorno.status !== 'PENDENTE') throw conflict('Este retorno já foi concluído ou cancelado.');
    if (String(retorno.data).slice(0, 10) === data) return retorno.id; // já está no roteiro do dia
    await exigirSemVisitaNoDia(conn, retorno.cliente_id, retorno.responsavel_id, data, retorno.id);
    const ordem = await proximaOrdem(conn, retorno.responsavel_id, data);
    // Trazer para o roteiro é planejamento, não reagendamento pedido pelo cliente: o contador de
    // reagendamentos não muda; a mudança de data fica no histórico (evento abaixo).
    await conn.query('UPDATE retornos SET data = ?, ordem_roteiro = ? WHERE id = ?', [data, ordem, retorno.id]);
    await conn.query(
      `INSERT INTO retornos_eventos (retorno_id, usuario_id, acao, data_anterior, hora_anterior, data_nova, hora_nova, observacao)
       VALUES (?, ?, 'REAGENDADO', ?, ?, ?, ?, ?)`,
      [retorno.id, usuario.id, String(retorno.data).slice(0, 10), retorno.hora, data, retorno.hora, `Incluído no roteiro de ${dataBr(data)}.`],
    );
    return retorno.id;
  });
  return { visita: await obterVisita(usuario, id) };
}

// ─── Ordem das paradas ───────────────────────────────────────────────────────
// Recebe a lista completa de visitas do dia na nova ordem. Se o roteiro mudou entretanto
// (outra aba ou aparelho), recusa com 409 para a tela recarregar.

export async function ordenarRoteiro(usuario, body) {
  const data = texto(body.data);
  if (!dataValida(data)) throw badRequest('Data inválida. Use AAAA-MM-DD.');
  const ids = Array.isArray(body.ids) ? body.ids.map(idPositivo) : [];
  if (!ids.length || ids.some((v) => !v) || new Set(ids).size !== ids.length) throw badRequest('Informe a lista de visitas na nova ordem.');
  const hoje = hojeOperacao();
  await withTransaction(async (conn) => {
    const responsavel = await responsavelDoRoteiro(conn, usuario, body.responsavel_id);
    const escopo = filtroCarteiraClientes(usuario, 'c');
    const [atuais] = await conn.query(
      `SELECT r.id FROM retornos r JOIN clientes c ON c.id = r.cliente_id
        WHERE r.canal = ? AND r.responsavel_id = ? AND r.data = ? ${escopo.sql ? `AND ${escopo.sql}` : ''} FOR UPDATE`,
      [CANAL_VISITA, responsavel.id, data, ...escopo.params],
    );
    const atuaisIds = new Set(atuais.map((r) => r.id));
    if (atuaisIds.size !== ids.length || ids.some((v) => !atuaisIds.has(v))) {
      throw conflict('O roteiro deste dia mudou. Atualize a tela e ajuste a ordem novamente.');
    }
    for (const [i, id] of ids.entries()) {
      await conn.query('UPDATE retornos SET ordem_roteiro = ? WHERE id = ?', [(i + 1) * 10, id]);
    }
  });
  const responsavelId = (await responsavelDoRoteiro(getPool(), usuario, body.responsavel_id)).id;
  return { visitas: await visitasDoDia(getPool(), usuario, responsavelId, data, hoje) };
}

// ─── Ficha da visita ─────────────────────────────────────────────────────────

async function visitaVisivel(conn, usuario, visitaId) {
  const id = idPositivo(visitaId);
  if (!id) throw notFound('Visita não encontrada.');
  const [[row]] = await conn.query(`SELECT ${CAMPOS_VISITA} ${FROM_VISITA} WHERE r.id = ?`, [id]);
  if (!row || row.canal !== CANAL_VISITA || !noEscopo(usuario, row.cliente_vendedor_id)) throw notFound('Visita não encontrada.');
  return row;
}

export async function obterVisita(usuario, visitaId) {
  const conn = getPool();
  const hoje = hojeOperacao();
  const row = await visitaVisivel(conn, usuario, visitaId);
  const visita = formatarVisita(row, hoje);

  const [contatos] = await conn.query('SELECT id, nome, cargo, telefone FROM contatos WHERE cliente_id = ? ORDER BY nome', [row.cliente_id]);
  const [eventos] = await conn.query(
    `SELECT e.id, e.acao, e.data_anterior, e.hora_anterior, e.data_nova, e.hora_nova, e.observacao, e.criado_em, u.nome AS usuario_nome
       FROM retornos_eventos e JOIN usuarios u ON u.id = e.usuario_id WHERE e.retorno_id = ? ORDER BY e.id`,
    [row.id],
  );
  let proximoContato = null;
  if (row.interacao_conclusao_id) {
    const [[ret]] = await conn.query(
      `SELECT r.id, r.data, r.hora, r.canal, cc.descricao AS canal_descricao, r.descricao, r.status
         FROM retornos r JOIN canais_contato cc ON cc.codigo = r.canal WHERE r.interacao_origem_id = ? ORDER BY r.id LIMIT 1`,
      [row.interacao_conclusao_id],
    );
    if (ret) proximoContato = { ...ret, data: String(ret.data).slice(0, 10), hora: horaCurta(ret.hora) };
  }
  // Próxima parada pendente do mesmo roteiro (para seguir o dia com poucos toques).
  const doDia = await visitasDoDia(conn, usuario, row.responsavel_id, visita.data, hoje);
  const posicao = doDia.findIndex((v) => v.id === visita.id);
  const proxima = doDia.slice(posicao + 1).find((v) => v.status === 'PENDENTE')
    ?? doDia.find((v) => v.status === 'PENDENTE' && v.id !== visita.id) ?? null;

  return {
    ...visita,
    hoje,
    posicao: posicao >= 0 ? posicao + 1 : null,
    total_do_dia: doDia.length,
    proxima_visita: proxima ? { id: proxima.id, cliente_nome: proxima.cliente_fantasia || proxima.cliente_nome, hora: proxima.hora } : null,
    contatos,
    eventos: eventos.map((e) => ({
      ...e,
      data_anterior: e.data_anterior ? String(e.data_anterior).slice(0, 10) : null,
      data_nova: e.data_nova ? String(e.data_nova).slice(0, 10) : null,
      hora_anterior: horaCurta(e.hora_anterior),
      hora_nova: horaCurta(e.hora_nova),
    })),
    proximo_contato: proximoContato,
  };
}

// ─── Registrar o atendimento ─────────────────────────────────────────────────
// Grava a interação (canal VISITA), conclui a visita e agenda o próximo contato (opcional),
// tudo numa transação. A mesma chave_idempotencia devolve o que já foi gravado.

export async function registrarAtendimento(usuario, visitaId, body) {
  const conn = getPool();
  const row = await visitaVisivel(conn, usuario, visitaId);
  const chave = chaveIdempotencia(body);
  if (row.status !== 'PENDENTE') {
    const [[jaGravada]] = chave ? await conn.query('SELECT id FROM interacoes WHERE chave_idempotencia = ?', [chave]) : [[null]];
    if (!jaGravada) {
      throw conflict(row.status === 'CANCELADO'
        ? 'Esta visita foi cancelada. Para registrar um atendimento, crie uma nova visita.'
        : 'O atendimento desta visita já foi registrado. Atualize a tela.');
    }
  }
  const resultado = await registrarInteracao(usuario, row.cliente_id, {
    resultado: body.resultado,
    motivo_nao_venda_id: body.motivo_nao_venda_id,
    observacao: body.observacao,
    data_hora: body.data_hora,
    contato_id: body.contato_id,
    proxima_acao: body.proxima_acao,
    chave_idempotencia: chave,
    canal: CANAL_VISITA,
    concluir_retorno_id: row.id,
  });
  return { ...resultado, visita: await obterVisita(usuario, row.id) };
}
