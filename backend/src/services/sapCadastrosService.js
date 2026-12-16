// Fase 1 — Carga de cadastros vindos do SAP (condições de pagamento, produtos, tabelas de preço,
// preços e clientes; na Fase 2 também estoque e títulos em aberto) por arquivo, no mesmo mecanismo de pastas já usado para os pedidos.
//
// LAYOUT PROVISÓRIO (a confirmar com a equipe do SAP): CSV com cabeçalho, separador ";",
// UTF-8. As colunas são identificadas pelo nome do cabeçalho (a ordem não importa).
// Detalhes e exemplos em docs/integracao-sap-cadastros.md e sap-files/cadastros/exemplos.
//
// Regras:
//   - Chave estável = código SAP de cada cadastro; preço = (código da tabela, código do produto).
//     Vigência é da tabela de preço (o modelo atual não tem vigência por item).
//   - Linha inválida é rejeitada e registrada; as demais linhas válidas do arquivo são gravadas.
//   - Erro estrutural (coluna obrigatória ausente, arquivo vazio, falha inesperada) não grava nada.
//   - Célula vazia mantém o valor atual (não apaga dado). Só inativa com ativo=N explícito.
//   - Carteira: o representante do SAP só é aplicado a cliente novo ou sem carteira; divergência
//     com a carteira atual vira aviso e fica registrada em clientes.representante_sap.
import { createHash } from 'node:crypto';
import { mkdir, readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { getPool } from '../db/pool.js';
import { agoraOperacao, dataValida } from '../utils/datas.js';
import { badRequest, conflict, notFound } from '../utils/http.js';
import { exigirAdmin } from './acesso.js';
import { prazoMedio } from './condicaoService.js';
import { sapRoot } from './sapService.js';
import { sapCadastrosAtivo } from '../config.js';

// Etapa 1: a sincronização de cadastros com o SAP está adiada. Produtos, preços e demais cadastros
// passam a ser mantidos no CRM pelo Admin; uma carga do SAP sobrescreveria esses dados. Só volta a
// processar com SAP_CADASTROS=ativo. O histórico das cargas antigas continua consultável.
function exigirCargaAtiva() {
  if (!sapCadastrosAtivo()) {
    throw conflict('A carga de cadastros do SAP está suspensa: produtos, preços e demais cadastros são mantidos no CRM pelo Admin.');
  }
}

export const cadastrosDir = () => join(sapRoot(), 'cadastros');
const pasta = (nome) => join(cadastrosDir(), nome);

// Ordem de processamento: dependências primeiro (clientes usam tabela e condição; preços usam tabela e produto).
export const TIPOS = {
  CONDICOES_PAGAMENTO: { obrigatorias: ['codigo', 'descricao'], opcionais: ['ativo', 'ordem'], chave: (r) => r.codigo },
  PRODUTOS: { obrigatorias: ['codigo', 'descricao'], opcionais: ['unidade', 'grupo', 'codigo_barras', 'ativo'], chave: (r) => r.codigo },
  TABELAS_PRECO: { obrigatorias: ['codigo', 'nome', 'vigencia_inicio'], opcionais: ['vigencia_fim', 'ativo'], chave: (r) => r.codigo },
  PRECOS: { obrigatorias: ['tabela', 'produto', 'preco'], opcionais: ['desconto_max_pct', 'ativo'], chave: (r) => `${r.tabela}/${r.produto}` },
  CLIENTES: {
    obrigatorias: ['codigo', 'razao_social'],
    opcionais: ['nome_fantasia', 'cnpj', 'inscricao_estadual', 'email', 'telefone', 'cep', 'endereco', 'rua', 'numero',
      'complemento', 'bairro', 'cidade', 'uf', 'tabela_preco', 'condicao_pagamento', 'representante', 'limite_credito',
      'ativo', 'bloqueado', 'ultima_compra'],
    chave: (r) => r.codigo,
  },
  // Fase 2 — posição de estoque por produto (cada linha vale sozinha).
  ESTOQUE: { obrigatorias: ['produto', 'quantidade'], opcionais: [], chave: (r) => r.produto },
  // Fase 2 — títulos em aberto: posição COMPLETA de todos os clientes. Só é aplicada se o arquivo
  // inteiro for válido; substitui a posição anterior e marca os títulos de todos os clientes
  // com código SAP como atualizados (cliente fora do arquivo = sem títulos em aberto).
  TITULOS: {
    obrigatorias: ['cliente', 'documento', 'vencimento', 'saldo'],
    opcionais: ['parcela', 'emissao', 'valor'],
    chave: (r) => `${r.cliente}/${r.documento}/${(r.parcela ?? '').trim() || '1'}`,
  },
};
const ORDEM_TIPOS = Object.keys(TIPOS);
const NOME_ARQUIVO_RE = /^[A-Za-z0-9._-]{1,150}\.(csv|txt)$/i;

export function tipoDoArquivo(nome) {
  const base = basename(String(nome)).toUpperCase();
  return ORDEM_TIPOS.find((t) => base.startsWith(`${t}_`) || base.startsWith(`${t}.`)) ?? null;
}

// ─── Leitura do CSV ──────────────────────────────────────────────────────────

const normalizarCabecalho = (v) => String(v).trim().normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  .replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');

export function lerCsv(conteudo) {
  const textoArquivo = String(conteudo).replace(/^﻿/, '');
  const linhas = [];
  let campo = '';
  let linha = [];
  let aspas = false;
  let numeroLinha = 1;
  let inicioLinha = 1;
  const separador = (textoArquivo.split(/\r?\n/, 1)[0].includes(';')) ? ';' : ',';
  const fecharLinha = () => {
    linha.push(campo);
    if (!(linha.length === 1 && linha[0].trim() === '')) linhas.push({ numero: inicioLinha, campos: linha });
    linha = [];
    campo = '';
  };
  for (let i = 0; i < textoArquivo.length; i += 1) {
    const ch = textoArquivo[i];
    if (aspas) {
      if (ch === '"' && textoArquivo[i + 1] === '"') { campo += '"'; i += 1; }
      else if (ch === '"') aspas = false;
      else { if (ch === '\n') numeroLinha += 1; campo += ch; }
    } else if (ch === '"' && campo === '') aspas = true;
    else if (ch === separador) { linha.push(campo); campo = ''; }
    else if (ch === '\r') { /* ignora */ }
    else if (ch === '\n') { fecharLinha(); numeroLinha += 1; inicioLinha = numeroLinha; }
    else campo += ch;
  }
  if (aspas) throw new Error('Aspas não fechadas no arquivo (arquivo truncado ou mal formado).');
  if (campo !== '' || linha.length) fecharLinha();
  return { separador, linhas };
}

// ─── Conversões ──────────────────────────────────────────────────────────────

const vazio = (v) => v == null || String(v).trim() === '';
const txt = (v) => (vazio(v) ? null : String(v).trim());

function numero(valor, campo) {
  let v = String(valor).trim().replace(/\s/g, '');
  if (v.includes(',')) v = v.replace(/\./g, '').replace(',', '.');
  if (!/^-?\d+(\.\d+)?$/.test(v)) throw new Error(`${campo} inválido: "${valor}".`);
  return Number(v);
}

function data(valor, campo) {
  const v = String(valor).trim();
  let iso = v;
  const br = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(v);
  if (br) iso = `${br[3]}-${br[2]}-${br[1]}`;
  if (!dataValida(iso)) throw new Error(`${campo} inválida: "${valor}" (use AAAA-MM-DD ou DD/MM/AAAA).`);
  return iso;
}

function booleano(valor, campo) {
  const v = String(valor).trim().toUpperCase();
  if (['S', 'SIM', '1', 'TRUE', 'A', 'ATIVO', 'Y'].includes(v)) return 1;
  if (['N', 'NAO', 'NÃO', '0', 'FALSE', 'I', 'INATIVO'].includes(v)) return 0;
  throw new Error(`${campo} inválido: "${valor}" (use S ou N).`);
}

function limitar(valor, max, campo) {
  if (valor != null && String(valor).length > max) throw new Error(`${campo} com mais de ${max} caracteres.`);
  return valor;
}

// ─── Gravação por tipo ───────────────────────────────────────────────────────
// Cada função recebe a linha já com cabeçalhos normalizados e devolve
// { resultado: 'INSERIDO' | 'ATUALIZADO' | 'INALTERADO', avisos: [] }.

async function atualizarCampos(conn, tabela, id, campos, chaveId = 'id') {
  const colunas = Object.keys(campos);
  if (!colunas.length) return false;
  const [r] = await conn.query(
    `UPDATE \`${tabela}\` SET ${colunas.map((c) => `\`${c}\` = ?`).join(', ')} WHERE \`${chaveId}\` = ?`,
    [...colunas.map((c) => campos[c]), id],
  );
  return r.changedRows > 0;
}

