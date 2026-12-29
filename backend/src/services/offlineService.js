// Etapa 4 — uso offline (PWA).
//
// GET  /api/offline/pacote  → dados para lançar pedidos sem conexão, sempre restritos à carteira do usuário
//                             autenticado (mesma regra de /api/clientes).
// POST /api/offline/pedidos → sincroniza UM pedido lançado no aparelho. Ordem:
//   a) formato da chave; b) conta que lançou (criado_por) = conta do token; c) chave já usada → devolve o
//   pedido gravado SEM revalidar (servidor gravou e a resposta se perdeu); d) acesso ao cliente e cadastro
//   impeditivo; e) diferenças em relação ao estado atual → 409 REVISAO_NECESSARIA, nada é gravado;
//   f) sem diferenças → grava pelo mesmo fluxo de criarPedido com origem OFFLINE.
// A identidade é sempre a do token: criado_por é só uma conferência de que o aparelho não misturou contas.
import { getPool } from '../db/pool.js';
import { badRequest, HttpError } from '../utils/http.js';
import { clienteDaCarteira, filtroCarteiraClientes } from './acesso.js';
import {
  listasComerciais, produtosDaTabela, rotuloVendedor, tabelaDoCliente, TIPOS_FRETE, vendedorDoPedido, tabelasDeBusca,
} from './comercialService.js';
import { buscarPorChave, CHAVE_RE, criarPedido, montarDocumento, respostaRepetida } from './pedidoService.js';

const texto = (v) => (v == null ? '' : String(v).trim());
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const fmt = (n) => Number(n).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const rotuloCliente = (c) => texto(c.nome_fantasia) || texto(c.razao_social) || texto(c.nome) || `Cliente ${c.id}`;
const LISTA_NOMES = 5;

function listaCurta(nomes) {
  const extra = nomes.length - LISTA_NOMES;
  return nomes.slice(0, LISTA_NOMES).join(', ') + (extra > 0 ? ` e mais ${extra}` : '');
}

// Problemas de cadastro que impedem lançar pedido para o cliente (mesmas mensagens da tela de pedido).
// Os resultados de vendedorDoPedido/tabelaDoCliente/produtosDaTabela são memorizados por id: a carteira
// pode ter centenas de clientes, mas poucos representantes e tabelas.
function verificadorDeCadastro(conn, usuario) {
  const vendedores = new Map();
  const tabelas = new Map();
  const produtos = new Map();
  const memo = (mapa, chave, fn) => {
    if (!mapa.has(chave)) mapa.set(chave, fn());
    return mapa.get(chave);
  };
  return {
    // tabelas: id ou lista em ordem de busca (a chave da memória é a lista).
    produtos: (tabelas) => memo(produtos, [].concat(tabelas).join(','), () => produtosDaTabela(conn, tabelas)),
    async verificar(cliente) {
      const problemas = [];
      const categorias = [];
      if (!cliente.ativo) { problemas.push('Cliente inativo.'); categorias.push('INATIVO'); }
      const { vendedor, problema: pv } = await memo(vendedores, Number(cliente.vendedor_id ?? 0),
        () => vendedorDoPedido(conn, usuario, { vendedor_id: cliente.vendedor_id }));
      if (pv) {
        problemas.push(pv);
        categorias.push(!cliente.vendedor_id ? 'SEM_REPRESENTANTE' : vendedor ? 'REPRESENTANTE_SEM_CODIGO' : 'REPRESENTANTE_INATIVO');
      }
      const { tabela, problema: pt } = await memo(tabelas, Number(cliente.tabela_preco_id ?? 0),
        () => tabelaDoCliente(conn, { tabela_preco_id: cliente.tabela_preco_id }));
      let itens = [];
      if (pt) {
        problemas.push(pt);
        categorias.push(!cliente.tabela_preco_id ? 'SEM_TABELA' : tabela ? 'TABELA_INATIVA' : 'TABELA_INEXISTENTE');
      } else {
        const busca = await tabelasDeBusca(conn, cliente);
        itens = await this.produtos(busca.length ? busca : tabela.id);
        if (itens.length === 0) { problemas.push(`A tabela "${tabela.nome}" não tem produtos ativos com preço.`); categorias.push('TABELA_SEM_PRODUTOS'); }
      }
      return { problemas, categorias, vendedor: pv ? null : vendedor, tabela: pt ? null : tabela, produtos: itens };
    },
  };
}

