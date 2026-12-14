# Fase 0 — Corrigir a base: entrega para homologação

Data: 10/12/2026. Escopo: somente Fase 0. Integração SAP da Fase 1 não iniciada; layout do TXT
e fluxo de retorno mantidos.

## 1. O que mudou

### Banco (fonte única versionada)
- `database/migrations/001…003` passam a ser a única definição da estrutura. Removidos:
  `database/schema.sql` (virou fixture de teste), `database/seed.sql` (tinha senhas em texto),
  `backend/schema.mysql.sql`, `backend/scripts/init-db.js`. Originais em `Desktop\crm-backup-pre-fase0.tar`.
- Itens de pedido unificados em `pedido_itens`; a antiga `itens_pedido` é copiada e renomeada
  para `legado_itens_pedido` (auditoria). IDs preservados.
- Novas tabelas: `condicoes_pagamento`, `tipos_pedido` (semeadas com os valores que estavam fixos
  na tela e com os já usados nos pedidos), `sessoes`, `schema_migrations`.
- `pedidos.chave_idempotencia` (única) contra pedido duplicado.
- `clientes.codigo_sap` aceita vazio (cliente novo ainda sem código SAP não quebrava mais a gravação).
- `integracao_logs` aceita o registro de anexo PDF (antes falhava em silêncio).
- Scripts: `db:migrate`, `db:clonar`, `db:comparar`, `db:seed-homolog`.

### Autenticação e carteira
- Senhas em hash scrypt; senhas antigas convertidas pela migração 003 (cada um entra com a mesma senha).
- Token de sessão emitido e validado pelo backend (`Authorization: Bearer`), com validade e logout.
  Os cabeçalhos `X-User-*` deixaram de existir.
- Identidade, perfil e código do representante sempre lidos do banco.
- Autorização no backend em listagem, detalhe e gravação: carteira = `clientes.vendedor_id`;
  `ADMIN`/`GERENTE` veem tudo; fora da carteira = 404.
- Credenciais só em `backend/.env` (fora do código); erros internos não vão para o navegador nem
  carregam dados sensíveis no log.

### Frontend
- Frontend antigo (JSX) retirado; validações úteis trazidas para `pedidos.tsx` (desconto máximo /
  preço mínimo por item, carga em lote) e repetidas no backend.
- Removidos os valores fixos: vendedor, tabela, preços por SKU, grupos e condições de pagamento.
  Tudo vem de `GET /api/comercial/opcoes-pedido`.
- Cadastro faltando → mensagem em vermelho e botão Confirmar bloqueado.
- Gravação: um único envio, formulário continua aberto em erro, proteção contra duplo clique.
- Quantidade inteira (como na tela antiga e no campo numérico do TXT); cadastro de cliente usa as
  condições de pagamento do banco; datas exibidas sem o deslocamento de fuso (antes mostravam o dia anterior).
- Login sem usuário/senha pré-preenchidos.

### Backend
- Reescrito em módulos (`app.js`, `router.js`, `auth/`, `db/`, `services/`). Modo JSON removido.
- Pedido: cabeçalho + itens numa transação; preço/desconto/total recalculados no servidor; itens
  guardam código, descrição, grupo e preços do momento.
- Correções encontradas no diagnóstico: caminho de arquivo no retorno SAP (path traversal),
  geração de carga duplicada em cliques simultâneos, modo SQL não estrito.

### Testes
- `backend/test/` (node:test, 50 testes): migração vazia e de base no formato atual, autenticação,
  carteira, pedidos (transação, idempotência, cadastros, preço histórico) e regressão SAP.

## 2. Resultado dos critérios de aceite

Validação em duas etapas: testes automatizados (`npm test`, 50/50) e um **agente de teste separado**,
que recebeu só os critérios e o código, montou o próprio ambiente (cópia da base atual em banco
descartável, API e frontend em portas próprias) e testou pela API e pelo navegador.