async function inserir(conn, tabela, campos) {
  const colunas = Object.keys(campos);
  const [r] = await conn.query(
    `INSERT INTO \`${tabela}\` (${colunas.map((c) => `\`${c}\``).join(', ')}) VALUES (${colunas.map(() => '?').join(', ')})`,
    colunas.map((c) => campos[c]),
  );
  return r.insertId;
}

const GRAVAR = {
  async CONDICOES_PAGAMENTO(conn, r) {
    const codigo = limitar(txt(r.codigo), 40, 'Código');
    const campos = { descricao: limitar(txt(r.descricao), 80, 'Descrição') };
    if (!vazio(r.ativo)) campos.ativa = booleano(r.ativo, 'Ativo');
    if (!vazio(r.ordem)) campos.ordem = Math.trunc(numero(r.ordem, 'Ordem'));
    let [[atual]] = await conn.query('SELECT id FROM condicoes_pagamento WHERE codigo_sap = ?', [codigo]);
    const avisos = [];
    if (!atual) {
      // Condição já existente no CRM (sem código) com a mesma descrição: vincula em vez de duplicar.
      [[atual]] = await conn.query('SELECT id FROM condicoes_pagamento WHERE codigo_sap IS NULL AND descricao = ?', [campos.descricao]);
      if (atual) {
        await conn.query('UPDATE condicoes_pagamento SET codigo_sap = ? WHERE id = ?', [codigo, atual.id]);
        avisos.push(`Condição "${campos.descricao}" já existente no CRM vinculada ao código ${codigo}.`);
        await atualizarCampos(conn, 'condicoes_pagamento', atual.id, campos);
        return { resultado: 'ATUALIZADO', avisos };
      }
      const [[mesmaDescricao]] = await conn.query('SELECT codigo_sap FROM condicoes_pagamento WHERE descricao = ?', [campos.descricao]);
      if (mesmaDescricao) throw new Error(`Descrição "${campos.descricao}" já usada pela condição de código ${mesmaDescricao.codigo_sap}.`);
      await inserir(conn, 'condicoes_pagamento', { codigo_sap: codigo, ordem: 500, prazo_medio_dias: prazoMedio(campos.descricao), ...campos });
      return { resultado: 'INSERIDO', avisos };
    }
    const mudou = await atualizarCampos(conn, 'condicoes_pagamento', atual.id, campos);
    return { resultado: mudou ? 'ATUALIZADO' : 'INALTERADO', avisos };
  },

  async PRODUTOS(conn, r, ctx) {
    const codigo = limitar(txt(r.codigo), 40, 'Código');
    const descricao = limitar(txt(r.descricao), 180, 'Descrição');
    const campos = { descricao, nome: descricao, sku: codigo };
    if (!vazio(r.unidade)) campos.unidade = limitar(txt(r.unidade).toUpperCase(), 10, 'Unidade');
    if (!vazio(r.grupo)) campos.categoria = limitar(txt(r.grupo), 100, 'Grupo');
    if (!vazio(r.codigo_barras)) campos.codigo_barras = limitar(txt(r.codigo_barras), 80, 'Código de barras');
    if (!vazio(r.ativo)) campos.ativo = booleano(r.ativo, 'Ativo');
    const [[atual]] = await conn.query('SELECT id FROM produtos WHERE codigo_sap = ?', [codigo]);
    if (!atual) {
      await inserir(conn, 'produtos', { codigo_sap: codigo, sincronizado_sap_em: ctx.agora, ...campos });
      return { resultado: 'INSERIDO', avisos: [] };
    }
    const mudou = await atualizarCampos(conn, 'produtos', atual.id, campos);
    await conn.query('UPDATE produtos SET sincronizado_sap_em = ? WHERE id = ?', [ctx.agora, atual.id]);
    return { resultado: mudou ? 'ATUALIZADO' : 'INALTERADO', avisos: [] };
  },

  async TABELAS_PRECO(conn, r) {
    const codigo = limitar(txt(r.codigo), 40, 'Código');
    const campos = {
      nome: limitar(txt(r.nome), 120, 'Nome'),
      vigencia_inicio: data(r.vigencia_inicio, 'Início da vigência'),
    };
    if (!vazio(r.vigencia_fim)) {
      campos.vigencia_fim = data(r.vigencia_fim, 'Fim da vigência');
      if (campos.vigencia_fim < campos.vigencia_inicio) throw new Error('Fim da vigência anterior ao início.');
    }
    if (!vazio(r.ativo)) campos.ativa = booleano(r.ativo, 'Ativo');
    let [[atual]] = await conn.query('SELECT id FROM tabelas_preco WHERE codigo_sap = ?', [codigo]);
    const avisos = [];
    if (!atual) {
      [[atual]] = await conn.query('SELECT id FROM tabelas_preco WHERE codigo_sap IS NULL AND nome = ?', [campos.nome]);
      if (atual) {
        await conn.query('UPDATE tabelas_preco SET codigo_sap = ? WHERE id = ?', [codigo, atual.id]);
        await atualizarCampos(conn, 'tabelas_preco', atual.id, campos);
        avisos.push(`Tabela "${campos.nome}" já existente no CRM vinculada ao código ${codigo}.`);
        return { resultado: 'ATUALIZADO', avisos };
      }
      await inserir(conn, 'tabelas_preco', { codigo_sap: codigo, ...campos });
      return { resultado: 'INSERIDO', avisos };
    }
    const mudou = await atualizarCampos(conn, 'tabelas_preco', atual.id, campos);
    return { resultado: mudou ? 'ATUALIZADO' : 'INALTERADO', avisos };
  },

  async PRECOS(conn, r) {
    const [[tabela]] = await conn.query('SELECT id FROM tabelas_preco WHERE codigo_sap = ?', [txt(r.tabela)]);
    if (!tabela) throw new Error(`Tabela de preço ${txt(r.tabela)} não cadastrada (envie antes o arquivo TABELAS_PRECO).`);
    const [[produto]] = await conn.query('SELECT id FROM produtos WHERE codigo_sap = ?', [txt(r.produto)]);
    if (!produto) throw new Error(`Produto ${txt(r.produto)} não cadastrado (envie antes o arquivo PRODUTOS).`);
    const preco = numero(r.preco, 'Preço');
    if (!(preco > 0) || preco >= 1e10) throw new Error(`Preço inválido: ${r.preco}.`);
    const campos = { preco_base: Math.round(preco * 100) / 100 };
    if (!vazio(r.desconto_max_pct)) {
      const desconto = numero(r.desconto_max_pct, 'Desconto máximo');
      if (desconto < 0 || desconto > 100) throw new Error('Desconto máximo deve estar entre 0 e 100.');
      campos.desconto_max_pct = desconto;
    }
    if (!vazio(r.ativo)) campos.ativo = booleano(r.ativo, 'Ativo');
    const [[atual]] = await conn.query(
      'SELECT id FROM tabela_preco_itens WHERE tabela_preco_id = ? AND produto_id = ?', [tabela.id, produto.id]);
    if (!atual) {
      await inserir(conn, 'tabela_preco_itens', { tabela_preco_id: tabela.id, produto_id: produto.id, ...campos });
      return { resultado: 'INSERIDO', avisos: [] };
    }
    const mudou = await atualizarCampos(conn, 'tabela_preco_itens', atual.id, campos);
    return { resultado: mudou ? 'ATUALIZADO' : 'INALTERADO', avisos: [] };
  },

  async CLIENTES(conn, r, ctx) {
    const codigo = limitar(txt(r.codigo), 40, 'Código');
    const razao = limitar(txt(r.razao_social), 160, 'Razão social');
    const campos = { razao_social: razao, nome: razao };
    const textos = {
      nome_fantasia: 160, inscricao_estadual: 60, email: 160, telefone: 30, cep: 20, endereco: 255, rua: 220,
      numero: 40, complemento: 120, bairro: 120, cidade: 120,
    };
    for (const [campo, max] of Object.entries(textos)) if (!vazio(r[campo])) campos[campo] = limitar(txt(r[campo]), max, campo);
    if (!vazio(r.cnpj)) {
      campos.cnpj = limitar(txt(r.cnpj), 20, 'CNPJ');
      campos.documento = campos.cnpj;
    }
    if (!vazio(r.uf)) {
      const uf = txt(r.uf).toUpperCase();
      if (!/^[A-Z]{2}$/.test(uf)) throw new Error(`UF inválida: "${r.uf}".`);
      campos.uf = uf;
    }
    if (!vazio(r.limite_credito)) campos.limite_credito = numero(r.limite_credito, 'Limite de crédito');
    if (!vazio(r.ativo)) {
      campos.ativo = booleano(r.ativo, 'Ativo');
      campos.status = campos.ativo ? 'ativo' : 'inativo';
    }
    if (!vazio(r.bloqueado)) campos.bloqueado = booleano(r.bloqueado, 'Bloqueado');
    if (!vazio(r.tabela_preco)) {
      const [[tabela]] = await conn.query('SELECT id FROM tabelas_preco WHERE codigo_sap = ?', [txt(r.tabela_preco)]);
      if (!tabela) throw new Error(`Tabela de preço ${txt(r.tabela_preco)} não cadastrada.`);
      campos.tabela_preco_id = tabela.id;
      campos.tabela_pelo_grupo = 0;
    }
    if (!vazio(r.condicao_pagamento)) {
      const [[condicao]] = await conn.query('SELECT descricao FROM condicoes_pagamento WHERE codigo_sap = ?', [txt(r.condicao_pagamento)]);
      if (!condicao) throw new Error(`Condição de pagamento ${txt(r.condicao_pagamento)} não cadastrada.`);
      campos.condicao_pagamento = condicao.descricao;
    }
    const ultimaCompra = ctx.colunas.has('ultima_compra') && !vazio(r.ultima_compra) ? data(r.ultima_compra, 'Última compra') : null;

    const avisos = [];
    let representante = null;
    const codigoRep = txt(r.representante);
    if (codigoRep) {
      [[representante]] = await conn.query('SELECT id, nome FROM usuarios WHERE codigo_representante_sap = ?', [codigoRep]);
      if (!representante) avisos.push(`Representante ${codigoRep} não cadastrado no CRM.`);
    }

    const [[atual]] = await conn.query('SELECT id, vendedor_id, vendedor_pelo_grupo FROM clientes WHERE codigo_sap = ? FOR UPDATE', [codigo]);
    let resultado;
    let clienteId;
    if (!atual) {
      const novo = { codigo_sap: codigo, status: 'ativo', ...campos };
      if (representante) novo.vendedor_id = representante.id;
      else avisos.push('Cliente novo sem carteira: vincule um representante.');
      clienteId = await inserir(conn, 'clientes', novo);
      resultado = 'INSERIDO';
    } else {
      clienteId = atual.id;
      if (representante && (!atual.vendedor_id || atual.vendedor_pelo_grupo)) {
        campos.vendedor_id = representante.id;
        campos.vendedor_pelo_grupo = 0;
        avisos.push(`Cliente sem carteira vinculado ao representante ${codigoRep}.`);
      } else if (!atual.vendedor_id) {
        // representante do SAP não existe no CRM (aviso já registrado acima): continua sem carteira
        if (codigoRep) avisos.push('Cliente continua sem carteira: vincule um representante.');
      } else if (codigoRep && Number(atual.vendedor_id) !== Number(representante?.id)) {
        avisos.push(`Divergência de carteira: SAP informa ${codigoRep}, CRM mantém o representante atual.`);
      }
      resultado = (await atualizarCampos(conn, 'clientes', atual.id, campos)) ? 'ATUALIZADO' : 'INALTERADO';
    }
    // Dados de controle (não contam como alteração do cadastro).
    const controle = { sincronizado_sap_em: ctx.agora };
    if (ctx.colunas.has('representante')) controle.representante_sap = codigoRep;
    if (ctx.colunas.has('ultima_compra')) {
      controle.ultima_compra_sap = ultimaCompra;
      controle.historico_compras_sap_em = ctx.agora;
    }
    if (!vazio(r.limite_credito)) controle.credito_atualizado_em = ctx.agora;
    await atualizarCampos(conn, 'clientes', clienteId, controle);
    return { resultado, avisos };
  },

  async ESTOQUE(conn, r, ctx) {
    const [[produto]] = await conn.query('SELECT id, estoque_atual FROM produtos WHERE codigo_sap = ?', [txt(r.produto)]);
    if (!produto) throw new Error(`Produto ${txt(r.produto)} não cadastrado.`);
    const qtd = numero(r.quantidade, 'Quantidade');
    if (qtd < 0 || qtd >= 1e9) throw new Error(`Quantidade inválida: ${r.quantidade}.`);
    const mudou = Number(produto.estoque_atual ?? NaN) !== qtd;
    await conn.query('UPDATE produtos SET estoque_atual = ?, estoque_atualizado_em = ? WHERE id = ?', [qtd, ctx.agora, produto.id]);
    return { resultado: mudou ? 'ATUALIZADO' : 'INALTERADO', avisos: [] };
  },

  async TITULOS(conn, r, ctx) {
    const [[cliente]] = await conn.query('SELECT id FROM clientes WHERE codigo_sap = ?', [txt(r.cliente)]);
    if (!cliente) throw new Error(`Cliente ${txt(r.cliente)} não cadastrado.`);
    const documento = limitar(txt(r.documento), 40, 'Documento');
    const parcela = limitar(txt(r.parcela) ?? '1', 10, 'Parcela');
    const vencimento = data(r.vencimento, 'Vencimento');
    const emissao = vazio(r.emissao) ? null : data(r.emissao, 'Emissão');
    const saldo = numero(r.saldo, 'Saldo');
    const valor = vazio(r.valor) ? saldo : numero(r.valor, 'Valor');
    if (saldo < 0 || valor < 0 || saldo >= 1e10 || valor >= 1e10) throw new Error('Valor ou saldo inválido.');
    await conn.query(
      `INSERT INTO titulos_abertos (cliente_id, documento, parcela, emissao, vencimento, valor, saldo, carga_id)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON DUPLICATE KEY UPDATE emissao = VALUES(emissao), vencimento = VALUES(vencimento), valor = VALUES(valor),
                               saldo = VALUES(saldo), carga_id = VALUES(carga_id)`,
      [cliente.id, documento, parcela, emissao, vencimento, valor, saldo, ctx.cargaId]);
    return { resultado: 'INSERIDO', avisos: [] };
  },
};

// ─── Processamento de um arquivo ─────────────────────────────────────────────

const CONTADOR = { INSERIDO: 'inseridos', ATUALIZADO: 'atualizados', INALTERADO: 'inalterados' };

function mensagemErro(error) {
  if (error?.sqlMessage) return `Erro do banco: ${error.sqlMessage}`.slice(0, 500);
  return String(error?.message ?? error).slice(0, 500);
}

async function processarConteudo({ tipo, arquivo, conteudo, origem, usuarioId, reprocessaCargaId = null }) {
  const pool = getPool();
  const hash = createHash('sha256').update(conteudo).digest('hex');
  const agora = agoraOperacao();
  const [ins] = await pool.query(
    `INSERT INTO sap_cargas (tipo, arquivo, hash_sha256, origem, reprocessa_carga_id, usuario_id, iniciado_em)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [tipo, arquivo, hash, origem, reprocessaCargaId, usuarioId, agora],
  );
  const cargaId = ins.insertId;
  const ocorrencias = [];
  const cont = { lidos: 0, inseridos: 0, atualizados: 0, inalterados: 0, rejeitados: 0, avisos: 0 };
  let status = 'SUCESSO';
  let mensagem = null;

  const [anterior] = await pool.query(
    "SELECT id FROM sap_cargas WHERE hash_sha256 = ? AND tipo = ? AND id <> ? AND status IN ('SUCESSO','PARCIAL') ORDER BY id DESC LIMIT 1",
    [hash, tipo, cargaId]);
  if (anterior.length) {
    ocorrencias.push({ nivel: 'AVISO', mensagem: `Conteúdo idêntico ao da carga ${anterior[0].id}; reprocessado sem duplicar registros.` });
  }

  const conn = await pool.getConnection();
  try {
    const { linhas } = lerCsv(conteudo.toString('utf8'));
    if (!linhas.length) throw Object.assign(new Error('Arquivo vazio.'), { estrutural: true });
    const cabecalho = linhas[0].campos.map(normalizarCabecalho);
    const definicao = TIPOS[tipo];
    const faltando = definicao.obrigatorias.filter((c) => !cabecalho.includes(c));
    if (faltando.length) {
      throw Object.assign(new Error(`Coluna(s) obrigatória(s) ausente(s): ${faltando.join(', ')}.`), { estrutural: true });
    }
    const conhecidas = new Set([...definicao.obrigatorias, ...definicao.opcionais]);
    const ignoradas = cabecalho.filter((c) => c && !conhecidas.has(c));
    if (ignoradas.length) ocorrencias.push({ nivel: 'AVISO', mensagem: `Coluna(s) ignorada(s): ${ignoradas.join(', ')}.` });
    const registros = linhas.slice(1);
    if (!registros.length) throw Object.assign(new Error('Arquivo sem registros (só o cabeçalho).'), { estrutural: true });

    const ctx = { agora, colunas: new Set(cabecalho), cargaId };
    // Chave repetida no mesmo arquivo: não dá para saber qual linha vale, então nenhuma é gravada.
    const linhasPorChave = new Map();
    for (const { numero, campos } of registros) {
      const reg = {};
      cabecalho.forEach((col, i) => { if (col) reg[col] = campos[i]; });
      let k = null;
      try { k = String(definicao.chave(reg)).trim().toUpperCase(); } catch { /* linha inválida: tratada abaixo */ }
      const chaveCompleta = k && k.split('/').every((p) => p && p !== 'UNDEFINED');
      if (chaveCompleta) linhasPorChave.set(k, [...(linhasPorChave.get(k) ?? []), numero]);
    }
    await conn.beginTransaction();
    for (const { numero: linhaNumero, campos } of registros) {
      cont.lidos += 1;
      const registro = {};
      cabecalho.forEach((col, i) => { if (col) registro[col] = campos[i]; });
      const bruto = campos.join(';').slice(0, 1000);
      let chave = null;
      try {
        if (campos.length !== cabecalho.length) {
          throw new Error(`Linha com ${campos.length} coluna(s); o cabeçalho tem ${cabecalho.length}.`);
        }
        for (const obrigatoria of definicao.obrigatorias) {
          if (vazio(registro[obrigatoria])) throw new Error(`Campo obrigatório vazio: ${obrigatoria}.`);
        }
        chave = String(definicao.chave(registro)).trim().toUpperCase();
        const mesmas = linhasPorChave.get(chave) ?? [];
        if (mesmas.length > 1) {
          throw new Error(`Chave ${chave} repetida no arquivo (linhas ${mesmas.join(', ')}); nenhuma delas foi gravada.`);
        }
        await conn.query('SAVEPOINT linha');
        try {
          const { resultado, avisos } = await GRAVAR[tipo](conn, registro, ctx);
          await conn.query('RELEASE SAVEPOINT linha');
          cont[CONTADOR[resultado]] += 1;
          for (const aviso of avisos) ocorrencias.push({ linha: linhaNumero, chave, nivel: 'AVISO', mensagem: aviso, conteudo: bruto });
        } catch (error) {
          await conn.query('ROLLBACK TO SAVEPOINT linha');
          throw error;
        }
      } catch (error) {
        if (error?.fatal) throw error; // conexão perdida etc.
        cont.rejeitados += 1;
        ocorrencias.push({ linha: linhaNumero, chave, nivel: 'ERRO', mensagem: mensagemErro(error), conteudo: bruto });
      }
    }
    if (tipo === 'TITULOS') {
      if (cont.rejeitados) {
        // Posição parcial de títulos levaria a crédito errado: não aplica nada.
        throw Object.assign(new Error(`Arquivo de títulos é uma posição completa: ${cont.rejeitados} linha(s) rejeitada(s), nada foi aplicado. Corrija e reenvie o arquivo inteiro.`),
          { estrutural: true, manterOcorrencias: true });
      }
      await conn.query('DELETE FROM titulos_abertos WHERE carga_id IS NULL OR carga_id <> ?', [cargaId]);
      await conn.query('UPDATE clientes SET titulos_atualizado_em = ? WHERE codigo_sap IS NOT NULL', [agora]);
    }
    await conn.commit();
    if (cont.rejeitados) {
      status = cont.rejeitados === cont.lidos ? 'FALHA' : 'PARCIAL';
      mensagem = status === 'FALHA'
        ? `Todas as ${cont.lidos} linha(s) foram rejeitadas; nada foi gravado.`
        : `${cont.rejeitados} de ${cont.lidos} linha(s) rejeitada(s). As linhas válidas foram gravadas.`;
    }
  } catch (error) {
    try { await conn.rollback(); } catch { /* conexão já sem transação */ }
    status = 'FALHA';
    mensagem = error?.estrutural ? error.message : `Carga interrompida, nada foi gravado: ${mensagemErro(error)}`;
    cont.inseridos = 0; cont.atualizados = 0; cont.inalterados = 0;
    ocorrencias.push({ nivel: 'ERRO', mensagem });
  } finally {
    conn.release();
  }

  cont.avisos = ocorrencias.filter((o) => o.nivel === 'AVISO').length;
  if (ocorrencias.length) {
    const valores = ocorrencias.slice(0, 5000).map((o) => [cargaId, o.linha ?? null, o.chave?.slice(0, 120) ?? null, o.nivel, o.mensagem.slice(0, 500), o.conteudo ?? null]);
    await pool.query('INSERT INTO sap_carga_ocorrencias (carga_id, linha, chave, nivel, mensagem, conteudo) VALUES ?', [valores]);
  }
  await pool.query(
    `UPDATE sap_cargas SET status = ?, mensagem = ?, lidos = ?, inseridos = ?, atualizados = ?, inalterados = ?,
            rejeitados = ?, avisos = ?, concluido_em = ? WHERE id = ?`,
    [status, mensagem, cont.lidos, cont.inseridos, cont.atualizados, cont.inalterados, cont.rejeitados, cont.avisos, agoraOperacao(), cargaId],
  );
  return cargaId;
}

