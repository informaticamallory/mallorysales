# Relatório: MalloSales x Landix Flex

Data: 09/12/2026
Objetivo: comparar o CRM desta pasta (MalloSales) com o Landix Flex e listar o que falta para o MalloSales funcionar como o Landix no dia a dia do representante.

---

## 1. Premissas e limites desta análise

1. **O "Landix Flex" não existe mais como produto público.** O nome sumiu do site da Landix. Hoje a linha se chama **Landix AFV** (app do vendedor), mais **Visitas, Promotoria, Entregas e Metas**, com o painel gerencial **LdxStation**.
   - As páginas antigas do Flex (blog, documentação da API em `flex.doc.api.landix.com.br`, catálogo de 2018) estão fora do ar.
   - A comparação abaixo usa o que está documentado publicamente: o site atual, notícias de 2012, a descrição do app na loja e trechos guardados por buscadores.
   - Não tive acesso ao Landix instalado na sua empresa.
2. **O identificador `{B9D372D7-EAEE-4CCB-885B-9AF2BCA0F2EB}` não ajudou.** Não há nada público sobre ele. Pelo formato, é o "Revision Number" de um instalador Windows (.msi), provavelmente da retaguarda ou do sincronizador do Flex. Ele identifica o pacote instalado, não as funcionalidades.
3. **Não executei o MalloSales nem acessei o MySQL.** A análise foi feita lendo o código. Onde o comportamento depende do banco real, isso está dito.
4. **O Landix é força de vendas (AFV), não CRM de funil.** Não encontrei no Landix funil de oportunidades nem pipeline. O seu sistema tem isso (tabela `negocios`, tela `pipeline`), hoje escondido no menu. "Funcionar como o Landix" significa sobretudo **pedido com regras comerciais + dados vindos do ERP + trabalho de campo + gestão da equipe**.

---

## 2. Como o MalloSales está hoje

### O que já está bom
- Interface web responsiva (celular, tablet, desktop), com menu recolhível.
- Cadastro de cliente bem completo, com dados fiscais, financeiros, de agendamento e de entrega ([clientes.tsx](../frontend/src/routes/_authenticated/clientes.tsx)). É comparável a uma ficha de cliente do Landix.
- Tela de pedido com cabeçalho comercial (condição de pagamento, tipo de pedido, frete, orçamento), busca de cliente e itens por grupo.
- O pedido fica bloqueado para edição depois que a carga é gerada.
- Geração do TXT para o SAP e log de integração.
- Envio de cópia do pedido por e-mail (mailto) e anexo de PDF.
- Dashboard com vendas por mês, status, top clientes e top produtos.
- Cada vendedor vê apenas os próprios registros (`user_id`).

### Problemas estruturais (precisam ser resolvidos antes de qualquer funcionalidade nova)

