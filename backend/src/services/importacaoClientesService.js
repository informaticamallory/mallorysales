// Importação do cadastro de clientes (exportação do portal/SAP: "Portal - cadastro clientes").
// - Chave: código SAP do cliente (coluna "Cliente"). Cliente que já existe é atualizado; o que é novo é criado.
//   Célula vazia na planilha não apaga o que já está no CRM.
// - Endereço vem numa linha só (cortada em 30 caracteres no SAP): é separado em rua, número, complemento e bairro.
// - Grupo: coluna "Região" (NORTE, NORDESTE...); grupo que não existe é criado sem representante e sem tabela.
// - Representante: coluna "Eqp. Vendas" = código SAP do representante no CRM. Código que não existe: cliente sem representante.
// - Ordem de busca do preço (hierarquia do SAP): A925 (o próprio cliente) → Plataforma (PL) → Grp Sup. (GS) → Area Dist.;
//   PL, GS e área ficam guardados no cliente (migração 021); entram na busca as tabelas que já existem, e as que
//   vierem depois na importação de preços ligam o cliente sozinhas. A primeira vira a tabela do cadastro.
// - IMPORTAR_EMAILS_CLIENTES=nao (só no .env local/homologação) importa sem os e-mails, para nenhum teste chegar a cliente real.
// Primeiro a prévia (nada é gravado); depois "aplicar" grava as linhas sem erro, numa transação.
import { getPool } from '../db/pool.js';
import { separarEndereco } from '../utils/enderecoSap.js';
import { exigirAdmin } from './acesso.js';
import { registrarEvento } from './adminCadastrosService.js';
import { codigoTabela, dataCelula, lerMatriz, linhasPublicas, resumir, texto } from './importacaoPrecosService.js';

const LOTE = 500;
const so = (v) => texto(v).replace(/\D/g, '');
const corta = (v, n) => { const s = texto(v); return s ? s.slice(0, n) : null; };

function documento(v) {
  const d = so(v);
  if (d.length === 14) return d.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
  if (d.length === 11) return d.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
  return null;
}

// Campos do cadastro que a planilha preenche (rótulo para a prévia e o histórico).
const CAMPOS = {
  razao_social: 'razão social', nome_fantasia: 'nome fantasia', cnpj: 'CNPJ', inscricao_estadual: 'inscrição estadual',
  cep: 'CEP', rua: 'rua', numero: 'número', complemento: 'complemento', bairro: 'bairro', cidade: 'cidade', uf: 'UF',
  telefone: 'telefone', email: 'e-mail', condicao_pagamento: 'condição de pagamento', forma_pagamento: 'forma de pagamento',
  data_cadastro: 'data de cadastro', representante_sap: 'cód. representante', vendedor_id: 'representante', grupo_id: 'grupo',
  sap_plataforma: 'plataforma (PL)', sap_grp_sup: 'grupo superior (GS)', sap_area_dist: 'área de distribuição',
};

