// Valor com impostos estimado do pedido, para a Carteira de Pedidos.
// É a mesma conta do painel do pedido (frontend/src/components/pedido-itens-colunas.tsx: aliquotaCbsIbs,
// aliquotaIpi e calcularImpostos) — se a regra mudar lá, mude aqui também.
// CBS/IBS e IPI das vigências cadastradas (as em vigor ou futuras) na data de faturamento do pedido; ICMS 12% "por dentro".
// Só estimativa: o cálculo oficial é o do SAP. Sem alíquota de CBS/IBS para algum item, o total fica null ("—").
import { aliquotasCbsIbs, aliquotasIpi } from './comercialService.js';
import { hojeOperacao } from '../utils/datas.js';

const ALIQ_ICMS = 12;

function aliquotaCbsIbs(aliquotas, ncm, data) {
  if (!aliquotas.length) return null;
  const vigente = (tributo) => {
    const doTributo = aliquotas.filter((a) => a.tributo === tributo && a.vigencia_inicio <= data && (!a.vigencia_fim || a.vigencia_fim >= data));
    const ultima = (l) => l[l.length - 1];
    const escolhida = (ncm && ultima(doTributo.filter((a) => a.ncm_codigo === ncm))) || ultima(doTributo.filter((a) => !a.ncm_codigo));
    return escolhida ? escolhida.aliquota : null;
  };
  const ibsUf = vigente('IBS_UF');
  const ibsMun = vigente('IBS_MUN');
  const partes = [vigente('CBS'), ibsUf, ibsMun, ibsUf == null && ibsMun == null ? vigente('IBS') : null].filter((v) => v != null);
  return partes.length ? Math.round(partes.reduce((s, v) => s + v, 0) * 10000) / 10000 : null;
}

function aliquotaIpi(aliquotas, ncm, data) {
  if (!ncm) return null;
  const validas = aliquotas.filter((a) => a.ncm_codigo === ncm && a.vigencia_inicio <= data && (!a.vigencia_fim || a.vigencia_fim >= data));
  return validas.length ? validas[validas.length - 1].aliquota : null;
}

const cbsZerada = (tipo) => /manaus\s*fab/.test(String(tipo ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase());

export function totalComImpostos(valor, aliqCbs, aliqIpi, tipoPedido) {
  const cbs = cbsZerada(tipoPedido) ? 0 : aliqCbs;
  if (cbs == null) return null;
  const valorCbs = valor * cbs / 100;
  const valorIcms = ((valor + valorCbs) / (1 - ALIQ_ICMS / 100)) * ALIQ_ICMS / 100;
  const valorIpi = (valor + valorIcms) * (aliqIpi ?? 0) / 100;
  return valor + valorCbs + valorIcms + valorIpi;
}

// Map pedido_id → total com impostos (arredondado a centavos) ou null.
export async function totaisComImpostos(conn, pedidos) {
  const ids = pedidos.map((p) => p.id);
  const totais = new Map();
  if (!ids.length) return totais;
  const [itens] = await conn.query(
    `SELECT i.pedido_id, i.valor_total, pr.ncm_codigo FROM pedido_itens i JOIN produtos pr ON pr.id = i.produto_id WHERE i.pedido_id IN (?)`, [ids]);
  const hoje = hojeOperacao();
  const cbs = await aliquotasCbsIbs(conn, itens, hoje);
  const ipi = await aliquotasIpi(conn, itens, hoje);
  const porPedido = new Map();
  for (const i of itens) (porPedido.get(i.pedido_id) ?? porPedido.set(i.pedido_id, []).get(i.pedido_id)).push(i);
  for (const p of pedidos) {
    const lista = porPedido.get(p.id);
    if (!lista?.length) { totais.set(p.id, null); continue; }
    const data = String(p.data_faturamento ?? '').slice(0, 10) || hoje;
    let soma = 0;
    for (const i of lista) {
      const t = totalComImpostos(Number(i.valor_total), aliquotaCbsIbs(cbs, i.ncm_codigo, data), aliquotaIpi(ipi, i.ncm_codigo, data), p.tipo_pedido);
      if (t == null) { soma = null; break; }
      soma += t;
    }
    totais.set(p.id, soma == null ? null : Math.round(soma * 100) / 100);
  }
  return totais;
}
