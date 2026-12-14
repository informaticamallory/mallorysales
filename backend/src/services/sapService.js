// Integração de pedidos com o SAP (Fases 0 e 2).
//
// ENVIO — LAYOUT PROVISÓRIO (o projeto não tem layout homologado; confirmar com a equipe do SAP):
//   arquivo  <SAP_DIR>/outbound/PED_<referencia>[_T<tentativa>].txt, ASCII sem acentos, linhas terminadas em \n
//   H|numero(12)|cliente SAP(20)|representante SAP(30)|condição SAP(30)|data AAAA-MM-DD(10)|total(12)|referência(15)
//   I|seq(3)|produto SAP(20)|quantidade(10)|preço unit.(12)|total(12)
//   Valores em centavos com zeros à esquerda. Nenhum campo é truncado: excedeu o tamanho, o envio é recusado.
//   A referência (CRM + id do pedido com 9 dígitos) é estável e é a chave para localizar o retorno.
//
// RETORNO — <SAP_DIR>/inbound/*.txt, uma ou mais linhas:  REFERENCIA|OK|NUMERO_SAP|mensagem
//                                                         REFERENCIA|ERRO||mensagem
//   REFERENCIA pode ser a referência do CRM ou, para arquivos antigos, o número do pedido.
//   Cada linha fica registrada em sap_retornos; o arquivo vai para inbound/processados.
//   Ler de novo o mesmo retorno não repete efeito (hash da linha + tentativa de envio).
import { createHash } from 'node:crypto';
import { access, mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sapDirConfigurado } from '../config.js';
import { getPool } from '../db/pool.js';
import { badRequest, conflict, HttpError, notFound } from '../utils/http.js';
import { exigirAdmin, pedidoDaCarteira } from './acesso.js';
import { avaliarPedidoGravado, obterPedido, registrarEvento } from './pedidoService.js';
import { ROTULO_STATUS } from './anexoService.js';

const __dirname = dirname(fileURLToPath(import.meta.url));
export const sapRoot = () => sapDirConfigurado() ?? join(__dirname, '..', '..', '..', 'sap-files');
const outboundDir = () => join(sapRoot(), 'outbound');
const inboundDir = () => join(sapRoot(), 'inbound');
const sha256 = (v) => createHash('sha256').update(v).digest('hex');

// ─── TXT ───────────────────────────────────────────────────────────────────

export const semAcento = (v) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\x20-\x7E]/g, '?');

function campo(valor, tamanho, nome, erros, { obrigatorio = true } = {}) {
  const v = semAcento(valor).trim();
  if (!v && obrigatorio) erros.push(`${nome} não informado.`);
  if (v.includes('|')) erros.push(`${nome} contém o caractere "|", que não é permitido no arquivo.`);
  if (v.length > tamanho) erros.push(`${nome} "${v}" tem ${v.length} caracteres; o layout aceita ${tamanho}.`);
  return v.padEnd(tamanho, ' ');
}

function numeroFixo(valor, tamanho, nome, erros, { centavos = false } = {}) {
  const n = centavos ? Math.round(Number(valor ?? 0) * 100) : Number(valor ?? 0);
  if (!Number.isInteger(n) || n < 0) { erros.push(`${nome} inválido.`); return ''.padStart(tamanho, '0'); }
  const s = String(n);
  if (s.length > tamanho) erros.push(`${nome} excede ${tamanho} dígitos.`);
  return s.padStart(tamanho, '0');
}

export const referenciaDoPedido = (id) => `CRM${String(id).padStart(9, '0')}`;

