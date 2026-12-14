// 011 — Importação da planilha de representantes e gerentes (ajuste pedido na Etapa 5).
//
// Só acrescenta colunas; não altera nem apaga dados existentes.
//   - usuarios.cargo: cargo da planilha (Gerente, Analista, Representante). O acesso continua definido por `perfil`
//     (Gerente e Analista = GERENTE/"Comercial"; Representante = VENDEDOR).
//   - usuarios.nome_contato, equipe_vendas, grupo_superior, uf_regiao, telefone: demais colunas da planilha.
//   - usuarios.senha_pendente: 1 = criado pela importação e ainda sem senha definida pelo Admin; não consegue entrar.

export const descricao = 'Importacao de representantes: cargo, contato, equipe, grupo superior, UF/regiao, telefone e senha pendente';

export async function up(db) {
  await db.ensureColumn('usuarios', 'cargo', 'VARCHAR(30) NULL AFTER perfil');
  await db.ensureColumn('usuarios', 'nome_contato', 'VARCHAR(150) NULL AFTER nome');
  await db.ensureColumn('usuarios', 'equipe_vendas', 'VARCHAR(120) NULL');
  await db.ensureColumn('usuarios', 'grupo_superior', 'VARCHAR(120) NULL');
  await db.ensureColumn('usuarios', 'uf_regiao', 'VARCHAR(120) NULL');
  await db.ensureColumn('usuarios', 'telefone', 'VARCHAR(60) NULL');
  await db.ensureColumn('usuarios', 'senha_pendente', 'TINYINT(1) NOT NULL DEFAULT 0');
}
