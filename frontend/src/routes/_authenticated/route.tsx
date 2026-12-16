import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
import { useState } from "react";
import { apiFetch } from "@/integrations/supabase/client";
import { encerrarSessaoVencida, erroSemConexao, sessaoLocal, sessaoLocalValida, supabase, type SessionUser } from "@/integrations/supabase/client";
import { estaOffline, marcarFalhaRede } from "@/lib/offline/conexao";
import { useOfflineAutomatico } from "@/lib/offline/automatico";

const SEM_CONEXAO = Object.assign(new Error("Sem conexão"), { codigo: "SEM_CONEXAO" });

// Confere o token no servidor; sem rede (ou servidor sem responder em 8 s) vale como "sem conexão".
// Já sabidamente offline, não espera a rede a cada navegação (a sondagem de conexão detecta a volta).
async function validarNoServidor(): Promise<SessionUser | null> {
  if (estaOffline()) throw SEM_CONEXAO;
  let timer = 0;
  const limite = new Promise<never>((_, reject) => { timer = window.setTimeout(() => { marcarFalhaRede(); reject(SEM_CONEXAO); }, 8000); });
  try {
    return await Promise.race([supabase.auth.validateSession(), limite]);
  } finally {
    window.clearTimeout(timer);
  }
}

export const Route = createFileRoute("/_authenticated")({
  ssr: false,
  beforeLoad: async () => {
    // O token é conferido no backend; sessão ausente, inválida ou expirada volta para o login.
    // Etapa 4: sem conexão, vale a última sessão local enquanto estiver dentro da validade (modo offline).
    if (!sessaoLocal()) throw redirect({ to: "/auth" });
    let user: SessionUser | null;
    try {
      user = await validarNoServidor();
    } catch (error) {
      if (!erroSemConexao(error)) throw error;
      if (sessaoLocalValida()) return { user: sessaoLocal()!.user, offline: true };
      encerrarSessaoVencida();
      throw redirect({ to: "/auth" });
    }
    if (!user) throw redirect({ to: "/auth" });
    return { user, offline: false };
  },
  component: AreaAutenticada,
});

function AreaAutenticada() {
  useOfflineAutomatico();
  const { user } = Route.useRouteContext();
  // Senha provisória (definida pelo Admin com "exigir troca"): o sistema só libera depois da troca.
  if (user?.trocarSenha) return <TrocarSenhaObrigatoria nome={user.nome} />;
  return <Outlet />;
}

function TrocarSenhaObrigatoria({ nome }: { nome: string }) {
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [confirma, setConfirma] = useState("");
  const [erro, setErro] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const campo = "w-full rounded-md border border-border bg-card px-3 py-2.5 text-sm focus:border-primary focus:outline-none focus:ring-2 focus:ring-primary/30";
  async function enviar(e: React.FormEvent) {
    e.preventDefault();
    setErro(null);
    if (nova.length < 6) return setErro("A nova senha deve ter pelo menos 6 caracteres.");
    if (nova !== confirma) return setErro("A confirmação não confere com a nova senha.");
    setSalvando(true);
    try {
      await apiFetch("/api/auth/trocar-senha", { method: "POST", body: JSON.stringify({ senha_atual: atual, nova_senha: nova }) });
      window.location.reload();
    } catch (err) {
      setErro((err as Error).message);
      setSalvando(false);
    }
  }
  async function sair() {
    await supabase.auth.signOut();
    window.location.href = "/auth";
  }
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <form onSubmit={enviar} className="w-full max-w-sm space-y-3 rounded-xl border border-border bg-card p-6">
        <h1 className="text-lg font-semibold">Crie a sua senha</h1>
        <p className="text-sm text-muted-foreground">Olá, {nome}. Você entrou com uma senha provisória. Para continuar, defina uma senha só sua.</p>
        <input required type="password" autoComplete="current-password" placeholder="Senha provisória" value={atual} onChange={(e) => setAtual(e.target.value)} className={campo} />
        <input required type="password" autoComplete="new-password" placeholder="Nova senha (mínimo 6 caracteres)" value={nova} onChange={(e) => setNova(e.target.value)} className={campo} />
        <input required type="password" autoComplete="new-password" placeholder="Repita a nova senha" value={confirma} onChange={(e) => setConfirma(e.target.value)} className={campo} />
        {erro && <p className="text-sm text-rose-600">{erro}</p>}
        <button type="submit" disabled={salvando} className="w-full rounded-md bg-primary py-2.5 text-sm font-medium text-white hover:bg-primary-600 disabled:opacity-60">
          {salvando ? "Salvando..." : "Salvar e entrar"}
        </button>
        <button type="button" onClick={sair} className="w-full text-center text-xs text-muted-foreground underline">Sair</button>
      </form>
    </div>
  );
}
