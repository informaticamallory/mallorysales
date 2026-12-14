import React from "react";
import ReactDOM from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { getRouter } from "./router";
import { registrarServiceWorker } from "./lib/offline/pwa";
import "./styles.css";

const router = getRouter();
// Etapa 4: service worker só no build de produção (em desenvolvimento registra apenas o convite de instalação).
registrarServiceWorker();

declare module "@tanstack/react-router" {
  interface Register {
    router: typeof router;
  }
}

ReactDOM.createRoot(document.getElementById("root")!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
