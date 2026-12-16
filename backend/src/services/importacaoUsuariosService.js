// Importação da planilha de representantes e gerentes (Admin → Representantes). Ajuste pedido na Etapa 5.
//
// Colunas (cabeçalho localizado nas primeiras linhas, sem diferenciar acento/maiúscula):
//   RESP. → responsável (vínculo da equipe: usuarios.gerente_id), pelo código, login, nome ou nome do contato de um
//           Gerente/Analista (da própria planilha ou já cadastrado)
//   NOME REPRESENTAÇÃO → nome · GRUP. SUP → grupo_superior · CÓD. → codigo_representante_sap (chave)
//   EQUIPE DE VENDAS → equipe_vendas · GERENTE/REPRESENTANTE → nome_contato · CARGO → cargo e perfil
//   UF / REGIÃO → uf_regiao · CONTATO → telefone · E-MAIL → email
// CARGO: Gerente e Analista (= Comercial) → perfil GERENTE ("Comercial": vê a própria carteira e a da equipe ligada pelo
// RESP.); Representante → VENDEDOR. Perfil ADMIN nunca é alterado pela planilha.
// Perfil de acesso: o de mesmo nome do CARGO (Gerente, Analista, Representante). Área: EQUIPE DE VENDAS (criada se faltar).
// Código existente → atualiza. Código novo → cria com login gerado e SEM ACESSO (senha_pendente = 1, hash aleatório)
// até o Admin definir a senha em "Editar". Nenhuma senha passa pela planilha.
// modo "previa" não grava nada; modo "aplicar" grava as linhas sem erro (mesma análise da prévia).
//
// Gerente com vários códigos: linhas de Gerente/Analista/Key Account com o MESMO e-mail viram UM usuário (o da
// primeira linha). Cada código vira uma equipe dele (gerente_equipes). Se outro código já era um usuário
// separado, ele é juntado ao principal (ação JUNTAR): equipe, carteira, pedidos, metas, retornos e áreas passam
// para o principal e o usuário antigo é desativado.
// Equipe pela posição: dentro da faixa RESP. (célula mesclada), cada representante pertence ao gerente da
// linha de gerente mais próxima acima dele (usuarios.gerente_id = usuário do gerente; equipe_sap = código).
// Sem linha de gerente acima na faixa, vale a busca pelo nome do RESP.
import { randomBytes } from 'node:crypto';
import { getPool } from '../db/pool.js';
import { hashSenha } from '../auth/senha.js';
import { revogarSessoesDoUsuario } from '../auth/sessao.js';
import { badRequest, HttpError } from '../utils/http.js';
import { lerPlanilha } from '../utils/planilhaLeitor.js';
import { registrarEvento } from './adminCadastrosService.js';

const TAMANHO_MAX = 5 * 1024 * 1024;
const LINHAS_MAX = 2000;
const texto = (v) => (v == null ? '' : String(v).trim());
const chave = (v) => texto(v).normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');

const COLUNAS = {
  RESP: 'resp', NOMEREPRESENTACAO: 'nome', GRUPSUP: 'grupo_superior', COD: 'codigo', EQUIPEDEVENDAS: 'equipe_vendas',
  GERENTEREPRESENTANTE: 'nome_contato', CARGO: 'cargo', UFREGIAO: 'uf_regiao', CONTATO: 'telefone', EMAIL: 'email',
};
const OBRIGATORIAS = ['codigo', 'cargo'];
const CARGOS = {
  GERENTE: { cargo: 'Gerente', perfil: 'GERENTE' },
  ANALISTA: { cargo: 'Analista', perfil: 'GERENTE' },
  COMERCIAL: { cargo: 'Analista', perfil: 'GERENTE' },
  ANALISTACOMERCIAL: { cargo: 'Analista', perfil: 'GERENTE' },
  REPRESENTANTE: { cargo: 'Representante', perfil: 'VENDEDOR' },
  KEYACCOUNT: { cargo: 'Gerente', perfil: 'GERENTE' },
};
const LIMITES = { nome: 120, nome_contato: 150, equipe_vendas: 120, grupo_superior: 120, uf_regiao: 120, telefone: 255, email: 160, codigo: 30 };
const CAMPOS = ['nome', 'nome_contato', 'email', 'perfil', 'cargo', 'equipe_vendas', 'grupo_superior', 'uf_regiao', 'telefone'];
const ROTULO = {
  equipe_sap: 'Equipe do gerente',
  nome: 'Nome', nome_contato: 'Gerente/Representante', email: 'E-mail', perfil: 'Perfil', cargo: 'Cargo', equipe_vendas: 'Equipe',
  grupo_superior: 'Grupo sup.', uf_regiao: 'UF/Região', telefone: 'Contato', gerente_id: 'Responsável',
};

