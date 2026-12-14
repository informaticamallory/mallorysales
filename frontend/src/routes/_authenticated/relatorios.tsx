// Etapa 5 (ajuste do usuário): Relatórios e Dashboard viraram uma tela só. Cada aba do Dashboard tem o relatório
// detalhado e a exportação em Excel/PDF (components/relatorio-detalhe.tsx). Este endereço antigo leva à aba equivalente,
// mantendo os filtros.
import { createFileRoute, redirect } from "@tanstack/react-router";

const ABA_DO_TIPO: Record<string, string> = { pedidos: "pedidos", clientes: "clientes", produtos: "produtos", metas: "metas" };

export const Route = createFileRoute("/_authenticated/relatorios")({
  beforeLoad: ({ search }) => {
    const { tipo, ...resto } = (search ?? {}) as Record<string, unknown>;
    throw redirect({ to: "/dashboard" as never, search: { ...resto, aba: ABA_DO_TIPO[String(tipo)] ?? "pedidos" } as never, replace: true });
  },
});
