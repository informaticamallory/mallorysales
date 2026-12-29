// Integração de pedidos com o SAP em JSON — layout "Portal de Vendas – Layout dos arquivos de pedidos e retorno" 1.0.
//
// PASTAS (SAP_DIR = a pasta /pedidos da VPS, montada no container; o código não cria pastas):
//   pendentes/            o CRM grava pedido_<representante>_<id_portal>.json (.tmp → .json); o PO lê e move
//   processados/          o PO move para cá o pedido lido (o CRM só consulta: "Recebido pelo SAP")
//   com_erro/             o PO move para cá o pedido que não conseguiu ler ou transmitir
//   retorno/              o PO grava status_<AAAAMMDDhhmmssSSS>_<id_portal>.json; o CRM importa em ordem de nome
//   retorno/processados/  o CRM move o status importado
//   retorno/com_erro/     o CRM move o status que não conseguiu importar (JSON inválido)
//
// id_portal = PVM + AAAAMMDD + sequencial diário de 6 dígitos, único no sistema (o SAP checa duplicidade só por ele).
// Fica em pedidos.referencia_sap e é o mesmo em todas as tentativas de envio do pedido.
// Cada evento do status fica em sap_eventos (sem duplicar) e o resumo em pedidos.situacao_sap.
import { createHash } from 'node:crypto';
import { access, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sapAreaVendas, sapDirConfigurado } from '../config.js';
import { getPool } from '../db/pool.js';
import { agoraOperacao, hojeOperacao } from '../utils/datas.js';
import { badRequest, conflict, HttpError, notFound } from '../utils/http.js';
import { exigirAdmin, pedidoDaCarteira } from './acesso.js';
import { avaliarPedidoGravado, obterPedido, registrarEvento } from './pedidoService.js';
import { ROTULO_STATUS } from './anexoService.js';
import { atualizarResumo } from './sapAcompanhamento.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const sapRoot = () => sapDirConfigurado() ?? join(__dirname, '..', '..', '..', 'sap-files');
const outboundDir = () => join(sapRoot(), 'pendentes');
const lidosDir = () => join(sapRoot(), 'processados');
const erroPoDir = () => join(sapRoot(), 'com_erro');
const inboundDir = () => join(sapRoot(), 'retorno');
const sha256 = (v) => createHash('sha256').update(v).digest('hex');

// ─── JSON do pedido ──────────────────────────────────────────────────────────

export const VERSAO_LAYOUT = '1.0';
const round2 = (n) => Math.round(Number(n) * 100) / 100;
// Data e hora ISO 8601 com o fuso da operação (Brasília, sem horário de verão: -03:00).
export const agoraIso = () => `${agoraOperacao().replace(' ', 'T')}-03:00`;
// Códigos sempre texto, sem zeros à esquerda quando forem só dígitos (o SAP faz a conversão).
const codigo = (v) => { const t = String(v ?? '').trim(); return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t; };
const dataIso = (v) => (v ? String(v).slice(0, 10) : null);

export async function novoIdPortal(conn) {
  const hoje = hojeOperacao();
  await conn.query(
    'INSERT INTO sap_sequencia_portal (data, ultimo) VALUES (?, LAST_INSERT_ID(1)) ON DUPLICATE KEY UPDATE ultimo = LAST_INSERT_ID(ultimo + 1)', [hoje]);
  const [[{ n }]] = await conn.query('SELECT LAST_INSERT_ID() AS n');
  if (Number(n) > 999999) throw conflict('Limite diário de 999.999 pedidos enviados ao SAP atingido.');
  return `PVM${hoje.replaceAll('-', '')}${String(n).padStart(6, '0')}`;
}

export const nomeArquivoPedido = (representante, idPortal) =>
  `pedido_${String(representante ?? '').replace(/[^A-Za-z0-9]/g, '-')}_${idPortal}.json`;

// Monta o objeto do pedido a partir dos cadastros. Devolve { objeto, conteudo, erros }.
export function montarJsonPedido({ pedido, cliente, representante, condicao, tipoOrdem, itens, idPortal }) {
  const erros = [];
  const limite = (valor, tamanho, nome) => { if (valor && String(valor).length > tamanho) erros.push(`${nome} "${valor}" tem ${String(valor).length} caracteres; o SAP aceita ${tamanho}.`); };
  const rep = codigo(representante?.codigo_representante_sap);
  const cli = codigo(cliente?.codigo_sap);
  if (!rep) erros.push('Representante sem código SAP.');
  limite(rep, 3, 'Código SAP do representante');
  if (!tipoOrdem) erros.push(`Tipo de pedido "${pedido.tipo_pedido ?? ''}" sem código SAP (Admin → Tipos de pedido).`);
  limite(tipoOrdem, 4, 'Código SAP do tipo de pedido');
  if (!cli) erros.push('Cliente sem código SAP.');
  limite(cli, 10, 'Código SAP do cliente');
  const numCliente = String(pedido.numero_interno ?? '').trim();
  if (!numCliente) erros.push('Informe o número do pedido.');
  limite(numCliente, 35, 'Número do pedido');
  // Data de entrega sugerida (obrigatória no SAP): a de entrega do pedido; sem ela, a de faturamento.
  const entrega = dataIso(pedido.data_entrega) ?? dataIso(pedido.data_faturamento);
  if (!entrega) erros.push('Informe a data de entrega.');
  const cond = codigo(condicao?.codigo_sap);
  if (!cond) erros.push(`Condição de pagamento "${pedido.condicao_pagamento ?? ''}" sem código SAP (Admin → Condições de pagamento).`);
  limite(cond, 4, 'Código SAP da condição de pagamento');
  const obsNf = String(pedido.observacao ?? pedido.observacoes ?? '').trim() || null;
  limite(obsNf, 1000, 'Observações para NF-e');
  const frete = String(pedido.tipo_frete ?? '').trim().toUpperCase();
  if (!itens.length) erros.push('Pedido sem itens.');
  if (itens.length > 999) erros.push('O SAP aceita no máximo 999 itens por pedido.');
  const area = sapAreaVendas();
  const objeto = {
    versao_layout: VERSAO_LAYOUT,
    id_portal: idPortal,
    representante: rep,
    data_hora_envio: agoraIso(),
    tipo_ordem: tipoOrdem ?? '',
    org_vendas: area.org_vendas,
    canal: area.canal,
    setor: area.setor,
    cliente: cli,
    recebedor: null,
    num_pedido_cliente: numCliente,
    data_pedido_cliente: dataIso(pedido.data_pedido_cliente),
    data_entrega_desejada: entrega,
    moeda: null,
    incoterms1: /^[A-Z]{3}$/.test(frete) ? frete : null,
    incoterms2: /^[A-Z]{3}$/.test(frete) ? String(pedido.local_frete ?? '').trim().slice(0, 28) || null : null,
    cond_pagamento: cond || null,
    // Observação interna vai como texto interno da ordem (ID 9001); a da NF-e vai em obs_nf (ID 9008).
    obs_interna: String(pedido.observacao_interna ?? '').trim().slice(0, 1000) || null,
    obs_nf: obsNf,
    obs_aprovacao: null,
    itens: itens.map((item, index) => {
      const nome = `item ${index + 1} (${item.descricao})`;
      const material = codigo(item.codigo);
      if (!material) erros.push(`Código SAP do produto não informado no ${nome}.`);
      limite(material, 18, `Código SAP do produto no ${nome}`);
      const quantidade = Number(item.quantidade);
      const preco = round2(item.preco_unitario);
      if (!(quantidade > 0)) erros.push(`Quantidade inválida no ${nome}.`);
      if (!(preco > 0)) erros.push(`Preço inválido no ${nome}.`);
      return {
        seq_item: String(index + 1).padStart(3, '0'),
        material,
        quantidade,
        unidade: null,
        // Preço do portal já com o desconto do CRM (condição ZBTA manual no SAP).
        preco_unitario: preco,
        por: null,
        unidade_preco: null,
        // Só quando difere da data do cabeçalho (layout 1.0: "data do item, quando diferente da do pedido").
        data_entrega: dataIso(item.data_entrega) && dataIso(item.data_entrega) !== entrega ? dataIso(item.data_entrega) : null,
        centro: null,
      };
    }),
  };
  return { objeto, conteudo: `${JSON.stringify(objeto, null, 2)}\n`, erros };
}

