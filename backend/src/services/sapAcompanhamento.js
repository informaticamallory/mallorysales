// Acompanhamento do pedido no SAP a partir dos eventos recebidos (sap_eventos), pelas regras do layout 1.0:
//   - Quantidade entregue por item: SAIDA_MERCADORIA sem SAIDA_MERCADORIA_ESTORNO posterior do mesmo documento.
//   - Valor faturado: FATURAMENTO sem FATURAMENTO_ESTORNO do mesmo documento.
//   - REMESSA_ELIMINADA anula tudo o que foi recebido daquela remessa.
//   - Quantidade confirmada: a que o SAP mandou na CRIACAO, substituída pela da LIBERACAO; remessa não altera.
//   - Refaturamento chega como novo FATURAMENTO (outro documento) e não substitui o anterior.
//   - Nota × remessa: vale o campo "remessa" do item do FATURAMENTO quando o SAP mandar; sem ele, a nota é ligada
//     às remessas expedidas na ordem da saída (dedução aprovada pelo Comercial em 2026-12-29).
// Situação para o representante (pedidos.situacao_sap), sobre a quantidade pedida (sem os itens recusados):
//   CANCELADO > FATURADO (tudo faturado) > FATURADO_PARCIAL (alguma nota, ainda com saldo) > EM_FATURAMENTO (saída da mercadoria sem estorno) > EM_ENTREGA (remessa criada) > EM_ANALISE (algum bloqueio ou incompleto, sem LIBERACAO) > LIBERADO > CRIADO.
//   RECEBIDO = o PO tirou o arquivo da pasta pendentes, antes do retorno da criação.

