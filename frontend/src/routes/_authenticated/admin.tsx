import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppLayout } from "@/components/app-layout";
import { AbaCbsIbs } from "@/components/admin/cbs-ibs";
import { AbaIcms } from "@/components/admin/icms";
import { AbaCondicoes } from "@/components/admin/condicoes";
import { AbaIntegracaoSap } from "@/components/admin/integracao-sap";
import { AbaNcm } from "@/components/admin/ncm";
import { AbaNotificacoes } from "@/components/admin/notificacoes";
import { AbaPrecos } from "@/components/admin/precos";
import { AbaProdutos } from "@/components/admin/produtos";
import { AbaRepresentantes } from "@/components/admin/representantes";
import { AbaPerfis } from "@/components/admin/perfis";
import { supabase } from "@/integrations/supabase/client";

export const Route = createFileRoute("/_authenticated/admin")({
  head: () => ({ meta: [{ title: "Administração — CRM" }] }),
  component: AdminPage,
});

// Etapa 1: cadastros exclusivos do Admin. A tela só organiza; quem garante o acesso é o servidor
// (todas as rotas /api/admin/* e /api/users exigem o perfil Admin).
const ABAS = [
  { chave: "representantes", label: "Representantes", curto: "Representantes", icone: "ri-team-line" },
  { chave: "perfis", label: "Perfis e áreas", icone: "ri-shield-user-line" },
  { chave: "produtos", label: "Produtos (+ NCM)", curto: "Produtos", icone: "ri-box-3-line" },
  { chave: "precos", label: "Preços", icone: "ri-price-tag-3-line" },
  { chave: "ncm", label: "NCM e IPI", icone: "ri-file-list-3-line" },
  { chave: "cbs-ibs", label: "CBS e IBS", icone: "ri-percent-line" },
  { chave: "icms", label: "ICMS", icone: "ri-map-pin-line" },
  { chave: "condicoes", label: "Condições de pagamento", curto: "Condições", icone: "ri-calendar-check-line" },
  { chave: "integracao-sap", label: "Integração SAP", curto: "SAP", icone: "ri-exchange-line" },
  { chave: "notificacoes", label: "Notificações", icone: "ri-mail-send-line" },
] as const;
type Aba = (typeof ABAS)[number]["chave"];

function abaDaUrl(): Aba {
  if (typeof window === "undefined") return "representantes";
  const a = new URLSearchParams(window.location.search).get("aba");
  return (ABAS.find((x) => x.chave === a)?.chave ?? "representantes") as Aba;
}

function AdminPage() {
  const [isAdmin, setIsAdmin] = useState<boolean | null>(null);
  const [aba, setAba] = useState<Aba>(abaDaUrl);
  const barra = useRef<HTMLDivElement>(null);

  // Mantém a aba ativa inteira à vista na barra rolável (celular). Calcula a posição dentro da própria
  // barra em vez de scrollIntoView, que não rolava a barra ao tocar numa aba cortada (R1 do reteste).
  useLayoutEffect(() => {
    const el = barra.current?.querySelector<HTMLElement>(`[data-aba="${aba}"]`);
    const b = barra.current;
    if (!el || !b) return;
    const margem = 16;
    const ini = el.offsetLeft; // a barra é "relative", então offsetLeft já é relativo a ela
    const fim = ini + el.offsetWidth;
    if (ini - margem < b.scrollLeft) b.scrollLeft = Math.max(0, ini - margem);
    else if (fim + margem > b.scrollLeft + b.clientWidth) b.scrollLeft = fim + margem - b.clientWidth;
  }, [aba, isAdmin]);

  useEffect(() => {
    supabase.auth.getUser().then(({ data }) => {
      const user = data.user as { perfil?: string } | null;
      setIsAdmin(String(user?.perfil ?? "").toUpperCase() === "ADMIN");
    });
  }, []);

  const navigate = useNavigate();
  // Troca de aba pelo roteador com resetScroll: false. Com history.replaceState o roteador tratava a mudança
  // de endereço como navegação e restaurava a rolagem antiga da barra de abas por cima do ajuste abaixo (R1).
  const trocar = (a: Aba) => {
    setAba(a);
    void navigate({ to: "/admin", search: { aba: a } as never, replace: true, resetScroll: false });
  };

  if (isAdmin === null) {
    return <AppLayout title="Administração"><p className="py-10 text-center text-sm text-muted-foreground">Carregando...</p></AppLayout>;
  }
  if (!isAdmin) {
    return (
      <AppLayout title="Administração">
        <div className="rounded-xl border border-border bg-card p-6">
          <h1 className="text-xl font-semibold">Acesso restrito</h1>
          <p className="mt-2 text-sm text-muted-foreground">Os cadastros administrativos ficam disponíveis apenas para o perfil Admin.</p>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout title="Administração">
      <div className="space-y-5">
        <div ref={barra} className="relative grid grid-cols-2 gap-1 rounded-2xl border border-border bg-muted p-1 sm:flex sm:w-fit sm:max-w-full sm:flex-wrap sm:rounded-full" role="tablist">
          {ABAS.map((a) => (
            <button key={a.chave} type="button" role="tab" aria-selected={aba === a.chave}
              data-aba={a.chave}
              onClick={() => trocar(a.chave)}
              className={`flex min-w-0 items-center gap-1.5 rounded-full px-3 py-2 text-[13px] transition-colors sm:shrink-0 sm:px-3.5 sm:py-1.5 ${aba === a.chave ? "bg-card font-semibold text-primary-700 shadow-sm" : "text-muted-foreground hover:text-foreground"}`}>
              <i className={a.icone} /><span className="truncate sm:hidden">{"curto" in a ? a.curto : a.label}</span><span className="hidden sm:inline">{a.label}</span>
            </button>
          ))}
        </div>
        {aba === "representantes" && <AbaRepresentantes />}
        {aba === "perfis" && <AbaPerfis />}
        {aba === "produtos" && <AbaProdutos />}
        {aba === "precos" && <AbaPrecos />}
        {aba === "ncm" && <AbaNcm />}
        {aba === "cbs-ibs" && <AbaCbsIbs />}
        {aba === "icms" && <AbaIcms />}
        {aba === "condicoes" && <AbaCondicoes />}
        {aba === "integracao-sap" && <AbaIntegracaoSap />}
        {aba === "notificacoes" && <AbaNotificacoes />}
      </div>
    </AppLayout>
  );
}