const TEXTO_CATEGORIA = {
  SEM_TABELA: 'sem tabela de preço',
  TABELA_INATIVA: 'com tabela de preço inativa',
  TABELA_INEXISTENTE: 'com tabela de preço não encontrada',
  TABELA_SEM_PRODUTOS: 'com tabela sem produtos ativos com preço',
  SEM_REPRESENTANTE: 'sem representante vinculado',
  REPRESENTANTE_INATIVO: 'com representante inativo',
  REPRESENTANTE_SEM_CODIGO: 'com representante sem código SAP',
};

// ─── Pacote ────────────────────────────────────────────────────────────────

export async function pacoteOffline(usuario) {
  const conn = getPool();
  const escopo = filtroCarteiraClientes(usuario, 'c');
  const [rows] = await conn.query(
    `SELECT c.id, c.codigo_sap, c.razao_social, c.nome_fantasia, c.nome, c.cnpj, c.documento, c.cidade, c.uf, c.grupo_id,
            c.condicao_pagamento, c.tabela_preco_id, c.vendedor_id, c.ativo
       FROM clientes c
      WHERE c.ativo = 1 ${escopo.sql ? `AND ${escopo.sql}` : ''}
      ORDER BY c.razao_social, c.id`, escopo.params);

  const verificador = verificadorDeCadastro(conn, usuario);
  const clientes = [];
  const vendedores = new Map();
  const tabelas = new Map();
  const porCategoria = new Map();
  for (const c of rows) {
    const r = await verificador.verificar(c);
    for (const cat of r.categorias) {
      if (!porCategoria.has(cat)) porCategoria.set(cat, []);
      porCategoria.get(cat).push(rotuloCliente(c));
    }
    if (r.vendedor && !vendedores.has(r.vendedor.id)) {
      vendedores.set(r.vendedor.id, { id: r.vendedor.id, nome: r.vendedor.nome, codigo: r.vendedor.codigo_representante_sap, rotulo: rotuloVendedor(r.vendedor) });
    }
    if (r.tabela && r.produtos.length && !tabelas.has(r.tabela.id)) {
      tabelas.set(r.tabela.id, {
        id: r.tabela.id, nome: r.tabela.nome, vigencia_inicio: r.tabela.vigencia_inicio, vigencia_fim: r.tabela.vigencia_fim, produtos: r.produtos,
      });
    }
    clientes.push({ ...c, ativo: Boolean(c.ativo), problemas: r.problemas });
  }

  const ids = [...new Set(rows.map((c) => c.grupo_id).filter(Boolean))];
  const [grupos] = ids.length ? await conn.query('SELECT id, nome FROM grupos_clientes WHERE id IN (?) ORDER BY nome', [ids]) : [[]];
  const listas = await listasComerciais(conn);

  const pendencias = [];
  if (clientes.length === 0) pendencias.push('Nenhum cliente ativo na sua carteira.');
  if (listas.condicoesPagamento.length === 0) pendencias.push('Nenhuma condição de pagamento ativa.');
  if (listas.tiposPedido.length === 0) pendencias.push('Nenhum tipo de pedido ativo.');
  for (const [cat, rotulo] of Object.entries(TEXTO_CATEGORIA)) {
    const nomes = porCategoria.get(cat);
    if (nomes?.length) pendencias.push(`${nomes.length} cliente(s) ${rotulo}: ${listaCurta(nomes)}.`);
  }

  const produtosDistintos = new Set([...tabelas.values()].flatMap((t) => t.produtos.map((p) => p.id)));
  return {
    gerado_em: new Date().toISOString(),
    usuario: { id: usuario.id, login: usuario.login, nome: usuario.nome, perfil: usuario.perfil },
    clientes,
    grupos,
    vendedores: [...vendedores.values()],
    tabelas: [...tabelas.values()],
    ...listas,
    resumo: {
      clientes: clientes.length,
      clientes_aptos: clientes.filter((c) => c.problemas.length === 0).length,
      tabelas: tabelas.size,
      produtos: produtosDistintos.size,
      condicoes: listas.condicoesPagamento.length,
    },
    pendencias,
  };
}