// ─── Envio ─────────────────────────────────────────────────────────────────

async function existe(caminho) {
  try { await access(caminho); return true; } catch { return false; }
}

async function ultimoEnvio(conn, pedidoId) {
  const [[e]] = await conn.query('SELECT * FROM pedido_envios WHERE pedido_id = ? ORDER BY tentativa DESC LIMIT 1', [pedidoId]);
  return e ?? null;
}

// Tentativa interrompida (servidor caiu entre gravar o arquivo e registrar o envio): se o arquivo
// está na pasta, foi entregue; se não está, o SAP pode já tê-lo consumido → INCERTO, para conferência.
async function reconciliarPreparando(conn, envio, usuarioId) {
  const entregue = await existe(join(outboundDir(), envio.arquivo));
  if (entregue) {
    await conn.query("UPDATE pedido_envios SET status = 'ENVIADO', mensagem = 'Arquivo encontrado na pasta após interrupção.' WHERE id = ?", [envio.id]);
    await conn.query("UPDATE pedidos SET status = 'TXT_GERADO', enviado_sap_em = COALESCE(enviado_sap_em, NOW()) WHERE id = ? AND status IN ('PENDENTE_TXT','ERRO_SAP')", [envio.pedido_id]);
    await registrarEvento(conn, envio.pedido_id, usuarioId, 'ENVIO_RECONCILIADO', { para: 'TXT_GERADO', detalhe: `Tentativa ${envio.tentativa}: arquivo ${envio.arquivo} estava na pasta.` });
    return 'ENVIADO';
  }
  await conn.query("UPDATE pedido_envios SET status = 'INCERTO', mensagem = 'Envio interrompido: não é possível saber se o SAP recebeu o arquivo.' WHERE id = ?", [envio.id]);
  await registrarEvento(conn, envio.pedido_id, usuarioId, 'ENVIO_INCERTO', { detalhe: `Tentativa ${envio.tentativa} (${envio.arquivo}) precisa de conferência.` });
  return 'INCERTO';
}

