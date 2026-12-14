# Arquitetura do sistema

## Objetivo

Camada de vendas desacoplada do SAP: o representante trabalha no frontend, o backend aplica as
regras e grava no MySQL, e o SAP recebe pedidos por arquivo TXT.

## Camadas

### Frontend (`frontend/`)

React 19 + Vite + TanStack Router/Query + Tailwind. É o **único** frontend; o antigo (JSX em
`src/pages`, `src/main.jsx`, `src/api.js`) foi retirado na Fase 0.

- `src/integrations/supabase/client.ts`: cliente da API local (o nome "supabase" é histórico; não
  usa Supabase). Guarda o token da sessão e envia `Authorization: Bearer`. Sessão inválida ou
  expirada leva de volta ao login.
- `src/routes/_authenticated/*`: telas (dashboard, clientes, contatos, produtos, pedidos,
  relatórios, admin). O acesso é validado no backend a cada chamada.
- `src/routes/_authenticated/pedidos.tsx`: pedido com vendedor, tabela, produtos, preços,
  grupos, condições e tipos carregados do banco (`/api/comercial/opcoes-pedido`).

Sobras do gerador Lovable que não participam do fluxo (`src/start.ts`, `src/server.ts`,
`src/integrations/servidor.ts`, `src/integrations/lovable`, `src/lib/api/example.functions.ts`,
`src/lib/config.server.ts`, pasta `configuração.toml/`) ficaram para limpeza posterior.

### Backend (`backend/`)

Node.js com `http` nativo e `mysql2`. Detalhes em [backend/README.md](../backend/README.md).

### Banco (`database/`)

MySQL, estrutura versionada em `database/migrations/`. Detalhes em
[database/README.md](../database/README.md).

Tabelas principais: `usuarios`, `sessoes`, `clientes`, `produtos`, `tabelas_preco`,
`tabela_preco_itens`, `condicoes_pagamento`, `tipos_pedido`, `pedidos`, `pedido_itens`,
`integracao_logs`, `contatos`, `negocios`, `schema_migrations`.

### Integração SAP

Sem chamada em tempo real: arquivos em `sap-files/outbound` (pedidos gerados) e
`sap-files/inbound` (retornos). Layout do TXT inalterado na Fase 0.

## Status de pedido

- `PENDENTE_TXT`: salvo, sem arquivo gerado.
- `TXT_GERADO`: arquivo criado para o SAP.
- `IMPORTADO`: SAP retornou sucesso.
- `ERRO_SAP`: SAP retornou erro (só o admin regenera).
- `RASCUNHO`: reservado.

## Segurança (Fase 0)

- Senhas em hash scrypt; token de sessão opaco com validade, guardado como hash.
- Autorização por perfil e carteira no backend em listagem, detalhe e gravação.
- CORS restrito às origens configuradas; erros internos não expõem detalhes ao navegador.
- Pendências conhecidas: sem limite de tentativas de login; token fica no `localStorage`.