// Monta o TXT a partir dos cadastros vinculados ao pedido. Devolve { conteudo, erros }.
export function montarTxtPedido({ pedido, cliente, representante, condicao, itens, referencia }) {
  const erros = [];
  const h = [
    'H',
    campo(pedido.numero_interno, 12, 'Número do pedido', erros),
    campo(cliente?.codigo_sap, 20, 'Código SAP do cliente', erros),
    campo(representante?.codigo_representante_sap, 30, 'Código SAP do representante', erros),
    campo(condicao?.codigo_sap, 30, `Código SAP da condição de pagamento "${pedido.condicao_pagamento ?? ''}"`, erros),
    campo(pedido.data_faturamento ?? pedido.data_entrega ?? '', 10, 'Data', erros, { obrigatorio: false }),
    numeroFixo(pedido.valor_total ?? pedido.total, 12, 'Total do pedido', erros, { centavos: true }),
    campo(referencia, 15, 'Referência', erros),
  ].join('|');
  if (!itens.length) erros.push('Pedido sem itens.');
  const linhas = [h];
  itens.forEach((item, index) => {
    const nome = `item ${index + 1} (${item.descricao})`;
    linhas.push([
      'I',
      String(index + 1).padStart(3, '0'),
      campo(item.codigo, 20, `Código SAP do produto no ${nome}`, erros),
      numeroFixo(item.quantidade, 10, `Quantidade no ${nome}`, erros),
      numeroFixo(item.preco_unitario, 12, `Preço no ${nome}`, erros, { centavos: true }),
      numeroFixo(item.valor_total, 12, `Total no ${nome}`, erros, { centavos: true }),
    ].join('|'));
  });
  if (index999(itens)) erros.push('O layout aceita no máximo 999 itens.');
  return { conteudo: `${linhas.join('\n')}\n`, erros };
}
const index999 = (itens) => itens.length > 999;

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
  const [itens] = await conn.query('SELECT * FROM pedido_itens WHERE pedido_id = ? ORDER BY id', [pedido.id]);
  if (!cliente?.ativo) problemas.push('Cliente inativo.');
  if (!representante?.ativo) problemas.push('Representante do pedido inativo.');
  if (!condicao) problemas.push(`Condição de pagamento "${pedido.condicao_pagamento}" não está mais cadastrada.`);
  return { cliente, representante, condicao, itens, problemas };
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

    const { cliente, representante, condicao, itens, problemas } = await validarParaEnvio(conn, pedido);
    const referencia = pedido.referencia_sap || referenciaDoPedido(pedido.id);
    const { conteudo, erros } = montarTxtPedido({ pedido, cliente, representante, condicao, itens, referencia });
    problemas.push(...erros);
    if (problemas.length) {
      throw badRequest(`O pedido não pode ser enviado: ${problemas.join(' ')}`, { problemas, codigo: 'DADOS_INVALIDOS' });
    }
    const tentativa = Number(anterior?.tentativa ?? 0) + 1;
    const arquivo = `PED_${referencia}${tentativa > 1 ? `_T${tentativa}` : ''}.txt`;
    if (!pedido.referencia_sap) await conn.query('UPDATE pedidos SET referencia_sap = ? WHERE id = ?', [referencia, pedido.id]);
    const [r] = await conn.query(
      `INSERT INTO pedido_envios (pedido_id, referencia, tentativa, versao, arquivo, conteudo, hash_sha256, status, usuario_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'PREPARANDO', ?)`,
      [pedido.id, referencia, tentativa, pedido.versao ?? 1, arquivo, conteudo, sha256(conteudo), usuario.id]);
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
    await mkdir(outboundDir(), { recursive: true });
    const temporario = join(outboundDir(), `.${envio.arquivo}.tmp`);
    await writeFile(temporario, envio.conteudo, 'ascii');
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
    await conn.query("UPDATE pedidos SET status = 'TXT_GERADO', enviado_sap_em = CURRENT_TIMESTAMP, erro_mensagem = NULL, erro_detalhe = NULL WHERE id = ?", [envio.pedido_id]);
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

function lerLinha(texto) {
  const partes = texto.split('|');
  const referencia = (partes[0] ?? '').trim();
  const resultado = (partes[1] ?? '').trim().toUpperCase();
  const numeroSap = (partes[2] ?? '').trim();
  const mensagem = partes.slice(3).join('|').trim();
  if (partes.length < 2) return { invalido: 'Formato inválido: esperado REFERENCIA|OK ou ERRO|NUMERO_SAP|mensagem.' };
  if (!referencia) return { invalido: 'Linha sem referência do pedido.' };
  if (!['OK', 'ERRO'].includes(resultado)) return { referencia, invalido: `Resultado "${partes[1] ?? ''}" desconhecido (esperado OK ou ERRO).` };
  if (referencia.length > 40 || numeroSap.length > 40) return { referencia: referencia.slice(0, 40), invalido: 'Referência ou número SAP longo demais.' };
  // Só confirma quando o SAP diz que criou o pedido E informa o número dele.
  if (resultado === 'OK' && !numeroSap) return { referencia, invalido: 'Retorno OK sem o número do pedido no SAP: não dá para confirmar. Confira no SAP.' };
  return { referencia, resultado, numeroSap: numeroSap || null, mensagem: mensagem || null };
}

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