// Guarda uma cópia do arquivo processado (para reprocessar e auditar) e tira da pasta de entrada.
async function arquivar(cargaId, caminhoOrigem, conteudo, nome) {
  const [[carga]] = await getPool().query('SELECT status FROM sap_cargas WHERE id = ?', [cargaId]);
  const destinoPasta = carga.status === 'FALHA' ? 'erro' : 'processados';
  await mkdir(pasta(destinoPasta), { recursive: true });
  const destino = join(destinoPasta, `${String(cargaId).padStart(6, '0')}_${nome}`);
  if (caminhoOrigem) await rename(caminhoOrigem, join(cadastrosDir(), destino));
  else await writeFile(join(cadastrosDir(), destino), conteudo);
  await getPool().query('UPDATE sap_cargas SET arquivo_guardado = ? WHERE id = ?', [destino.replace(/\\/g, '/'), cargaId]);
}

// Impede duas cargas ao mesmo tempo (pasta e envio manual).
async function comTrava(fn) {
  const conn = await getPool().getConnection();
  try {
    const [[{ ok }]] = await conn.query("SELECT GET_LOCK('crm_sap_cadastros', 0) AS ok");
    if (ok !== 1) throw conflict('Já existe uma carga de cadastros em andamento. Aguarde e tente novamente.');
    try {
      return await fn();
    } finally {
      await conn.query("SELECT RELEASE_LOCK('crm_sap_cadastros')");
    }
  } finally {
    conn.release();
  }
}

