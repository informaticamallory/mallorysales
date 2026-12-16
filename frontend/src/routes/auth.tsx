import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { contaAnterior, erroSemConexao, sessaoLocalValida, supabase, type ContaAnterior } from "@/integrations/supabase/client";
import { useOnline } from "@/lib/offline/conexao";
import { contarNaoSincronizados } from "@/lib/offline/db";
import { toast } from "sonner";

export const Route = createFileRoute("/auth")({
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [showPwd, setShowPwd] = useState(false);
  const online = useOnline();
  // Etapa 4: conta que deixou pedidos no aparelho (sessão expirada ou "Sair") e quantos ainda faltam sincronizar.
  const [pendentesConta, setPendentesConta] = useState<{ conta: ContaAnterior; n: number } | null>(null);

  useEffect(() => {
    supabase.auth.validateSession().then((user) => {
      if (user) navigate({ to: "/dashboard", replace: true });
    }).catch((e) => {
      // Sem conexão com a sessão local ainda válida: segue offline.
      if (erroSemConexao(e) && sessaoLocalValida()) navigate({ to: "/dashboard", replace: true });
    });
  }, [navigate]);

  useEffect(() => {
    const conta = contaAnterior();
    if (!conta) return;
    contarNaoSincronizados(conta.id).then((n) => {
      if (n > 0) {
        setPendentesConta({ conta, n });
        setLogin((atual) => atual || conta.login);
      }
    }).catch(() => undefined);
  }, []);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: login, password });
      if (error) throw error;
      toast.success("Bem-vindo de volta!");
      navigate({ to: "/dashboard", replace: true });
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Erro ao autenticar");
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-background px-4">
      <div className="w-full max-w-md bg-card border border-border rounded-xl shadow-sm p-8">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-lg bg-primary flex items-center justify-center">
            <i className="ri-line-chart-line text-white text-lg" />
          </div>
          <div>
            <h1 className="font-semibold text-lg text-foreground">MalloSales</h1>
            <p className="text-xs text-muted-foreground">Gestão comercial completa</p>
          </div>
        </div>

        {pendentesConta && (
          <div role="status" className="mb-4 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">
            <i className="ri-smartphone-line mr-1" />
            {pendentesConta.conta.motivo === "expirada"
              ? `Sua sessão expirou. Entre novamente como ${pendentesConta.conta.login} para sincronizar os ${pendentesConta.n} pedido(s) pendente(s).`
              : `Há ${pendentesConta.n} pedido(s) de ${pendentesConta.conta.login} guardado(s) neste aparelho. Entre como ${pendentesConta.conta.login} para sincronizá-los.`}
          </div>
        )}
        {!online && (
          <div role="alert" className="mb-4 rounded-md border border-slate-300 bg-slate-100 px-3 py-2 text-sm text-slate-800">
            <i className="ri-wifi-off-line mr-1" />Sem conexão: o login precisa de internet.
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-3">
          <input
            required
            placeholder="Login ou e-mail"
            autoComplete="username"
            value={login}
            onChange={(e) => setLogin(e.target.value)}
            className="w-full px-3 py-2.5 rounded-md border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
          />
          <div className="relative">
            <input
              required
              type={showPwd ? "text" : "password"}
              placeholder="Senha"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="w-full px-3 py-2.5 rounded-md border border-border bg-card text-sm focus:outline-none focus:ring-2 focus:ring-primary/30 focus:border-primary"
            />
            <button
              type="button"
              onClick={() => setShowPwd((s) => !s)}
              className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            >
              <i className={showPwd ? "ri-eye-off-line" : "ri-eye-line"} />
            </button>
          </div>
          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-md bg-primary text-white text-sm font-medium hover:bg-primary-600 transition-colors disabled:opacity-60"
          >
            {loading ? "Carregando..." : "Entrar"}
          </button>
        </form>
      </div>
    </div>
  );
}