| # | Problema | Onde | Por que importa |
|---|---|---|---|
| E1 | **Autenticação falsificável.** O backend confia nos cabeçalhos `X-User-Id` e `X-User-Perfil`, montados pelo navegador a partir do `localStorage`. Qualquer pessoa pode se passar por ADMIN editando o `localStorage`. | [crm.js:477](../backend/src/routes/crm.js), [supabase/client.ts](../frontend/src/integrations/supabase/client.ts) | Qualquer vendedor pode ver e excluir pedidos de todos. |
| E2 | **Senhas em texto puro**, comparadas com `===`. | [db.js:43](../backend/src/services/db.js), [schema.mysql.sql](../backend/schema.mysql.sql) | Risco de vazamento. O próprio README já avisa. |
| E3 | **Três modelos de banco diferentes:** <br>• [database/schema.sql](../database/schema.sql): `pedido_itens`, `codigo_sap`, `tabela_preco_itens` com desconto máximo; <br>• [backend/schema.mysql.sql](../backend/schema.mysql.sql): `itens_pedido`, `negocios`, `user_id`; <br>• migrations do Supabase/Postgres em `frontend/configuração.toml`, que não são usadas. <br>A tela ativa grava cerca de 55 colunas de cliente que não existem em nenhum dos dois scripts MySQL. | — | Não dá para recriar o banco a partir do repositório. Regras como desconto máximo e tabela de preço existem só no esquema que a tela atual não usa. |
| E4 | **Dois frontends no mesmo projeto.** O ativo é o TanStack (`main.tsx` → `routes/`). O antigo (`main.jsx`, `pages/*.jsx`, `api.js`, rotas `/api/orders`) continua no código. As validações boas (desconto máximo, tabela do cliente) estão **só no fluxo antigo**. | [index.html](../frontend/index.html), [mysqlService.js:349](../backend/src/services/mysqlService.js) | Confunde a manutenção, e a regra de negócio não roda na tela em uso. |
| E5 | **Gravação do pedido não é atômica.** São três chamadas separadas: atualiza o pedido, apaga os itens, insere os itens. | [pedidos.tsx:245-270](../frontend/src/routes/_authenticated/pedidos.tsx) | Se a terceira chamada falhar, o pedido fica sem itens. |
| E6 | **Dados fixos no código da tela de pedido:** <br>• vendedor "B91/Q09 - Everton Gonçalves"; <br>• tabela "Tabela Sul"; <br>• lista de condições de pagamento; <br>• lista de grupos; <br>• **preços de exemplo por SKU** usados quando o produto não tem preço. | [pedidos.tsx:72-75, 122-125, 641, 690](../frontend/src/routes/_authenticated/pedidos.tsx), [product-pricing.ts](../frontend/src/lib/product-pricing.ts) | Com outro vendedor ou outra tabela, o pedido sai errado para o SAP. |
| E7 | **O preço unitário é livre na tela.** Não há limite de desconto, checagem de estoque, de limite de crédito nem de cliente bloqueado. | [pedidos.tsx:743](../frontend/src/routes/_authenticated/pedidos.tsx) | É o centro do Landix (política comercial), e hoje não existe no fluxo ativo. |
| E8 | **O TXT do fluxo ativo** usa o nome ou o id do vendedor em vez do código SAP do representante, e cai para o CNPJ quando falta o código SAP do cliente. | [crm.js:661-684](../backend/src/routes/crm.js) | Há risco de rejeição no SAP. |
| E9 | **Anexos do cadastro de cliente não são salvos.** O `<input type="file">` não tem tratamento. | [clientes.tsx:483](../frontend/src/routes/_authenticated/clientes.tsx) | O usuário acha que anexou, mas o documento se perde. |
| E10 | **Retorno do SAP é manual** (uma chamada por arquivo) e existe só no serviço antigo. Nenhum cadastro vem do SAP. | [sap.js](../backend/src/routes/sap.js) | Clientes, produtos, preços e estoque são digitados à mão, ao contrário do Landix. |

---

## 3. Comparação de funcionalidades

Legenda: ✅ tem · 🟡 parcial · ❌ não tem
Fonte Landix: **C** = confirmado em página pública · **I** = inferido (sem página que confirme)

### 3.1 Pedido e política comercial

| Funcionalidade | Landix | MalloSales | Lacuna |
|---|---|---|---|
| Pedido com cabeçalho comercial | ✅ C | ✅ | — |
| Tabela de preço por cliente | ✅ C | 🟡 só no esquema e fluxo antigos; a tela usa texto fixo | Ligar cliente → tabela → preço no fluxo ativo |
| Desconto máximo / política de desconto e acréscimo | ✅ C | 🟡 só no fluxo antigo | Validar no backend do fluxo ativo |
| Aprovação de pedido ou desconto fora da política | ✅ C (fila de aprovação no LdxStation) | ❌ | Status "aguardando aprovação" + tela do gerente |
| Bonificação (com limite por grupo) | ✅ C | ❌ | Tipo de item e condição de bonificação |
| Troca e devolução | ✅ C | ❌ | Tipo de pedido de troca, produtos trocáveis |
| Limite de crédito e alerta | ✅ C | 🟡 campo existe, sem checagem | Bloquear ou alertar no pedido |
| Títulos em aberto ou vencidos do cliente | ✅ C | ❌ | Importar títulos do SAP e mostrar no pedido |
| Consulta de estoque no pedido | ✅ C | 🟡 campo existe, sem uso | Mostrar e validar o estoque |
| Histórico do cliente, últimos pedidos, "repetir pedido" | ✅ C | ❌ | Aba de histórico + copiar pedido |
| Sugestão de itens ao abrir o pedido | ✅ C (catálogo 2018) | ❌ | Sugestão simples por histórico |
| Catálogo com fotos | ✅ C | 🟡 campo `imagem_url` no esquema antigo | Exibir as fotos no pedido |
| Orçamento | 🟡 I | ✅ marcação de orçamento | Converter orçamento em pedido |
| PDF do pedido gerado pelo sistema | 🟡 I | 🟡 só anexa PDF externo | Gerar o PDF do próprio pedido |
| Número do pedido automático | ✅ I | ❌ digitado à mão | Sequência por vendedor |
| Pedido por IA (voz, foto, texto) | ✅ C (linha atual) | ❌ | Fora do escopo inicial |

