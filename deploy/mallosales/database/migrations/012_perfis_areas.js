// 012 — Perfis de acesso e áreas (aba "Perfis e áreas" da Administração).
//
// Só cria tabelas/colunas e preenche os vínculos iniciais; não apaga dados.
//   - perfis_acesso: perfil com tipo base (VENDEDOR = Representante, GERENTE = Comercial, ADMIN) e lista de
//     permissões (JSON). Os perfis iniciais reproduzem o acesso que cada tipo já tinha.
//     "Gerente Nacional" = Comercial com a permissão ver_todas_areas (vê todas as carteiras, sem poderes de Admin).
//   - usuarios.perfil_acesso_id: perfil do usuário. Os existentes recebem o perfil equivalente ao tipo/cargo atual.
//   - areas + usuario_areas: áreas de venda. O Comercial vê as carteiras dos usuários das áreas dele.
//     As áreas iniciais vêm de usuarios.equipe_vendas (coluna EQUIPE DE VENDAS da planilha).

export const descricao = 'Perfis de acesso com permissoes e areas de venda (gerente x area)';

const TABELA = 'ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci';
const COMERCIAL = ['aprovar_pedidos', 'gerir_metas', 'filtrar_representante', 'exportar_relatorios', 'gerir_grupos'];
const PERFIS = [
  ['Representante', 'VENDEDOR', ['exportar_relatorios'], 'Representante comercial: vê só a própria carteira.'],
  ['Analista', 'GERENTE', COMERCIAL, 'Comercial: vê a equipe (RESP.) e as áreas dele.'],
  ['Gerente', 'GERENTE', COMERCIAL, 'Gerente: vê os Analistas e Representantes das áreas dele.'],
  ['Gerente Nacional', 'GERENTE', [...COMERCIAL, 'ver_todas_areas'], 'Vê todas as áreas e carteiras.'],
  ['Admin', 'ADMIN', [], 'Administrador: acesso total, inclusive Administração.'],
];

export async function up(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS perfis_acesso (
      id INT NOT NULL AUTO_INCREMENT,
      nome VARCHAR(60) NOT NULL,
      base ENUM('VENDEDOR','GERENTE','ADMIN') NOT NULL,
      permissoes JSON NULL,
      descricao VARCHAR(255) NULL,
      sistema TINYINT(1) NOT NULL DEFAULT 0,
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_perfis_acesso_nome (nome)
    ) ${TABELA}`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS areas (
      id INT NOT NULL AUTO_INCREMENT,
      nome VARCHAR(120) NOT NULL,
      ativo TINYINT(1) NOT NULL DEFAULT 1,
      criado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      atualizado_em TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
      PRIMARY KEY (id),
      UNIQUE KEY uk_areas_nome (nome)
    ) ${TABELA}`);
  await db.query(`
    CREATE TABLE IF NOT EXISTS usuario_areas (
      usuario_id INT NOT NULL,
      area_id INT NOT NULL,
      PRIMARY KEY (usuario_id, area_id),
      KEY idx_usuario_areas_area (area_id),
      CONSTRAINT fk_usuario_areas_usuario FOREIGN KEY (usuario_id) REFERENCES usuarios (id) ON DELETE CASCADE,
      CONSTRAINT fk_usuario_areas_area FOREIGN KEY (area_id) REFERENCES areas (id) ON DELETE CASCADE
    ) ${TABELA}`);
  await db.ensureColumn('usuarios', 'perfil_acesso_id', 'INT NULL AFTER perfil');

  for (const [nome, base, permissoes, descricao] of PERFIS) {
    await db.query(
      'INSERT IGNORE INTO perfis_acesso (nome, base, permissoes, descricao, sistema) VALUES (?, ?, ?, ?, ?)',
      [nome, base, JSON.stringify(permissoes), descricao, base === 'ADMIN' ? 1 : 0]);
  }
  const id = async (nome) => (await db.query('SELECT id FROM perfis_acesso WHERE nome = ?', [nome]))[0][0]?.id;
  await db.query("UPDATE usuarios SET perfil_acesso_id = ? WHERE perfil_acesso_id IS NULL AND perfil = 'ADMIN'", [await id('Admin')]);
  await db.query("UPDATE usuarios SET perfil_acesso_id = ? WHERE perfil_acesso_id IS NULL AND perfil = 'GERENTE' AND cargo = 'Gerente'", [await id('Gerente')]);
  await db.query("UPDATE usuarios SET perfil_acesso_id = ? WHERE perfil_acesso_id IS NULL AND perfil = 'GERENTE'", [await id('Analista')]);
  await db.query("UPDATE usuarios SET perfil_acesso_id = ? WHERE perfil_acesso_id IS NULL AND perfil = 'VENDEDOR'", [await id('Representante')]);

  await db.query(`INSERT IGNORE INTO areas (nome)
                  SELECT DISTINCT TRIM(equipe_vendas) FROM usuarios WHERE equipe_vendas IS NOT NULL AND TRIM(equipe_vendas) <> ''`);
  await db.query(`INSERT IGNORE INTO usuario_areas (usuario_id, area_id)
                  SELECT u.id, a.id FROM usuarios u JOIN areas a ON a.nome = TRIM(u.equipe_vendas)`);
}
