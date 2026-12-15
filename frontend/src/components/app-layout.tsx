import { Link, useRouterState, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { apiFetch, supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { OfflineIndicador } from "@/components/offline-indicador";
import { useOnline } from "@/lib/offline/conexao";
import { listarPedidosDaConta } from "@/lib/offline/db";
import { useTema } from "@/lib/tema";

// Perfis: os códigos internos continuam VENDEDOR / GERENTE / ADMIN; na tela são Representante / Comercial / Admin.
export const PERFIL_ROTULO: Record<string, string> = { VENDEDOR: "Representante", GERENTE: "Comercial", ADMIN: "Admin" };

const NAV = [
  { to: "/dashboard", label: "Dashboard e relatórios", icon: "ri-dashboard-line", adminOnly: false },
  { to: "/carteira", label: "Minha carteira", icon: "ri-team-line", adminOnly: false },
  { to: "/clientes", label: "Clientes", icon: "ri-user-3-line", adminOnly: false },
  // { to: "/contatos", label: "Contatos", icon: "ri-contacts-line" },
  // { to: "/pipeline", label: "Pipeline", icon: "ri-funnel-line" },
  // { to: "/produtos", label: "Produtos", icon: "ri-box-3-line", adminOnly: false },
  { to: "/pedidos", label: "Pedidos", icon: "ri-shopping-bag-line", adminOnly: false },
  { to: "/aprovacoes", label: "Aprovações", icon: "ri-shield-check-line", adminOnly: false, perfis: ["GERENTE", "ADMIN"] },
  { to: "/admin", label: "Administração", icon: "ri-shield-user-line", adminOnly: true },
] as const;

export function AppLayout({ children, title }: { children: React.ReactNode; title: string }) {
  const { location } = useRouterState();
  const navigate = useNavigate();
  const [user, setUser] = useState<{ email: string; name: string; perfil?: string } | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  // Etapa 3: com as regras em aviso a aprovação fica fora de uso; "Aprovações" só aparece se voltar a ser usada.
  const [aprovacoesEmUso, setAprovacoesEmUso] = useState(false);
  const online = useOnline();
  const { tema, alternar: alternarTema } = useTema();
  useEffect(() => {
    // Sem conexão a consulta é pulada (falharia); com erro, falha em silêncio.
    if (!online || !["GERENTE", "ADMIN"].includes(String(user?.perfil ?? "").toUpperCase())) return;
    apiFetch<{ em_uso?: boolean }>("/api/aprovacoes?situacao=pendentes")
      .then((r) => setAprovacoesEmUso(Boolean(r.em_uso)))
      .catch(() => setAprovacoesEmUso(false));
  }, [user?.perfil, online]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      if (data.user) {
        const apiUser = data.user as { nome?: string; email?: string; login?: string; perfil?: string };
        setUser({
          email: apiUser.email ?? apiUser.login ?? "",
          name: apiUser.nome ?? apiUser.login ?? "Usuário",
          perfil: apiUser.perfil,
        });
      }
    });
  }, []);

  async function handleLogout() {
    // Etapa 4: "Sair" apaga os dados offline desta conta; pedidos pendentes ficam guardados no aparelho.
    const naoSincronizados = (await listarPedidosDaConta().catch(() => [])).filter((p) => p.situacao !== "SINCRONIZADO").length;
    const avisos = [
      naoSincronizados ? `Há ${naoSincronizados} pedido(s) no aparelho ainda não sincronizado(s). Eles ficam guardados e serão enviados quando você entrar de novo com esta conta.` : "",
      !online ? "Sem conexão: depois de sair, só será possível entrar de novo com internet." : "",
    ].filter(Boolean);
    if (avisos.length && !window.confirm(`${avisos.join("\n\n")}\n\nSair mesmo assim?`)) return;
    await supabase.auth.signOut();
    toast.success("Sessão encerrada");
    navigate({ to: "/auth", replace: true });
  }

  const initials = user?.name
    ?.split(" ")
    .map((p) => p[0])
    .slice(0, 2)
    .join("")
    .toUpperCase() ?? "U";

  return (
    <div className="flex h-screen bg-background text-foreground overflow-hidden">
      {sidebarOpen && (
        <button
          type="button"
          aria-label="Fechar menu"
          onClick={() => setSidebarOpen(false)}
          className="fixed inset-0 z-40 bg-slate-950/45 backdrop-blur-[2px] lg:hidden"
        />
      )}

      <aside
        className={`${sidebarOpen ? "translate-x-0" : "-translate-x-full"} ${sidebarCollapsed ? "lg:w-[4.75rem]" : "lg:w-64"} fixed inset-y-0 left-0 z-50 flex h-dvh w-[18rem] max-w-[82vw] flex-col bg-sidebar text-sidebar-foreground shadow-2xl transition-[transform,width] duration-300 ease-out lg:static lg:h-auto lg:max-w-none lg:translate-x-0 lg:shadow-none`}
      >
        <div className={`${sidebarCollapsed ? "lg:justify-center lg:px-3" : "lg:px-5"} flex h-16 shrink-0 items-center justify-between gap-3 border-b border-sidebar-border px-5`}>
          <Link to="/dashboard" onClick={() => setSidebarOpen(false)} className="flex min-w-0 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary shadow-[0_4px_14px_-4px_hsl(var(--primary))]">
              <i className="ri-line-chart-line text-lg text-white" />
            </span>
            <span className={`${sidebarCollapsed ? "lg:hidden" : ""} min-w-0`}>
              <span className="block truncate font-heading text-[15px] font-bold tracking-tight text-white">MalloSales</span>
              <span className="block truncate text-[11px] text-sidebar-muted">Mallory · Gestão comercial</span>
            </span>
          </Link>
          <button
            type="button"
            aria-label="Fechar menu"
            onClick={() => setSidebarOpen(false)}
            className="flex h-9 w-9 items-center justify-center rounded-md border border-sidebar-border text-sidebar-muted hover:bg-sidebar-accent hover:text-white lg:hidden"
          >
            <i className="ri-close-line text-lg" />
          </button>
        </div>

        <nav className={`${sidebarCollapsed ? "lg:px-3" : "lg:px-3"} flex-1 space-y-0.5 overflow-y-auto p-3 pt-4`}>
          {NAV.filter((item) => {
            const perfil = String(user?.perfil ?? "").toUpperCase();
            if (item.adminOnly) return perfil === "ADMIN";
            if (item.to === "/aprovacoes" && !aprovacoesEmUso) return false;
            return !("perfis" in item) || (item.perfis as readonly string[]).includes(perfil);
          }).map((item) => {
            const active = location.pathname === item.to || location.pathname.startsWith(item.to + "/") || (item.to === "/carteira" && location.pathname.startsWith("/cliente/"));
            return (
              <div key={item.to}>
                {item.adminOnly && (
                  <div className={`${sidebarCollapsed ? "lg:hidden" : ""} px-3 pb-1.5 pt-5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-sidebar-muted`}>
                    Administração
                  </div>
                )}
                <Link
                  to={item.to}
                  title={sidebarCollapsed ? item.label : undefined}
                  onClick={() => setSidebarOpen(false)}
                  className={`${sidebarCollapsed ? "lg:justify-center lg:px-0" : ""} flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-[13.5px] transition-colors ${
                    active
                      ? "bg-sidebar-accent font-medium text-white shadow-[inset_3px_0_0_hsl(var(--primary))]"
                      : "text-sidebar-foreground/75 hover:bg-sidebar-accent hover:text-white"
                  }`}
                >
                  <i className={`${item.icon} text-base ${active ? "text-primary" : "text-sidebar-muted"}`} />
                  <span className={`${sidebarCollapsed ? "lg:hidden" : ""} truncate`}>{item.label}</span>
                </Link>
              </div>
            );
          })}
        </nav>

        <div className="border-t border-sidebar-border p-3">
          <button
            type="button"
            onClick={() => setSidebarCollapsed((v) => !v)}
            title={sidebarCollapsed ? "Expandir menu" : "Recolher menu"}
            className={`${sidebarCollapsed ? "lg:justify-center lg:px-0" : ""} hidden w-full items-center gap-2 rounded-lg px-3 py-2 text-xs text-sidebar-muted hover:bg-sidebar-accent hover:text-white lg:flex`}
          >
            <i className={sidebarCollapsed ? "ri-arrow-right-s-line" : "ri-arrow-left-s-line"} />
            <span className={sidebarCollapsed ? "lg:hidden" : ""}>Recolher menu</span>
          </button>
          <div className={`${sidebarCollapsed ? "lg:flex-col" : ""} mt-2 flex items-center gap-2`}>
            <div className={`${sidebarCollapsed ? "lg:hidden" : ""} flex min-w-0 flex-1 items-center gap-2.5 rounded-lg bg-sidebar-accent px-2.5 py-2`}>
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white">{initials}</span>
              <span className="min-w-0 leading-tight">
                <span className="block truncate text-[13px] font-medium text-white">{user?.name ?? "—"}</span>
                <span className="block truncate text-[11px] text-sidebar-muted">{user?.perfil ? PERFIL_ROTULO[user.perfil] ?? user.perfil : ""}</span>
              </span>
            </div>
            <button
              type="button"
              onClick={handleLogout}
              title="Sair"
              aria-label="Sair"
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-sidebar-border text-sidebar-muted hover:bg-sidebar-accent hover:text-white"
            >
              <i className="ri-logout-box-r-line" />
            </button>
          </div>
        </div>
      </aside>

      <main className="min-w-0 flex-1 flex flex-col overflow-hidden">
        <header className="relative z-30 flex h-16 shrink-0 items-center justify-between gap-3 border-b border-border bg-card/80 px-4 backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button
              type="button"
              aria-label="Abrir menu"
              aria-expanded={sidebarOpen}
              onClick={() => setSidebarOpen(true)}
              className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-border bg-card hover:bg-muted lg:hidden"
            >
              <i className="ri-menu-line text-foreground" />
            </button>
            <h2 className="truncate font-heading text-lg font-semibold tracking-tight">{title}</h2>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <OfflineIndicador />
            <button
              type="button"
              onClick={alternarTema}
              title={tema === "escuro" ? "Usar tema claro" : "Usar tema escuro"}
              aria-label={tema === "escuro" ? "Usar tema claro" : "Usar tema escuro"}
              className="flex h-9 w-9 items-center justify-center rounded-full border border-border bg-card text-muted-foreground hover:bg-muted hover:text-foreground"
            >
              <i className={tema === "escuro" ? "ri-sun-line" : "ri-moon-line"} />
            </button>
            <div title={`${user?.name ?? ""}${user?.email ? ` · ${user.email}` : ""}`} className="flex h-9 w-9 items-center justify-center rounded-full bg-primary text-sm font-semibold text-white">
              {initials}
            </div>
          </div>
        </header>
        {!online && (
          <div role="status" className="border-b border-slate-300 bg-slate-800 px-4 py-2 text-xs text-white sm:px-6">
            <i className="ri-wifi-off-line mr-1" />
            Sem conexão. Você pode lançar pedidos e orçamentos em <Link to="/pedidos" className="font-semibold underline">Pedidos</Link>; eles ficam no aparelho e são sincronizados quando a conexão voltar. Outras consultas aguardam a conexão.
          </div>
        )}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 lg:p-8">{children}</div>
      </main>
    </div>
  );
}