| # | Critério | Status | Evidência |
|---|---|---|---|
| 1 | Instalação em banco vazio | **Passou** | 14 tabelas criadas, 2ª execução sem efeito, API sobe e grava pedido; API recusa subir com migração pendente |
| 2 | Migração preserva pedidos antigos | **Passou** | Cópia real (`db_crm_homolog`): contagens, IDs, 8 itens (das 2 tabelas antigas), totais e vínculos idênticos; usuários entram com a senha antiga |
| 3 | Carteiras isoladas, acesso direto bloqueado | **Passou** | 404 em ver/editar/carga/anexo/pedido para cliente alheio; `vendedor_id`/`user_id` no corpo e `X-User-*` ignorados |
| 4 | Login, senha errada, token inválido/expirado, sem autenticação | **Passou** | 200 / 401 / 401 / 401 / 401; logout, troca de senha e desativação revogam a sessão |
| 5 | Validações migradas | **Passou** | Backend recusou 26 casos inválidos sem gravar nada; tela marca o item e bloqueia Confirmar |
| 6 | Pedido com vários itens | **Passou** | Itens, preços, descontos, total, vendedor e tabela corretos |
| 7 | Falha em item desfaz tudo | **Passou** | Falha real no MySQL (gatilho) no 3º item: nenhum cabeçalho/item gravado; edição com falha mantém o original |
| 8 | Reenvio gera um único pedido | **Passou** | 15 envios simultâneos = 1 pedido; clique duplo na tela = 1 POST |
| 9 | Cadastro alterado aparece; cadastro faltando dá mensagem | **Passou** | Preço, desconto, grupo, condição e tipo mudados no banco aparecem; cliente sem tabela e representante sem código SAP bloqueiam com mensagem |
| 10 | Mudança de preço não altera pedido salvo | **Passou** | Preços dobrados e descrições alteradas: pedidos salvos (novos e legados) idênticos |

Integração SAP existente: gerar carga e importar retorno OK/ERRO continuam funcionando, mesmo layout.

Observação: em 11 execuções da suíte completa, uma falhou na inicialização do arquivo de teste SAP
sem mensagem de erro; não se repetiu nas 10 seguintes nem isolada. Não identifiquei a causa.

### Corrigido após a validação independente
- Quantidade fracionada era aceita e saía com ponto no campo numérico do TXT → agora só inteiro (backend e tela).
- Condições de pagamento fixas no cadastro de cliente → vêm da tabela `condicoes_pagamento`.
- Datas exibidas um dia antes (`fmtDate` lia AAAA-MM-DD como UTC); "hoje" usava UTC.
- Razão social, nome fantasia e CNPJ eram exigidos só na tela → também no backend (na criação).
- Log de erro 500 gravava o SQL com os valores → agora só o código do erro.
- `npm run db:migrate` recusa `db_crm` sem `MIGRAR_BASE_PRINCIPAL=sim` (evita migrar a base real por engano).

## 3. Decisões que precisam da sua confirmação
1. **GERENTE** vê todas as carteiras (igual ao ADMIN, sem administrar usuários).
2. **Pedido #2 (id 8)** está gravado com `vendedor_id` = admin, mas o texto diz "BR1 - Everton".
   Hoje só o admin o vê. Para devolvê-lo à carteira do BR1:
   `UPDATE pedidos SET vendedor_id = 1 WHERE id = 8;` — não executei (decisão de negócio).
3. Cliente C0002 tem `user_id` = admin e `vendedor_id` = BR1. Valeu `vendedor_id` (carteira do BR1).
4. Regenerar carga de pedido em `ERRO_SAP` ficou só para ADMIN.
5. **Arquivo TXT com nome repetido (problema antigo, afeta o SAP):** o número do pedido é único
   por cliente, mas o arquivo se chama `PED_<número>.txt`. Dois pedidos com o mesmo número para
   clientes diferentes geram o mesmo arquivo e o segundo sobrescreve o primeiro; o retorno fica
   ambíguo e é recusado. Opções: (a) número único no sistema todo; (b) incluir o código do cliente
   no nome do arquivo. Ambas mudam o contrato com o SAP — proponho resolver na Fase 1.
6. **Vigência da tabela e cliente bloqueado** não são verificados no pedido (a tela antiga também
   não verificava). Não criei a regra por ser regra comercial nova. Quer que bloqueie?
7. Contatos e negócios ficam com quem os criou (se o cliente mudar de carteira, não acompanham).
   Representante pode excluir cliente da própria carteira. Confirmar se é o desejado.
8. Reenvio com a mesma chave e conteúdo diferente devolve o pedido original sem aviso; editar um
   pedido antigo recalcula com a tabela atual (pode recusar por desconto acima do máximo).