const lista = (v) => {
  if (Array.isArray(v)) return v;
  if (typeof v === 'string' && v) { try { const x = JSON.parse(v); return Array.isArray(x) ? x : []; } catch { return []; } }
  return [];
};
const num = (v) => (v == null || v === '' ? null : Number(v));
const somar = (alvo, seq, qtd) => { if (seq) alvo.set(seq, (alvo.get(seq) ?? 0) + (Number(qtd) || 0)); };
const q3 = (v) => Math.round(v * 1000) / 1000;
const mapaQtd = (itens) => { const m = new Map(); for (const i of itens) somar(m, i?.seq_item, i?.quantidade); return m; };
const somaMapa = (m) => [...m.values()].reduce((t, v) => t + v, 0);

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
    } else if (ev.evento === 'REMESSA') remessas.set(doc, { documento: doc, data: ev.data_documento, criada_em: ev.data_hora_evento ?? null, itens: lista(ev.itens), eliminada: false, saida: null });
    else if (ev.evento === 'REMESSA_ELIMINADA') {
      const r = remessas.get(doc) ?? { documento: doc, data: null, itens: [], saida: null };
      remessas.set(doc, { ...r, eliminada: true });
    } else if (ev.evento === 'SAIDA_MERCADORIA') {
      const r = remessas.get(doc) ?? { documento: doc, data: null, itens: [], eliminada: false };
      remessas.set(doc, { ...r, saida: { data: ev.data_documento, em: ev.data_hora_evento ?? null, ordem: ev.id, itens: lista(ev.itens) } });
    } else if (ev.evento === 'SAIDA_MERCADORIA_ESTORNO') {
      const r = remessas.get(doc);
      if (r) remessas.set(doc, { ...r, saida: null });
    } else if (ev.evento === 'FATURAMENTO') {
      faturas.set(doc, {
        documento: doc, data: ev.data_documento, em: ev.data_hora_evento ?? null, nf_numero: ev.nf_numero, nf_serie: ev.nf_serie, nf_chave: ev.nf_chave,
        valor_liquido: num(ev.valor_liquido), valor_nf: num(ev.valor_nf), itens: lista(ev.itens), estornada: false, ordem: ev.id,
      });
    } else if (ev.evento === 'FATURAMENTO_ESTORNO') {
      const f = faturas.get(doc);
      if (f) faturas.set(doc, { ...f, estornada: true });
    } else if (ev.evento === 'CANCELAMENTO') cancelado = true;
  }

  const entregue = new Map();
  const faturada = new Map();
  for (const r of remessas.values()) {
    if (r.eliminada) continue;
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
  // Base do "faturado por completo": quantidade pedida de cada item, sem os recusados pelo SAP.
  const base = new Map();
  for (const i of lista(criacao?.itens)) if (i?.seq_item && !i.motivo_recusa) base.set(i.seq_item, Number(i.qtd_pedida) || 0);
  const completo = [...base].every(([seq, q]) => (faturada.get(seq) ?? 0) >= q - 1e-9);
  let situacao = null;
  if (cancelado) situacao = 'CANCELADO';
  else if (notasAtivas.length) situacao = completo ? 'FATURADO' : 'FATURADO_PARCIAL';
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
  // Nota × remessa: pelo campo "remessa" do item, ou deduzida pela ordem da saída (saldo expedido ainda sem nota).
  const expedidas = remessasAtivas.filter((r) => r.saida).sort((x, y) => x.saida.ordem - y.saida.ordem);
  const saldo = new Map(expedidas.map((r) => [r.documento, mapaQtd(r.saida.itens)]));
  const vinculos = [];
  for (const f of [...notasAtivas].sort((x, y) => x.ordem - y.ordem)) {
    const nota = { documento: f.documento, nf_numero: f.nf_numero ?? null, nf_serie: f.nf_serie ?? null, nf_chave: f.nf_chave ?? null, data: f.data ?? null, em: f.em };
    for (const i of f.itens) {
      const seq = i?.seq_item;
      const total = Number(i?.quantidade) || 0;
      if (!seq || total <= 0) continue;
      const valorUnit = i.valor_liquido != null ? Number(i.valor_liquido) / total : null;
      const ligar = (remessa, qtd, deduzido) => vinculos.push({
        ...nota, remessa, seq_item: seq, quantidade: q3(qtd), deduzido,
        valor: valorUnit == null ? null : Math.round(valorUnit * qtd * 100) / 100,
      });
      if (i.remessa) {
        const doc = String(i.remessa);
        const s = saldo.get(doc);
        if (s) s.set(seq, (s.get(seq) ?? 0) - total);
        ligar(doc, total, false);
        continue;
      }
      let resta = total;
      for (const r of expedidas) {
        if (resta <= 1e-9) break;
        const s = saldo.get(r.documento);
        const disp = s.get(seq) ?? 0;
        if (disp <= 1e-9) continue;
        const q = Math.min(disp, resta);
        s.set(seq, disp - q);
        resta -= q;
        ligar(r.documento, q, true);
      }
      if (resta > 1e-9) ligar(null, resta, true); // faturado sem remessa expedida conhecida
    }
  }

  const emSeparacao = new Map();
  for (const r of remessasAtivas) if (!r.saida) for (const i of r.itens) somar(emSeparacao, i?.seq_item, i?.quantidade);
  for (const seq of new Set([...entregue.keys(), ...faturada.keys(), ...emSeparacao.keys()])) itens[seq] ??= {};
  const resumo = { base: 0, faturado: 0, a_faturar: 0, em_separacao: 0, sem_remessa: 0, itens_com_saldo: 0 };
  for (const [seq, dados] of Object.entries(itens)) {
    dados.qtd_entregue = entregue.get(seq) ?? 0;
    dados.qtd_faturada = faturada.get(seq) ?? 0;
    dados.qtd_a_faturar = q3(Math.max(0, dados.qtd_entregue - dados.qtd_faturada));
    dados.qtd_em_separacao = q3(emSeparacao.get(seq) ?? 0);
    const b = base.get(seq) ?? 0;
    dados.qtd_sem_remessa = q3(Math.max(0, b - dados.qtd_faturada - dados.qtd_a_faturar - dados.qtd_em_separacao));
    resumo.base += b;
    resumo.faturado += Math.min(dados.qtd_faturada, b || dados.qtd_faturada);
    resumo.a_faturar += dados.qtd_a_faturar;
    resumo.em_separacao += dados.qtd_em_separacao;
    resumo.sem_remessa += dados.qtd_sem_remessa;
    if (dados.qtd_sem_remessa > 0) resumo.itens_com_saldo += 1;
  }
  for (const k of ['base', 'faturado', 'a_faturar', 'em_separacao', 'sem_remessa']) resumo[k] = q3(resumo[k]);
  resumo.notas = notasAtivas.length;
  resumo.remessas_a_faturar = expedidas.filter((r) => somaMapa(saldo.get(r.documento)) > 1e-9).length;
  resumo.remessas_em_separacao = remessasAtivas.filter((r) => !r.saida).length;
  return {
    situacao,
    ordem_sap: criacao?.ordem_sap ?? null,
    bloqueios,
    em_analise: emAnalise,
    valor_liquido: criacao ? num(criacao.valor_liquido) : null,
    valor_faturado: Math.round(valorFaturado * 100) / 100,
    itens,
    resumo,
    remessas: [...remessas.values()].map((r) => {
      const qtd = mapaQtd(r.saida ? r.saida.itens : r.itens);
      const notas = vinculos.filter((v) => v.remessa === r.documento);
      const total = somaMapa(qtd);
      const nf = notas.reduce((t, v) => t + v.quantidade, 0);
      const status = r.eliminada ? 'ELIMINADA' : !r.saida ? 'EM_SEPARACAO'
        : total > 0 && nf >= total - 1e-9 ? 'FATURADA' : nf > 0 ? 'FATURADA_PARCIAL' : 'EXPEDIDA';
      return {
        documento: r.documento, data: r.data, criada_em: r.criada_em ?? null, eliminada: r.eliminada,
        saida: r.saida?.data ?? null, saida_em: r.saida?.em ?? null, status,
        itens: [...qtd].map(([seq_item, quantidade]) => ({ seq_item, quantidade: q3(quantidade) })),
        notas: notas.map(({ remessa: _r, ...v }) => v),
      };
    }),
    notas_sem_remessa: vinculos.filter((v) => v.remessa == null).map(({ remessa: _r, ...v }) => v),
    notas: [...faturas.values()].map(({ itens: _i, ordem: _o, ...f }) => f),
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

// O que vai gravado no pedido. Percentuais da carteira (barras de entrega / fatura) sobre a quantidade pedida
// sem os itens recusados.
export function valoresDoResumo(a) {
  const r = a.resumo;
  const pct = (q) => (r.base > 0 ? Math.min(100, Math.round((q / r.base) * 1000) / 10) : null);
  return {
    situacao_sap: a.situacao, valor_liquido_sap: a.valor_liquido, valor_faturado_sap: a.valor_faturado,
    pct_separacao_sap: pct(r.em_separacao), pct_entregue_sap: pct(r.faturado + r.a_faturar), pct_faturado_sap: pct(r.faturado),
  };
}

// Grava o resumo no pedido (lista, carteira e indicadores leem daqui sem recalcular).
export async function atualizarResumo(conn, pedidoId) {
  const a = await carregarAcompanhamento(conn, pedidoId);
  if (!a) return null;
  const v = valoresDoResumo(a);
  await conn.query(
    `UPDATE pedidos SET situacao_sap = ?, situacao_sap_em = NOW(), valor_liquido_sap = ?, valor_faturado_sap = ?,
       pct_separacao_sap = ?, pct_entregue_sap = ?, pct_faturado_sap = ? WHERE id = ?`,
    [v.situacao_sap, v.valor_liquido_sap, v.valor_faturado_sap, v.pct_separacao_sap, v.pct_entregue_sap, v.pct_faturado_sap, pedidoId]);
  return a;
}