async function analisar(conn, body) {
  const { idx, dados } = lerMatriz(body, ['CLIENTE', 'DESCCLIENTE', 'CNPJ'],
    '"Cliente", "Desc. Cliente" e "CNPJ" (cadastro de clientes do portal)');
  const col = (l, nome) => (idx[nome] == null ? '' : texto(l[idx[nome]]));
  const semEmails = String(process.env.IMPORTAR_EMAILS_CLIENTES ?? '').toLowerCase() === 'nao';

  const [clientes] = await conn.query(
    `SELECT id, codigo_sap, ${Object.keys(CAMPOS).join(', ')}, tabela_preco_id, vendedor_pelo_grupo, tabela_pelo_grupo
       FROM clientes WHERE codigo_sap IS NOT NULL`);
  const clientePorCodigo = new Map(clientes.map((c) => [codigoTabela(c.codigo_sap), c]));
  const [usuarios] = await conn.query('SELECT id, nome, codigo_representante_sap AS codigo FROM usuarios WHERE codigo_representante_sap IS NOT NULL AND ativo = 1');
  const repPorCodigo = new Map(usuarios.map((u) => [String(u.codigo).trim().toUpperCase(), u]));
  const [tabelas] = await conn.query('SELECT id, codigo_sap FROM tabelas_preco WHERE codigo_sap IS NOT NULL');
  const tabelaPorCodigo = new Map(tabelas.map((t) => [codigoTabela(t.codigo_sap), t]));
  const [grupos] = await conn.query('SELECT id, nome FROM grupos_clientes');
  const grupoPorNome = new Map(grupos.map((g) => [String(g.nome).trim().toUpperCase(), g]));
  const gruposNovos = new Set();
  const [atuais] = await conn.query('SELECT cliente_id, tabela_preco_id FROM cliente_tabelas_preco ORDER BY cliente_id, ordem');
  const listaAtual = new Map();
  for (const a of atuais) listaAtual.set(a.cliente_id, [...(listaAtual.get(a.cliente_id) ?? []), a.tabela_preco_id]);

  const vistos = new Map();
  const resultado = [];
  for (const { linha, l } of dados) {
    const codigo = codigoTabela(col(l, 'CLIENTE'));
    const erros = [];
    const avisos = [];
    if (!codigo) erros.push('Código do cliente vazio.');
    else if (vistos.has(codigo)) erros.push(`Cliente ${codigo} repetido (já está na linha ${vistos.get(codigo)}).`);
    else vistos.set(codigo, linha);
    const razao = corta(col(l, 'DESCCLIENTE'), 160);
    if (!razao) erros.push('Desc. Cliente (razão social) vazia.');
    const doc = documento(col(l, 'CNPJ')) ?? documento(col(l, 'CPF'));
    if (!doc) avisos.push(`CNPJ "${col(l, 'CNPJ')}" inválido: fica sem CNPJ.`);
    const cepD = so(col(l, 'CEP'));
    const end = separarEndereco(col(l, 'ENDERECO'));
    if (end.rua && !end.numero) avisos.push('Endereço sem número identificado (texto cortado no SAP): confira no cadastro.');
    const data = dataCelula(col(l, 'DTCRIACAO'));
    const codRep = col(l, 'EQPVENDAS').toUpperCase();
    const rep = codRep ? repPorCodigo.get(codRep) : null;
    if (codRep && !rep) avisos.push(`Representante ${codRep} não está no CRM: cliente fica sem representante.`);

    const regiao = corta(col(l, 'REGIAO').toUpperCase(), 160);
    const grupo = regiao ? grupoPorNome.get(regiao) : null;
    if (regiao && !grupo) gruposNovos.add(regiao);

    const novo = {
      razao_social: razao,
      nome_fantasia: corta(col(l, 'NOME2'), 160),
      cnpj: doc,
      inscricao_estadual: corta(col(l, 'INSCESTADUAL'), 60),
      cep: cepD.length === 8 ? `${cepD.slice(0, 5)}-${cepD.slice(5)}` : null,
      rua: corta(end.rua, 220), numero: corta(end.numero, 40), complemento: corta(end.complemento, 120), bairro: corta(end.bairro, 120),
      cidade: corta(col(l, 'LOCAL'), 120),
      uf: /^[A-Z]{2}$/.test(col(l, 'UF').toUpperCase()) ? col(l, 'UF').toUpperCase() : null,
      telefone: corta(so(col(l, 'TELEFONE')), 30),
      email: semEmails ? null : corta(col(l, 'EMAIL').toLowerCase(), 160),
      condicao_pagamento: corta(col(l, 'CONDPGTO'), 80),
      forma_pagamento: corta(col(l, 'FORMADEPGTO'), 80),
      data_cadastro: data || null,
      representante_sap: corta(codRep, 30),
      vendedor_id: rep?.id ?? null,
      grupo_id: grupo?.id ?? null, // grupo novo: preenchido ao gravar
    };

    // Ordem de busca do preço: A925 (cliente) → PL → GS → área
    const [pl, gs, area] = [col(l, 'PLATAFORMA'), col(l, 'GRPSUP'), col(l, 'AREADIST')].map((v) => codigoTabela(v).slice(0, 40) || null);
    novo.sap_plataforma = pl; novo.sap_grp_sup = gs; novo.sap_area_dist = area;
    const chaves = [codigo, pl, gs, area].filter(Boolean);
    const busca = [...new Set(chaves)].map((c) => ({ c, t: tabelaPorCodigo.get(c) }));
    const semPreco = busca.filter((b) => !b.t && b.c !== codigo).map((b) => b.c);
    if (semPreco.length) avisos.push(`Sem tabela de preço ainda: ${semPreco.join(', ')} (o cliente é ligado sozinho quando esses preços forem importados).`);
    const ids = busca.filter((b) => b.t).map((b) => b.t.id);
    const ordem = busca.filter((b) => b.t).map((b) => b.c).join(' → ') || '—';

    const atual = codigo ? clientePorCodigo.get(codigo) : null;
    const mudancas = [];
    if (atual) {
      if (regiao && (!grupo || atual.grupo_id !== grupo.id)) mudancas.push(`grupo: ${regiao}`);
      for (const [campo, rotulo] of Object.entries(CAMPOS)) {
        if (campo === 'grupo_id') continue;
        const v = novo[campo];
        if (v == null) continue; // célula vazia não apaga
        const a = atual[campo] == null ? null : campo === 'data_cadastro' ? String(atual[campo]).slice(0, 10) : String(atual[campo]);
        if (String(v) !== a) mudancas.push(rotulo);
      }
      const idsAtual = listaAtual.get(atual.id) ?? [];
      if (ids.length && (idsAtual.length !== ids.length || idsAtual.some((id, i) => id !== ids[i]))) mudancas.push(`ordem de busca: ${ordem}`);
    }
    const acao = erros.length ? 'ERRO' : !atual ? 'CRIAR' : mudancas.length ? 'ATUALIZAR' : 'SEM_MUDANCA';
    resultado.push({
      linha, codigo, nome: razao ?? '', acao, mudancas: acao === 'CRIAR' ? [] : mudancas, erros, avisos,
      novo, atual, ids, ordem, regiao, rep: rep ? `${rep.codigo} - ${rep.nome}` : codRep ? `${codRep} (não cadastrado)` : '—',
      endereco: [end.rua, end.numero, end.complemento, end.bairro].filter(Boolean).join(' · ') || '—', original: col(l, 'ENDERECO'),
    });
  }
  return { resultado, semEmails, gruposNovos };
}

