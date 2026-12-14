import { forbidden, notFound } from '../utils/http.js';
import { pode } from '../auth/permissoes.js';

// Regras de carteira:
//   - VENDEDOR: só clientes com clientes.vendedor_id = ele e só pedidos com pedidos.vendedor_id = ele.
//   - GERENTE: a própria carteira e a da equipe pela cadeia usuarios.gerente_id (Gerente → Analistas → Representantes).
//   - ADMIN: todas as carteiras.
// A identidade sempre vem do token (usuarioDaRequisicao), nunca de dados enviados pelo navegador.

export const idsCarteira = (usuario) => (usuario.carteiraIds?.length ? usuario.carteiraIds : [usuario.id]);

export function noEscopo(usuario, vendedorId) {
  return usuario.visaoTotal || idsCarteira(usuario).includes(Number(vendedorId));
}

function filtro(usuario, coluna) {
  return usuario.visaoTotal ? { sql: '', params: [] } : { sql: `${coluna} IN (?)`, params: [idsCarteira(usuario)] };
}

export const filtroCarteiraClientes = (usuario, alias = 'clientes') => filtro(usuario, `${alias}.vendedor_id`);
export const filtroCarteiraPedidos = (usuario, alias = 'p') => filtro(usuario, `${alias}.vendedor_id`);

// Carrega o cliente se ele pertence à carteira do usuário. Fora da carteira responde 404
// (não revela se o registro existe).
export async function clienteDaCarteira(conn, usuario, clienteId, { paraAtualizar = false } = {}) {
  const id = Number(clienteId);
  if (!Number.isInteger(id) || id <= 0) throw notFound('Cliente não encontrado.');
  const [[cliente]] = await conn.query(`SELECT * FROM clientes WHERE id = ? LIMIT 1${paraAtualizar ? ' FOR UPDATE' : ''}`, [id]);
  if (!cliente || !noEscopo(usuario, cliente.vendedor_id)) throw notFound('Cliente não encontrado.');
  return cliente;
}

export async function pedidoDaCarteira(conn, usuario, pedidoId, { paraAtualizar = false } = {}) {
  const id = Number(pedidoId);
  if (!Number.isInteger(id) || id <= 0) throw notFound('Pedido não encontrado.');
  const [[pedido]] = await conn.query(`SELECT * FROM pedidos WHERE id = ? LIMIT 1${paraAtualizar ? ' FOR UPDATE' : ''}`, [id]);
  if (!pedido || !noEscopo(usuario, pedido.vendedor_id)) throw notFound('Pedido não encontrado.');
  return pedido;
}

export function exigirAdmin(usuario) {
  if (!usuario.isAdmin) throw forbidden('Ação restrita ao administrador.');
}

export function exigirAprovador(usuario) {
  if (!pode(usuario, 'aprovar_pedidos')) throw forbidden('Seu perfil de acesso não permite aprovar pedidos.');
}
