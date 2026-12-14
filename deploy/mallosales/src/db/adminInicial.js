// Primeiro acesso num banco vazio: se não existe nenhum usuário Admin e ADMIN_INICIAL_LOGIN + ADMIN_INICIAL_SENHA
// estão definidos (variáveis do painel da hospedagem), cria esse Admin. Depois do primeiro login, troque a senha
// pela tela e apague as duas variáveis. A senha nunca vai para o log.
import { getPool } from './pool.js';
import { hashSenha } from '../auth/senha.js';

export async function garantirAdminInicial() {
  const login = String(process.env.ADMIN_INICIAL_LOGIN ?? '').trim().toLowerCase();
  const senha = String(process.env.ADMIN_INICIAL_SENHA ?? '');
  if (!login || !senha) return;
  const pool = getPool();
  const [[{ n }]] = await pool.query("SELECT COUNT(*) AS n FROM usuarios WHERE perfil = 'ADMIN'");
  if (n > 0) {
    console.log('ADMIN_INICIAL_*: já existe Admin; nada foi criado. Apague essas variáveis do painel.');
    return;
  }
  if (!/^[a-z0-9._-]{3,80}$/.test(login)) throw new Error('ADMIN_INICIAL_LOGIN inválido (3 a 80 letras, números, ponto, _ ou -).');
  if (senha.length < 10) throw new Error('ADMIN_INICIAL_SENHA precisa ter pelo menos 10 caracteres.');
  const [[pa]] = await pool.query("SELECT id FROM perfis_acesso WHERE nome = 'Admin'");
  await pool.query("INSERT INTO usuarios (login, senha_hash, nome, perfil, perfil_acesso_id, ativo) VALUES (?, ?, 'Administrador', 'ADMIN', ?, 1)",
    [login, await hashSenha(senha), pa?.id ?? null]);
  console.log(`Admin inicial "${login}" criado. Entre, troque a senha e apague ADMIN_INICIAL_LOGIN e ADMIN_INICIAL_SENHA do painel.`);
}