async function processarArquivo(caminho, nome, usuarioId) {
  const pool = getPool();
  const bruto = await readFile(caminho);
  const hashArquivo = sha256(bruto);
  const linhas = bruto.toString('utf8').replace(/^﻿/, '').split(/\r?\n/);
  const resultados = [];
  for (let i = 0; i < linhas.length; i += 1) {
    const texto = linhas[i].trim();
    if (!texto) continue;
    const dados = lerLinha(texto);
    dados.linhaOriginal = texto.slice(0, 2000);
    const hashLinha = sha256(`${dados.referencia ?? ''}|${dados.resultado ?? ''}|${dados.numeroSap ?? ''}|${dados.mensagem ?? ''}`);
    const conn = await pool.getConnection();
    let r;
    try {
      await conn.beginTransaction();
      r = dados.invalido ? { situacao: 'INVALIDO', observacao: dados.invalido } : await aplicarLinha(conn, dados, hashLinha, usuarioId, nome);
      const [ins] = await conn.query(
        `INSERT INTO sap_retornos (arquivo, linha, conteudo, hash_arquivo, hash_linha, referencia, resultado, numero_sap, mensagem,
                                   pedido_id, envio_id, situacao, observacao, usuario_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [nome, i + 1, dados.linhaOriginal, hashArquivo, hashLinha, dados.referencia?.slice(0, 40) ?? null, dados.resultado ?? null,
          dados.numeroSap ?? null, dados.mensagem?.slice(0, 1000) ?? null, r.pedidoId ?? null, r.envioId ?? null, r.situacao,
          r.observacao ?? null, usuarioId]);
      r.id = ins.insertId;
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

async function arquivar(caminho, nome, ids) {
  const destinoDir = join(inboundDir(), 'processados');
  await mkdir(destinoDir, { recursive: true });
  const guardado = `${String(Date.now())}_${nome}`;
  await rename(caminho, join(destinoDir, guardado));
  if (ids.length) await getPool().query('UPDATE sap_retornos SET arquivo_guardado = ? WHERE id IN (?)', [`processados/${guardado}`, ids]);
}

const NOME_RETORNO = /^[A-Za-z0-9_.-]{1,150}\.txt$/i;

// Processa todos os arquivos da pasta de retorno (ou um só). Uma execução por vez.
export async function processarRetornos({ usuarioId = null, somente = null } = {}) {
  const pool = getPool();
  const trava = await pool.getConnection();
  const [[{ ok }]] = await trava.query("SELECT GET_LOCK('crm_sap_retornos', 0) AS ok");
  if (!ok) { trava.release(); throw conflict('Outro processamento de retornos está em andamento.'); }
  try {
    await mkdir(inboundDir(), { recursive: true });
    const nomes = somente ? [somente]
      : (await readdir(inboundDir(), { withFileTypes: true })).filter((d) => d.isFile() && NOME_RETORNO.test(d.name)).map((d) => d.name).sort();
    const arquivos = [];
    for (const nome of nomes) {
      const caminho = join(inboundDir(), nome);
      if (!(await existe(caminho))) throw notFound(`Arquivo ${nome} não encontrado na pasta de retorno.`);
      const r = await processarArquivo(caminho, nome, usuarioId);
      await arquivar(caminho, nome, r.resultados.map((x) => x.id)).catch(() => {});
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
  let pendentesPasta = [];
  try {
    pendentesPasta = (await readdir(inboundDir(), { withFileTypes: true })).filter((d) => d.isFile() && NOME_RETORNO.test(d.name)).map((d) => d.name);
  } catch { /* pasta ainda não existe */ }
  const [[cont]] = await pool.query(
    "SELECT COUNT(*) AS n FROM sap_retornos WHERE situacao IN ('SEM_PEDIDO','AMBIGUO','INVALIDO','CONFLITO') AND conferido_em IS NULL");
  return {
    retornos,
    envios,
    pendentes_pasta: pendentesPasta,
    pendencias_retorno: Number(cont.n),
    pastas: { saida: outboundDir(), retorno: inboundDir() },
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

