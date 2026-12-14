import { createFileRoute, redirect } from "@tanstack/react-router";

// Etapa 1: produtos são mantidos em Administração > Produtos (+ NCM). A rota antiga redireciona para lá
// (quem não é Admin vê "Acesso restrito"). A tela antiga está em arquivados/etapa1-agenda-roteiro-integracao.
export const Route = createFileRoute("/_authenticated/produtos")({
  beforeLoad: () => {
    throw redirect({ to: "/admin", search: { aba: "produtos" } as never, replace: true });
  },
});