## 4. Pendências conhecidas (fora da Fase 0 ou registradas para depois)
- Sem limite de tentativas de login; token no `localStorage`.
- `/api/health` (pública) mostra o nome do banco; mensagens 400 de dado inválido citam o nome da coluna.
- **Alteração indevida minha em `db_crm`:** no diagnóstico, a primeira versão do verificador de
  migrações criou uma tabela `schema_migrations` **vazia** em `db_crm` (10/12 09:51). Nenhum dado
  foi alterado. Para remover: `DROP TABLE db_crm.schema_migrations;` — não executei sem sua autorização.
- `.claude/settings.local.json` guarda senhas antigas em texto (comandos liberados anteriormente).
  Recomendo apagar essas linhas. O dump `database/backups/db_crm_pre_fase0.sql` também tem as senhas antigas.
- Colunas duplicadas herdadas (`nome`/`razao_social`, `total`/`valor_total`…) mantidas.
- Anexos da tela de clientes não são gravados (Fase 2).
- Sobras do gerador Lovable no frontend (`start.ts`, `server.ts`, `integrations/servidor.ts`…).
- `tsc` acusa erros de tipagem antigos em todo o frontend (rotas não geradas, componentes UI sem
  pacotes); o `vite build` passa. Não fazia parte da Fase 0.

## 5. Como implantar em homologação

Na pasta `backend` (PowerShell):

```powershell
npm install
#   backend\.env já existe e aponta para db_crm_homolog (modelo em .env.example)
npm run db:clonar -- db_crm db_crm_homolog --substituir   # recria a cópia a partir da base atual
npm run db:migrate
npm run db:comparar -- db_crm db_crm_homolog              # tudo "OK"
$env:SEED_SENHA = '<senha de teste, 8+ caracteres>'
npm run db:seed-homolog
npm run dev
```

Frontend: `cd ..\frontend; npm run dev -- --port 5173` e abrir http://127.0.0.1:5173.

O backend **não sobe** contra uma base sem migração (mostra a mensagem). Produção (`db_crm`) não
foi alterada; migrá-la exige sua autorização separada (procedimento em `database/README.md`).

Testes que dependem de uma **cópia da base atual**: critério 2 (migração) e a conferência
`db:comparar`. Os testes automatizados usam uma fixture com a mesma estrutura e dados sintéticos;
a conferência com dados reais foi feita em `db_crm_homolog`.

## 6. Roteiro de homologação

Perfis (após `db:seed-homolog`): `teste_admin` (ADMIN), `teste_rep_a` (TRA), `teste_rep_b` (TRB),
senha = `SEED_SENHA`. Usuários reais (`br1_everton`, `bg7_victor`, `admin`) entram com a senha
antiga — recomendo trocá-las depois (Admin → Usuários).

| # | Passos | Resultado esperado |
|---|---|---|
| 1 | Entrar com senha errada | "Login ou senha inválidos." |
| 2 | Entrar como `teste_rep_a` → Clientes | Só HML-A1 e HML-A2 |
| 3 | Como `teste_rep_b` → Clientes / Pedidos | Só HML-B*; nenhum pedido do rep A |
| 4 | Rep A → Novo pedido → cliente HML-A1 | Vendedor "TRA - …", "Tabela Homologação", produtos com preço; condições vindas do banco |
| 5 | Colocar preço abaixo do mínimo num item; depois quantidade 2,5 | Item em vermelho com a mensagem (preço mínimo / quantidade inteira), Confirmar bloqueado |
| 6 | Pedido com 3 itens válidos → Confirmar (clique duplo) | Um único pedido, status Pendente, totais corretos |
| 7 | Abrir o pedido salvo | Itens, preços e total iguais ao digitado |
| 8 | Admin → alterar preço do produto na tabela (banco) e reabrir o pedido do passo 6 | Pedido mantém os valores antigos; novo pedido usa o preço novo |
| 9 | Cliente sem tabela de preço (tirar a tabela de HML-A2 no banco) → Novo pedido | Mensagem "Cliente sem tabela de preço…" e Confirmar bloqueado |
| 10 | Rep A → Gerar carga do pedido | Arquivo `sap-files/outbound/PED_<número>.txt`, status Gerado |
| 11 | Pedidos antigos (#1, #2, #3) como admin | Abrem com itens e totais de antes |
| 12 | Sair e usar o botão Voltar do navegador | Volta para o login |
