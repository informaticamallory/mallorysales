import { randomBytes, scrypt as scryptCb, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';

// Hash de senha com scrypt (node:crypto), sem dependência externa.
// Formato gravado: scrypt$N$r$p$salt_base64$hash_base64
const scrypt = promisify(scryptCb);
const N = 16384;
const R = 8;
const P = 1;
const KEYLEN = 64;

export async function hashSenha(senha) {
  const salt = randomBytes(16);
  const hash = await scrypt(String(senha), salt, KEYLEN, { N, r: R, p: P });
  return ['scrypt', N, R, P, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verificarSenha(senha, armazenado) {
  const partes = String(armazenado ?? '').split('$');
  if (partes.length !== 6 || partes[0] !== 'scrypt') return false;
  const [, n, r, p, saltB64, hashB64] = partes;
  const esperado = Buffer.from(hashB64, 'base64');
  const calculado = await scrypt(String(senha), Buffer.from(saltB64, 'base64'), esperado.length, {
    N: Number(n), r: Number(r), p: Number(p),
  });
  return calculado.length === esperado.length && timingSafeEqual(calculado, esperado);
}

// Senha usada para "gastar" o mesmo tempo quando o login não existe (evita descobrir logins pelo tempo).
let hashFicticio;
export async function hashFicticioParaTempoConstante() {
  hashFicticio ??= await hashSenha(randomBytes(16).toString('hex'));
  return hashFicticio;
}