function decodificar(body) {
  const b64 = texto(body?.conteudo_base64).replace(/^data:[^;]+;base64,/, '').replace(/\s/g, '');
  if (!b64) throw badRequest('Envie a planilha (.xlsx ou .csv).');
  const buf = Buffer.from(b64, 'base64');
  if (!buf.length) throw badRequest('A planilha está vazia.');
  if (buf.length > TAMANHO_MAX) throw new HttpError(413, 'Planilha acima de 5 MB.');
  return buf;
}

function lerLinhas(buf, nomeArquivo) {
  let matriz;
  try {
    matriz = lerPlanilha(buf, nomeArquivo, { mescladas: true });
  } catch (e) {
    if (e.planilha) throw badRequest(e.message);
    throw badRequest('Não foi possível ler a planilha. Salve como .xlsx ou .csv e tente de novo.');
  }
  const idxCab = matriz.slice(0, 20).findIndex((l) => {
    const ks = (l ?? []).map(chave);
    return ks.includes('COD') && ks.includes('CARGO');
  });
  if (idxCab < 0) throw badRequest('Cabeçalho não encontrado: a planilha precisa das colunas "CÓD." e "CARGO" (e as demais do modelo).');
  const mapa = {};
  (matriz[idxCab] ?? []).forEach((t, i) => { const c = COLUNAS[chave(t)]; if (c && mapa[c] === undefined) mapa[c] = i; });
  const faltando = Object.entries(COLUNAS).filter(([, c]) => mapa[c] === undefined).map(([k]) => k);
  const linhas = [];
  for (let i = idxCab + 1; i < matriz.length; i += 1) {
    const l = matriz[i] ?? [];
    if (!l.some((v) => texto(v))) continue;
    const r = { linha: i + 1 };
    for (const [c, idx] of Object.entries(mapa)) r[c] = texto(l[idx]);
    linhas.push(r);
  }
  if (!linhas.length) throw badRequest('A planilha não tem linhas abaixo do cabeçalho.');
  if (linhas.length > LINHAS_MAX) throw badRequest(`A planilha tem ${linhas.length} linhas; o limite é ${LINHAS_MAX}.`);
  return { linhas, colunasAusentes: faltando };
}

const semAcento = (s) => texto(s).normalize('NFD').replace(/[̀-ͯ]/g, '');

function gerarLogin(codigo, nome, usados) {
  const primeiro = semAcento(nome).toLowerCase().split(/\s+/).find((p) => /[a-z0-9]/.test(p)) ?? 'rep';
  const base = `${semAcento(codigo).toLowerCase()}_${primeiro}`.replace(/[^a-z0-9._-]/g, '').slice(0, 70) || `rep_${Date.now()}`;
  let login = base.length >= 3 ? base : `${base}_rep`;
  for (let n = 2; usados.has(login); n += 1) login = `${base}${n}`;
  usados.add(login);
  return login;
}

const igual = (a, b) => texto(a) === texto(b);

