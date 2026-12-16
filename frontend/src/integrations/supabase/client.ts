// Cliente da API do CRM (backend Node/MySQL).
// O nome "supabase" foi mantido para não alterar todas as telas; não há Supabase envolvido.
// A identidade do usuário é resolvida pelo backend a partir do token; o navegador só guarda o token.

import { API_URL, marcarFalhaRede, marcarSucessoRede } from "@/lib/offline/conexao";

// Falha de rede (servidor inalcançável): codigo "SEM_CONEXAO" e status undefined (Etapa 4).
export type ApiError = Error & { status?: number; problemas?: string[]; codigo?: string; regras?: unknown[]; dados?: Record<string, unknown> };

const SESSION_KEY = "crm_sessao";
const LEGACY_USER_KEY = "crm_user";
// Última conta cuja sessão terminou (expirada ou "Sair"): a tela de login avisa se ela deixou pedidos no aparelho.
const CONTA_ANTERIOR_KEY = "crm_conta_anterior";
const MSG_SEM_CONEXAO = "Não foi possível conectar ao servidor. Verifique sua conexão e tente novamente.";

export const erroSemConexao = (e: unknown) => (e as ApiError | null)?.codigo === "SEM_CONEXAO";

export type SessionUser = {
  id: number;
  login: string;
  nome: string;
  email?: string | null;
  perfil: "VENDEDOR" | "GERENTE" | "ADMIN" | string;
  codigoRepresentanteSap?: string | null;
  trocarSenha?: boolean;
};

export type Sessao = { token: string; expiraEm: string; user: SessionUser };
export type ContaAnterior = { id: number; login: string; nome?: string; motivo: "expirada" | "saiu" };

function apiError(message: string, status?: number, extra?: Record<string, unknown>): ApiError {
  const error = new Error(message) as ApiError;
  error.status = status;
  if (Array.isArray(extra?.problemas)) error.problemas = extra.problemas as string[];
  if (typeof extra?.codigo === "string") error.codigo = extra.codigo;
  if (Array.isArray(extra?.regras)) error.regras = extra.regras as unknown[];
  error.dados = extra;
  return error;
}

function lerSessao(): Sessao | null {
  try {
    localStorage.removeItem(LEGACY_USER_KEY); // formato antigo, sem token: descartado
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? (JSON.parse(raw) as Sessao) : null;
  } catch {
    return null;
  }
}

// Usuário da sessão local (só para separar dados guardados no aparelho; quem decide é o backend).
export function usuarioDaSessaoLocal(): SessionUser | null {
  return lerSessao()?.user ?? null;
}

function notifyAuthChange() {
  window.dispatchEvent(new Event("crm-auth-change"));
}

// Rascunhos guardados no aparelho (ex.: atendimento de visita não gravado) pertencem ao usuário
// da sessão: saem junto com ela.
export const PREFIXO_RASCUNHO = "crm_rascunho_";
function limparRascunhosLocais() {
  try {
    for (const chave of Object.keys(localStorage)) if (chave.startsWith(PREFIXO_RASCUNHO)) localStorage.removeItem(chave);
  } catch {
    // armazenamento indisponível: nada a limpar
  }
}

// Encerra a sessão local. Pedidos guardados no aparelho (IndexedDB) NÃO são apagados aqui:
// ficam para a mesma conta sincronizar quando entrar de novo.
function encerrarSessaoLocal(motivo: ContaAnterior["motivo"] = "expirada") {
  const sessao = lerSessao();
  localStorage.removeItem(SESSION_KEY);
  if (sessao?.user?.id) {
    const conta: ContaAnterior = { id: sessao.user.id, login: sessao.user.login, nome: sessao.user.nome, motivo };
    try { localStorage.setItem(CONTA_ANTERIOR_KEY, JSON.stringify(conta)); } catch { /* sem armazenamento */ }
  }
  limparRascunhosLocais();
  if (sessao) notifyAuthChange();
}

