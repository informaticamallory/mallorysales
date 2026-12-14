// Tema claro/escuro (UI kit Mallory). A escolha fica no aparelho; sem escolha, segue o sistema operacional.
// O index.html aplica a classe antes da primeira pintura (sem "piscar" claro ao abrir no escuro).
import { useEffect, useState } from "react";

export type Tema = "claro" | "escuro";
const CHAVE = "mallosales-tema";

function temaInicial(): Tema {
  if (typeof window === "undefined") return "claro";
  const salvo = localStorage.getItem(CHAVE);
  if (salvo === "claro" || salvo === "escuro") return salvo;
  return window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "escuro" : "claro";
}

function aplicar(tema: Tema) {
  document.documentElement.classList.toggle("dark", tema === "escuro");
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", tema === "escuro" ? "#04080d" : "#f76500");
}

export function useTema() {
  const [tema, setTema] = useState<Tema>(temaInicial);
  useEffect(() => aplicar(tema), [tema]);
  const alternar = () => setTema((t) => {
    const novo: Tema = t === "escuro" ? "claro" : "escuro";
    localStorage.setItem(CHAVE, novo);
    return novo;
  });
  return { tema, alternar };
}