async function validarParaEnvio(conn, pedido) {
  const problemas = [];
  const [[cliente]] = await conn.query('SELECT * FROM clientes WHERE id = ?', [pedido.cliente_id]);
  const [[representante]] = await conn.query('SELECT id, nome, codigo_representante_sap, ativo FROM usuarios WHERE id = ?', [pedido.vendedor_id]);
  const [[condicao]] = await conn.query('SELECT descricao, codigo_sap FROM condicoes_pagamento WHERE descricao = ? LIMIT 1', [pedido.condicao_pagamento]);
  const [[tipo]] = await conn.query('SELECT codigo_sap FROM tipos_pedido WHERE descricao = ? LIMIT 1', [pedido.tipo_pedido]);
  const [itens] = await conn.query('SELECT * FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [pedido.id]);
  if (!cliente?.ativo) problemas.push('Cliente inativo.');
  if (!representante?.ativo) problemas.push('Representante do pedido inativo.');
  if (!condicao) problemas.push(`Condição de pagamento "${pedido.condicao_pagamento}" não está mais cadastrada.`);
  // O código do representante gravado no pedido vale (gerente com vários códigos escolhe um por pedido).
  if (representante && pedido.codigo_representante_sap) representante.codigo_representante_sap = pedido.codigo_representante_sap;
  return { cliente, representante, condicao, tipoOrdem: tipo?.codigo_sap || null, itens, problemas };
}

// Envia o pedido ao SAP (grava o TXT na pasta de saída). Só pedidos aptos: regras reavaliadas
// com os dados atuais e aprovação válida quando exigida.
export async function enviarPedido(usuario, pedidoId) {
  const pool = getPool();
  const pedidoBase = await pedidoDaCarteira(pool, usuario, pedidoId); // 404 fora da carteira
  const trava = await pool.getConnection();
  const [[{ ok }]] = await trava.query('SELECT GET_LOCK(?, 0) AS ok', [`crm_envio_${pedidoBase.id}`]);
  if (!ok) { trava.release(); throw conflict('O envio deste pedido já está em andamento.'); }
  try {
    return await enviarComTrava(usuario, pedidoBase.id);
  } finally {
    await trava.query('SELECT RELEASE_LOCK(?)', [`crm_envio_${pedidoBase.id}`]).catch(() => {});
    trava.release();
  }
}

async function enviarComTrava(usuario, pedidoId) {
  const pool = getPool();
  let envio;
  // 1) Valida e registra a tentativa (PREPARANDO) antes de tocar na pasta.
  let conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const pedido = await pedidoDaCarteira(conn, usuario, pedidoId, { paraAtualizar: true });
    const anterior = await ultimoEnvio(conn, pedido.id);
    if (anterior?.status === 'PREPARANDO') {
      const r = await reconciliarPreparando(conn, anterior, usuario.id);
      await conn.commit();
      throw conflict(r === 'ENVIADO'
        ? 'Uma tentativa anterior já havia gravado o arquivo; o pedido foi marcado como enviado. Não foi gerado outro arquivo.'
        : 'Uma tentativa anterior foi interrompida e não é possível saber se o SAP recebeu o pedido. O administrador precisa conferir antes de reenviar.',
      { codigo: r === 'ENVIADO' ? 'JA_ENVIADO' : 'ENVIO_INCERTO' });
    }
    if (anterior?.status === 'INCERTO') {
      throw conflict('Há um envio com resultado incerto. O administrador precisa conferir no SAP antes de reenviar.', { codigo: 'ENVIO_INCERTO' });
    }
    if (['TXT_GERADO', 'ENVIADO_SAP'].includes(pedido.status)) throw conflict('Carga já gerada para este pedido. Aguarde o retorno do SAP.');
    if (pedido.status === 'IMPORTADO') throw conflict('Este pedido já foi confirmado pelo SAP.');
    if (!['PENDENTE_TXT', 'ERRO_SAP'].includes(pedido.status)) {
      throw conflict(pedido.status === 'AGUARDANDO_APROVACAO' ? 'O pedido aguarda aprovação do Comercial.'
        : pedido.status === 'RASCUNHO' ? 'Confirme o pedido antes de enviar.'
          : `Não é possível enviar um pedido na situação "${ROTULO_STATUS[pedido.status] ?? pedido.status}".`);
    }

    // Regras com os dados de agora; aprovação precisa cobrir a versão e as regras atuais.
    const doc = await avaliarPedidoGravado(conn, pedido);
    if (doc.foraDaTabela.length) {
      throw badRequest(`Item sem preço ativo na tabela atual: ${doc.foraDaTabela.map((i) => i.descricao).join(', ')}. Edite o pedido.`,
        { problemas: doc.foraDaTabela.map((i) => `${i.descricao}: indisponível na tabela atual.`) });
    }
    if (doc.avaliacao.situacao === 'BLOQUEADO') {
      const b = doc.avaliacao.ocorrencias.filter((o) => o.efeito === 'BLOQUEIO');
      throw badRequest(`Envio bloqueado: ${b.map((o) => `${o.titulo} — ${o.mensagem}`).join(' | ')}`, { regras: doc.avaliacao.ocorrencias, codigo: 'BLOQUEADO' });
    }
    if (doc.avaliacao.situacao === 'REQUER_APROVACAO') {
      let cobertas = [];
      if (pedido.aprovacao_id && pedido.aprovacao_hash === doc.hash) {
        const [[a]] = await conn.query("SELECT regras FROM pedido_aprovacoes WHERE id = ? AND status = 'APROVADO'", [pedido.aprovacao_id]);
        cobertas = (typeof a?.regras === 'string' ? JSON.parse(a.regras) : a?.regras ?? []).map((o) => o.regra);
      }
      const faltam = doc.avaliacao.ocorrencias.filter((o) => o.efeito === 'APROVACAO' && !cobertas.includes(o.regra));
      if (faltam.length) {
        await conn.query('UPDATE pedidos SET regras_resultado = ? WHERE id = ?', [JSON.stringify(doc.avaliacao), pedido.id]);
        await conn.commit();
        throw conflict(`O pedido precisa de aprovação antes do envio: ${faltam.map((o) => `${o.titulo} — ${o.mensagem}`).join(' | ')}. Use "Solicitar aprovação" ou corrija o pedido.`,
          { regras: doc.avaliacao.ocorrencias, codigo: 'REQUER_APROVACAO' });
      }
    }

    const { cliente, representante, condicao, tipoOrdem, itens, problemas } = await validarParaEnvio(conn, pedido);
    // O id_portal é o mesmo em todas as tentativas (o SAP devolve DUPLICADO se a ordem já existir).
    // Referência antiga (formato CRM do layout TXT) é trocada por um id_portal novo.
    const jaTem = /^PVM\d{14}$/.test(pedido.referencia_sap ?? '');
    const referencia = jaTem ? pedido.referencia_sap : 'PVM_PROVISORIO';
    const { erros } = montarJsonPedido({ pedido, cliente, representante, condicao, tipoOrdem, itens, idPortal: referencia });
    problemas.push(...erros);
    if (problemas.length) {
      throw badRequest(`O pedido não pode ser enviado: ${problemas.join(' ')}`, { problemas, codigo: 'DADOS_INVALIDOS' });
    }
    const idPortal = jaTem ? referencia : await novoIdPortal(conn);
    const { conteudo } = montarJsonPedido({ pedido, cliente, representante, condicao, tipoOrdem, itens, idPortal });
    const tentativa = Number(anterior?.tentativa ?? 0) + 1;
    const arquivo = nomeArquivoPedido(representante?.codigo_representante_sap, idPortal);
    if (await existe(join(outboundDir(), arquivo))) {
      throw conflict('O arquivo anterior deste pedido ainda está na pasta, aguardando o SAP. Não foi gerado outro arquivo.', { codigo: 'JA_NA_PASTA' });
    }
    if (!jaTem) await conn.query('UPDATE pedidos SET referencia_sap = ? WHERE id = ?', [idPortal, pedido.id]);
    const [r] = await conn.query(
      `INSERT INTO pedido_envios (pedido_id, referencia, tentativa, versao, arquivo, conteudo, hash_sha256, status, usuario_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PREPARANDO', ?)`,
      [pedido.id, idPortal, tentativa, pedido.versao ?? 1, arquivo, conteudo, sha256(conteudo), usuario.id]);
    envio = { id: r.insertId, pedido_id: pedido.id, tentativa, arquivo, conteudo, status_anterior: pedido.status };
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }

  // 2) Grava o arquivo de forma atômica (temporário + renomear).
  try {
    // A pasta já existe na VPS (montada no container): o código não cria pastas.
    const temporario = join(outboundDir(), `${envio.arquivo.replace(/\.json$/, '')}.tmp`);
    await writeFile(temporario, envio.conteudo, 'utf8');
    await rename(temporario, join(outboundDir(), envio.arquivo));
  } catch (error) {
    // Arquivo não chegou à pasta: nada foi enviado. Registra a falha de comunicação.
    await pool.query("UPDATE pedido_envios SET status = 'FALHA', mensagem = ? WHERE id = ?",
      [`Falha ao gravar na pasta de envio (${error.code ?? 'erro'}).`, envio.id]);
    await registrarEvento(pool, envio.pedido_id, usuario.id, 'FALHA_ENVIO', { detalhe: `Tentativa ${envio.tentativa}: ${error.code ?? 'erro de gravação'}` });
    throw new HttpError(502, 'Falha de comunicação com o SAP: o arquivo não foi gravado e nada foi enviado. Tente novamente; se persistir, avise o administrador.', { codigo: 'FALHA_COMUNICACAO' });
  }

  // 3) Registra o envio. Se cair aqui, a tentativa fica PREPARANDO e é reconciliada na próxima.
  conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    await conn.query("UPDATE pedido_envios SET status = 'ENVIADO' WHERE id = ?", [envio.id]);
    await conn.query("UPDATE pedidos SET status = 'TXT_GERADO', enviado_sap_em = CURRENT_TIMESTAMP, erro_mensagem = NULL, erro_detalhe = NULL, situacao_sap = NULL, situacao_sap_em = NULL WHERE id = ?", [envio.pedido_id]);
    await conn.query(
      `INSERT INTO integracao_logs
        (pedido_id, usuario_id, direcao, tipo, arquivo_nome, caminho_arquivo, payload_txt, resultado, status_anterior, status_novo)
       VALUES (?, ?, 'ENVIO', 'PEDIDO_TXT', ?, ?, ?, 'SUCESSO', ?, 'TXT_GERADO')`,
      [envio.pedido_id, usuario.id, envio.arquivo, join(outboundDir(), envio.arquivo), envio.conteudo, envio.status_anterior]);
    await registrarEvento(conn, envio.pedido_id, usuario.id, 'ENVIADO', { de: envio.status_anterior, para: 'TXT_GERADO', detalhe: `Tentativa ${envio.tentativa}: ${envio.arquivo}` });
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
  return { ok: true, fileName: envio.arquivo, payload: envio.conteudo, pedido: await obterPedido(usuario, envio.pedido_id) };
}