// ─── Sincronização de um pedido lançado offline ────────────────────────────

function dataDoAparelho(valor) {
  const d = new Date(texto(valor));
  if (!texto(valor) || Number.isNaN(d.getTime())) return 'data não informada pelo aparelho';
  return d.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });
}

// Pedido já gravado com a chave: devolve sem revalidar. Se a carteira mudou depois e o pedido não é mais
// visível para quem lançou, devolve só a identificação (o aparelho precisa saber que foi gravado).
async function pedidoJaGravado(usuario, existente) {
  try {
    return await respostaRepetida(usuario, existente);
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 404) {
      const [[p]] = await getPool().query('SELECT id, numero_interno, status, pedido_orcamento FROM pedidos WHERE id = ?', [existente.id]);
      return { pedido: { ...p, pedido_orcamento: Boolean(p?.pedido_orcamento) }, repetido: true };
    }
    throw error;
  }
}

// Compara o pedido montado no aparelho com o estado atual do CRM. Não grava nada.
async function diferencasDoPedido(conn, body, cliente, tabela, catalogo, listas, acao) {
  const diferencas = [];
  const tabelaCapturada = body.tabela_preco_id == null || body.tabela_preco_id === '' ? null : Number(body.tabela_preco_id);
  if (tabelaCapturada !== null && tabelaCapturada !== Number(tabela.id)) {
    diferencas.push({
      tipo: 'TABELA_ALTERADA', tabela_capturada_id: tabelaCapturada, tabela_atual_id: tabela.id, tabela_atual: tabela.nome,
      mensagem: `A tabela de preço do cliente mudou para "${tabela.nome}".`,
    });
  }
  for (const item of Array.isArray(body.itens) ? body.itens : []) {
    if (!(Number(item?.quantidade) > 0)) continue;
    const produtoId = Number(item?.produto_id);
    const atual = catalogo.get(produtoId);
    if (!atual) {
      const [[p]] = Number.isInteger(produtoId) && produtoId > 0
        ? await conn.query('SELECT id, codigo_sap, COALESCE(descricao, nome) AS descricao FROM produtos WHERE id = ?', [produtoId]) : [[null]];
      diferencas.push({
        tipo: 'PRODUTO_INDISPONIVEL', produto_id: produtoId, codigo: p?.codigo_sap ?? null, descricao: p?.descricao ?? `Produto ${item?.produto_id}`,
        mensagem: `${p?.descricao ?? `Produto ${item?.produto_id}`}: saiu da tabela do cliente ou foi inativado. Remova o item.`,
      });
      continue;
    }
    const capturado = item?.preco_tabela == null || item.preco_tabela === '' ? null : round2(item.preco_tabela);
    if (capturado === null || capturado !== round2(atual.preco_base)) {
      const digitado = item?.preco_unitario == null || item.preco_unitario === '' ? null : round2(item.preco_unitario);
      diferencas.push({
        tipo: 'PRECO_TABELA', produto_id: produtoId, codigo: atual.codigo_sap, descricao: atual.descricao,
        preco_tabela_capturado: capturado, preco_tabela_atual: round2(atual.preco_base), preco_unitario: digitado,
        mensagem: `${atual.descricao}: preço de tabela era ${capturado === null ? '—' : fmt(capturado)}, agora ${fmt(atual.preco_base)}`
          + `${digitado === null ? '' : `; você digitou ${fmt(digitado)}`}.`,
      });
    }
  }
  const condicao = texto(body.condicao_pagamento);
  if (!listas.condicoesPagamento.some((c) => c.descricao === condicao)) {
    diferencas.push({ tipo: 'CONDICAO_INATIVA', condicao_pagamento: condicao || null,
      mensagem: condicao ? `A condição de pagamento "${condicao}" não está mais ativa. Escolha outra.` : 'Escolha a condição de pagamento.' });
  }
  const tipoPedido = texto(body.tipo_pedido);
  if (!listas.tiposPedido.some((t) => t.descricao === tipoPedido)) {
    diferencas.push({ tipo: 'TIPO_PEDIDO_INATIVO', tipo_pedido: tipoPedido || null,
      mensagem: tipoPedido ? `O tipo de pedido "${tipoPedido}" não está mais ativo. Escolha outro.` : 'Escolha o tipo do pedido.' });
  }
  const numero = texto(body.numero_interno);
  if (numero) {
    const [[dup]] = await conn.query('SELECT id FROM pedidos WHERE cliente_id = ? AND numero_interno = ? LIMIT 1', [cliente.id, numero]);
    if (dup) diferencas.push({ tipo: 'NUMERO_DUPLICADO', numero_interno: numero, mensagem: `O número "${numero}" já foi usado em outro pedido deste cliente. Troque o número.` });
  } else if (acao === 'confirmar') {
    diferencas.push({ tipo: 'VALIDACAO', campo: 'numero_interno', mensagem: 'Informe o número do pedido.' });
  }
  return diferencas;
}

