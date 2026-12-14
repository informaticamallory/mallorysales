import { createFileRoute, Outlet, redirect } from "@tanstack/react-router";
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
  return <Outlet />;
}
