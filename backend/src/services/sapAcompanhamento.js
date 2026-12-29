// Acompanhamento do pedido no SAP a partir dos eventos recebidos (sap_eventos), pelas regras do layout 1.0:
//   - Quantidade entregue por item: SAIDA_MERCADORIA sem SAIDA_MERCADORIA_ESTORNO posterior do mesmo documento.
//   - Valor faturado: FATURAMENTO sem FATURAMENTO_ESTORNO do mesmo documento.
//   - REMESSA_ELIMINADA anula tudo o que foi recebido daquela remessa.
//   - Quantidade confirmada: com remessa ativa, é a soma das remessas (decisão do Comercial, 2026-12-29);
//     sem remessa, vale a que o SAP mandou na CRIACAO ou na LIBERACAO.
//   - Refaturamento chega como novo FATURAMENTO (outro documento) e não substitui o anterior.
// Situação para o representante (pedidos.situacao_sap):
//   CANCELADO > FATURADO > EM_FATURAMENTO (saída da mercadoria sem estorno) > EM_ENTREGA (remessa criada) > EM_ANALISE (algum bloqueio ou incompleto, sem LIBERACAO) > LIBERADO > CRIADO.
//   RECEBIDO = o PO tirou o arquivo da pasta pendentes, antes do retorno da criação.

const lista = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v) { try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } }
  return [];
};
const num = (v) => (v == null || v === '' ? null : Number(v));
const somar = (alvo, seq, qtd) => { if (seq) alvo.set(seq, (alvo.get(seq) ?? 0) + (Number(qtd) || 0)); };