### 3.2 Integração com ERP

| Funcionalidade | Landix | MalloSales | Lacuna |
|---|---|---|---|
| Enviar pedido ao ERP | ✅ C | ✅ TXT | Corrigir o layout (E8) |
| Retorno de status e número no ERP | ✅ C | 🟡 manual, fluxo antigo | Leitura agendada da pasta `inbound` |
| Receber do ERP clientes, produtos, preços, estoque, títulos e condições | ✅ C/I (tabelas `tafcli`, `taftit` etc.) | ❌ | **Maior lacuna funcional** |
| Indicador "importado pelo ERP" por registro | ✅ C | ✅ status do pedido | — |

### 3.3 Trabalho de campo

| Funcionalidade | Landix | MalloSales | Lacuna |
|---|---|---|---|
| Funciona offline e sincroniza depois | ✅ C | ❌ | PWA com fila local |
| App Android/iOS | ✅ C | 🟡 web responsiva | PWA instalável resolve a maior parte |
| Roteiro e agenda de visitas (diária, semanal, quinzenal, mensal) | ✅ C | ❌ | Agenda por cliente |
| Check-in e check-out com GPS, distância e tolerância | ✅ C | ❌ | Geolocalização do navegador |
| Coordenadas na abertura do pedido | ✅ C | ❌ | Gravar lat/long no pedido |
| Motivo de não venda | ✅ C | ❌ | Cadastro de motivos + registro na visita |
| Cadastro e prospecção de cliente pelo vendedor | ✅ C | ✅ | Enviar o cliente novo ao SAP |
| Fotos e pesquisas (gôndola, ruptura) | ✅ C (Promotoria, outro produto) | ❌ | Só se a empresa precisar de trade marketing |
| Mensagens e avisos para a equipe | ✅ C | ❌ | Comunicados com confirmação de leitura |

### 3.4 Gestão e retaguarda

| Funcionalidade | Landix | MalloSales | Lacuna |
|---|---|---|---|
| Painel de faturamento, status e ticket médio | ✅ C | 🟡 dashboard e relatórios básicos | Filtros por período, equipe e vendedor |
| Perfil de supervisor ou gerente | ✅ C | ❌ (GERENTE existe no enum, sem uso) | Visão da equipe |
| Metas (KPI, período, faixas, notificação) | ✅ C | ❌ | Cadastro de metas + acompanhamento |
| Positivação de clientes e produtos | ✅ C | ❌ | Relatório |
| Comissão e rentabilidade do pedido | ✅ C | ❌ | Depende do custo e da regra de comissão vinda do SAP |
| Mapa da equipe, trilha e replay | ✅ C | ❌ | Depende do check-in |
| Modo TV | ✅ C | ❌ | Baixa prioridade |
| Funil de oportunidades (pipeline) | ❌ não encontrado | 🟡 existe, oculto | Decidir se mantém |

---

## 4. Plano de ação recomendado

Ordem pensada para **não construir em cima de base quebrada**. Tamanho relativo: P (dias), M (1 a 3 semanas), G (mais de 3 semanas). Os tamanhos são estimativas grosseiras e dependem de quem vai desenvolver.

### Fase 0: Fundação (obrigatória)
1. **Unificar o banco (M).** Escolher um único esquema MySQL que contenha o que a tela atual usa (clientes completos, `itens_pedido`) e o que o fluxo antigo tinha de bom (`codigo_sap`, `tabelas_preco`, `tabela_preco_itens.desconto_max_pct`). Versionar em migrations numeradas e apagar `backend/schema.mysql.sql` e as migrations do Supabase.
2. **Autenticação real (P/M).** Senha com `bcrypt` e login devolvendo um token (JWT ou sessão). O backend descobre o usuário e o perfil **pelo token**, nunca pelos cabeçalhos `X-User-*`. Restringir o CORS (hoje é `*`).
3. **Remover o frontend legado (P).** Apagar `main.jsx`, `pages/`, `api.js`, `start.jsx`, `server.jsx` e as rotas `/api/orders` e `/api/bootstrap`, depois de portar as validações.
4. **Endpoint transacional de pedido (M).** Um `POST/PUT /api/pedidos` que recebe cabeçalho e itens juntos e, numa única transação, faz:
   - vendedor = usuário do token;
   - tabela de preço = a do cliente;
   - preço = o da tabela; desconto ≤ máximo;
   - cliente ativo e não bloqueado;
   - número do pedido automático.

   A tela deixa de mandar preço "livre" e passa a mandar quantidade e desconto.