// Analisa a planilha contra o cadastro atual. Não grava.
async function analisar(conn, body) {
  const buf = decodificar(body);
  const { linhas, colunasAusentes } = lerLinhas(buf, texto(body?.nome_arquivo));
  const [usuarios] = await conn.query('SELECT * FROM usuarios');
  const porCodigo = new Map(usuarios.filter((u) => u.codigo_representante_sap).map((u) => [chave(u.codigo_representante_sap), u]));
  const loginsUsados = new Set(usuarios.map((u) => u.login));
  const vistos = new Map();
  const resultado = [];

  for (const r of linhas) {
    const erros = [];
    const avisos = [];
    for (const c of OBRIGATORIAS) if (!r[c]) erros.push(c === 'codigo' ? 'CÓD. vazio.' : 'CARGO vazio.');
    const codigo = texto(r.codigo).toUpperCase();
    const cargoInfo = r.cargo ? CARGOS[chave(r.cargo)] : null;
    if (r.cargo && !cargoInfo) erros.push(`CARGO "${r.cargo}" não reconhecido (use Gerente, Analista, Key Account ou Representante).`);
    const nome = texto(r.nome) || texto(r.nome_contato);
    if (!nome) erros.push('Informe NOME REPRESENTAÇÃO ou GERENTE/REPRESENTANTE.');
    // Célula com vários e-mails ("a@x.com; b@y.com"): o primeiro válido vira o e-mail do usuário.
    const emailValido = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e);
    const listaEmails = texto(r.email).toLowerCase().split(/[;,\s/]+/).filter(Boolean);
    let email = listaEmails.find(emailValido) ?? null;
    const emailPlanilha = email;
    if (listaEmails.length && !email) avisos.push(`E-mail inválido (${r.email}): importado sem e-mail.`);
    if (listaEmails.length > 1 && email) avisos.push(`Vários e-mails na célula: usado ${email}; os demais (${listaEmails.filter((e) => e !== email).join(', ')}) não foram gravados.`);
    const dados = {
      nome, nome_contato: texto(r.nome_contato) || null, email, cargo: cargoInfo?.cargo ?? null, perfil: cargoInfo?.perfil ?? null,
      equipe_vendas: texto(r.equipe_vendas) || null, grupo_superior: texto(r.grupo_superior) || null,
      uf_regiao: texto(r.uf_regiao) || null, telefone: texto(r.telefone) || null,
    };
    for (const [c, max] of Object.entries(LIMITES)) {
      const v = c === 'codigo' ? codigo : dados[c];
      if (v && String(v).length > max) erros.push(`${ROTULO[c] ?? 'CÓD.'} com mais de ${max} caracteres.`);
    }
    if (codigo && vistos.has(chave(codigo))) erros.push(`CÓD. ${codigo} repetido (já está na linha ${vistos.get(chave(codigo))}).`);
    if (codigo && !vistos.has(chave(codigo))) vistos.set(chave(codigo), r.linha);

    const existente = codigo ? porCodigo.get(chave(codigo)) : null;
    if (email) {
      const dono = usuarios.find((u) => texto(u.email).toLowerCase() === email && (!existente || u.id !== existente.id));
      // O e-mail é único por usuário. Caixa compartilhada (mesmo e-mail em várias linhas): fica com o primeiro e os demais entram sem e-mail.
      const naPlanilha = resultado.find((x) => x.dados?.email === email && !x.erros.length);
      if (dono || naPlanilha) {
        avisos.push(dono ? `E-mail ${email} já é de ${dono.nome}: importado sem e-mail.` : `E-mail ${email} já usado na linha ${naPlanilha.linha}: importado sem e-mail.`);
        email = null;
      }
    }
    // Sem e-mail utilizável na linha: um usuário já cadastrado mantém o e-mail que tem.
    dados.email = email ?? (existente ? existente.email ?? null : null);
    if (existente?.perfil === 'ADMIN' && dados.perfil) {
      avisos.push('Usuário Admin: o perfil não é alterado pela planilha.');
      dados.perfil = 'ADMIN';
    }

    let acao = 'ERRO';
    let mudancas = [];
    if (!erros.length) {
      if (existente) {
        mudancas = CAMPOS.filter((c) => !igual(existente[c], dados[c]));
        acao = mudancas.length ? 'ATUALIZAR' : 'SEM_MUDANCA';
      } else {
        acao = 'CRIAR';
      }
    }
    resultado.push({
      linha: r.linha, codigo, nome, cargo: dados.cargo, perfil: dados.perfil, resp: texto(r.resp) || null,
      acao, mudancas, erros, avisos, dados, existenteId: existente?.id ?? null, emailPlanilha,
      login: existente?.login ?? (acao === 'CRIAR' ? gerarLogin(codigo, dados.nome_contato || nome, loginsUsados) : null),
    });
  }

  // Gerente com vários códigos (mesmo e-mail): as linhas seguintes viram equipes do usuário da primeira.
  const principais = new Map();
  for (const x of resultado) {
    if (x.erros.length || x.perfil !== 'GERENTE' || !x.emailPlanilha) continue;
    const p = principais.get(x.emailPlanilha);
    if (!p) { principais.set(x.emailPlanilha, x); x.equipes = [x]; continue; }
    x.principal = p;
    p.equipes.push(x);
    x.avisos = x.avisos.filter((a) => !a.startsWith(`E-mail ${x.emailPlanilha} já usado na linha`));
    x.mudancas = [];
    const separado = x.existenteId ? usuarios.find((u) => u.id === x.existenteId) : null;
    if (separado) {
      x.acao = 'JUNTAR';
      x.juntarId = separado.id;
      x.avisos.push(`O usuário ${separado.login} (código ${x.codigo}) será juntado ao de ${p.nome} (linha ${p.linha}) e desativado: `
        + 'equipe, carteira, pedidos, metas e retornos passam para ele.');
    } else {
      x.acao = 'EQUIPE';
      x.avisos.push(`Mesmo gerente da linha ${p.linha} (${x.emailPlanilha}): o código ${x.codigo} vira uma equipe dele.`);
    }
  }

  // Equipe pela posição: o gerente da linha de gerente mais próxima acima, dentro da mesma faixa RESP.
  const alvoDe = (ref) => ref.id ?? usuarios.find((u) => ref.codigo && chave(u.codigo_representante_sap) === chave(ref.codigo))?.id;
  let banda = null;
  let gerenteAtual = null;
  for (const x of resultado) {
    const b = chave(x.resp) || banda;
    if (b !== banda) { banda = b; gerenteAtual = null; }
    if (x.perfil === 'GERENTE') { gerenteAtual = x.erros.length ? null : x; continue; }
    if (x.erros.length || !gerenteAtual) continue;
    const dono = gerenteAtual.principal ?? gerenteAtual;
    x.respRef = { linha: dono.linha, codigo: dono.codigo };
    x.equipeCodigo = gerenteAtual.codigo;
    x.gerenteNome = `${dono.dados.nome_contato || dono.nome} (${gerenteAtual.codigo})`;
    const atual = x.existenteId ? usuarios.find((u) => u.id === x.existenteId) : null;
    const alvo = alvoDe(x.respRef);
    const mudaGerente = !alvo || Number(alvo) !== Number(atual?.gerente_id ?? 0);
    const mudaEquipe = texto(atual?.equipe_sap) !== texto(x.equipeCodigo);
    if ((mudaGerente || mudaEquipe) && x.acao === 'SEM_MUDANCA') x.acao = 'ATUALIZAR';
    if (x.acao === 'ATUALIZAR') {
      if (mudaGerente && !x.mudancas.includes('gerente_id')) x.mudancas.push('gerente_id');
      if (mudaEquipe) x.mudancas.push('equipe_sap');
    }
  }

  // RESP.: Gerente/Analista da planilha ou já cadastrado (perfil Comercial), pelo código, login, nome ou contato.
  const candidatos = [
    ...resultado.filter((x) => !x.erros.length && x.perfil === 'GERENTE').map((x) => ({ chaves: [x.codigo, x.nome, x.dados.nome_contato, x.login], ref: { linha: x.linha, codigo: x.codigo } })),
    ...usuarios.filter((u) => u.perfil === 'GERENTE' && u.ativo).map((u) => ({ chaves: [u.codigo_representante_sap, u.login, u.nome, u.nome_contato], ref: { id: u.id, codigo: u.codigo_representante_sap } })),
  ];
  for (const x of resultado) {
    if (x.erros.length || !x.resp || x.respRef || x.principal) continue;
    const k = chave(x.resp);
    // Linha de gerente cujo RESP. é o nome da própria faixa (ex.: "PASCIFICO" em PASCIFICO BRANDAO): é o próprio gerente.
    if (x.perfil === 'GERENTE' && [x.dados.nome_contato, x.nome].some((n) => k && chave(n).startsWith(k))) continue;
    const achados = candidatos.filter((c) => c.chaves.some((v) => v && chave(v) === k));
    const unicos = [...new Map(achados.map((a) => [a.ref.codigo ?? a.ref.id ?? a.ref.linha, a])).values()];
    if (!unicos.length) x.avisos.push(`RESP. "${x.resp}" não encontrado entre Gerentes/Analistas: o vínculo da equipe não será alterado.`);
    else if (unicos.length > 1) x.avisos.push(`RESP. "${x.resp}" corresponde a mais de um Gerente/Analista: o vínculo da equipe não será alterado.`);
    else if (unicos[0].ref.codigo && chave(unicos[0].ref.codigo) === chave(x.codigo)) x.avisos.push('RESP. aponta para o próprio usuário: ignorado.');
    else {
      x.respRef = unicos[0].ref;
      const atualId = x.existenteId ? usuarios.find((u) => u.id === x.existenteId)?.gerente_id : null;
      const alvo = x.respRef.id ?? usuarios.find((u) => x.respRef.codigo && chave(u.codigo_representante_sap) === chave(x.respRef.codigo))?.id;
      if (x.acao === 'SEM_MUDANCA' && (!alvo || Number(alvo) !== Number(atualId))) { x.acao = 'ATUALIZAR'; }
      if (x.acao === 'ATUALIZAR' && (!alvo || Number(alvo) !== Number(atualId)) && !x.mudancas.includes('gerente_id')) x.mudancas.push('gerente_id');
    }
  }

  const resumo = { total: resultado.length, criar: 0, atualizar: 0, sem_mudanca: 0, erro: 0, juntar: 0, equipe: 0 };
  for (const x of resultado) resumo[{ CRIAR: 'criar', ATUALIZAR: 'atualizar', SEM_MUDANCA: 'sem_mudanca', ERRO: 'erro', JUNTAR: 'juntar', EQUIPE: 'equipe' }[x.acao]] += 1;
  return { resultado, resumo, colunasAusentes };
}