function revisao(diferencas, atual) {
  return new HttpError(409, 'O pedido precisa ser revisado antes de sincronizar: os dados do CRM mudaram desde que ele foi lançado. Nada foi gravado.', {
    codigo: 'REVISAO_NECESSARIA', diferencas, atual,
  });
}

export async function sincronizarPedidoOffline(usuario, body = {}) {
  // a) chave (id local do pedido no aparelho)
  const chave = texto(body.chave_idempotencia);
  if (!CHAVE_RE.test(chave)) throw badRequest('Identificador do pedido no aparelho inválido.');
  // b) a conta que lançou no aparelho precisa ser a do token
  if (body.criado_por != null && body.criado_por !== '' && Number(body.criado_por) !== Number(usuario.id)) {
    throw new HttpError(403, 'Este pedido foi lançado por outra conta neste aparelho.', { codigo: 'OUTRA_CONTA' });
  }
  // c) já gravado: devolve o mesmo pedido, antes de qualquer revalidação
  const existente = await buscarPorChave(getPool(), chave);
  if (existente) return pedidoJaGravado(usuario, existente);

  const acao = texto(body.acao).toLowerCase();
  if (!['confirmar', 'orcamento'].includes(acao)) throw badRequest('Ação inválida para pedido offline (use confirmar ou orcamento).');

  const conn = getPool();
  // d) acesso e cadastro
  let cliente;
  try {
    cliente = await clienteDaCarteira(conn, usuario, body.cliente_id);
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 404) {
      throw new HttpError(403, 'Você não tem mais acesso a este cliente. O pedido não foi gravado.', { codigo: 'ACESSO_REVOGADO' });
    }
    throw error;
  }
  const verificador = verificadorDeCadastro(conn, usuario);
  const cad = await verificador.verificar(cliente);
  if (cad.problemas.length) {
    throw new HttpError(422, `Não é possível sincronizar este pedido: ${cad.problemas.join(' ')}`, { codigo: 'NAO_SINCRONIZAVEL', problemas: cad.problemas });
  }

  // e) diferenças em relação ao estado atual
  const listas = await listasComerciais(conn);
  const catalogo = new Map(cad.produtos.map((p) => [Number(p.id), p]));
  const atual = () => ({
    tabela: { id: cad.tabela.id, nome: cad.tabela.nome, vigencia_inicio: cad.tabela.vigencia_inicio, vigencia_fim: cad.tabela.vigencia_fim },
    produtos: cad.produtos,
    condicoesPagamento: listas.condicoesPagamento,
    tiposPedido: listas.tiposPedido,
    tiposFrete: TIPOS_FRETE,
  });
  const diferencas = await diferencasDoPedido(conn, body, cliente, cad.tabela, catalogo, listas, acao);
  if (diferencas.length) throw revisao(diferencas, atual());

  const entrada = {
    chave_idempotencia: chave,
    acao,
    cliente_id: cliente.id,
    numero_interno: body.numero_interno,
    condicao_pagamento: body.condicao_pagamento,
    tipo_pedido: body.tipo_pedido,
    tipo_frete: body.tipo_frete,
    data_faturamento: body.data_faturamento,
    data_entrega: body.data_entrega,
    data_pedido_cliente: body.data_pedido_cliente,
    local_frete: body.local_frete,
    validade_orcamento: body.validade_orcamento,
    observacao: body.observacao,
    observacao_interna: body.observacao_interna,
    solicitar_aprovacao: Boolean(body.solicitar_aprovacao),
    justificativa: body.justificativa,
    itens: (Array.isArray(body.itens) ? body.itens : []).map((i) => ({ produto_id: i?.produto_id, quantidade: i?.quantidade, preco_unitario: i?.preco_unitario, data_entrega: i?.data_entrega })),
  };

  // Validação de campos (datas, frete, quantidades...) e regras comerciais, sem gravar.
  let doc;
  try {
    doc = await montarDocumento(conn, usuario, entrada, cliente, { exigirNumero: acao === 'confirmar' });
  } catch (error) {
    if (error instanceof HttpError && error.statusCode === 400) {
      throw revisao([{ tipo: 'VALIDACAO', mensagem: error.message }], atual());
    }
    throw error;
  }
  if (acao === 'confirmar' && (doc.avaliacao.situacao === 'BLOQUEADO' || (doc.avaliacao.situacao === 'REQUER_APROVACAO' && !entrada.solicitar_aprovacao))) {
    const efeito = doc.avaliacao.situacao === 'BLOQUEADO' ? 'BLOQUEIO' : 'APROVACAO';
    const ocorrencias = doc.avaliacao.ocorrencias.filter((o) => o.efeito === efeito);
    throw revisao([{
      tipo: 'REGRA', situacao: doc.avaliacao.situacao, ocorrencias,
      mensagem: doc.avaliacao.situacao === 'BLOQUEADO'
        ? `Regras comerciais bloqueiam o pedido: ${ocorrencias.map((o) => o.titulo).join('; ')}.`
        : `O pedido precisa de aprovação do Comercial: ${ocorrencias.map((o) => o.titulo).join('; ')}. Corrija ou solicite aprovação.`,
    }], atual());
  }

  // f) grava pelo fluxo normal (mesma transação, itens, regras e eventos), com origem OFFLINE
  try {
    const r = await criarPedido(usuario, entrada, {
      origem: 'OFFLINE',
      detalheCriacao: `Lançado offline em ${dataDoAparelho(body.lancado_em)} e sincronizado.`,
    });
    return { pedido: r.pedido, repetido: r.repetido };
  } catch (error) {
    // Número usado por outro pedido entre a conferência e a gravação.
    if (error instanceof HttpError && error.statusCode === 409 && /número de pedido já foi usado/.test(error.message)) {
      throw revisao([{ tipo: 'NUMERO_DUPLICADO', numero_interno: texto(body.numero_interno), mensagem: error.message }], atual());
    }
    throw error;
  }
}