5. **Tirar dados fixos da tela (P).** Vendedor, tabela, condições de pagamento, tipos de pedido e grupos passam a vir do banco. Apagar `product-pricing.ts`.

### Fase 1: Integração SAP nos dois sentidos (G). É o que faz o Landix "funcionar"
1. Definir com quem cuida do SAP os **layouts de entrada**: clientes, produtos, tabelas e itens de preço, estoque, títulos em aberto, condições de pagamento e representantes.
2. **Importador agendado** que lê `sap-files/inbound`:
   - grava por *upsert* usando o código SAP;
   - move o arquivo para `processados/` ou `erro/`;
   - registra em `integracao_logs`.
3. Ler os **retornos de pedido** pelo mesmo agendador, em vez do clique manual.
4. Corrigir o **layout do TXT de saída**: código do representante SAP e código SAP do cliente obrigatórios.
5. Bloquear a edição, no MalloSales, dos campos que o SAP passa a controlar (preço, crédito, estoque).

### Fase 2: Pedido com regras comerciais (M/G)
1. Limite de crédito e títulos vencidos, com **alerta ou bloqueio** configurável.
2. Estoque disponível mostrado no item.
3. Pedido fora da política vai para o status `AGUARDANDO_APROVACAO`, com tela de aprovação para o gerente.
4. Aba "Histórico" do cliente, botão **Repetir último pedido** e sugestão dos itens mais comprados.
5. Converter orçamento em pedido.
6. Gerar o PDF do pedido pelo sistema.
7. Bonificação e troca, **só se a empresa usa isso hoje no Landix**.
8. Salvar os anexos do cliente (corrigir E9).

### Fase 3: Campo (G)
1. **Agenda e roteiro** de visitas por vendedor, com periodicidade.
2. **Check-in e check-out** com geolocalização do navegador: distância até o cliente e tolerância. Exige latitude e longitude no cadastro do cliente.
3. **Motivo de não venda** registrado na visita.
4. **PWA offline:** app instalável, cache dos cadastros, fila local de pedidos e sincronização quando a rede volta. É o item mais caro do plano. Só vale se os vendedores ficam sem sinal com frequência.

### Fase 4: Gestão (M/G)
1. Perfil **GERENTE** com visão da equipe e filtros por vendedor e período.
2. **Metas** por vendedor e período, com atingimento no dashboard.
3. Relatórios de **positivação** de clientes e produtos e de comissão (se a regra vier do SAP).
4. Mapa de check-ins da equipe.
5. Comunicados para a equipe.

---

## 5. Pontos de atenção

- **Caminho mais simples.** Se a empresa já paga o Landix e ele atende, refazer offline, GPS, sincronização com o ERP e metas é trabalho de meses. Vale decidir antes **por que** substituir:
  - custo;
  - integração SAP;
  - customização;
  - experiência do usuário.

  Dependendo da resposta, pode bastar fazer as Fases 0 a 2 e manter o Landix para o campo.
- **Offline é o item que mais pesa.** Se o pedido é feito com sinal (escritório, cliente com Wi-Fi), deixe a Fase 3.4 por último ou dispense.
- **IA, Modo TV e Promotoria** não são necessários para "funcionar como o Landix" e ficam fora da primeira entrega.
- **Melhor fonte para fechar as lacunas:** o Landix que vocês já usam. Telas, relatórios e principalmente os **arquivos ou tabelas que o SAP troca com o Landix hoje** mostram exatamente quais cadastros o seu sistema precisa importar. Com isso dá para transformar a Fase 1 em especificação.

## 6. Fontes sobre o Landix
- https://landix.com.br/ e https://landix.com.br/solucoes/afv, /visitas, /promotoria, /entregas, /historia
- https://www.mobiletime.com.br/noticias/27/03/2012/empresa-lanca-solucao-movel-para-administracao-de-vendas-e-negocios/
- https://www.baguete.com.br/noticias/landix-forca-de-vendas-para-android
- https://apkpure.net/landix-flex-sales-force/com.landix.flex.demoflx
- https://www.baguete.com.br/noticias/mc1-assume-controle-da-landix
- Trechos guardados por buscadores, de páginas hoje fora do ar: `flex.doc.api.landix.com.br`, blog Landix Flex, catálogo SFV 2018