const publico = (x) => ({
  linha: x.linha, codigo: x.codigo, nome: x.nome, cargo: x.cargo, login: x.principal?.login ?? x.login, resp: x.resp, acao: x.acao,
  gerente: x.gerenteNome ?? null,
  mudancas: x.mudancas.map((c) => ROTULO[c] ?? c), erros: x.erros, avisos: x.avisos,
});

// Junta o usuário "separado" (outro código do mesmo gerente) ao principal e o desativa. Histórico fica na trilha.
async function juntarUsuario(conn, usuarioLogado, separadoId, principalId, email, revogar) {
  if (!separadoId || !principalId || separadoId === principalId) return;
  const mover = [
    ['usuarios', 'gerente_id', 'Representantes da equipe'], ['clientes', 'vendedor_id', 'Clientes da carteira'],
    ['pedidos', 'vendedor_id', 'Pedidos'], ['metas', 'vendedor_id', 'Metas'], ['retornos', 'responsavel_id', 'Retornos da agenda'],
  ];
  const movidos = {};
  for (const [tabela, coluna, rotulo] of mover) {
    const [r] = await conn.query(`UPDATE ${tabela} SET ${coluna} = ? WHERE ${coluna} = ?`, [principalId, separadoId]);
    movidos[rotulo] = r.affectedRows;
  }
  await conn.query('INSERT IGNORE INTO usuario_areas (usuario_id, area_id) SELECT ?, area_id FROM usuario_areas WHERE usuario_id = ?', [principalId, separadoId]);
  const [[antes]] = await conn.query('SELECT login, codigo_representante_sap, email, ativo FROM usuarios WHERE id = ?', [separadoId]);
  await conn.query('UPDATE usuarios SET ativo = 0, codigo_representante_sap = NULL, email = NULL WHERE id = ?', [separadoId]);
  if (email) await conn.query('UPDATE usuarios SET email = ? WHERE id = ? AND email IS NULL', [email, principalId]);
  await registrarEvento(conn, usuarioLogado, 'usuario', separadoId, 'JUNTADO', antes, { juntado_ao_usuario: principalId, movidos });
  revogar.push(separadoId);
}