export function calcularAcompanhamento(eventosEntrada) {
  // Layout revisado: os eventos valem na ordem em que chegaram (arquivos em ordem de nome, eventos na ordem da lista),
  // sem reordenar por data e hora (eventos da mesma execução do SAP têm o mesmo data_hora_evento).
  const eventos = [...eventosEntrada].sort((a, b) => a.id - b.id);
  let criacao = null;
  let liberado = false;
  let confirmacaoLiberacao = []; // itens da última LIBERACAO (pedido criado com bloqueio: a confirmação vem depois)
  let cancelado = false;
  const remessas = new Map();
  const faturas = new Map();
  for (const ev of eventos) {
    const doc = ev.documento ?? '';
    if (ev.evento === 'CRIACAO' && ['CRIADO', 'DUPLICADO'].includes(ev.status)) {
      // DUPLICADO repete a ordem já criada: só substitui se trouxer os itens.
      if (!criacao || ev.status === 'CRIADO' || lista(ev.itens).length) criacao = ev;
      liberado = false;
      confirmacaoLiberacao = [];
    } else if (ev.evento === 'LIBERACAO') {
      liberado = true;
      if (lista(ev.itens).length) confirmacaoLiberacao = lista(ev.itens);
    } else if (ev.evento === 'REMESSA') remessas.set(doc, { documento: doc, data: ev.data_documento, itens: lista(ev.itens), eliminada: false, saida: null });
    else if (ev.evento === 'REMESSA_ELIMINADA') {
      const r = remessas.get(doc) ?? { documento: doc, data: null, itens: [], saida: null };
      remessas.set(doc, { ...r, eliminada: true });
    } else if (ev.evento === 'SAIDA_MERCADORIA') {
      const r = remessas.get(doc) ?? { documento: doc, data: null, itens: [], eliminada: false };
      remessas.set(doc, { ...r, saida: { data: ev.data_documento, itens: lista(ev.itens) } });
    } else if (ev.evento === 'SAIDA_MERCADORIA_ESTORNO') {
      const r = remessas.get(doc);
      if (r) remessas.set(doc, { ...r, saida: null });
    } else if (ev.evento === 'FATURAMENTO') {
      faturas.set(doc, {
        documento: doc, data: ev.data_documento, nf_numero: ev.nf_numero, nf_serie: ev.nf_serie, nf_chave: ev.nf_chave,
        valor_liquido: num(ev.valor_liquido), valor_nf: num(ev.valor_nf), itens: lista(ev.itens), estornada: false,
      });
    } else if (ev.evento === 'FATURAMENTO_ESTORNO') {
      const f = faturas.get(doc);
      if (f) faturas.set(doc, { ...f, estornada: true });
    } else if (ev.evento === 'CANCELAMENTO') cancelado = true;
  }

  const entregue = new Map();
  const faturada = new Map();
  const naRemessa = new Map();
  for (const r of remessas.values()) {
    if (r.eliminada) continue;
    for (const i of r.itens) somar(naRemessa, i?.seq_item, i?.quantidade);
    if (r.saida) for (const i of r.saida.itens) somar(entregue, i.seq_item, i.quantidade);
  }
  let valorFaturado = 0;
  for (const f of faturas.values()) {
    if (f.estornada) continue;
    valorFaturado += f.valor_liquido ?? 0;
    for (const i of f.itens) somar(faturada, i.seq_item, i.quantidade);
  }
  const bloqueios = criacao ? {
    credito: Boolean(Number(criacao.bloqueio_credito)), remessa: criacao.bloqueio_remessa || null,
    faturamento: criacao.bloqueio_faturamento || null, incompleto: Boolean(Number(criacao.incompleto)),
  } : null;
  const emAnalise = Boolean(bloqueios && !liberado && (bloqueios.credito || bloqueios.remessa || bloqueios.faturamento || bloqueios.incompleto));
  const notasAtivas = [...faturas.values()].filter((f) => !f.estornada);
  const remessasAtivas = [...remessas.values()].filter((r) => !r.eliminada);
  let situacao = null;
  if (cancelado) situacao = 'CANCELADO';
  else if (notasAtivas.length) situacao = 'FATURADO';
  else if (remessasAtivas.some((r) => r.saida)) situacao = 'EM_FATURAMENTO';
  else if (remessasAtivas.length) situacao = 'EM_ENTREGA';
  else if (criacao) situacao = emAnalise ? 'EM_ANALISE' : liberado ? 'LIBERADO' : 'CRIADO';

  const itens = {};
  for (const i of lista(criacao?.itens)) {
    itens[i.seq_item] = {
      item_sap: i.item_sap ?? null, qtd_pedida: num(i.qtd_pedida), qtd_confirmada: num(i.qtd_confirmada), preco_aplicado: num(i.preco_aplicado),
      data_confirmada: i.data_confirmada ?? null, motivo_recusa: i.motivo_recusa ?? null,
    };
  }
  // Ordem criada com bloqueio volta sem confirmação; se a LIBERACAO trouxer os itens, vale a confirmação dela.
  for (const i of confirmacaoLiberacao) {
    if (!i?.seq_item || i.qtd_confirmada == null) continue;
    const dados = (itens[i.seq_item] ??= {});
    dados.qtd_confirmada = num(i.qtd_confirmada);
    if (i.data_confirmada) dados.data_confirmada = i.data_confirmada;
  }
  // Com remessa ativa, a confirmada passa a ser o que foi para a(s) remessa(s), mesmo que o SAP tenha confirmado outro valor.
  for (const [seq, qtd] of naRemessa) (itens[seq] ??= {}).qtd_confirmada = qtd;
  for (const seq of new Set([...entregue.keys(), ...faturada.keys()])) itens[seq] ??= {};
  for (const [seq, dados] of Object.entries(itens)) {
    dados.qtd_entregue = entregue.get(seq) ?? 0;
    dados.qtd_faturada = faturada.get(seq) ?? 0;
  }
  return {
    situacao,
    ordem_sap: criacao?.ordem_sap ?? null,
    bloqueios,
    em_analise: emAnalise,
    valor_liquido: criacao ? num(criacao.valor_liquido) : null,
    valor_faturado: Math.round(valorFaturado * 100) / 100,
    itens,
    remessas: [...remessas.values()].map((r) => ({ documento: r.documento, data: r.data, eliminada: r.eliminada, saida: r.saida?.data ?? null })),
    notas: [...faturas.values()].map(({ itens: _i, ...f }) => f),
    eventos: eventos.map((ev) => ({
      id: ev.id, evento: ev.evento, status: ev.status, data_hora_evento: ev.data_hora_evento, documento: ev.documento,
      ordem_sap: ev.ordem_sap, valor_liquido: num(ev.valor_liquido), nf_numero: ev.nf_numero, nf_serie: ev.nf_serie,
      bloqueio_credito: Boolean(Number(ev.bloqueio_credito)), bloqueio_remessa: ev.bloqueio_remessa, bloqueio_faturamento: ev.bloqueio_faturamento,
      incompleto: Boolean(Number(ev.incompleto)), mensagens: lista(ev.mensagens),
    })),
  };
}

export async function carregarAcompanhamento(conn, pedidoId) {
  const [eventos] = await conn.query('SELECT * FROM sap_eventos WHERE pedido_id = ? ORDER BY id', [pedidoId]);
  return eventos.length ? calcularAcompanhamento(eventos) : null;
}

// Grava o resumo no pedido (lista, carteira e indicadores leem daqui sem recalcular).
export async function atualizarResumo(conn, pedidoId) {
  const a = await carregarAcompanhamento(conn, pedidoId);
  if (!a) return null;
  await conn.query(
    'UPDATE pedidos SET situacao_sap = ?, situacao_sap_em = NOW(), valor_liquido_sap = ?, valor_faturado_sap = ? WHERE id = ?',
    [a.situacao, a.valor_liquido, a.valor_faturado, pedidoId]);
  return a;
}
