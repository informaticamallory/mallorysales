// 003 — Senhas em texto puro passam a ser guardadas como hash scrypt.
//
// Cada usuário mantém a senha que já usava: o texto atual é convertido em hash.
// Valores que já estão no formato "scrypt$..." não são tocados.
// Recomendação: depois da migração, peça a troca das senhas que eram conhecidas
// (por exemplo as que constavam no README e no seed).

export const descricao = 'Converte senhas legadas em texto puro para hash scrypt';

export async function up(db) {
  const [usuarios] = await db.query("SELECT id, senha_hash FROM usuarios WHERE senha_hash NOT LIKE 'scrypt$%'");
  for (const usuario of usuarios) {
    const hash = await db.hashSenha(String(usuario.senha_hash ?? ''));
    await db.query('UPDATE usuarios SET senha_hash = ? WHERE id = ?', [hash, usuario.id]);
  }
  db.log(`${usuarios.length} senha(s) convertida(s) para hash`);
}