// Processa todos os arquivos da pasta de entrada, na ordem das dependências.
export async function processarPastaEntrada({ usuarioId = null } = {}) {
  exigirCargaAtiva();
  return comTrava(async () => {
    await mkdir(pasta('entrada'), { recursive: true });
    const nomes = (await readdir(pasta('entrada'), { withFileTypes: true }))
      .filter((d) => d.isFile() && NOME_ARQUIVO_RE.test(d.name))
      .map((d) => d.name);
    const ignorados = nomes.filter((n) => !tipoDoArquivo(n));
    const validos = nomes.filter((n) => tipoDoArquivo(n))
      .sort((a, b) => ORDEM_TIPOS.indexOf(tipoDoArquivo(a)) - ORDEM_TIPOS.indexOf(tipoDoArquivo(b)) || a.localeCompare(b));
    const cargas = [];
    for (const nome of validos) {
      const caminho = join(pasta('entrada'), nome);
      const conteudo = await readFile(caminho);
      const cargaId = await processarConteudo({ tipo: tipoDoArquivo(nome), arquivo: nome, conteudo, origem: 'PASTA', usuarioId });
      await arquivar(cargaId, caminho, conteudo, nome);
      cargas.push(await obterCargaResumo(cargaId));
    }
    return { cargas, ignorados };
  });
}

