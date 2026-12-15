// Catálogo de permissões dos perfis de acesso. O tipo base do perfil (usuarios.perfil) continua definindo a
// carteira padrão (Representante = a própria; Comercial = equipe RESP. + áreas; Admin = tudo); as permissões
// liberam ações e valem para os dois tipos (marcadas na aba Perfis e áreas). Admin tem todas, sempre.
export const PERMISSOES = [
  { chave: 'ver_todas_areas', rotulo: 'Ver todas as áreas', descricao: 'Vê as carteiras, pedidos e indicadores de todas as áreas (sem poderes de Admin).', bases: ['VENDEDOR', 'GERENTE'] },
  { chave: 'aprovar_pedidos', rotulo: 'Aprovar pedidos', descricao: 'Aprova ou reprova pedidos da equipe que aguardam aprovação.', bases: ['VENDEDOR', 'GERENTE'] },
  { chave: 'gerir_metas', rotulo: 'Cadastrar metas', descricao: 'Cria, altera e desativa metas da equipe.', bases: ['VENDEDOR', 'GERENTE'] },
  { chave: 'filtrar_representante', rotulo: 'Filtrar por representante', descricao: 'Filtra Dashboard, relatórios e pedidos por representante da equipe.', bases: ['VENDEDOR', 'GERENTE'] },
  { chave: 'gerir_grupos', rotulo: 'Gerir grupos de clientes', descricao: 'Cria e altera grupos de clientes e coloca clientes nos grupos.', bases: ['VENDEDOR', 'GERENTE'] },
  { chave: 'exportar_relatorios', rotulo: 'Exportar relatórios', descricao: 'Baixa relatórios em Excel e PDF.', bases: ['VENDEDOR', 'GERENTE'] },
];
const CHAVES = new Set(PERMISSOES.map((p) => p.chave));

// Sem perfil de acesso atribuído: o mesmo acesso que o tipo já tinha antes dos perfis.
export const PADRAO_POR_BASE = {
  VENDEDOR: ['exportar_relatorios'],
  GERENTE: ['aprovar_pedidos', 'gerir_metas', 'filtrar_representante', 'exportar_relatorios', 'gerir_grupos'],
  ADMIN: [...CHAVES],
};

// Mantém só permissões conhecidas e permitidas para a base.
export function permissoesValidas(base, lista) {
  if (base === 'ADMIN') return [...CHAVES];
  const ok = new Set(PERMISSOES.filter((p) => p.bases.includes(base)).map((p) => p.chave));
  return [...new Set((Array.isArray(lista) ? lista : []).map(String).filter((c) => ok.has(c)))];
}

export function lerPermissoes(base, json) {
  if (json == null) return permissoesValidas(base, PADRAO_POR_BASE[base] ?? []);
  let lista = json;
  if (typeof json === 'string') { try { lista = JSON.parse(json); } catch { lista = []; } }
  return permissoesValidas(base, lista);
}

export const pode = (usuario, chave) => Boolean(usuario?.isAdmin || usuario?.permissoes?.includes(chave));
