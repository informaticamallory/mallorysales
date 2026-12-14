/* eslint-disable */

import { Route as rootRouteImport } from "./routes/__root";
import { Route as AuthRouteImport } from "./routes/auth";
import { Route as AuthenticatedRouteImport } from "./routes/_authenticated/route";
import { Route as IndexRouteImport } from "./routes/index";
import { Route as AuthenticatedAdminRouteImport } from "./routes/_authenticated/admin";
import { Route as AuthenticatedClientesRouteImport } from "./routes/_authenticated/clientes";
import { Route as AuthenticatedContatosRouteImport } from "./routes/_authenticated/contatos";
import { Route as AuthenticatedDashboardRouteImport } from "./routes/_authenticated/dashboard";
import { Route as AuthenticatedPedidosRouteImport } from "./routes/_authenticated/pedidos";
import { Route as AuthenticatedPipelineRouteImport } from "./routes/_authenticated/pipeline";
import { Route as AuthenticatedProdutosRouteImport } from "./routes/_authenticated/produtos";
import { Route as AuthenticatedRelatoriosRouteImport } from "./routes/_authenticated/relatorios";
import { Route as AuthenticatedCarteiraRouteImport } from "./routes/_authenticated/carteira";
import { Route as AuthenticatedAgendaRouteImport } from "./routes/_authenticated/agenda";
import { Route as AuthenticatedIntegracaoRouteImport } from "./routes/_authenticated/integracao";
import { Route as AuthenticatedAprovacoesRouteImport } from "./routes/_authenticated/aprovacoes";
import { Route as AuthenticatedClienteClienteIdRouteImport } from "./routes/_authenticated/cliente.$clienteId";
import { Route as AuthenticatedRoteiroRouteImport } from "./routes/_authenticated/roteiro";
import { Route as AuthenticatedVisitaVisitaIdRouteImport } from "./routes/_authenticated/visita.$visitaId";

const AuthRoute = AuthRouteImport.update({
  id: "/auth",
  path: "/auth",
  getParentRoute: () => rootRouteImport,
} as any);

const AuthenticatedRoute = AuthenticatedRouteImport.update({
  id: "/_authenticated",
  getParentRoute: () => rootRouteImport,
} as any);

const IndexRoute = IndexRouteImport.update({
  id: "/",
  path: "/",
  getParentRoute: () => rootRouteImport,
} as any);

const AuthenticatedAdminRoute = AuthenticatedAdminRouteImport.update({
  id: "/admin",
  path: "/admin",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedClientesRoute = AuthenticatedClientesRouteImport.update({
  id: "/clientes",
  path: "/clientes",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedContatosRoute = AuthenticatedContatosRouteImport.update({
  id: "/contatos",
  path: "/contatos",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedDashboardRoute = AuthenticatedDashboardRouteImport.update({
  id: "/dashboard",
  path: "/dashboard",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedPedidosRoute = AuthenticatedPedidosRouteImport.update({
  id: "/pedidos",
  path: "/pedidos",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedPipelineRoute = AuthenticatedPipelineRouteImport.update({
  id: "/pipeline",
  path: "/pipeline",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedProdutosRoute = AuthenticatedProdutosRouteImport.update({
  id: "/produtos",
  path: "/produtos",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedRelatoriosRoute = AuthenticatedRelatoriosRouteImport.update({
  id: "/relatorios",
  path: "/relatorios",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedCarteiraRoute = AuthenticatedCarteiraRouteImport.update({
  id: "/carteira",
  path: "/carteira",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedAgendaRoute = AuthenticatedAgendaRouteImport.update({
  id: "/agenda",
  path: "/agenda",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedAprovacoesRoute = AuthenticatedAprovacoesRouteImport.update({
  id: "/aprovacoes",
  path: "/aprovacoes",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedIntegracaoRoute = AuthenticatedIntegracaoRouteImport.update({
  id: "/integracao",
  path: "/integracao",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedClienteClienteIdRoute = AuthenticatedClienteClienteIdRouteImport.update({
  id: "/cliente/$clienteId",
  path: "/cliente/$clienteId",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedRoteiroRoute = AuthenticatedRoteiroRouteImport.update({
  id: "/roteiro",
  path: "/roteiro",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedVisitaVisitaIdRoute = AuthenticatedVisitaVisitaIdRouteImport.update({
  id: "/visita/$visitaId",
  path: "/visita/$visitaId",
  getParentRoute: () => AuthenticatedRoute,
} as any);

const AuthenticatedRouteChildren = {
  AuthenticatedRoteiroRoute,
  AuthenticatedVisitaVisitaIdRoute,
  AuthenticatedCarteiraRoute,
  AuthenticatedAgendaRoute,
  AuthenticatedIntegracaoRoute,
  AuthenticatedAprovacoesRoute,
  AuthenticatedClienteClienteIdRoute,
  AuthenticatedAdminRoute,
  AuthenticatedClientesRoute,
  AuthenticatedContatosRoute,
  AuthenticatedDashboardRoute,
  AuthenticatedPedidosRoute,
  AuthenticatedPipelineRoute,
  AuthenticatedProdutosRoute,
  AuthenticatedRelatoriosRoute,
};

const AuthenticatedRouteWithChildren = AuthenticatedRoute._addFileChildren(AuthenticatedRouteChildren);

const rootRouteChildren = {
  IndexRoute,
  AuthenticatedRoute: AuthenticatedRouteWithChildren,
  AuthRoute,
};

export const routeTree = rootRouteImport._addFileChildren(rootRouteChildren);
