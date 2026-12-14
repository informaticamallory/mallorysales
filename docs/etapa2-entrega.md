# Etapa 2: Clientes, Grupos, Polos e Visão 360°

Esta etapa parte da versão homologada da Etapa 1. A integração com o SAP continua adiada. Nenhuma alteração foi feita no banco de produção (`db_crm`).

## 1. Resumo

| Fluxo pedido | O que foi entregue |
|---|---|
| 1. Árvore Grupo de clientes → Polo | Seção **Grupos de clientes** no **Dashboard** (não há página própria, conforme seu pedido). Mostra Grupo → polos (cada polo é um cliente: filial ou unidade) → produtos mais comprados no período, com totais de polos, compras e valor contando só o que o usuário pode ver. Tem filtro de período (atalhos de 3, 6, 12 e 24 meses) e busca. Polos sem grupo aparecem em "Sem grupo". A gestão fica na tela **Clientes**: o botão **Grupos** (Admin e Comercial) cria, renomeia e exclui grupos (só os vazios), e o campo **Grupo de clientes** no cadastro do cliente vincula ou retira o polo. |
| 2. Histórico e ranking do polo | Na ficha do cliente, aba **Compras do polo**, que a ficha abre por padrão e o botão "Abrir polo" da árvore também abre. Tem o ranking dos produtos comprados, ordenado por quantidade, com opção de ordenar por valor e com a data da última compra de cada produto. O histórico mostra data, documento, total e itens. O mesmo filtro de período vale para o ranking e para o histórico. |
| 3. Produto → compras do polo | Tocar num produto do ranking filtra o histórico: ficam só os documentos daquele polo em que o produto aparece, com o item destacado. Cada documento tem um selo: **Compra**, **Pedido pendente** ou **Orçamento**. Cancelados e reprovados não aparecem. Um aviso explica que o CRM só tem registros a partir de uma certa data e que o histórico anterior ainda não tem origem definida. Quando o polo não tem nenhum pedido, a tela diz isso. |
| 4. Cliente novo | Em **Clientes → Novo cliente**, o cadastro direto foi mantido, conforme sua decisão. A seção Anexos agora funciona: PDF, JPG ou PNG, até 10 MB cada. O cliente fica na carteira do Representante com o cadastro **Em análise**. A situação é acompanhada na própria tela **Clientes** (não há página separada, conforme seu pedido): filtros Em análise, Com pendência e Concluído com contadores, selo na coluna Status e o texto da pendência na linha do cliente. A ficha do cliente mostra a situação e os avisos. O Admin conclui o cadastro ou aponta uma pendência; o Representante devolve para análise depois de corrigir. |
| 5. E-mail para Administração de Vendas e Financeiro | Cada cliente novo gera **um** aviso por área. O e-mail traz o cliente, o CNPJ, a cidade, o grupo, o representante, o responsável pelo cadastro, os anexos e o link da ficha. Salvar de novo, editar, repetir a mesma inclusão ou mudar a situação não gera novo aviso. A fila guarda o resultado por área e faz nova tentativa automática (1, 5, 15 e 60 min) só para a área que ficou pendente. Em **Administração → Notificações**, o Admin mantém os destinatários, vê as falhas e reenvia. |
| 6. Acessos no backend | Toda regra é aplicada na API. O Representante vê só os clientes e polos da própria carteira; fora dela recebe 404. O Comercial vê a carteira da equipe, e o Admin vê tudo. O dono de um cliente novo sai sempre do login, nunca do `vendedor_id` enviado pelo navegador. As permissões de criação e edição da Etapa 1 foram mantidas. |

### Decisões que você tomou e foram aplicadas
- **Polo** = cada cliente (filial ou unidade); o **grupo de clientes** é um cadastro novo.
- **Cadastro direto mantido.** O Representante inclui o cliente já ativo; a análise registra a situação, mas não bloqueia a venda.
- **E-mail** testado em homologação com um servidor SMTP local de captura, que não entrega nada a ninguém. O servidor real será configurado depois, no `.env`.
- **Sem aprovação de desconto e sem bloqueio:** isso afeta o fluxo de pedido, que é da **Etapa 3**. Na Etapa 2, "aguardando aprovação" aparece apenas como **pedido pendente** no histórico; não conta como compra.

### Regra de classificação usada no histórico
- **Compra:** pedido nas situações Pendente de envio, TXT gerado, Enviado ao SAP ou Importado.
- **Pedido pendente:** Aguardando aprovação, Erro SAP ou Rascunho.
- **Orçamento:** documento marcado como orçamento.
- Cancelados e reprovados ficam fora. A data usada é a de criação do pedido.

## 2. Para homologar

### Atualizar a homologação
1. Faça backup do `db_crm_homolog` (ver `database/README.md`).
2. Na pasta `backend`, rode `npm run db:migrate`. A migração 008 só cria tabelas e acrescenta colunas.
3. Reinicie a API e o frontend.
4. Para testar o e-mail sem enviar nada a ninguém, abra outro terminal e inicie o servidor de captura. Cada mensagem vira um arquivo `.eml` na pasta indicada.