export async function enviarArquivo(usuario, body) {
  exigirAdmin(usuario);
  exigirCargaAtiva();
  const nome = basename(String(body.fileName ?? body.arquivo ?? ''));
  if (!NOME_ARQUIVO_RE.test(nome)) throw badRequest('Nome de arquivo inválido. Use, por exemplo, CLIENTES_20261210.csv.');
  const tipo = tipoDoArquivo(nome);
  if (!tipo) throw badRequest(`O nome do arquivo deve começar com o tipo: ${ORDEM_TIPOS.join(', ')}.`);
  const conteudo = Buffer.from(String(body.contentBase64 ?? ''), 'base64');
  if (!conteudo.length) throw badRequest('Arquivo vazio.');
  if (conteudo.length > 10 * 1024 * 1024) throw badRequest('Arquivo acima de 10 MB.');
  return comTrava(async () => {
    const cargaId = await processarConteudo({ tipo, arquivo: nome, conteudo, origem: 'ENVIO_MANUAL', usuarioId: usuario.id });
    await arquivar(cargaId, null, conteudo, nome);
    return obterCarga(usuario, cargaId);
  });
}

export async function processarPasta(usuario) {
  exigirAdmin(usuario);
  return processarPastaEntrada({ usuarioId: usuario.id });
}

