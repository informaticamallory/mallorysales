# Banco de dados (MySQL)

A **única fonte da estrutura** é a pasta `database/migrations/`. Os antigos `database/schema.sql`,
`database/seed.sql`, `backend/schema.mysql.sql` e as migrações Supabase não são mais usados
(cópia no backup `crm-backup-pre-fase0.tar`).

Cada migração é um arquivo `NNN_descricao.js`, aplicado uma única vez e registrado na tabela
`schema_migrations`. Todas são idempotentes: rodar de novo não altera nada.

| Migração | O que faz |
|---|---|
| `001_estrutura_base.js` | Cria as tabelas base (instalação nova) ou completa as colunas que faltam numa base existente. |
| `002_consolidacao_fase0.js` | Unifica os itens em `pedido_itens` (a antiga `itens_pedido` é copiada e renomeada para `legado_itens_pedido`), cria `condicoes_pagamento`, `tipos_pedido`, `sessoes` e a chave anti-duplicidade dos pedidos. |
| `003_senhas_com_hash.js` | Converte senhas em texto puro para hash scrypt. Cada usuário continua entrando com a senha que já usava. |
| `004_crm_carteira_e_cargas_sap.js` | Fase 1: cria `interacoes`, `retornos`, `retornos_eventos`, `canais_contato`, `motivos_nao_venda` (lista inicial editável), `sap_cargas` e `sap_carga_ocorrencias`; adiciona `codigo_sap` em tabelas de preço e condições de pagamento, `ativo` nos preços e campos de controle do SAP em clientes e produtos. Só acrescenta: não altera nem apaga dados existentes. |
| `005_orcamentos_aprovacao_envio_sap.js` | Fase 2: `usuarios.gerente_id`; novos status de pedido (aguardando aprovação, reprovado, orçamento, convertido, perdido); `numero_interno` opcional; versão, vínculos orçamento↔pedido e repetição, referência SAP única, resultado das regras; tabelas `regras_comerciais` (9 regras, padrão aprovação), `pedido_aprovacoes`, `pedido_eventos`, `pedido_envios`, `sap_retornos`, `titulos_abertos`, `anexos`; datas de atualização de estoque, crédito e títulos; tipos de carga ESTOQUE e TITULOS. Copia os PDFs já ligados a pedidos (`integracao_logs`) para `anexos`. Só acrescenta: não altera nem apaga dados existentes. |
| `006_roteiro_de_visitas.js` | Fase 3: `retornos.ordem_roteiro` (ordem manual das paradas do dia), `retornos.chave_idempotencia` e `interacoes.chave_idempotencia` (únicas, contra duplicidade em clique repetido ou nova tentativa) e índice do roteiro. Só acrescenta colunas e índices: não altera nem apaga dados. |
| `007_cadastros_admin.js` | Etapa 1: `usuarios.referencia_landix` (única), tabela `ncm` e `produtos.ncm_codigo`, `ncm_ipi_vigencias` (IPI por vigência), `aliquotas_cbs_ibs` (CBS/IBS por vigência, geral ou por NCM) e `cadastro_eventos` (trilha dos cadastros do Admin). Só cria tabelas e acrescenta colunas: não altera nem apaga dados. |
| `008_grupos_polos_notificacoes.js` | Etapa 2: `grupos_clientes` e `clientes.grupo_id` (Grupo de clientes → Polo), situação do cadastro de cliente novo em `clientes` (`cadastro_situacao`, `cadastro_observacao`, `cadastro_situacao_em`, `cadastro_situacao_por`, `chave_cadastro` única para não duplicar), `notificacao_destinatarios`, `notificacoes` (um aviso por cliente), `notificacao_envios` (resultado por área) e `notificacao_tentativas`. Só cria tabelas e acrescenta colunas: não altera nem apaga dados. |
| `009_pedidos_operacao_email.js` | Etapa 3: `regras_comerciais.responsavel` (REPRESENTANTE \| COMERCIAL — estoque, crédito e títulos são conferidos pelo Comercial); as regras em `APROVACAO` passam a `AVISO` (decisão do dono do produto: nenhuma venda para em aprovação; o Admin pode mudar de novo); `pedido_emails` (envio do orçamento/pedido por e-mail: destinatários, assunto, PDF anexado com sha256, `ENVIADO`/`FALHA` com o erro, `chave_idempotencia` única). Não apaga dados. |
| `010_metas.js` | Etapa 5: `metas` (tipo `CLIENTE` com `cliente_id`, ou `PRODUTO` com `produto_id` + `vendedor_id`; `data_inicio`/`data_fim`; objetivos `meta_quantidade`, `meta_valor`, `meta_margem_pct`; `observacao`; `ativo` — desativar não apaga; `criado_por`/`atualizado_por`) com a coluna gerada `chave_ativa` + índice único que impedem duas metas **ativas** idênticas (mesmo tipo, alvo, representante e período); `meta_eventos` (trilha de criação, alteração, desativação e reativação com antes/depois). Só cria tabelas: não altera nem apaga dados. |