// Mantido por compatibilidade com a Fase 0 (rota /gerar-carga).
export const gerarCarga = enviarPedido;

// Conferência manual de uma tentativa incerta (admin), depois de consultar o SAP.
export async function conferirEnvio(usuario, pedidoId, body) {
  exigirAdmin(usuario);
  const resultado = String(body?.resultado ?? '').toUpperCase();
  if (!['RECEBIDO', 'NAO_RECEBIDO'].includes(resultado)) throw badRequest('Informe RECEBIDO ou NAO_RECEBIDO.');
  const observacao = String(body?.observacao ?? '').trim().slice(0, 500);
  const conn = await getPool().getConnection();
  try {
    await conn.beginTransaction();
    const pedido = await pedidoDaCarteira(conn, usuario, pedidoId, { paraAtualizar: true });
    let envio = await ultimoEnvio(conn, pedido.id);
    if (envio?.status === 'PREPARANDO') {
      if ((await reconciliarPreparando(conn, envio, usuario.id)) === 'ENVIADO') { await conn.commit(); return { pedido: await obterPedido(usuario, pedido.id) }; }
      envio = await ultimoEnvio(conn, pedido.id);
    }
    if (envio?.status !== 'INCERTO') throw conflict('Não há envio com resultado incerto para conferir.');
    if (resultado === 'RECEBIDO') {
      await conn.query("UPDATE pedido_envios SET status = 'ENVIADO', mensagem = ? WHERE id = ?", [`Conferido: SAP recebeu. ${observacao}`.trim(), envio.id]);
      await conn.query("UPDATE pedidos SET status = 'TXT_GERADO', enviado_sap_em = COALESCE(enviado_sap_em, NOW()) WHERE id = ?", [pedido.id]);
    } else {
      await conn.query("UPDATE pedido_envios SET status = 'NAO_RECEBIDO', mensagem = ? WHERE id = ?", [`Conferido: SAP não recebeu. ${observacao}`.trim(), envio.id]);
    }
    await registrarEvento(conn, pedido.id, usuario.id, resultado === 'RECEBIDO' ? 'ENVIO_CONFERIDO_RECEBIDO' : 'ENVIO_CONFERIDO_NAO_RECEBIDO',
      { detalhe: `Tentativa ${envio.tentativa}. ${observacao}`.trim() });
    await conn.commit();
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally {
    conn.release();
  }
  return { pedido: await obterPedido(usuario, pedidoId) };
}

// ─── Retorno ───────────────────────────────────────────────────────────────

const MENSAGEM_REJEICAO = (msg) => msg || 'O SAP recusou o pedido sem informar o motivo.';

async function localizarPedido(conn, referencia) {
  const [porRef] = await conn.query('SELECT id FROM pedidos WHERE referencia_sap = ?', [referencia]);
  if (porRef.length) return { id: porRef[0].id };
  // Arquivos no formato antigo trazem o número do pedido (único só por cliente).
  const [porNumero] = await conn.query(
    "SELECT id FROM pedidos WHERE numero_interno = ? AND status IN ('TXT_GERADO','ENVIADO_SAP','ERRO_SAP','IMPORTADO')", [referencia]);
  if (porNumero.length === 1) return { id: porNumero[0].id };
  if (porNumero.length > 1) return { ambiguo: porNumero.length };
  return {};
}

// Aplica uma linha de retorno. Devolve { situacao, pedidoId, envioId, observacao }.
async function aplicarLinha(conn, dados, hashLinha, usuarioId, arquivo, { forcarRepetido = false } = {}) {
  const alvo = await localizarPedido(conn, dados.referencia);
  if (alvo.ambiguo) return { situacao: 'AMBIGUO', observacao: `${alvo.ambiguo} pedidos enviados com o número ${dados.referencia}. Retorno não aplicado.` };
  if (!alvo.id) return { situacao: 'SEM_PEDIDO', observacao: 'Nenhum pedido enviado com esta referência.' };

  const [[pedido]] = await conn.query('SELECT * FROM pedidos WHERE id = ? FOR UPDATE', [alvo.id]);
  const envio = await ultimoEnvio(conn, pedido.id);
  const envioId = envio?.id ?? null;
  // Mesmo retorno já aplicado a esta tentativa (ou a uma anterior, com o pedido já encerrado): sem efeito.
  const [[jaAplicado]] = await conn.query(
    "SELECT id, envio_id FROM sap_retornos WHERE hash_linha = ? AND pedido_id = ? AND situacao = 'APLICADO' ORDER BY id DESC LIMIT 1", [hashLinha, pedido.id]);
  const aguardando = ['TXT_GERADO', 'ENVIADO_SAP'].includes(pedido.status) || ['INCERTO', 'PREPARANDO', 'NAO_RECEBIDO'].includes(envio?.status);
  if (jaAplicado && (Number(jaAplicado.envio_id) === Number(envioId) || !aguardando)) {
    return { situacao: 'JA_APLICADO', pedidoId: pedido.id, envioId, observacao: 'Retorno já processado antes; nada foi alterado.' };
  }
  // Linha idêntica a uma já aplicada numa tentativa ANTERIOR, com uma tentativa nova aguardando retorno:
  // pode ser o arquivo velho lido de novo ou o SAP repetindo a mesma resposta. O layout não diz a tentativa,
  // então não aplica sozinho: fica visível para o administrador conferir no SAP.
  if (jaAplicado && !forcarRepetido) {
    return { situacao: 'CONFLITO', pedidoId: pedido.id, envioId,
      observacao: `${OBS_REPETIDO}; não aplicado à tentativa atual. Confira no SAP se é arquivo antigo ou nova resposta.` };
  }

  if (dados.resultado === 'OK') {
    if (pedido.status === 'IMPORTADO') {
      if ((pedido.numero_sap ?? null) === dados.numeroSap || !dados.numeroSap) return { situacao: 'JA_APLICADO', pedidoId: pedido.id, envioId, observacao: 'Pedido já confirmado.' };
      return { situacao: 'CONFLITO', pedidoId: pedido.id, envioId, observacao: `Pedido já confirmado com o número SAP ${pedido.numero_sap}; retorno traz ${dados.numeroSap}.` };
    }
    if (!aguardando && pedido.status !== 'ERRO_SAP') {
      return { situacao: 'CONFLITO', pedidoId: pedido.id, envioId, observacao: `Pedido em ${pedido.status} não está aguardando retorno do SAP.` };
    }
    await conn.query(
      "UPDATE pedidos SET status = 'IMPORTADO', numero_sap = ?, erro_mensagem = NULL, erro_detalhe = NULL, processado_sap_em = CURRENT_TIMESTAMP WHERE id = ?",
      [dados.numeroSap, pedido.id]);
    if (envioId) await conn.query("UPDATE pedido_envios SET status = 'CONFIRMADO' WHERE id = ?", [envioId]);
    await registrarEvento(conn, pedido.id, usuarioId, 'CONFIRMADO_SAP', { de: pedido.status, para: 'IMPORTADO', detalhe: dados.numeroSap ? `Número SAP ${dados.numeroSap}` : 'Sem número SAP no retorno' });
  } else {
    if (pedido.status === 'IMPORTADO') {
      return { situacao: 'CONFLITO', pedidoId: pedido.id, envioId, observacao: 'Pedido já confirmado pelo SAP; rejeição posterior não aplicada.' };
    }
    if (!aguardando && pedido.status !== 'ERRO_SAP') {
      return { situacao: 'CONFLITO', pedidoId: pedido.id, envioId, observacao: `Pedido em ${pedido.status} não está aguardando retorno do SAP.` };
    }
    await conn.query(
      "UPDATE pedidos SET status = 'ERRO_SAP', erro_mensagem = ?, erro_detalhe = ?, processado_sap_em = CURRENT_TIMESTAMP WHERE id = ?",
      [MENSAGEM_REJEICAO(dados.mensagem), `Arquivo ${arquivo}: ${dados.linhaOriginal}`.slice(0, 2000), pedido.id]);
    if (envioId) await conn.query("UPDATE pedido_envios SET status = 'REJEITADO', mensagem = ? WHERE id = ?", [MENSAGEM_REJEICAO(dados.mensagem).slice(0, 1000), envioId]);
    await registrarEvento(conn, pedido.id, usuarioId, 'REJEITADO_SAP', { de: pedido.status, para: 'ERRO_SAP', detalhe: MENSAGEM_REJEICAO(dados.mensagem) });
  }
  await conn.query(
    `INSERT INTO integracao_logs
      (pedido_id, usuario_id, direcao, tipo, arquivo_nome, caminho_arquivo, resposta_sap, numero_sap, resultado, status_anterior, status_novo)
     VALUES (?, ?, 'RETORNO', 'RETORNO_SAP', ?, ?, ?, ?, ?, ?, ?)`,
    [pedido.id, usuarioId, arquivo, join(inboundDir(), arquivo), dados.linhaOriginal, dados.numeroSap,
      dados.resultado === 'OK' ? 'SUCESSO' : 'ERRO', pedido.status, dados.resultado === 'OK' ? 'IMPORTADO' : 'ERRO_SAP']);
  return { situacao: 'APLICADO', pedidoId: pedido.id, envioId };
}

const EVENTOS = ['CRIACAO', 'LIBERACAO', 'REMESSA', 'REMESSA_ELIMINADA', 'SAIDA_MERCADORIA', 'SAIDA_MERCADORIA_ESTORNO',
  'FATURAMENTO', 'FATURAMENTO_ESTORNO', 'CANCELAMENTO'];
const textoOuNull = (v, max) => (v == null || v === '' ? null : String(v).slice(0, max));
const numeroOuNull = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
// Data e hora ISO com fuso (-03:00) → DATETIME local da operação.
const dataHora = (v) => (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}/.test(String(v ?? '')) ? String(v).slice(0, 19).replace('T', ' ') : null);
const textoMensagens = (msgs, tipos) => msgs.filter((m) => tipos.includes(m?.tipo)).map((m) => String(m.texto ?? '').trim()).filter(Boolean).join(' | ');