export async function reprocessarCarga(usuario, cargaId) {
  exigirAdmin(usuario);
  exigirCargaAtiva();
  const [[carga]] = await getPool().query('SELECT * FROM sap_cargas WHERE id = ?', [cargaId]);
  if (!carga) throw notFound('Carga não encontrada.');
  if (!carga.arquivo_guardado) throw conflict('O arquivo desta carga não foi guardado; envie o arquivo novamente.');
  const caminho = join(cadastrosDir(), carga.arquivo_guardado);
  if (!caminho.startsWith(cadastrosDir())) throw badRequest('Caminho inválido.');
  let conteudo;
  try {
    conteudo = await readFile(caminho);
  } catch {
    throw conflict('Arquivo da carga não encontrado na pasta de cadastros; envie o arquivo novamente.');
  }
  return comTrava(async () => {
    const novaId = await processarConteudo({
      tipo: carga.tipo, arquivo: carga.arquivo, conteudo, origem: 'REPROCESSAMENTO', usuarioId: usuario.id, reprocessaCargaId: carga.id,
    });
    await getPool().query('UPDATE sap_cargas SET arquivo_guardado = ? WHERE id = ?', [carga.arquivo_guardado, novaId]);
    return obterCarga(usuario, novaId);
  });
}

// ─── Consultas ───────────────────────────────────────────────────────────────