O servidor **não sobe** se houver migração pendente (mostra a mensagem e sai).

## Comandos (na pasta `backend`)

```powershell
npm run db:migrate -- --status       # lista aplicadas/pendentes, sem alterar nada
npm run db:migrate                   # aplica as pendentes no DB_NAME configurado
npm run db:migrate -- --criar        # cria o banco se não existir (instalação nova)
npm run db:clonar -- db_crm db_crm_homolog      # cópia completa (estrutura + dados)
npm run db:comparar -- db_crm db_crm_homolog    # confere contagens, totais e vínculos
npm run db:seed-homolog              # usuários/clientes de TESTE (exige SEED_SENHA)
```

O banco alvo vem de `DB_NAME` (arquivo `backend/.env` ou variável de ambiente).

## Instalação em banco vazio

```powershell
cd backend
$env:DB_NAME = 'db_crm_novo'
npm run db:migrate -- --criar
$env:SEED_SENHA = '<senha de teste com 8+ caracteres>'
npm run db:seed-homolog
```

## Atualização de uma base existente (homologação)

Sempre numa **cópia**, nunca direto na base em uso:

```powershell
cd backend
npm run db:clonar -- db_crm db_crm_homolog
$env:DB_NAME = 'db_crm_homolog'
npm run db:migrate
npm run db:comparar -- db_crm db_crm_homolog   # todas as linhas devem sair "OK"
```

A migração 002 **para sem alterar nada** se encontrar pedido com itens nas duas tabelas antigas,
itens sem produto ou itens de pedidos inexistentes — nesses casos é preciso decidir manualmente.

> Migrar a base de produção (`db_crm`) exige autorização separada. Antes: backup (abaixo),
> janela sem uso e o backend antigo parado.

## Backup e restauração

Backup (gera arquivo com dados e senhas — guarde em local protegido, fora do Git):

```powershell
mysqldump -u root -p --routines --single-transaction db_crm > database\backups\db_crm_AAAAMMDD.sql
```

Restaurar num banco novo (sem sobrescrever o atual):

```powershell
mysql -u root -p -e "CREATE DATABASE db_crm_restaurado CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
mysql -u root -p db_crm_restaurado < database\backups\db_crm_AAAAMMDD.sql
```

Voltar a base principal ao estado anterior (substitui `db_crm` inteiro):

```powershell
mysql -u root -p -e "DROP DATABASE db_crm; CREATE DATABASE db_crm CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci"
mysql -u root -p db_crm < database\backups\db_crm_AAAAMMDD.sql
```

O backup feito antes da Fase 0 está em `database/backups/db_crm_pre_fase0.sql`.

## Bases antigas

- Base criada pelo antigo `database/schema.sql`: a migração 001 acrescenta as colunas que faltam.
- Base criada pelo antigo `backend/schema.mysql.sql` (tabela `clientes` sem `codigo_sap`): a
  migração **recusa** a conversão automática, porque a estrutura é incompatível. Exporte os dados,
  instale um banco novo pelas migrações e importe com um script específico.

## Observações

- A conexão usa `sql_mode` estrito: valores inválidos geram erro em vez de serem truncados.
- Colunas duplicadas herdadas (`nome`/`razao_social`, `total`/`valor_total`,
  `observacao`/`observacoes` etc.) foram mantidas e são gravadas juntas; a limpeza fica para depois.