export async function importarUsuarios(usuarioLogado, body = {}, modo = 'previa') {
  const conn = await getPool().getConnection();
  try {
    const { resultado, resumo, colunasAusentes } = await analisar(conn, body);
    const avisosGerais = colunasAusentes.length ? [`Colunas não encontradas (ficam em branco): ${colunasAusentes.join(', ')}.`] : [];
    if (modo !== 'aplicar') return { modo: 'previa', resumo, linhas: resultado.map(publico), avisos: avisosGerais };

    const revogar = [];
    await conn.beginTransaction();
    try {
      const idPorCodigo = new Map();
      for (const x of resultado) {
        if (x.acao === 'ERRO') continue;
        const d = x.dados;
        if (x.principal) {
          // Código extra do mesmo gerente: aponta para o usuário principal (já gravado, linha anterior).
          const principalId = idPorCodigo.get(chave(x.principal.codigo));
          idPorCodigo.set(chave(x.codigo), principalId);
          if (x.acao === 'JUNTAR') await juntarUsuario(conn, usuarioLogado, x.juntarId, principalId, x.emailPlanilha, revogar);
          continue;
        }
        if (x.acao === 'CRIAR') {
          const senhaInutil = await hashSenha(randomBytes(32).toString('base64url')); // ninguém conhece: sem acesso até o Admin definir
          const [r] = await conn.query(
            `INSERT INTO usuarios (login, senha_hash, senha_pendente, codigo_representante_sap, nome, nome_contato, email, perfil, cargo,
                                   equipe_vendas, grupo_superior, uf_regiao, telefone, ativo)
             VALUES (?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1)`,
            [x.login, senhaInutil, x.codigo, d.nome, d.nome_contato, d.email, d.perfil, d.cargo, d.equipe_vendas, d.grupo_superior, d.uf_regiao, d.telefone]);
          idPorCodigo.set(chave(x.codigo), r.insertId);
          await registrarEvento(conn, usuarioLogado, 'usuario', r.insertId, 'IMPORTADO', null,
            { login: x.login, codigo_representante_sap: x.codigo, ...d, senha: 'pendente' });
        } else {
          idPorCodigo.set(chave(x.codigo), x.existenteId);
          if (x.acao === 'ATUALIZAR') {
            const [[antes]] = await conn.query('SELECT * FROM usuarios WHERE id = ?', [x.existenteId]);
            const mudar = x.mudancas.filter((c) => c !== 'gerente_id' && c !== 'equipe_sap');
            if (mudar.length) {
              await conn.query(`UPDATE usuarios SET ${mudar.map((c) => `${c} = ?`).join(', ')} WHERE id = ?`, [...mudar.map((c) => d[c]), x.existenteId]);
              await registrarEvento(conn, usuarioLogado, 'usuario', x.existenteId, 'IMPORTADO',
                Object.fromEntries(mudar.map((c) => [c, antes[c] ?? null])), Object.fromEntries(mudar.map((c) => [c, d[c]])));
              if (mudar.includes('perfil')) revogar.push(x.existenteId);
            }
          }
        }
      }
      // Equipes do gerente: um registro por código (inclusive o do próprio usuário principal).
      for (const x of resultado) {
        if (x.acao === 'ERRO' || x.perfil !== 'GERENTE' || x.principal) continue;
        const gerenteId = idPorCodigo.get(chave(x.codigo));
        for (const e of x.equipes ?? [x]) {
          await conn.query(
            `INSERT INTO gerente_equipes (gerente_id, codigo_sap, nome, regiao) VALUES (?, ?, ?, ?)
             ON DUPLICATE KEY UPDATE gerente_id = VALUES(gerente_id), nome = VALUES(nome), regiao = VALUES(regiao), ativo = 1`,
            [gerenteId, e.codigo, e.dados.equipe_vendas, e.dados.uf_regiao]);
        }
      }
      // Vínculo da equipe (posição na faixa ou RESP.), depois que todos os códigos da planilha existem.
      for (const x of resultado) {
        if (x.acao === 'ERRO' || !x.respRef || x.principal) continue;
        const id = idPorCodigo.get(chave(x.codigo));
        const gerenteId = x.respRef.id ?? idPorCodigo.get(chave(x.respRef.codigo));
        if (!id || !gerenteId || id === gerenteId) continue;
        if (x.equipeCodigo) {
          const [[e]] = await conn.query('SELECT equipe_sap FROM usuarios WHERE id = ?', [id]);
          if (texto(e.equipe_sap) !== x.equipeCodigo) {
            await conn.query('UPDATE usuarios SET equipe_sap = ? WHERE id = ?', [x.equipeCodigo, id]);
            await registrarEvento(conn, usuarioLogado, 'usuario', id, 'IMPORTADO', { equipe_sap: e.equipe_sap ?? null }, { equipe_sap: x.equipeCodigo });
          }
        }
        const [[g]] = await conn.query('SELECT perfil, ativo FROM usuarios WHERE id = ?', [gerenteId]);
        const [[u]] = await conn.query('SELECT gerente_id FROM usuarios WHERE id = ?', [id]);
        if (!g || g.perfil !== 'GERENTE' || !g.ativo || Number(u.gerente_id) === Number(gerenteId)) continue;
        await conn.query('UPDATE usuarios SET gerente_id = ? WHERE id = ?', [gerenteId, id]);
        await registrarEvento(conn, usuarioLogado, 'usuario', id, 'IMPORTADO', { gerente_id: u.gerente_id ?? null }, { gerente_id: gerenteId });
      }
      // Perfil de acesso pelo CARGO (perfil de mesmo nome e mesmo tipo): para quem ainda não tem perfil ou mudou de
      // tipo. Quem já tem um perfil do mesmo tipo (ex.: Gerente Nacional) mantém o perfil atribuído na aba Perfis.
      const [perfis] = await conn.query('SELECT id, nome, base FROM perfis_acesso WHERE ativo = 1');
      // Área pela EQUIPE DE VENDAS: cria a área se não existir e inclui o usuário (não remove de outras áreas).
      for (const x of resultado) {
        if (x.acao === 'ERRO') continue;
        const id = idPorCodigo.get(chave(x.codigo));
        const [[u]] = await conn.query(
          'SELECT u.perfil, u.perfil_acesso_id, pa.base FROM usuarios u LEFT JOIN perfis_acesso pa ON pa.id = u.perfil_acesso_id WHERE u.id = ?', [id]);
        const alvo = perfis.find((p) => chave(p.nome) === chave(x.dados.cargo) && p.base === u.perfil);
        if (alvo && (!u.perfil_acesso_id || u.base !== u.perfil) && Number(u.perfil_acesso_id) !== alvo.id) {
          await conn.query('UPDATE usuarios SET perfil_acesso_id = ? WHERE id = ?', [alvo.id, id]);
        } else if (!alvo && u.perfil_acesso_id && u.base !== u.perfil) {
          await conn.query('UPDATE usuarios SET perfil_acesso_id = NULL WHERE id = ?', [id]); // vale o padrão do tipo
        }
        if (x.dados.equipe_vendas) {
          await conn.query('INSERT IGNORE INTO areas (nome) VALUES (?)', [x.dados.equipe_vendas]);
          const [[area]] = await conn.query('SELECT id FROM areas WHERE nome = ?', [x.dados.equipe_vendas]);
          await conn.query('INSERT IGNORE INTO usuario_areas (usuario_id, area_id) VALUES (?, ?)', [id, area.id]);
        }
      }
      await conn.commit();
    } catch (error) {
      await conn.rollback();
      if (error?.code === 'ER_DUP_ENTRY') throw new HttpError(409, 'Outro usuário já tem um dos códigos, logins ou e-mails da planilha (mudou desde a prévia). Gere a prévia de novo.');
      throw error;
    }
    for (const id of revogar) await revogarSessoesDoUsuario(id); // mudou o perfil: sessões abertas encerradas
    return { modo: 'aplicar', resumo, linhas: resultado.map(publico), avisos: avisosGerais };
  } finally {
    conn.release();
  }
}
