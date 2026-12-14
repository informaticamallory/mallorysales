# Frontend

React 19 + Vite + TanStack Router/Query + Tailwind.

## Rodar

```powershell
npm install
npm run dev -- --port 5173
```

A API padrão é `http://localhost:3333`; para outra, defina `VITE_API_URL`. A origem do frontend
precisa estar em `CORS_ORIGENS` no backend.

## Arquivos principais

- `src/integrations/supabase/client.ts`: cliente da API local (nome histórico, não usa Supabase):
  login, token da sessão, `apiFetch` e o construtor de consultas usado pelas telas.
- `src/routes/auth.tsx`: login.
- `src/routes/_authenticated/route.tsx`: exige sessão válida (confere no backend).
- `src/routes/_authenticated/pedidos.tsx`: lista, criação, edição, visualização e carga de pedidos.
- `src/routes/_authenticated/admin.tsx`: usuários (somente ADMIN).
- `src/components/app-layout.tsx`: menu e layout.

O frontend antigo em JSX (`src/pages`, `src/main.jsx`, `src/api.js`) foi retirado na Fase 0;
as validações úteis dele (desconto máximo, carga em lote) foram trazidas para `pedidos.tsx` e
repetidas no backend.