// Um elemento da lista "pedidos" do status. Campo ausente = null / false / lista vazia (o SAP omite o que não tem valor).
// O SAP hoje corta o nome do evento em 15 letras. Só os cortes sem ambiguidade são aceitos:
// "SAIDA_MERCADORI" fica de fora, porque saída e estorno da saída chegam iguais (o SAP precisa mandar o nome inteiro).
const EVENTOS_CORTADOS = { FATURAMENTO_EST: 'FATURAMENTO_ESTORNO', REMESSA_ELIMINA: 'REMESSA_ELIMINADA' };

// Itens do evento (layout revisado): "qtd_remessa" na remessa, na saída e no estorno da saída; "qtd_faturada" no
// faturamento e no seu estorno. Internamente vira "quantidade" (o nome da primeira versão, que continua aceito).
const itensDoEvento = (itens) => (Array.isArray(itens) ? itens.slice(0, 999) : []).map((i) => {
  if (!i || typeof i !== 'object' || i.quantidade != null) return i;
  const q = i.qtd_remessa ?? i.qtd_faturada;
  return q == null ? i : { ...i, quantidade: q };
});

function lerEvento(ev) {
  if (!ev || typeof ev !== 'object' || Array.isArray(ev)) return { invalido: 'Elemento da lista "pedidos" não é um objeto.' };
  const idPortal = String(ev.id_portal ?? '').trim();
  const eventoBruto = String(ev.evento ?? '').trim().toUpperCase();
  const evento = EVENTOS_CORTADOS[eventoBruto] ?? eventoBruto;
  const status = String(ev.status ?? '').trim().toUpperCase();
  if (!idPortal) return { invalido: 'Evento sem id_portal.' };
  if (idPortal.length > 35) return { referencia: idPortal.slice(0, 35), invalido: 'id_portal com mais de 35 caracteres.' };
  if (eventoBruto === 'SAIDA_MERCADORI') {
    return { referencia: idPortal, invalido: 'Evento "SAIDA_MERCADORI" veio cortado pelo SAP: não dá para saber se é saída de mercadoria ou estorno. O SAP precisa mandar o nome completo.' };
  }
  if (!EVENTOS.includes(evento)) return { referencia: idPortal, invalido: `Evento "${ev.evento ?? ''}" desconhecido.` };
  const okCriacao = ['CRIADO', 'ERRO', 'DUPLICADO'];
  if (evento === 'CRIACAO' ? !okCriacao.includes(status) : status !== 'OK') return { referencia: idPortal, invalido: `Status "${ev.status ?? ''}" inválido para o evento ${evento}.` };
  const ordem = textoOuNull(ev.ordem_sap, 10);
  if (evento === 'CRIACAO' && status !== 'ERRO' && !ordem) return { referencia: idPortal, invalido: 'Retorno de criação sem o número da ordem no SAP: não dá para confirmar. Confira no SAP.' };
  const mensagens = Array.isArray(ev.mensagens) ? ev.mensagens.slice(0, 200).map((m) => ({
    seq_item: textoOuNull(m?.seq_item, 3), tipo: textoOuNull(m?.tipo, 1), codigo: textoOuNull(m?.codigo, 25), texto: textoOuNull(m?.texto, 220),
  })) : [];
  return {
    referencia: idPortal, evento, status, ordem,
    dataHoraEvento: dataHora(ev.data_hora_evento),
    documento: textoOuNull(ev.documento, 10),
    dataDocumento: /^\d{4}-\d{2}-\d{2}$/.test(String(ev.data_documento ?? '')) ? ev.data_documento : null,
    bloqueioCredito: ev.bloqueio_credito === true,
    bloqueioRemessa: textoOuNull(ev.bloqueio_remessa, 2),
    bloqueioFaturamento: textoOuNull(ev.bloqueio_faturamento, 2),
    incompleto: ev.incompleto === true,
    valorLiquido: numeroOuNull(ev.valor_liquido),
    moeda: textoOuNull(ev.moeda, 5),
    nfNumero: textoOuNull(ev.nf_numero, 9), nfSerie: textoOuNull(ev.nf_serie, 3), nfChave: textoOuNull(ev.nf_chave, 44),
    valorNf: numeroOuNull(ev.valor_nf),
    itens: itensDoEvento(ev.itens),
    mensagens,
    // Para a criação, o mesmo formato do retorno antigo (OK/ERRO + número + mensagem).
    resultado: evento === 'CRIACAO' ? (status === 'ERRO' ? 'ERRO' : 'OK') : 'OK',
    numeroSap: ordem,
    mensagem: (status === 'ERRO' ? textoMensagens(mensagens, ['E']) : '') || textoMensagens(mensagens, ['E', 'W', 'I']) || null,
  };
}