async function obterCargaResumo(cargaId) {
  const [[carga]] = await getPool().query(
    `SELECT sc.*, u.nome AS usuario_nome FROM sap_cargas sc LEFT JOIN usuarios u ON u.id = sc.usuario_id WHERE sc.id = ?`, [cargaId]);
  return carga;
}

export async function listarCargas(usuario, searchParams) {
  exigirAdmin(usuario);
  const limite = Math.min(Math.max(Number(searchParams.get('limit')) || 50, 1), 500);
  const [cargas] = await getPool().query(
    `SELECT sc.*, u.nome AS usuario_nome FROM sap_cargas sc LEFT JOIN usuarios u ON u.id = sc.usuario_id
      ORDER BY sc.id DESC LIMIT ?`, [limite]);
  await mkdir(pasta('entrada'), { recursive: true });
  const pendentes = (await readdir(pasta('entrada'), { withFileTypes: true })).filter((d) => d.isFile()).map((d) => d.name);
  const [divergencias] = await getPool().query(
    `SELECT c.id, c.codigo_sap, c.razao_social, c.representante_sap, u.codigo_representante_sap AS vendedor_codigo, u.nome AS vendedor_nome
       FROM clientes c JOIN usuarios u ON u.id = c.vendedor_id
      WHERE c.representante_sap IS NOT NULL AND (u.codigo_representante_sap IS NULL OR u.codigo_representante_sap <> c.representante_sap)
      ORDER BY c.razao_social LIMIT 500`);
  const [semCarteira] = await getPool().query(
    'SELECT id, codigo_sap, razao_social, representante_sap FROM clientes WHERE vendedor_id IS NULL ORDER BY razao_social LIMIT 500');
  return { cargas, pendentes, divergencias, sem_carteira: semCarteira, pasta: cadastrosDir(), tipos: ORDEM_TIPOS };
}

export async function obterCarga(usuario, cargaId) {
  exigirAdmin(usuario);
  const carga = await obterCargaResumo(cargaId);
  if (!carga) throw notFound('Carga não encontrada.');
  const [ocorrencias] = await getPool().query(
    'SELECT id, linha, chave, nivel, mensagem, conteudo FROM sap_carga_ocorrencias WHERE carga_id = ? ORDER BY nivel, linha, id', [cargaId]);
  return { carga, ocorrencias };
}
