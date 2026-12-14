import { createFileRoute, redirect } from "@tanstack/react-router";

// Etapa 1: A tela de Integração SAP (integração adiada) saiu do menu e do fluxo ativo. A rota continua existindo só para que links
// e favoritos antigos não quebrem: redireciona para a Carteira (vale para todos os perfis). Os dados continuam no banco;
// a tela antiga está em arquivados/etapa1-agenda-roteiro-integracao.
export const Route = createFileRoute("/_authenticated/integracao")({
  beforeLoad: () => {
    throw redirect({ to: "/carteira", replace: true });
  },
});