// Árvore da equipe (Minha carteira): Gerente → Equipe (um código SAP cada, ex.: BH2 Nordeste 1) → Representante →
// Clientes. O Gerente vê só a dele; o Admin (visão total) vê todos os gerentes. Representante não usa esta árvore.
// Valores = pedidos que contam como compra (mesma regra da árvore de grupos) no período.
import { getPool } from '../db/pool.js';
import { forbidden, notFound } from '../utils/http.js';
import { noEscopo } from './acesso.js';
import { periodo, SQL_COMPRA, SQL_DATA } from './grupoService.js';

const num = (v) => Number(v ?? 0);

export async function arvoreEquipe(usuario, searchParams) {
  if (!usuario.visaoTotal && usuario.perfil !== 'GERENTE') throw forbidden('A árvore da equipe é para Gerentes e Admin.');
  const { de, ate } = periodo(searchParams);
  const pool = getPool();
  const [gerentes] = await pool.query(
    `SELECT u.id, u.nome, u.nome_contato, u.codigo_representante_sap FROM usuarios u
      WHERE u.ativo = 1 AND u.perfil = 'GERENTE' ${usuario.visaoTotal ? '' : 'AND u.id = ?'}
        AND (u.id = ? OR EXISTS (SELECT 1 FROM gerente_equipes e WHERE e.gerente_id = u.id AND e.ativo = 1)
             OR EXISTS (SELECT 1 FROM usuarios r WHERE r.gerente_id = u.id AND r.ativo = 1))
      ORDER BY COALESCE(u.nome_contato, u.nome)`,
    usuario.visaoTotal ? [usuario.id] : [usuario.id, usuario.id]);
  if (!gerentes.length) return { periodo: { de, ate }, gerentes: [] };
  const ids = gerentes.map((g) => g.id);
  const [equipes] = await pool.query('SELECT gerente_id, codigo_sap, nome, regiao FROM gerente_equipes WHERE ativo = 1 AND gerente_id IN (?) ORDER BY id', [ids]);
  const [reps] = await pool.query(
    `SELECT r.id, r.nome, r.nome_contato, r.codigo_representante_sap, r.uf_regiao, r.gerente_id, r.equipe_sap
       FROM usuarios r WHERE r.ativo = 1 AND r.gerente_id IN (?) ORDER BY COALESCE(r.nome_contato, r.nome)`, [ids]);
  const pessoas = [...ids, ...reps.map((r) => r.id)];
  const [clientes] = await pool.query('SELECT vendedor_id, COUNT(*) AS n FROM clientes WHERE vendedor_id IN (?) GROUP BY vendedor_id', [pessoas]);
  const [vendas] = await pool.query(
    `SELECT p.vendedor_id, COUNT(*) AS pedidos, COALESCE(SUM(p.valor_total), 0) AS valor FROM pedidos p
      WHERE p.vendedor_id IN (?) AND ${SQL_COMPRA} AND ${SQL_DATA} BETWEEN ? AND ? GROUP BY p.vendedor_id`, [pessoas, de, ate]);
  const nCli = new Map(clientes.map((c) => [c.vendedor_id, num(c.n)]));
  const venda = new Map(vendas.map((v) => [v.vendedor_id, { pedidos: num(v.pedidos), valor: num(v.valor) }]));
  const pessoa = (u) => ({
    id: u.id, nome: u.nome_contato || u.nome, representacao: u.nome_contato ? u.nome : null, codigo: u.codigo_representante_sap ?? null,
    uf_regiao: u.uf_regiao ?? null, clientes: nCli.get(u.id) ?? 0, pedidos: venda.get(u.id)?.pedidos ?? 0, valor: venda.get(u.id)?.valor ?? 0,
  });
  const somar = (lista) => lista.reduce((t, r) => ({ clientes: t.clientes + r.clientes, pedidos: t.pedidos + r.pedidos, valor: t.valor + r.valor }),
    { clientes: 0, pedidos: 0, valor: 0 });

  return {
    periodo: { de, ate },
    gerentes: gerentes.map((g) => {
      const minhas = equipes.filter((e) => e.gerente_id === g.id);
      const codigos = new Set(minhas.map((e) => e.codigo_sap));
      const daEquipe = reps.filter((r) => r.gerente_id === g.id);
      const grupos = minhas.map((e) => {
        const lista = daEquipe.filter((r) => r.equipe_sap === e.codigo_sap).map(pessoa);
        return { codigo: e.codigo_sap, nome: e.nome, regiao: e.regiao, representantes: lista, totais: somar(lista) };
      });
      const soltos = daEquipe.filter((r) => !r.equipe_sap || !codigos.has(r.equipe_sap)).map(pessoa);
      if (soltos.length) grupos.push({ codigo: null, nome: 'Outros representantes', regiao: null, representantes: soltos, totais: somar(soltos) });
      const propria = pessoa(g);
      return {
        id: g.id, nome: g.nome_contato || g.nome, codigo: g.codigo_representante_sap ?? null, equipes: grupos,
        carteira_propria: propria.clientes ? propria : null,
        totais: somar([...grupos.flatMap((x) => x.representantes), ...(propria.clientes ? [propria] : [])]),
      };
    }),
  };
}

// Clientes de um representante da árvore (carregados ao abrir o nó).
export async function clientesDoRepresentante(usuario, repId, searchParams) {
  const id = Number(repId);
  if (!Number.isInteger(id) || id <= 0 || !noEscopo(usuario, id)) throw notFound('Representante não encontrado.');
  const { de, ate } = periodo(searchParams);
  const [rows] = await getPool().query(
    `SELECT c.id, COALESCE(c.nome_fantasia, c.razao_social, c.nome) AS nome, c.cidade, c.uf, c.ultima_compra_sap,
            (SELECT COALESCE(SUM(p.valor_total), 0) FROM pedidos p WHERE p.cliente_id = c.id AND ${SQL_COMPRA} AND ${SQL_DATA} BETWEEN ? AND ?) AS valor,
            (SELECT MAX(${SQL_DATA}) FROM pedidos p WHERE p.cliente_id = c.id AND ${SQL_COMPRA}) AS ultima_crm
       FROM clientes c WHERE c.vendedor_id = ? ORDER BY valor DESC, nome LIMIT 2000`, [de, ate, id]);
  return {
    periodo: { de, ate },
    clientes: rows.map((c) => ({
      id: c.id, nome: c.nome, cidade: c.cidade ?? null, uf: c.uf ?? null, valor: num(c.valor),
      ultima_compra: [c.ultima_crm, c.ultima_compra_sap].filter(Boolean).map((d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10))).sort().pop() ?? null,
    })),
  };
}