// Sessão guardada no aparelho e ainda dentro da validade (usada para trabalhar offline).
export function sessaoLocal(): Sessao | null {
  return lerSessao();
}
export function sessaoLocalValida(): boolean {
  const s = lerSessao();
  const expira = s?.expiraEm ? Date.parse(s.expiraEm) : NaN;
  return Boolean(s?.token && s.user?.id && Number.isFinite(expira) && expira > Date.now());
}
// Sessão local vencida (mesmo sem conexão): encerra e guarda a conta para o aviso da tela de login.
export function encerrarSessaoVencida() {
  if (lerSessao() && !sessaoLocalValida()) encerrarSessaoLocal("expirada");
}
export function contaAnterior(): ContaAnterior | null {
  try {
    const raw = localStorage.getItem(CONTA_ANTERIOR_KEY);
    return raw ? (JSON.parse(raw) as ContaAnterior) : null;
  } catch {
    return null;
  }
}

// Ações executadas no "Sair" explícito (ex.: apagar o pacote offline da conta). Registradas pelos módulos offline.
const aoSair: ((usuarioId: number) => Promise<void> | void)[] = [];
export function registrarAoSair(fn: (usuarioId: number) => Promise<void> | void) {
  aoSair.push(fn);
}

export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const sessao = lerSessao();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...init,
      headers: {
        "Content-Type": "application/json",
        ...(sessao?.token ? { Authorization: `Bearer ${sessao.token}` } : {}),
        ...(init?.headers ?? {}),
      },
    });
  } catch {
    marcarFalhaRede();
    throw apiError(MSG_SEM_CONEXAO, undefined, { codigo: "SEM_CONEXAO" });
  }
  marcarSucessoRede();
  const text = await response.text();
  let data: any = {};
  try {
    data = text ? JSON.parse(text) : {};
  } catch {
    data = {};
  }
  if (response.status === 401 && sessao?.token) encerrarSessaoLocal();
  if (!response.ok) throw apiError(data.message ?? "Erro na API", response.status, data);
  return data as T;
}

// Baixa um arquivo da API (PDF, anexo) com o token da sessão e entrega ao navegador.
export async function apiDownload(path: string, nomePadrao = "arquivo"): Promise<void> {
  const sessao = lerSessao();
  let response: Response;
  try {
    response = await fetch(`${API_URL}${path}`, { headers: sessao?.token ? { Authorization: `Bearer ${sessao.token}` } : {} });
  } catch {
    marcarFalhaRede();
    throw apiError(MSG_SEM_CONEXAO, undefined, { codigo: "SEM_CONEXAO" });
  }
  marcarSucessoRede();
  if (response.status === 401 && sessao?.token) encerrarSessaoLocal();
  if (!response.ok) {
    let data: any = {};
    try { data = await response.json(); } catch { /* sem corpo */ }
    throw apiError(data.message ?? "Não foi possível baixar o arquivo.", response.status, data);
  }
  const disp = response.headers.get("content-disposition") ?? "";
  const utf8 = /filename\*=UTF-8''([^;]+)/i.exec(disp);
  const simples = /filename="([^"]+)"/i.exec(disp);
  const nome = utf8 ? decodeURIComponent(utf8[1]) : simples?.[1] ?? nomePadrao;
  const url = URL.createObjectURL(await response.blob());
  const a = document.createElement("a");
  a.href = url;
  a.download = nome;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

class QueryBuilder {
  private filters: Record<string, unknown> = {};
  private orderBy?: { column: string; ascending: boolean };
  private limitValue?: number;
  private mutation?: { method: "POST" | "PATCH" | "DELETE"; body?: unknown };
  private singleResult = false;

  constructor(private table: string) {}

  select(_columns = "*") {
    return this;
  }

  order(column: string, options: { ascending?: boolean } = {}) {
    this.orderBy = { column, ascending: options.ascending ?? true };
    return this;
  }

  limit(value: number) {
    this.limitValue = value;
    return this;
  }

  eq(column: string, value: unknown) {
    this.filters[column] = value;
    return this;
  }

  insert(body: unknown) {
    this.mutation = { method: "POST", body };
    return this;
  }

  update(body: unknown) {
    this.mutation = { method: "PATCH", body };
    return this;
  }

  delete() {
    this.mutation = { method: "DELETE" };
    return this;
  }

