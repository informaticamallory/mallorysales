# Força de Vendas SAP TXT

CRM de vendas com React, Node.js e MySQL, integrado ao SAP por arquivo TXT.

## Estrutura

```text
crm/
  backend/     API Node.js, autenticação, regras de pedido, integração TXT, testes
  database/    migrações (fonte única da estrutura do banco) e instruções
  docs/        documentação funcional e técnica
  frontend/    aplicação React/Vite
  sap-files/   arquivos TXT de envio (outbound) e retorno (inbound)
```

## Como rodar (homologação local)

1. Banco — crie a cópia de homologação e aplique as migrações
   (detalhes em [database/README.md](database/README.md)):

   ```powershell
   cd backend
   npm install
   Copy-Item .env.example .env        # ajuste DB_NAME/DB_PASSWORD se precisar
   npm run db:clonar -- db_crm db_crm_homolog
   npm run db:migrate
   npm run db:comparar -- db_crm db_crm_homolog
   ```

2. API:

   ```powershell
   npm run dev                        # http://localhost:3333/api
   ```

3. Frontend:

   ```powershell
   cd ..\frontend
   npm install
   npm run dev -- --port 5173         # http://127.0.0.1:5173
   ```

   Para apontar para outra API: variável `VITE_API_URL` (padrão `http://localhost:3333`).

4. Testes automatizados (criam e apagam apenas bancos `crm_teste_*`):

   ```powershell
   cd backend
   npm test
   ```

## Acesso

Os usuários já cadastrados continuam entrando com a senha que usavam (agora guardada em hash).
Para homologação, `npm run db:seed-homolog` cria `teste_admin`, `teste_rep_a` e `teste_rep_b`
com a senha definida em `SEED_SENHA`. Nenhuma senha fica no código.

## Documentação

- [Arquitetura](docs/arquitetura.md)
- [Fluxo do pedido](docs/fluxo-pedido.md)
- [Backend](backend/README.md)
- [Frontend](frontend/README.md)
- [Banco de dados](database/README.md)