const publico = (x) => ({
  linha: x.linha, codigo: x.codigo, nome: x.nome, acao: x.acao, mudancas: x.mudancas, erros: x.erros, avisos: x.avisos,
  tabela: x.ordem, representante: [x.regiao && `Grupo ${x.regiao}`, x.rep].filter(Boolean).join(' · '), endereco: x.endereco, endereco_original: x.original,
});

async function inserirEmLotes(conn, sql, valores) {
  for (let i = 0; i < valores.length; i += LOTE) await conn.query(sql, [valores.slice(i, i + LOTE)]);
}

export async function importarClientes(usuario, body = {}, modo = 'previa') {
  exigirAdmin(usuario);
  const conn = await getPool().getConnection();
  try {
    const { resultado, semEmails, gruposNovos } = await analisar(conn, body);
    const resumo = resumir(resultado);
    const vista = linhasPublicas(resultado, publico);
    const avisos = [...vista.avisos];
    if (semEmails) avisos.unshift('Este ambiente importa sem e-mails (IMPORTAR_EMAILS_CLIENTES=nao): nenhum e-mail de teste chega a cliente real.');
    const semNumero = resultado.filter((x) => x.acao !== 'ERRO' && x.novo.rua && !x.novo.numero).length;
    if (gruposNovos.size) avisos.push(`Grupo(s) novo(s), criados sem representante e sem tabela: ${[...gruposNovos].join(', ')}.`);
    if (semNumero) avisos.push(`${semNumero} endereço(s) sem número identificado (o SAP corta o texto em 30 caracteres): confira no cadastro.`);
    if (modo !== 'aplicar') return { modo: 'previa', resumo, linhas: vista.linhas, avisos };

    const arquivo = texto(body.nome_arquivo);
    const campos = Object.keys(CAMPOS);
    await conn.beginTransaction();
    try {
      // 0) Grupos novos (Região) — sem representante e sem tabela, para não mudar o cliente
      const usados = new Set(resultado.filter((x) => x.acao === 'CRIAR' || x.acao === 'ATUALIZAR').map((x) => x.regiao));
      const idGrupo = new Map();
      for (const nome of gruposNovos) {
        if (!usados.has(nome)) continue;
        const [r] = await conn.query('INSERT INTO grupos_clientes (nome, ativo, criado_por, atualizado_por) VALUES (?, 1, ?, ?)', [nome, usuario.id, usuario.id]);
        idGrupo.set(nome, r.insertId);
        await registrarEvento(conn, usuario, 'grupo_cliente', r.insertId, 'CRIADO', null, { nome, arquivo });
      }
      for (const x of resultado) if (x.novo && x.novo.grupo_id == null && idGrupo.has(x.regiao)) x.novo.grupo_id = idGrupo.get(x.regiao);

      // 1) Clientes novos, em lotes
      const novos = resultado.filter((x) => x.acao === 'CRIAR');
      await inserirEmLotes(conn,
        `INSERT INTO clientes (codigo_sap, nome, documento, ${campos.join(', ')}, ativo, status, vendedor_pelo_grupo, tabela_pelo_grupo) VALUES ?`,
        novos.map((x) => [x.codigo, x.novo.razao_social, x.novo.cnpj, ...campos.map((c) => x.novo[c]), 1, 'ativo', 0, 0]));
      const idPorCodigo = new Map();
      for (let i = 0; i < novos.length; i += LOTE) {
        const [rows] = await conn.query('SELECT id, codigo_sap FROM clientes WHERE codigo_sap IN (?)', [novos.slice(i, i + LOTE).map((x) => x.codigo)]);
        for (const r of rows) idPorCodigo.set(codigoTabela(r.codigo_sap), r.id);
      }
      for (const x of novos) x.id = idPorCodigo.get(x.codigo);

      // 2) Clientes existentes: só os campos que vieram preenchidos
      const alterados = resultado.filter((x) => x.acao === 'ATUALIZAR');
      for (const x of alterados) {
        x.id = x.atual.id;
        const sets = campos.filter((c) => x.novo[c] != null).map((c) => [c, x.novo[c]]);
        if (x.novo.razao_social) sets.push(['nome', x.novo.razao_social]);
        if (x.novo.cnpj) sets.push(['documento', x.novo.cnpj]);
        if (x.novo.vendedor_id) sets.push(['vendedor_pelo_grupo', 0]);
        if (sets.length) await conn.query(`UPDATE clientes SET ${sets.map(([c]) => `${c} = ?`).join(', ')} WHERE id = ?`, [...sets.map(([, v]) => v), x.id]);
      }

      // 3) Ordem de busca do preço (só de quem mudou e tem tabela)
      const comBusca = [...novos, ...alterados].filter((x) => x.ids.length);
      const trocar = comBusca.filter((x) => x.acao === 'CRIAR' || x.mudancas.some((m) => m.startsWith('ordem de busca')));
      for (let i = 0; i < trocar.length; i += LOTE) {
        await conn.query('DELETE FROM cliente_tabelas_preco WHERE cliente_id IN (?)', [trocar.slice(i, i + LOTE).map((x) => x.id)]);
      }
      await inserirEmLotes(conn, 'INSERT INTO cliente_tabelas_preco (cliente_id, tabela_preco_id, ordem) VALUES ?',
        trocar.flatMap((x) => x.ids.map((id, j) => [x.id, id, j + 1])));
      for (const x of trocar) await conn.query('UPDATE clientes SET tabela_preco_id = ?, tabela_pelo_grupo = 0 WHERE id = ?', [x.ids[0], x.id]);

      // 4) Histórico: um evento por cliente criado/atualizado
      await inserirEmLotes(conn, 'INSERT INTO cadastro_eventos (entidade, entidade_id, acao, antes, depois, usuario_id) VALUES ?',
        [...novos, ...alterados].map((x) => ['cliente_cadastro', String(x.id), 'IMPORTADO', null,
          JSON.stringify({ arquivo, acao: x.acao, mudancas: x.mudancas, tabelas_busca: x.ordem }), usuario?.id ?? null]));
      await conn.commit();
    } catch (e) {
      await conn.rollback();
      throw e;
    }
    return { modo: 'aplicar', resumo, linhas: vista.linhas, avisos };
  } finally {
    conn.release();
  }
}