  single() {
    this.singleResult = true;
    return this;
  }

  then<TResult1 = unknown, TResult2 = never>(
    onfulfilled?: ((value: { data: any; error: ApiError | null }) => TResult1 | PromiseLike<TResult1>) | null,
    onrejected?: ((reason: unknown) => TResult2 | PromiseLike<TResult2>) | null,
  ) {
    return this.execute().then(onfulfilled, onrejected);
  }

  private async execute() {
    try {
      const id = this.filters.id;
      const params = new URLSearchParams();
      Object.entries(this.filters).forEach(([key, value]) => {
        if (key !== "id" && value != null) params.set(key, String(value));
      });
      if (this.orderBy) {
        params.set("order", this.orderBy.column);
        params.set("ascending", String(this.orderBy.ascending));
      }
      if (this.limitValue) params.set("limit", String(this.limitValue));

      let path = `/api/${this.table}`;
      if (this.mutation?.method !== "POST" && id != null) path += `/${id}`;
      const qs = params.toString();
      if (qs) path += `?${qs}`;

      const payload = await apiFetch<any>(path, {
        method: this.mutation?.method ?? "GET",
        body: this.mutation?.body ? JSON.stringify(this.mutation.body) : undefined,
      });
      const rows = payload[this.table] ?? payload.data ?? payload.item ?? payload;
      const data = this.singleResult && Array.isArray(rows) ? rows[0] : rows;
      return { data, error: null };
    } catch (error) {
      return { data: null, error: error as ApiError };
    }
  }
}

export const supabase = {
  auth: {
    // Usuário da sessão guardada no navegador (apenas para exibição; o backend confere o token).
    async getUser() {
      return { data: { user: lerSessao()?.user ?? null }, error: null };
    },
    // Confere o token no backend. Token inválido ou expirado limpa a sessão local.
    async validateSession() {
      if (!lerSessao()) return null;
      try {
        const data = await apiFetch<{ user: SessionUser }>("/api/auth/me");
        const sessao = lerSessao();
        if (sessao) localStorage.setItem(SESSION_KEY, JSON.stringify({ ...sessao, user: data.user }));
        return data.user;
      } catch (error) {
        if ((error as ApiError).status === 401) return null;
        throw error;
      }
    },
    async signInWithPassword({ email, password }: { email: string; password: string }) {
      try {
        const data = await apiFetch<Sessao>("/api/auth/login", {
          method: "POST",
          body: JSON.stringify({ login: email, password }),
        });
        const anterior = lerSessao();
        if (anterior && anterior.user?.id !== data.user.id) limparRascunhosLocais();
        localStorage.setItem(SESSION_KEY, JSON.stringify({ token: data.token, expiraEm: data.expiraEm, user: data.user }));
        if (contaAnterior()?.id === data.user.id) localStorage.removeItem(CONTA_ANTERIOR_KEY);
        notifyAuthChange();
        return { data: { user: data.user }, error: null };
      } catch (error) {
        return { data: { user: null }, error: error as ApiError };
      }
    },
    async signUp() {
      return { data: { user: null }, error: apiError("Cadastro de usuários é feito pelo administrador.") };
    },
    async signOut() {
      const usuarioId = lerSessao()?.user?.id;
      try {
        if (lerSessao()) await apiFetch("/api/auth/logout", { method: "POST" });
      } catch {
        // sessão já inválida no servidor (ou sem conexão): basta limpar localmente
      }
      // Etapa 4: "Sair" apaga os dados offline da conta (clientes/preços); pedidos pendentes ficam no aparelho.
      if (usuarioId) {
        for (const fn of aoSair) {
          try { await fn(usuarioId); } catch { /* armazenamento indisponível */ }
        }
      }
      encerrarSessaoLocal("saiu");
      return { error: null };
    },
    onAuthStateChange(callback: () => void) {
      window.addEventListener("crm-auth-change", callback);
      return {
        data: {
          subscription: {
            unsubscribe: () => window.removeEventListener("crm-auth-change", callback),
          },
        },
      };
    },
  },
  from(table: string) {
    return new QueryBuilder(table);
  },
};
