// Separa o endereço do SAP (uma linha só, cortada em 30 caracteres: "RUA X, 123 SALA 2", "AV Y 46 46", "R Z S N CENTRO")
// em rua, número, complemento e bairro. É uma separação por regras: o que não der para identificar fica na rua.
const limpa = (s) => s.replace(/\s+/g, ' ').replace(/^[\s,.\-]+|[\s,.\-]+$/g, '').trim();

// Tira do fim os números repetidos ou cortados: "46 46", "144 14", "172 1".
function semRepeticao(numero, resto) {
  let r = resto;
  for (;;) {
    const m = r.match(/^(.*?)\s*\b(\d+)$/);
    if (!m || !numero.startsWith(m[2])) return limpa(r);
    r = m[1];
  }
}

function separarResto(numero, resto) {
  const r = semRepeticao(numero, limpa(resto));
  if (!r) return { complemento: null, bairro: null };
  // O bairro quase nunca vem (o texto é cortado em 30 caracteres): só "CENTRO" (ou cortado: CENT, CENTR) é seguro.
  if (/^CENT(R|RO)?$/.test(r)) return { complemento: null, bairro: 'CENTRO' };
  return { complemento: r, bairro: null };
}

export function separarEndereco(texto) {
  let s = String(texto ?? '').toUpperCase().replace(/\s+/g, ' ').trim();
  const vazio = { rua: null, numero: null, complemento: null, bairro: null };
  if (!s) return vazio;
  s = s.replace(/[º°]/g, '').replace(/([A-Z])\.?(\d+)(?=[\s,]|$)/g, '$1 $2'); // "CHAPADINHA82", "MONTEIRO.677"
  s = s.replace(/\s+N\.?\s+(?=\d)/g, ' '); // "CAMARA N 90" → "CAMARA 90"

  // Sem número: S/N, S N, SN
  const sn = s.match(/^(.*?)[\s,.\-]+(S\/N|S\.N\.?|S N|SN)\b(.*)$/);
  if (sn && sn[1].trim()) {
    const resto = limpa(sn[3].replace(/\bS\/N\b/g, ''));
    const { complemento, bairro } = separarResto('', resto);
    return { rua: limpa(sn[1]), numero: 'S/N', complemento, bairro };
  }

  // Com vírgula: "RUA X, 123 resto" (o número vem depois da primeira vírgula)
  const v = s.indexOf(',');
  if (v > 0) {
    const rua = limpa(s.slice(0, v));
    const depois = limpa(s.slice(v + 1));
    const m = depois.match(/^(?:N[º°O.]?\s*)?(\d+[A-Z]?)\b\.?(.*)$/);
    if (m) return { rua, numero: m[1], ...separarResto(m[1], m[2]) };
    const fim = depois.match(/^(.*?)\s+(\d+)$/); // "ANDAR 501 255": o número é o último
    if (fim) return { rua, numero: fim[2], complemento: limpa(fim[1]) || null, bairro: null };
    return { rua, numero: null, complemento: depois || null, bairro: null };
  }

  // Sem vírgula: o número é o primeiro grupo de dígitos depois de pelo menos duas palavras ("RUA 10 DE JULHO 50" usa o 50)
  const tokens = s.split(' ');
  for (let i = 2; i < tokens.length; i++) {
    if (!/^\d+[A-Z]?$/.test(tokens[i])) continue;
    const resto = tokens.slice(i + 1).join(' ');
    // número no meio do nome da rua ("RUA 7 DE SETEMBRO 100"): segue procurando
    if (/^(DE|DA|DO|DAS|DOS|E)\b/.test(resto)) continue;
    return { rua: limpa(tokens.slice(0, i).join(' ')), numero: tokens[i], ...separarResto(tokens[i], resto) };
  }
  return { ...vazio, rua: limpa(s) };
}