async function gravarEvento(conn, pedidoId, d, hash, arquivo) {
  const [r] = await conn.query(
    `INSERT IGNORE INTO sap_eventos (pedido_id, id_portal, ordem_sap, evento, status, data_hora_evento, documento, data_documento,
       bloqueio_credito, bloqueio_remessa, bloqueio_faturamento, incompleto, valor_liquido, moeda, nf_numero, nf_serie, nf_chave,
       valor_nf, itens, mensagens, arquivo, hash_evento)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [pedidoId, d.referencia, d.ordem, d.evento, d.status, d.dataHoraEvento, d.documento, d.dataDocumento, d.bloqueioCredito ? 1 : 0,
      d.bloqueioRemessa, d.bloqueioFaturamento, d.incompleto ? 1 : 0, d.valorLiquido, d.moeda, d.nfNumero, d.nfSerie, d.nfChave,
      d.valorNf, JSON.stringify(d.itens), JSON.stringify(d.mensagens), arquivo.slice(0, 180), hash]);
  return r.affectedRows > 0;
}

// Aplica um evento do status. Devolve { situacao, pedidoId, envioId, observacao }.
async function aplicarEvento(conn, d, hash, usuarioId, arquivo) {
  const alvo = await localizarPedido(conn, d.referencia);
  if (alvo.ambiguo) return { situacao: 'AMBIGUO', observacao: `${alvo.ambiguo} pedidos enviados com o número ${d.referencia}. Retorno não aplicado.` };
  if (!alvo.id) return { situacao: 'SEM_PEDIDO', observacao: 'Nenhum pedido enviado com esta referência.' };
  const [[jaTem]] = await conn.query('SELECT id FROM sap_eventos WHERE hash_evento = ?', [hash]);
  if (jaTem) return { situacao: 'JA_APLICADO', pedidoId: alvo.id, observacao: 'Evento já recebido antes; nada foi alterado.' };

  if (d.evento === 'CRIACAO') {
    const r = await aplicarLinha(conn, d, hash, usuarioId, arquivo);
    if (['APLICADO', 'JA_APLICADO'].includes(r.situacao) && d.status !== 'ERRO') {
      await gravarEvento(conn, r.pedidoId, d, hash, arquivo);
      await atualizarResumo(conn, r.pedidoId);
    } else if (r.situacao === 'APLICADO') {
      await gravarEvento(conn, r.pedidoId, d, hash, arquivo);
    }
    if (r.situacao === 'APLICADO' && d.valorLiquido != null) await conn.query('UPDATE pedidos SET valor_liquido_sap = ? WHERE id = ?', [d.valorLiquido, r.pedidoId]);
    return r;
  }

  // Eventos posteriores (liberação, remessas, saídas, faturas, estornos, cancelamento): só depois da criação.
  const [[pedido]] = await conn.query('SELECT id, status FROM pedidos WHERE id = ? FOR UPDATE', [alvo.id]);
  if (!['IMPORTADO', 'CANCELADO'].includes(pedido.status)) {
    return { situacao: 'CONFLITO', pedidoId: pedido.id, observacao: `Evento ${d.evento} recebido com o pedido em ${pedido.status}, antes da confirmação da criação no SAP.` };
  }
  await gravarEvento(conn, pedido.id, d, hash, arquivo);
  if (d.evento === 'CANCELAMENTO' && pedido.status !== 'CANCELADO') {
    await conn.query("UPDATE pedidos SET status = 'CANCELADO' WHERE id = ?", [pedido.id]);
    await registrarEvento(conn, pedido.id, usuarioId, 'CANCELADO_SAP', { de: pedido.status, para: 'CANCELADO', detalhe: d.mensagem ?? 'Ordem cancelada no SAP.' });
  }
  await atualizarResumo(conn, pedido.id);
  return { situacao: 'APLICADO', pedidoId: pedido.id };
}

async function registrarLinha(conn, { nome, linha, conteudo, hashArquivo, hashLinha, d, r, usuarioId }) {
  const [ins] = await conn.query(
    `INSERT INTO sap_retornos (arquivo, linha, conteudo, hash_arquivo, hash_linha, referencia, resultado, numero_sap, mensagem,
                               pedido_id, envio_id, situacao, observacao, usuario_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [nome, linha, conteudo.slice(0, 2000), hashArquivo, hashLinha, d.referencia?.slice(0, 40) ?? null, d.resultado ?? null,
      d.numeroSap ?? null, d.mensagem?.slice(0, 1000) ?? null, r.pedidoId ?? null, r.envioId ?? null, r.situacao,
      r.observacao?.slice(0, 1000) ?? null, usuarioId]);
  return ins.insertId;
}

async function processarArquivo(caminho, nome, usuarioId) {
  const pool = getPool();
  const bruto = await readFile(caminho);
  const hashArquivo = sha256(bruto);
  let json;
  try { json = JSON.parse(bruto.toString('utf8').replace(/^\uFEFF/, '')); } catch { json = null; }
  if (!json || !Array.isArray(json.pedidos)) {
    const r = { situacao: 'INVALIDO', observacao: json ? 'Arquivo sem a lista "pedidos".' : 'Arquivo não é um JSON válido.' };
    const id = await registrarLinha(pool, { nome, linha: 1, conteudo: bruto.toString('utf8'), hashArquivo, hashLinha: sha256(`${hashArquivo}|arquivo`), d: {}, r, usuarioId });
    return { hashArquivo, invalido: true, resultados: [{ linha: 1, id, ...r }] };
  }
  const resultados = [];
  for (let i = 0; i < json.pedidos.length; i += 1) {
    const ev = json.pedidos[i];
    const d = lerEvento(ev);
    const conteudo = JSON.stringify(ev ?? null);
    d.linhaOriginal = conteudo.slice(0, 2000);
    // Mesmo evento = mesmo id_portal, evento, status, documento, ordem e momento: não duplica.
    const hashLinha = sha256([d.referencia, d.evento, d.status, d.documento, d.ordem, d.dataHoraEvento].map((x) => x ?? '').join('|'));
    const conn = await pool.getConnection();
    let r;
    try {
      await conn.beginTransaction();
      r = d.invalido ? { situacao: 'INVALIDO', observacao: d.invalido } : await aplicarEvento(conn, d, hashLinha, usuarioId, nome);
      r.id = await registrarLinha(conn, { nome, linha: i + 1, conteudo, hashArquivo, hashLinha, d, r, usuarioId });
      await conn.commit();
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally {
      conn.release();
    }
    resultados.push({ linha: i + 1, ...r });
  }
  return { hashArquivo, resultados };
}

// Move o status lido para retorno/processados (ou retorno/com_erro, se não pôde ser importado).
async function arquivar(caminho, nome, ids, destino = 'processados') {
  const guardado = `${String(Date.now())}_${nome}`;
  await rename(caminho, join(inboundDir(), destino, guardado));
  if (ids.length) await getPool().query('UPDATE sap_retornos SET arquivo_guardado = ? WHERE id IN (?)', [`${destino}/${guardado}`, ids]);
}

const NOME_RETORNO = /^[A-Za-z0-9_.-]{1,150}\.json$/i;
const PASTAS_RETORNO = ['', 'processados', 'com_erro'];

async function exigirPastas(pastas) {
  for (const p of pastas) {
    if (!(await existe(p))) throw new HttpError(503, `Pasta da integração com o SAP não encontrada: ${p}. Confira o SAP_DIR e a montagem da pasta.`, { codigo: 'PASTA_AUSENTE' });
  }
}

// Pedidos enviados: o arquivo saiu de "pendentes" → o PO pegou ("Recebido pelo SAP");
// foi para "com_erro" → o PO não conseguiu ler ou transmitir: o pedido volta para correção e reenvio.
async function verificarPastaEnvio(usuarioId) {
  const pool = getPool();
  const [envios] = await pool.query(
    `SELECT e.id, e.pedido_id, e.arquivo, e.tentativa FROM pedido_envios e JOIN pedidos p ON p.id = e.pedido_id
      WHERE e.status = 'ENVIADO' AND p.status = 'TXT_GERADO' AND p.situacao_sap IS NULL
        AND e.tentativa = (SELECT MAX(x.tentativa) FROM pedido_envios x WHERE x.pedido_id = e.pedido_id)`);
  for (const e of envios) {
    if (await existe(join(outboundDir(), e.arquivo))) continue;
    if (await existe(join(erroPoDir(), e.arquivo))) {
      const msg = 'O SAP não conseguiu ler o arquivo do pedido. Confira os dados e envie de novo; se repetir, avise o administrador.';
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query("UPDATE pedido_envios SET status = 'REJEITADO', mensagem = ? WHERE id = ?", [msg, e.id]);
        await conn.query("UPDATE pedidos SET status = 'ERRO_SAP', erro_mensagem = ?, erro_detalhe = ?, processado_sap_em = CURRENT_TIMESTAMP WHERE id = ? AND status = 'TXT_GERADO'",
          [msg, `Arquivo ${e.arquivo} foi para a pasta com_erro.`, e.pedido_id]);
        await registrarEvento(conn, e.pedido_id, usuarioId, 'REJEITADO_SAP', { de: 'TXT_GERADO', para: 'ERRO_SAP', detalhe: `Tentativa ${e.tentativa}: arquivo em com_erro.` });
        await conn.commit();
      } catch (error) {
        await conn.rollback().catch(() => {});
        throw error;
      } finally {
        conn.release();
      }
    } else {
      await pool.query("UPDATE pedidos SET situacao_sap = 'RECEBIDO', situacao_sap_em = NOW() WHERE id = ? AND status = 'TXT_GERADO' AND situacao_sap IS NULL", [e.pedido_id]);
    }
  }
}

// Processa todos os arquivos da pasta de retorno (ou um só). Uma execução por vez.
export async function processarRetornos({ usuarioId = null, somente = null } = {}) {
  const pool = getPool();
  const trava = await pool.getConnection();
  const [[{ ok }]] = await trava.query("SELECT GET_LOCK('crm_sap_retornos', 0) AS ok");
  if (!ok) { trava.release(); throw conflict('Outro processamento de retornos está em andamento.'); }
  try {
    await exigirPastas(PASTAS_RETORNO.map((p) => join(inboundDir(), p)));
    if (!somente) await verificarPastaEnvio(usuarioId);
    const nomes = somente ? [somente]
      : (await readdir(inboundDir(), { withFileTypes: true })).filter((d) => d.isFile() && NOME_RETORNO.test(d.name)).map((d) => d.name).sort();
    const arquivos = [];
    for (const nome of nomes) {
      const caminho = join(inboundDir(), nome);
      if (!(await existe(caminho))) throw notFound(`Arquivo ${nome} não encontrado na pasta de retorno.`);
      const r = await processarArquivo(caminho, nome, usuarioId);
      await arquivar(caminho, nome, r.resultados.map((x) => x.id), r.invalido ? 'com_erro' : 'processados')
        .catch((error) => console.error(`[${new Date().toISOString()}] não foi possível mover o retorno ${nome}: ${error?.code ?? error?.message}`));
      arquivos.push({ arquivo: nome, linhas: r.resultados });
    }
    return { arquivos };
  } finally {
    await trava.query("SELECT RELEASE_LOCK('crm_sap_retornos')").catch(() => {});
    trava.release();
  }
}

// Rota antiga (Fase 0): importa um arquivo específico. Responde com o pedido da primeira linha.
export async function importarRetorno(usuario, fileNameEntrada) {
  exigirAdmin(usuario);
  const fileName = String(fileNameEntrada ?? '').trim();
  if (!NOME_RETORNO.test(fileName) || basename(fileName) !== fileName) throw badRequest('Nome de arquivo de retorno inválido.');
  const { arquivos } = await processarRetornos({ usuarioId: usuario.id, somente: fileName });
  const linha = arquivos[0]?.linhas[0];
  if (!linha) throw badRequest('Arquivo de retorno vazio.');
  if (['SEM_PEDIDO'].includes(linha.situacao)) throw notFound('Pedido do retorno não encontrado.');
  if (['AMBIGUO', 'CONFLITO', 'INVALIDO'].includes(linha.situacao)) throw conflict(`Retorno não aplicado: ${linha.observacao}`);
  return { ok: true, situacao: linha.situacao, pedido: await obterPedido(usuario, linha.pedidoId) };
}

// Painel de integração (admin): retornos lidos, pendências de conferência e envios com problema.
export async function painelIntegracao(usuario, searchParams) {
  exigirAdmin(usuario);
  const pool = getPool();
  const soPendencias = searchParams?.get('pendencias') === '1';
  const [retornos] = await pool.query(
    `SELECT r.id, r.arquivo, r.arquivo_guardado, r.linha, r.conteudo, r.referencia, r.resultado, r.numero_sap, r.mensagem, r.situacao,
            r.observacao, r.pedido_id, p.numero_interno, r.processado_em, r.conferido_em, uc.nome AS conferido_por_nome,
            COALESCE(u.nome, 'Automático') AS processado_por
       FROM sap_retornos r LEFT JOIN pedidos p ON p.id = r.pedido_id LEFT JOIN usuarios u ON u.id = r.usuario_id
       LEFT JOIN usuarios uc ON uc.id = r.conferido_por
      ${soPendencias ? "WHERE r.situacao IN ('SEM_PEDIDO','AMBIGUO','INVALIDO','CONFLITO') AND r.conferido_em IS NULL" : ''}
      ORDER BY r.id DESC LIMIT 300`);
  const [envios] = await pool.query(
    `SELECT e.id, e.pedido_id, e.referencia, e.tentativa, e.arquivo, e.status, e.mensagem, e.criado_em, e.atualizado_em,
            p.numero_interno, p.status AS pedido_status, c.razao_social AS cliente_nome
       FROM pedido_envios e
       JOIN pedidos p ON p.id = e.pedido_id JOIN clientes c ON c.id = p.cliente_id
      WHERE e.tentativa = (SELECT MAX(x.tentativa) FROM pedido_envios x WHERE x.pedido_id = e.pedido_id)
        AND (e.status IN ('PREPARANDO','INCERTO','FALHA') OR (e.status = 'ENVIADO' AND p.status = 'TXT_GERADO'))
      ORDER BY e.atualizado_em DESC LIMIT 300`);
  const arquivosEm = async (pasta) => {
    try { return (await readdir(pasta, { withFileTypes: true })).filter((d) => d.isFile() && NOME_RETORNO.test(d.name)).map((d) => d.name); } catch { return null; }
  };
  const pendentesPasta = (await arquivosEm(inboundDir())) ?? [];
  const pastas = {
    aguardando_sap: await arquivosEm(outboundDir()),
    erro_po: await arquivosEm(erroPoDir()),
    retorno_a_importar: pendentesPasta,
    retorno_com_erro: await arquivosEm(join(inboundDir(), 'com_erro')),
  };
  const [[cont]] = await pool.query(
    "SELECT COUNT(*) AS n FROM sap_retornos WHERE situacao IN ('SEM_PEDIDO','AMBIGUO','INVALIDO','CONFLITO') AND conferido_em IS NULL");
  return {
    retornos,
    envios,
    pendentes_pasta: pendentesPasta,
    pendencias_retorno: Number(cont.n),
    pastas: { saida: outboundDir(), retorno: inboundDir(), lidos: lidosDir(), com_erro: erroPoDir() },
    situacao_pastas: Object.fromEntries(Object.entries(pastas).map(([k, v]) => [k, v == null ? null : v.length])),
    arquivos_com_erro: [...(pastas.erro_po ?? []).map((n) => ({ pasta: 'com_erro', arquivo: n })), ...(pastas.retorno_com_erro ?? []).map((n) => ({ pasta: 'retorno/com_erro', arquivo: n }))].slice(0, 100),
    area_vendas: sapAreaVendas(),
    layout: VERSAO_LAYOUT,
    automatico: intervaloRetornoSeg() > 0 ? `a cada ${intervaloRetornoSeg()} s` : 'desligado',
  };
}

const OBS_REPETIDO = 'Retorno idêntico a um já aplicado numa tentativa anterior';

export async function conferirRetorno(usuario, id, body) {
  exigirAdmin(usuario);
  const obs = String(body?.observacao ?? '').trim().slice(0, 500);
  // Retorno repetido de tentativa anterior: o admin conferiu no SAP que é uma resposta NOVA e manda aplicar.
  if (body?.aplicar === true) {
    const conn = await getPool().getConnection();
    try {
      await conn.beginTransaction();
      const [[ret]] = await conn.query('SELECT * FROM sap_retornos WHERE id = ? FOR UPDATE', [id]);
      if (!ret || ret.conferido_em || ret.situacao !== 'CONFLITO' || !String(ret.observacao ?? '').startsWith(OBS_REPETIDO)) {
        throw conflict('Só um retorno repetido de tentativa anterior, ainda não conferido, pode ser aplicado manualmente.');
      }
      const dados = { referencia: ret.referencia, resultado: ret.resultado, numeroSap: ret.numero_sap, mensagem: ret.mensagem, linhaOriginal: ret.conteudo };
      const r = await aplicarLinha(conn, dados, ret.hash_linha, usuario.id, ret.arquivo, { forcarRepetido: true });
      if (r.situacao !== 'APLICADO') throw conflict(r.observacao ?? 'Retorno não pôde ser aplicado.');
      await conn.query(
        "UPDATE sap_retornos SET situacao = 'APLICADO', envio_id = ?, conferido_por = ?, conferido_em = NOW(), observacao = CONCAT(observacao, ' | Aplicado pelo administrador após conferência', IF(? = '', '', CONCAT(': ', ?))) WHERE id = ?",
        [r.envioId, usuario.id, obs, obs, id]);
      await conn.commit();
      return { ok: true, aplicado: true };
    } catch (error) {
      await conn.rollback().catch(() => {});
      throw error;
    } finally {
      conn.release();
    }
  }
  const [r] = await getPool().query(
    "UPDATE sap_retornos SET conferido_por = ?, conferido_em = NOW(), observacao = CONCAT(COALESCE(observacao, ''), IF(? = '', '', CONCAT(' | Conferência: ', ?))) WHERE id = ? AND conferido_em IS NULL",
    [usuario.id, obs, obs, id]);
  if (!r.affectedRows) throw notFound('Retorno não encontrado ou já conferido.');
  return { ok: true };
}

// ─── Leitura automática ─────────────────────────────────────────────────────

export const intervaloRetornoSeg = () => {
  const v = Number(process.env.SAP_RETORNO_INTERVALO_SEG ?? 60);
  return Number.isFinite(v) && v >= 0 ? v : 60;
};

// Liga a leitura periódica da pasta de retorno (chamado por server.js). Erros são registrados
// no console sem dados sensíveis; a próxima execução tenta de novo.
export function iniciarLeituraAutomatica() {
  const seg = intervaloRetornoSeg();
  if (!seg) return null;
  const tick = async () => {
    try {
      const { arquivos } = await processarRetornos({ usuarioId: null });
      if (arquivos.length) {
        const resumo = arquivos.flatMap((a) => a.linhas).reduce((m, l) => ({ ...m, [l.situacao]: (m[l.situacao] ?? 0) + 1 }), {});
        console.log(`[${new Date().toISOString()}] retornos SAP: ${arquivos.length} arquivo(s) ${JSON.stringify(resumo)}`);
      }
    } catch (error) {
      if (error?.statusCode !== 409) console.error(`[${new Date().toISOString()}] leitura de retornos SAP falhou: ${error?.code ?? error?.message ?? error}`);
    }
  };
  const timer = setInterval(tick, seg * 1000);
  timer.unref();
  setTimeout(tick, 2000).unref();
  return timer;
}