```powershell
node scripts/smtp-teste.js --porta 2525 --pasta C:\temp\emails-homolog
```

5. No `backend/.env`, defina:

```
SMTP_HOST=127.0.0.1
SMTP_PORTA=2525
SMTP_STARTTLS=nunca
SMTP_REMETENTE=crm-homolog@homolog.local
APP_URL=http://localhost:5173
```

6. Reinicie a API.
7. Em **Administração → Notificações**, cadastre destinatários de homologação. Exemplos: `adm.vendas@homolog.local` e `financeiro@homolog.local`.

### Produção
A migração 008 e as pendentes 001–007 **não** foram aplicadas em `db_crm`. Isso exige sua autorização separada.

## 3. Resultados dos testes

| Bloco | Resultado |
|---|---|
| Testes automatizados do backend | 176 de 176 passaram (24 novos da Etapa 2). |
| Build do frontend | OK |
| Agente de testes, 1ª rodada (10 cenários) | 8 passaram e 2 falharam (F1–F5); nenhum ficou sem executar. |
| Reteste F1–F5 e regressões | Todos passaram. |
| Reteste 2: nova organização das telas | 18 de 18 passaram. |
| Reteste 3: troca rápida de grupo e modal | Todos passaram. |

Detalhes, evidências e o roteiro de homologação estão em `docs/etapa2-relatorio-testes.md`.

## 4. Pendências e decisões em aberto

| # | Item | Situação atual | Decisão necessária |
|---|---|---|---|
| P1 | Representante criar ou editar grupos e vincular polos | Hoje só Admin e Comercial, pela tela Clientes (o Representante recebe 403 e vê o grupo só como texto). O cliente novo do Representante entra em "Sem grupo" até o Comercial vinculá-lo na coluna "Grupo". | O Representante pode gerir grupos ou escolher o grupo na inclusão? |
| P2 | Quem analisa e libera o cliente novo | Hoje só o Admin muda a situação para Concluído ou Com pendência. Não há bloqueio de venda. | A Administração de Vendas ou o Financeiro terão login próprio para analisar? |
| P3 | Histórico anterior ao CRM | A tela avisa que essa origem não está definida. A "última compra do SAP" aparece quando existe no cadastro. | Qual é a fonte: carga do SAP, planilha ou nenhuma? |
| P4 | Transferência de cliente entre representantes | Os pedidos seguem quem os fez (`pedidos.vendedor_id`). O novo dono do cliente não vê os pedidos antigos do representante anterior. | Os pedidos antigos devem passar a ser vistos pelo novo dono? |
| P5 | CNPJ já cadastrado em outra carteira | A API recusa com uma mensagem neutra, sem dados do outro cliente. A mensagem, porém, revela que o CNPJ existe. | Aceitar ou omitir essa informação? |
| P6 | SMTP real | Testado só com o servidor local, inclusive autenticação. STARTTLS e TLS com o provedor real não foram testados. | Informar servidor, porta e remetente. A senha vai só no `.env` e não deve ser enviada no chat. |
| P7 | Entrega "pelo menos uma vez" | Se a API cair depois de o SMTP aceitar a mensagem e antes de gravar o resultado, uma área pode receber o aviso em dobro. | Aceitar o risco ou não? |
| P8 | Retirada da aprovação de desconto | Será aplicada na Etapa 3, no fluxo de pedido, com o aviso de preço fora do padrão sem bloquear a venda. | Já decidido; aguarda a Etapa 3. |
| P9 | Produção | Migrações 001–008 pendentes em `db_crm`. | Autorização separada. |
| P11 | Excluir cliente usa a caixa de confirmação do navegador | Tela antiga, fora do escopo desta etapa. | Trocar por confirmação na própria tela? |
| P10 | Celular físico | Telas verificadas só em largura de celular no navegador. | Testar em aparelho real na homologação. |

## 5. Roteiro curto de homologação

O roteiro por tela e permissão está no item 4 de `docs/etapa2-relatorio-testes.md`. Resumo:

1. Em **Clientes → Grupos**, crie um grupo e, na coluna "Grupo", coloque nele dois polos do mesmo Representante com históricos diferentes.
2. No **Dashboard**, seção Grupos de clientes, confira os dois polos e os produtos de cada um. Depois clique em "Abrir polo" e confira o ranking, alterne entre quantidade e valor, mude o período e toque num produto. Faça o mesmo no outro polo.
3. Entre com o outro Representante e confira que ele não vê esses polos.
4. Como Representante, inclua um cliente novo com anexo. Confira um e-mail por área, que editar o cliente não gera e-mail e que o CNPJ repetido é recusado.
5. Como Admin, aponte uma pendência. Como Representante, devolva para análise. Como Admin, conclua o cadastro.
6. Em **Administração → Notificações**, provoque uma falha com o destinatário de teste, corrija e clique em Reenviar. O aviso deve sair uma única vez.
