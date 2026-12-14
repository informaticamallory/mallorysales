# Relatório de testes independentes: Fase 3 (Roteiro de visitas e atendimento em campo)

- Data dos testes: 10/12/2026 ("hoje" do servidor = 2026-12-10)
- Ambiente: frontend http://localhost:5199, API http://localhost:3398, banco `crm_teste_agente_f3`. Nenhum outro banco foi acessado. A API da porta 3333 e o frontend da 5199 não foram parados.
- Celular: **emulação** no navegador embutido (viewport 375x812, preset "mobile", com user agent Android). **Não** foi usado aparelho físico.
- Login no navegador: a senha não foi digitada na tela, para não aparecer em comandos exibidos. A colagem pela área de transferência não funcionou no navegador embutido. Por isso o login foi feito pela API (`POST /api/auth/login`, por script que lê `senha.txt`), e a sessão (token) foi gravada no `localStorage` da página. Todo o resto foi feito tocando nos botões da tela. A tela de login em si **não** foi testada.
- Scripts usados (pasta `scratchpad\agente_f3`): `lib.mjs`, `sessao.mjs`, `estado.mjs`, `ret.mjs`, `api_testes.mjs`, `api_testes2.mjs`.

## Resumo

| # | Critério | Resultado |
|---|----------|-----------|
| 1 | Planejar um dia com 3 visitas, mudar a ordem, incluir retorno já agendado e abrir a ficha pelo roteiro (celular) | **Passou** (emulação) |
| 2 | Visita reagendada/cancelada correta na agenda e no roteiro; cliente sem endereço disponível para registro | **Passou** (com defeito à parte: D2) |
| 3 | Concluir visita sem venda com motivo e retorno; interação única no histórico; retorno na agenda | **Passou** (com defeito à parte: D1) |
| 4 | Orçamento/pedido a partir da visita com cliente correto e validações da Fase 2 | **Passou** |
| 5 | Representante de outra carteira não consulta nem altera visita, roteiro ou dados vinculados | **Passou** |
| 6 | GPS / check-in | **Fora do escopo aprovado** (não testado) |
| 7 | Offline | **Fora do escopo aprovado** (não testado) |
| 8 | Fluxos das fases anteriores (agenda, histórico, criação de pedidos) | **Passou** (API e telas no celular; suíte automatizada não executada) |
| — | Dados digitados preservados quando a gravação falha | **Passou** |
| — | Cliques repetidos não duplicam | **Passou** |

Defeitos encontrados fora dos critérios: **D1 (média)** e **D2 (baixa/média)**, descritos abaixo.

---

## Critério 1: Passou (emulação de celular)

Passos feitos na tela `/roteiro` como teste_rep_a, em 375x812:
1. "Adicionar visita": HML-A1, 09:00, objetivo "Apresentar lançamentos". O botão "Adicionar" foi tocado **duas vezes rápido** (double click). Resultado: uma única visita (id 6, ordem 20). Apareceram 2 toasts de sucesso, ver usabilidade U7.
2. "Adicionar visita": HML-A2 (sem endereço), sem horário, objetivo "Cobrar orçamento". Visita id 7, ordem 30.
3. Em "Retornos de visita de outros dias", "Trazer" no retorno de visita já cadastrado de HML-A3 (id 5, de 12/12). Ele foi movido para 10/12 com ordem 10, sem criar outro registro. Evento `REAGENDADO 2026-12-12 → 2026-12-10` com a observação "Incluído no roteiro de 10/12/2026.".
4. Resumo na tela: "3 visita(s) · 3 a fazer". Cada parada mostra o cliente, o horário ("09:00" / "Sem horário"), o objetivo, o endereço ou o aviso "Sem endereço cadastrado (Campinas)" e a situação "Planejada".
5. Ordem: "Subir parada 3" e depois "Subir parada 2" (A3 foi para o topo). Depois de recarregar a página, a ordem ficou A3, A1, A2. Banco: `ordem_roteiro` 5=10, 6=20, 7=30. O card "Próxima visita" passou a ser A3.
6. "Ficha" no card de A3 abriu `/cliente/5` com a ficha correta (próxima ação "Hoje qui 10/12 Visita de rotina…").
7. Link "Mapa" verificado só pelo href (não foi aberto): `https://www.google.com/maps/dir/?api=1&destination=Avenida%20Norte-Sul%2C%20500%20-%20Cambu%C3%AD%20-%20Campinas%2FSP%20-%2013025-320`. Para A2 (sem endereço), não há link de mapa (na tela da visita o botão aparece desabilitado).

## Critério 2: Passou

Reagendamento (visita 6, HML-A1): na tela da visita, "Reagendar" → "Amanhã" → motivo "Cliente pediu para amanhã" → Salvar.
- A tela da visita mostrou "sex 11/12 às 09:00" e o histórico "Reagendada de 10/12 para 11/12 — Cliente pediu para amanhã".
- Roteiro de 10/12: a visita saiu da lista e apareceu em "Reagendadas para outro dia: Cliente Homologação A1 Ltda — agora em sex 11/12 09:00".
- Roteiro de 11/12: a visita aparece como parada 1.
- Agenda, aba "Próximos": "sex 11/12 09:00 Apresentar lançamentos · Reagendado 1x · Abrir visita".
- Banco: mesmo registro (id 6, data 2026-12-11, reagendamentos=1), com evento REAGENDADO preservado.

Cancelamento (visita 8, HML-A1 10:30, criada pela tela): "Cancelar visita". O botão de confirmação só habilita com motivo de 3 ou mais caracteres. Motivo informado: "Cliente fechado para balanço".
- A tela da visita mostrou "Visita cancelada · Motivo: Cliente fechado para balanço".
- O roteiro de 10/12 continua listando a parada 3 como "Cancelada", com o nome riscado e o motivo. O resumo mudou para "3 visita(s) · 2 a fazer · 0 concluída(s) · 1 cancelada(s)".
- Agenda, aba "Cancelados": "qui 10/12 10:30 · Motivo: Cliente fechado para balanço · Ver visita".
- Banco: id 8 com status CANCELADO, `motivo_cancelamento` preenchido e eventos CRIADO + CANCELADO preservados.

Cliente sem endereço (visita 7, HML-A2):
- A tela da visita mostrou o aviso "Sem endereço cadastrado (Campinas/SP). Você ainda pode registrar, reagendar ou cancelar a visita.". O botão "Mapa" aparece desabilitado, e "Registrar atendimento", "Reagendar" e "Cancelar visita" estão disponíveis.
- O atendimento foi registrado com sucesso (resultado "Cliente indisponível" + próximo contato Ligação em 11/12): interação id 3 e retorno id 9. Os detalhes estão no teste de falha de gravação abaixo.

## Critério 3: Passou

Visita 5 (HML-A3), tocando na tela:
- Ao escolher "Atendido, sem venda", aparece o combo "Motivo da não venda" com os 8 motivos do cadastro existente. Sem motivo, o botão "Concluir visita" fica **desabilitado** e aparece o texto "Informe o motivo da não venda.". No servidor, `SEM_VENDA` sem motivo responde **400** "Informe o motivo da não venda.".
- Dados informados: motivo "Comprou de concorrente" (id 3), horário do atendimento 10/12 14:30, observação e próximo contato "Visita" em +7 dias (17/12), "Levar nova tabela".
- "Concluir visita" foi tocado **3 vezes rápido** (triple click).
- Tela: "Visita concluída · Resultado: Atendido, sem venda · Comprou de concorrente · Atendimento: 10/12/2026 14:30 · Próximo contato: Visita em qui 17/12 · Levar nova tabela".
- Banco: **1** interação (id 6, canal VISITA, SEM_VENDA, motivo 3, `data_hora` 2026-12-10 14:30) e **1** retorno novo (id 10, 2026-12-17, VISITA, `interacao_origem_id`=6). A visita 5 ficou CONCLUIDO com `interacao_conclusao_id`=6. Os ids 4 e 5 de interações foram consumidos pelas tentativas repetidas, que foram desfeitas (rollback) e não deixaram registro.
- Ficha do cliente A3 (`/cliente/5`): "Histórico (1)" com a entrada "Visita · Sem venda · 10/12/2026 14:30 · Motivo: Comprou de concorrente · … · gerou retorno". Próxima ação: "qui 17/12 Levar nova tabela".
- Agenda, aba "Próximos": "qui 17/12 Cliente Homologação A3 Ltda · Levar nova tabela · Abrir visita".

## Critério 4: Passou

- Visita 6 (HML-A1) → "Novo orçamento" levou a `/pedidos?novo=orcamento&cliente=3` e abriu o editor "Novo orçamento" com Cliente = "Cliente Homologação A1 Ltda", Representante = "TRA - Representante Teste A" e Tabela = "Tabela Homologação".
- Com Produto A, quantidade 2 e preço 40,00 (tabela 48,00, desconto máximo 10%), a tela mostrou a regra "Desconto acima do máximo da tabela de preço · Precisa de aprovação · Produto A: 40.00 abaixo do mínimo 43,20", além das regras de estoque, títulos e limite de crédito não informados. Orçamento salvo: **id 10**, cliente 3, vendedor 5, status ORCAMENTO, R$ 80,00, desconto 16,67% e regras listadas como informativas.
- Visita 6 → "Novo pedido": o editor abriu com o cliente A1. "Confirmar pedido" sem número foi bloqueado com "Informe o número do pedido para confirmar." Com número informado: "Este pedido precisa de aprovação do gerente." e campo de justificativa. "Solicitar aprovação e gravar" gravou o pedido **id 11** (#VIS-F3-001) com status AGUARDANDO_APROVACAO.
- Aprovação existente: o rep A não aprova o próprio pedido (**403** "Ação restrita a gerentes e administradores."). O teste_gerente aprovou com a versão atual (**200**) e o status passou para PENDENTE_TXT. Sem `versao`, a resposta foi 409 "O pedido foi alterado…", que é o controle de versão da Fase 2 e funcionou como esperado.

## Critério 5: Passou

Todas as chamadas abaixo foram feitas como teste_rep_b contra dados de teste_rep_a (script `api_testes.mjs`):

| Chamada | HTTP |
|---|---|
| GET /api/visitas/6 (pendente) e /api/visitas/5 (concluída) | 404 / 404 |
| POST /api/visitas/6/atendimento | 404 |
| POST /api/agenda/6/reagendar, /cancelar, /concluir | 404 / 404 / 404 |
| GET /api/roteiro?responsavel_id=5 | 404 |
| PUT /api/roteiro/ordem com responsavel_id=5 | 404 |
| PUT /api/roteiro/ordem com ids de A, sem responsável | 409 (nada alterado, nenhum dado de A devolvido) |
| POST /api/roteiro/incluir retorno 6 e retorno 10 (de A) | 404 / 404 |
| POST /api/roteiro/visitas para cliente A1 | 404 |
| POST /api/roteiro/visitas para B1 com responsavel_id=5 | 400 |
| GET /api/carteira/clientes/3, GET /api/agenda?cliente_id=5, POST interação em A3 | 404 / 404 / 404 |
| GET /api/pedidos/10 e /11 (orçamento e pedido de A1) | 404 / 404 |
| GET /api/comercial/opcoes-pedido?cliente_id=3 | 404 |

- Roteiro e agenda do próprio B: 0 visitas, 0 candidatos, 0 reagendadas e nenhum id de A. A agenda de B mostrou só o retorno 4 (B1). A lista de pedidos de B veio vazia.
- Gerente (equipe = A): roteiro de A **200**, roteiro de B **404**. A lista de responsáveis mostrou [7, 5] e não incluiu B. GET /api/visitas/6 respondeu **200**. Admin: roteiro de B **200**.

## Critérios 6 e 7: Fora do escopo aprovado

GPS/check-in e modo offline não foram testados, conforme a instrução. Observação: o rascunho local do atendimento **não** é modo offline. Ele só guarda o formulário no aparelho, e a página da visita não abre sem servidor (ver abaixo).

## Critério 8: Passou

- Agenda (API): criar retorno LIGACAO **201**, reagendar **200**, concluir **200**, cancelar sem motivo **400**, cancelar com motivo **200**.
- Interação da Fase 1 (`POST /api/carteira/clientes/3/interacoes`) com próxima ação e conclusão do retorno 2: **201**. Reenvio com a mesma chave não duplicou (1 registro com a observação "regressão interação").
- Ficha A1, carteira, agenda e lista de pedidos: **200**.
- Telas no celular: a agenda (abas Hoje, Próximos e Cancelados), a ficha do cliente (histórico) e o editor de pedidos/orçamentos funcionaram. A criação de pedido, as regras comerciais e o fluxo de aprovação estão no critério 4.
- **Não executado:** a suíte automatizada do backend (`npm test`). Ela cria bancos de teste próprios no MySQL, e isso sairia do isolamento pedido (usar só `crm_teste_agente_f3`).

## Requisito: dados digitados preservados quando a gravação falha: Passou

1. Na visita 7 (A2), preenchi resultado "Cliente indisponível", observação "Comprador em férias, falar com a filha na próxima.", próximo contato Ligação e "Amanhã".
2. Parei a API de teste (PID 16288, a única escutando na porta 3398). A porta 3333 continuou respondendo 200.
3. Ao tocar em "Concluir visita", a tela mostrou o alerta "Não foi possível conectar ao servidor… Seus dados continuam aqui; toque em "Concluir visita" para tentar de novo.". Todos os campos continuaram preenchidos, e o `localStorage` tinha `crm_rascunho_visita_5_7` com os dados e a chave de idempotência.
4. Recarregando com a API parada, a página não abre ("Esta página não carregou"). Isso é esperado, porque não há modo offline.
5. Subi a API com o comando indicado e o health respondeu `{"ok":true,"banco":"crm_teste_agente_f3"}`. Ao recarregar, a tela mostrou "Recuperamos o que você tinha digitado e ainda não foi gravado." com todos os campos restaurados.
6. "Concluir visita" com **dois toques rápidos**: visita concluída. Banco: **1** interação (id 3) e **1** retorno (id 9, LIGACAO em 11/12). O rascunho foi apagado do `localStorage`.

## Requisito: cliques repetidos e envios simultâneos não duplicam: Passou

- Tela: double click em "Adicionar visita" gerou 1 visita. Double click em "Concluir visita" (A2) gerou 1 interação e 1 retorno. Triple click em "Concluir visita" (A3) gerou 1 interação e 1 retorno.
- API, visita 11:
  - 5 envios simultâneos com a mesma chave: status 201,200,200,200,200 (`repetido` true nos 4 últimos). Resultado: +1 interação e +1 retorno.
  - Reenvio da mesma chave depois de concluída: **200**, sem duplicar.
  - Nova chave numa visita já concluída: **409** "O atendimento desta visita já foi registrado.".
- 3 envios simultâneos com chaves diferentes (simulando dois aparelhos): 201,409,409, com +1 interação.
- Criar visita 4 vezes com a mesma chave: 201,200,200,200, com +1 retorno. Mesmo cliente e dia com 3 chaves diferentes em paralelo: 201,409,409, com +1 retorno.

---

## Defeitos encontrados

### D1: visita pode ser "concluída" pela agenda sem registrar atendimento (gravidade **média**)
- Passos: na agenda (`/agenda`), cada visita mostra o botão "Concluir" (genérico de retorno), visível no celular ao lado de "Abrir visita". O mesmo vale para a API `POST /api/agenda/<id da visita>/concluir`. Reproduzido pela API com a visita 17 (HML-A2, 19/12).
- Esperado: concluir uma visita deveria exigir o registro do atendimento (resultado e motivo, se for sem venda), ou o botão não deveria aparecer para visitas. O requisito diz que "a visita concluída aparece no histórico do cliente".
- Observado: **200**. A visita 17 ficou CONCLUIDO com `atendimento=null`, e o cliente A2 ganhou **0** interações. A visita aparece como concluída no roteiro, mas não aparece no histórico comercial e fica sem resultado e sem motivo. Isso fura a obrigatoriedade do motivo de "sem venda".

### D2: reagendar permite duas visitas pendentes do mesmo cliente no mesmo dia (gravidade **baixa/média**)
- Passos: o cliente A1 já tinha a visita 16 pendente em 11/12. Criei a visita 21 (A1, 26/12) e reagendei para 11/12 (`POST /api/agenda/21/reagendar {data:"2026-12-11"}`, a mesma rota do botão "Reagendar" da tela da visita).
- Esperado: a mesma regra de "Adicionar visita" e "Trazer", que recusam com 409 "Este cliente já tem visita pendente no roteiro de …".
- Observado: **200**. O roteiro de 11/12 passou a ter duas paradas do mesmo cliente (16 e 21, as duas com ordem null). Comparação: `POST /api/roteiro/visitas` do mesmo cliente e dia respondeu **409**.

### Observação (não classificada como defeito)
- "Trazer" um retorno para o roteiro conta como reagendamento (`reagendamentos+1`, evento REAGENDADO). A ficha e a agenda passam a mostrar "reagendado 1x" para uma visita que só foi planejada no dia. Isso pode distorcer o indicador de reagendamentos.

## Problemas de usabilidade no celular (375x812, emulação)

- U1. No roteiro, o card de cliente **sem endereço e sem telefone** (A2) não tem o atalho "Ficha": a linha de ações só aparece se houver endereço ou telefone. Para abrir a ficha é preciso entrar na visita.
- U2. Os nomes dos clientes ficam truncados nos cards do roteiro ("Cliente Homologaç…") e na lista do modal "Adicionar visita" ("Campi… já no roteiro").
- U3. Na tela da visita, o texto do botão "Acompanhamento" ultrapassa a borda (`scrollWidth` 153 > `clientWidth` 149).
- U4. Os modais abertos pela visita usam termos da agenda: "Reagendar retorno" e "Cancelar retorno", em vez de "visita".
- U5. O resultado aparece com rótulos diferentes: na visita é "Cliente indisponível", e no histórico da ficha a mesma interação aparece como "Não conseguiu falar".
- U6. Em visita **já concluída** de cliente sem endereço, o aviso continua dizendo "Você ainda pode registrar, reagendar ou cancelar a visita.".
- U7. O double tap em "Adicionar" gerou 2 toasts iguais de sucesso. O registro foi um só, mas a mensagem confunde.
- U8. O "Horário do atendimento" vem preenchido com a hora em que a tela foi aberta, não a hora da gravação. Se o representante deixa a tela aberta, o horário gravado fica antigo, a menos que ele ajuste.
- U9. No editor de pedido/orçamento aberto pela visita (tela da Fase 2), a tabela de itens tem rolagem horizontal e o nome do produto some ao ver o preço. O formulário é longo até "Confirmar pedido", e o aviso "Informe o número do pedido" aparece no topo, longe do campo. Depois de gravar, não há caminho de volta para a visita: a tela fica em `/pedidos`.

## O que não foi testado e por quê

- Aparelho físico (Android/iOS): só emulação de viewport e user agent no navegador embutido.
- Abertura real do app de mapas: só o `href` foi verificado, porque a instrução proíbe navegar para o Google Maps.
- Tela de login digitando a senha: a sessão foi injetada, para não expor a senha.
- Suíte automatizada `npm test`: ela cria bancos próprios, fora do isolamento pedido.
- Conflito de ordenação entre dois aparelhos pela tela (409 "O roteiro deste dia mudou"): só observado indiretamente pela API.
- Roteiro do gerente pela tela (seletor "Roteiro de"): validado só pela API.
- GPS/check-in e offline: fora do escopo aprovado.

## Dados deixados no banco `crm_teste_agente_f3`

- Visitas e retornos criados: ids 6 a 21.
- Interações criadas: ids 3, 6, 9, 15 e 17. As três últimas são dos testes de API (paralelização e regressão).
- Orçamento 10 e pedido 11 (aprovado, status PENDENTE_TXT).
- O retorno 6 foi movido para 14/12 por um teste de `incluir`.
- A API de teste foi reiniciada com o comando indicado e continua no ar (health OK).

---

# Reteste (10/12/2026, a partir das 15:32)

Mesmo ambiente isolado. A API 3398 já estava reiniciada pelo orquestrador com o código novo (PID 36960, banco `crm_teste_agente_f3`, health OK). Mesmo método de antes:
- celular por **emulação** (375x812), com sessão injetada (a senha não foi digitada);
- API por script: `reteste_api.mjs`, `reteste_fim.mjs`, `dia.mjs`.

Para testar nomes longos, troquei **temporariamente** o `nome_fantasia` de HML-A2 para "Distribuidora de Materiais Elétricos e Hidráulicos Homologação A2" e **restaurei** o valor original no fim ("Cliente Homologação A2 Ltda").

## Resumo do reteste

| Item | Resultado |
|---|---|
| 1. D1: visita pendente não conclui pela agenda; outros retornos sim | **Passou** |
| 2. D2: reagendar visita para dia com visita pendente do mesmo cliente é recusado; ligação pode | **Passou** |
| 3. "Trazer" não aumenta o contador; histórico registra a mudança | **Passou** |
| 4a. Atalho "Ficha" em card sem endereço e sem telefone | **Passou** |
| 4b. Nomes longos não cortados | **Falhou** (R1) |
| 4c. Botão de resultado sem estourar | **Passou** |
| 4d. Títulos "Reagendar visita" e "Cancelar visita" | **Passou** |
| 4e. Mesmo rótulo de NAO_ATENDEU na visita e no histórico | **Passou** |
| 4f. Aviso de cliente sem endereço em visita concluída, sem "você ainda pode…" | **Passou** |
| 4g. Dois toques em "Adicionar" com um único aviso | **Passou** |
| 4h. Horário do atendimento = momento da gravação, se não alterado | **Passou** (com observação O2) |
| 5. Regressão dos critérios 1, 2, 3 e 5 | **Passou** |

## 1. D1: Passou

API:
- **Visita pendente 22 (A1):**
  - `POST /api/agenda/22/concluir` → **409** "Para concluir uma visita, registre o atendimento na tela da visita." (devolve `visita_id=22`).
  - A visita ficou igual antes e depois (PENDENTE, reagendamentos 0, ordem 10, 1 evento) e A1 ficou com +0 interações.
  - Gerente (**409**) e admin (**409**) também foram recusados. Rep_b recebeu **404**.
- **Visita criada pela agenda** ("Novo retorno" com canal VISITA, id 27) → **409**. O retorno continua PENDENTE.
- **Outros canais pela agenda:** LIGACAO 23, WHATSAPP 24, EMAIL 25 e OUTRO 26 → **200** cada.
- **A mesma visita 22 pela tela da visita:** `POST /api/visitas/22/atendimento` → **201**. Ela foi concluída com `interacao_conclusao_id`=18.
- **Visita 22 já concluída,** de novo pela agenda → **409** "Este retorno já foi concluído ou cancelado.".

Tela (celular), agenda, aba "Próximos" (20 itens):
- Nenhum card de visita tem "Concluir". Os botões são só "Abrir visita", "Reagendar" e "Cancelar".
- Os cards de ligação e e-mail mantêm "Registrar contato", "Reagendar", "Concluir" e "Cancelar".
- No retorno de ligação 9 (A2), "Concluir" abriu o modal "Concluir retorno" (com a dica para usar "Registrar contato"). "Concluir" mostrou o aviso "Retorno concluído." e o banco ficou com id 9 = CONCLUIDO.

## 2. D2: Passou

API:
- A visita 29 (A1, 07/01 15:00) foi reagendada para 06/01, onde a visita 28 de A1 está pendente → **409** "Este cliente já tem visita pendente no roteiro de 06/01/2027. Escolha outra data ou cancele uma delas.".
- O registro 29 ficou idêntico antes e depois (data 07/01, hora 15:00, reagendamentos 0, 1 evento). Em 06/01 só existe a visita 28.
- O gerente tentando o mesmo reagendamento → **409**, e a data continuou 07/01.
- Ligação 30 de A1 reagendada para 06/01 → **200** (data=06/01).
- Casos que continuam permitidos:
  - mudar só o horário da visita 28 no mesmo dia → **200**;
  - visita de outro cliente (A3, id 31) para 06/01 → **200**;
  - visita 33 para 09/01, onde A1 só tem visita **cancelada** → **200**.

Tela (celular), visita 39 (A1, 12/12):
- "Reagendar" abriu o modal "Reagendar visita". Com nova data 14/12 (onde a visita 6 de A1 está pendente), "Salvar" mostrou o aviso de erro com a mesma mensagem.
- O modal continuou aberto com os dados digitados. O histórico da visita não ganhou evento.
- Com 13/12, "Salvar" funcionou: o histórico mostra uma única linha "Reagendada de 12/12 para 13/12 — RT teste duplicidade".

## 3. "Trazer" sem contador: Passou

- **API:** a visita 34 (A3) foi incluída de 12/01 para 11/01 → **200**. Reagendamentos: 0 antes e 0 depois. Eventos: CRIADO e REAGENDADO (12/01 → 11/01, "Incluído no roteiro de 11/01/2027."). `GET /api/visitas/34` devolve `reagendamentos=0`.
- **Tela:** no roteiro de 12/12, "Trazer" no retorno de visita 10 (A3, "Levar nova tabela", 17/12) mostrou o aviso "Cliente Homologação A3 Ltda incluído no roteiro de 12/12.".
  - Banco: id 10 com data 12/12, ordem 30 e **reagendamentos 0**.
  - Evento 70: REAGENDADO 2026-12-17 → 2026-12-12, "Incluído no roteiro de 12/12/2026.".

## 4. Usabilidade

- **4a. Passou.** No roteiro de 12/12, o card de A2 (sem endereço e sem telefone) tem o link "Ficha" (`/cliente/4`), que abriu a ficha correta.
- **4b. Falhou.** Ver R1 abaixo.
- **4c. Passou.** Os 4 botões de resultado têm `scrollWidth` = `clientWidth` = 149 e altura sem estouro. O rótulo novo "Não atendeu / indisponível" quebra em duas linhas dentro do botão.
- **4d. Passou.**
  - O modal da visita se chama "Reagendar visita".
  - O cancelamento se chama "Cancelar visita", com botão "Cancelar visita".
  - Para retorno que não é visita, continua "Concluir retorno" e "Cancelar retorno".
- **4e. Passou.**
  - Na visita, o botão diz "Não atendeu / indisponível" e o resumo da visita concluída diz "Resultado: Não atendeu / indisponível".
  - Na ficha de A2, as entradas de visita mostram "Não atendeu / indisponível".
  - `GET /api/crm/listas` devolve a mesma descrição.
- **4f. Passou.** Visita 40 (A2): enquanto pendente, o aviso inclui "Você ainda pode registrar, reagendar ou cancelar a visita.". Depois de concluída, o aviso é só "Sem endereço cadastrado (Campinas/SP).".
- **4g. Passou.**
  - Dois toques em "Adicionar" para A1 mostraram 1 aviso ("Visita a Cliente Homologação A1 Ltda incluída em sáb 12/12.") e criaram 1 registro (id 39).
  - Dois toques para A2 mostraram 1 aviso e criaram 1 registro (id 40).
- **4h. Passou.**
  - Visita 40: abri a página às 15:35:35 sem alterar o campo, esperei cerca de 80 s e toquei em "Concluir visita" às 15:37:01.
  - Banco: interação 23 com `data_hora` = **2026-12-10 15:37:02**, e a tela mostrou "Atendimento: 10/12/2026 15:37".
  - O rótulo do campo agora diz "Horário do atendimento (agora, se não alterar)".
  - API: atendimento sem `data_hora` gravou 15:32:22, igual ao relógio do envio.
  - Ressalva na observação O2.

### R1. Nomes de clientes continuam cortados no roteiro (gravidade **baixa**, usabilidade)
- **Passos:**
  1. Em 375x812, abrir `/roteiro?data=2026-12-12`, com as paradas A3, A1 e A2. Usei A2 com o nome longo de teste.
  2. Medir os títulos dos cards.
- **Esperado:** o nome do cliente aparece inteiro, como o implementador informou.
- **Observado:**
  - O título dos cards usa `line-clamp-2` e continua cortado com reticências.
  - "Cliente Homologação A1 Ltda" e "Cliente Homologação A3 Ltda" aparecem como "Cliente / Homologação A1…", sem "Ltda". Na medição, `scrollHeight` 66 contra `clientHeight` 44.
  - O nome longo aparece como "Distribuidora de / Materiais Elétricos …" (`scrollHeight` 88 contra 44).
  - O card "Próxima visita" usa `truncate` ("Cliente Homologação A1 …", `scrollWidth` 241 contra `clientWidth` 225).
  - A lista "Retornos de visita de outros dias" e "Reagendadas para outro dia" também continuam com `truncate`.
- **Melhorou:** a lista do modal "Adicionar visita" agora mostra o nome longo inteiro, em duas linhas.

## 5. Regressão: Passou

- **Critério 1 (celular), roteiro de 12/12:**
  - "Adicionar visita" A1 09:00 (id 39) e A2 sem horário (id 40).
  - "Trazer" o retorno de visita 10 (A3).
  - "Subir parada 3" e depois "Subir parada 2". Após recarregar, a ordem ficou A3, A1, A2 (ordem 10, 20, 30 no banco).
  - "Ficha" de A2 abriu `/cliente/4`.
- **Critério 2 (celular):**
  - Visita 39 reagendada para 13/12 e depois cancelada com o motivo "RT cliente viajou".
  - Roteiro de 12/12: "2 visita(s) · 2 a fazer" e "Reagendadas para outro dia: Cliente Homologação A1 Ltda — cancelada".
  - Roteiro de 13/12: parada "Cancelada · Motivo: RT cli…".
  - Agenda (API): a aba cancelados contém a 39 com o motivo.
  - Cliente sem endereço (A2, visita 40): o atendimento foi registrado (item 4h).
- **Critério 3 (celular), visita 10 (A3):**
  - "Atendido, sem venda" sem motivo deixa "Concluir visita" desabilitado.
  - Com o motivo "Sem demanda no momento" e o próximo contato em +15 dias, "Concluir visita" foi tocado 3 vezes.
  - Banco: **1** interação (id 25, SEM_VENDA, motivo 4) e **1** retorno (id 42, VISITA em 25/12).
  - A ficha de A3 mostra a interação 25 uma vez, e a agenda "Próximos" contém o 42.
  - API: 3 envios com a mesma chave → 201, 200, 200, com +1 interação e +1 retorno. SEM_VENDA sem motivo → 400.
  - Visita 40: 2 toques geraram 1 interação (23) e 1 retorno (41).
- **Critério 5 (API):**
  - Rep_b contra dados de A, todos **404**: GET visita, atendimento, reagendar, cancelar, roteiro de A, incluir e ordem do roteiro de A. A visita 28 ficou intacta depois das tentativas.
  - `GET /api/visitas/40` e `GET /api/roteiro?data=2026-12-12&responsavel_id=5` como rep_b → **404**.

## Observações do reteste (não são falhas dos itens pedidos)

- **O1.** Dois ou três toques rápidos em "Concluir visita" ainda mostram **2–3 avisos iguais** ("Visita concluída. Próximo contato em …"). O registro é único (verificado no banco). A correção do aviso duplicado foi feita só em "Adicionar".
- **O2.** Quando o campo "Horário do atendimento" não é alterado, ele mostra a hora em que a tela foi desenhada e **não se atualiza** enquanto a tela fica parada: mostrava 15:35, mas gravou 15:37. O valor gravado está certo e o rótulo avisa "(agora, se não alterar)", mas o número exibido pode confundir.
- **O3.** Ficaram no banco duas visitas pendentes de A1 em 11/12 (ids 16 e 21), criadas no primeiro teste, antes da correção de D2. A agenda e o roteiro as mostram. A correção impede novos casos, mas não limpa os existentes.
- **O4.** No roteiro de 12/12, "Reagendadas para outro dia" lista "Cliente Homologação A3 Ltda — concluída em outro dia". É a visita 5, que estava em 12/12 e foi trazida para 10/12 no primeiro teste. O comportamento é coerente com o histórico, mas pode parecer estranho para o representante.

## Dados criados no reteste

- Retornos e visitas 22–42.
- Interações 18, 19, 23 e 25, mais as dos scripts.
- O `nome_fantasia` de HML-A2 foi restaurado.
- A sessão do navegador foi encerrada com "Sair" e o navegador voltou para "desktop".
- A API 3398 continua no ar (health `{"ok":true,"banco":"crm_teste_agente_f3"}`).

---

# Reteste 2 (10/12/2026, 15:41–15:46): R1, O1 e O2

**Ambiente e método**
- O frontend 5199 já tinha recarregado com o código novo; a API 3398 não mudou (health OK, banco `crm_teste_agente_f3`).
- Celular por **emulação** (375x812), com sessão injetada (a senha não foi digitada).
- Scripts: `reteste2_prep.mjs` e `reteste2_fim.mjs`.

**Dados**
- O `nome_fantasia` de HML-A2 foi trocado **temporariamente** para "Distribuidora de Materiais Elétricos e Hidráulicos Homologação A2" e **restaurado** no fim ("Cliente Homologação A2 Ltda").
- Roteiro de 19/12, criado pela API:
  - visita 44: A1, 08:00;
  - visita 45: A2, 10:00;
  - visita 43: A2 de 19/12, reagendada para 29/12. Ela aparece em "Reagendadas para outro dia" e em "Retornos de visita de outros dias".
  - O roteiro também mostra a visita 17 (A2, concluída), que veio dos testes anteriores.

| Item | Resultado |
|---|---|
| R1. Nomes longos inteiros nos 5 lugares, com selo e setas visíveis e alinhados | **Passou** |
| O1. Dois ou três toques em "Concluir visita" geram um aviso e um registro | **Passou** |
| O2. "Horário do atendimento" acompanha o relógio (até 30 s de atraso) | **Passou** |

## R1: Passou
Medição pelo DOM em 375x812. Em todos os elementos que mostram o nome do cliente, a largura e a altura do conteúdo cabem na área visível, `text-overflow` é `clip`, `-webkit-line-clamp` é `none` e `white-space` é `normal`, sem reticências.
- **Cards do roteiro:** "Distribuidora de Materiais Elétricos e Hidráulicos Homologação A2" aparece inteiro em 4 linhas (altura 88). "Cliente Homologação A1 Ltda" aparece inteiro em 3 linhas, com "Ltda" visível.
- **Card "Próxima visita" do roteiro:**
  - Antes de concluir a visita 44: "Cliente Homologação A1 Ltda" em 2 linhas.
  - Depois: "Distribuidora de Materiais Elétricos e Hidráulicos Homologação A2" em 3 linhas, sem corte, com "Abrir" visível.
- **"Reagendadas para outro dia":** o nome longo aparece inteiro em 3 linhas (altura 60), com "agora em ter 29/12" ao lado.
- **"Retornos de visita de outros dias":** 17 itens, nenhum cortado. O nome longo ocupa 3 linhas (altura 66).
- **Botão "Próxima visita" da visita 44 concluída:** "Próxima visita · 10:00" e o nome longo completo em 3 linhas, sem corte.
- **Selo de situação e setas:**
  - Nos 3 cards, o selo ("Concluída", "Planejada") tem 69–70 x 20 px, fica dentro do card e não sobrepõe o nome.
  - As setas "Subir/Descer parada N" ficam todas visíveis, alinhadas na mesma coluna (x=313, largura 45, altura 72–86) e dentro do card.
  - A conferência visual por screenshot confirma.

## O1: Passou
- **Passos:** na visita 44 (A1), escolhi o resultado "Acompanhamento", deixei o próximo contato no padrão (Visita, +7 dias) e dei um **triple click** em "Concluir visita" às 15:44:28.
- **Tela:** **1** aviso ("Visita concluída. Próximo contato em qui 17/12.") e o resumo "Visita concluída · Resultado: Acompanhamento · Atendimento: 10/12/2026 15:44".
- **Banco:**
  - **1** interação: id 28, ACOMPANHAMENTO, `data_hora` 15:44:28.
  - **1** retorno gerado: id 46, VISITA em 17/12.
  - A visita 44 ficou CONCLUIDO com `interacao_conclusao_id`=28.

## O2: Passou
- **Passos:** abri a visita 44 às 15:42:15 sem tocar no campo e registrei o valor exibido a cada 5 s durante cerca de 2 minutos (25 amostras).
- **Observado:**

  | Valor exibido | Primeira amostra | Última amostra |
  |---|---|---|
  | `2026-12-10T15:42` | 15:42:15 | 15:43:10 |
  | `2026-12-10T15:43` | 15:43:15 | 15:44:10 |
  | `2026-12-10T15:44` | 15:44:15 | — |

- O campo acompanha o relógio com atraso de até 30 s, como prometido.
- Ao gravar sem alterar o campo, foi salvo o horário real do envio (15:44:28).

## Observação nova (fora dos três itens pedidos)
- **O5, gravidade baixa.** O "Próximo contato" do tipo **Visita**, agendado ao concluir uma visita, não aplica a regra de uma visita pendente por cliente no dia (a mesma de D2).
- **Reprodução pela API:**
  1. Criar a visita 47 (A3, 01/02/2027).
  2. Concluí-la com `proxima_acao` `{canal: VISITA, data: 2026-12-15}`, dia em que A3 já tem a visita pendente 14.
- **Resultado:** **201**, e A3 passou a ter duas visitas pendentes em 15/12 (ids 14 e 48).
- **Esperado:** pela regra de D2, o mesmo 409 de "Adicionar visita", "Trazer" e "Reagendar", ou um aviso na tela.

## Estado final
- HML-A2 restaurado.
- Sessão do navegador encerrada ("Sair") e navegador de volta para "desktop".
- API 3398 no ar (health OK).
- Dados criados: retornos 43–48 e interações 28 em diante.

---

# Reteste 3 (O5: próximo contato VISITA em dia com visita pendente)

Ambiente isolado: API 3398 (health `{"ok":true,"banco":"crm_teste_agente_f3"}`), frontend 5199, banco crm_teste_agente_f3. A API foi usada como estava; não parei nem reiniciei. Script: `reteste3.mjs`, que lê a senha do arquivo e não a exibe. Na tela, a sessão foi injetada por token. Usuário teste_rep_a e cliente HML-A3 (id 5), salvo indicação.

Preparação: visita 49 de HML-A3 pendente em 10/02/2027 (o "dia ocupado") e visita 50 de HML-A3 pendente em 03/02/2027 (a que será concluída).

| # | Verificação | Resultado |
|---|---|---|
| 1 | Concluir visita com próximo contato VISITA num dia em que o cliente já tem visita pendente: recusado e nada gravado | **Passou** |
| 2 | POST /api/agenda VISITA nesse dia: recusado. LIGACAO nesse dia: permitido | **Passou** |
| 3 | Caminho feliz: próximo contato VISITA em dia livre grava 1 interação e 1 retorno | **Passou** |
| 4 | Tela da visita (emulação mobile): a recusa aparece como erro e o formulário é mantido | **Passou** |

**O5: corrigido.**

## Evidências

**1. Recusa na conclusão.** POST /api/visitas/50/atendimento (SEM_VENDA, motivo 2, próximo contato VISITA em 10/02/2027) → **HTTP 409** "Este cliente já tem visita pendente em 10/02/2027. Escolha outra data para a visita."
- Depois da chamada: visita 50 continua `PENDENTE`, com `interacao_conclusao_id` nulo.
- Contagens: interações +0, retornos +0, eventos +0.
- Única visita pendente de HML-A3 em 10/02/2027: a 49.
- Variação com canal `" visita "` (minúsculas e espaços): também 409; a visita continua PENDENTE.
- Mesma regra pela ficha do cliente (POST /api/carteira/clientes/5/interacoes com próximo contato VISITA em 10/02/2027): 409, com interações +0 e retornos +0.

**2. Agenda.**
- POST /api/agenda VISITA de HML-A3 em 10/02/2027 → **409** com a mesma mensagem; retornos +0, eventos +0.
- POST /api/agenda LIGACAO de HML-A3 em 10/02/2027 → **201** (retorno 51).
- Controles, todos permitidos:
  - VISITA de HML-A3 em 11/02/2027 (dia livre) → 201 (retorno 52).
  - VISITA de HML-A1 em 10/02/2027 (outro cliente) → 201 (retorno 53).
  - teste_gerente criando VISITA de HML-A3 em 10/02/2027 com ele mesmo como responsável → 201 (retorno 54). Está de acordo com a regra "mesmo responsável".

**3. Caminho feliz.** Visita 50 concluída com próximo contato VISITA em 17/02/2027 (dia livre) → **201**.
- Visita 50 `CONCLUIDO`, ligada à interação 33.
- Contagens: interações +1, retornos +1.
- Retorno gerado: 55 (VISITA, 17/02/2027, PENDENTE).

Casos complementares, ambos permitidos como esperado:
- Visita 56 concluída com próximo contato LIGACAO no dia ocupado (10/02/2027) → 201.
- Visita 58 (HML-A2, hoje 10/12/2026) concluída com próxima VISITA no mesmo dia → 201. A própria visita deixa de estar pendente, então o dia não conta como ocupado.

**4. Tela (EMULAÇÃO 375x812 no navegador embutido, não é aparelho físico).** Em /visita/52 (HML-A3, 11/02/2027), preenchi:
- Resultado: "Atendido, sem venda".
- Motivo: "Cliente com estoque suficiente".
- Observação: "RT3 UI texto preservado".
- Próximo contato: Visita em 10/02/2027.

Ao tocar "Concluir visita":
- A mensagem do 409 apareceu num toast e num alerta junto ao botão.
- A tela ficou em /visita/52.
- Resultado, motivo, observação, canal Visita e data 10/02/2027 continuaram preenchidos.
- No banco, a visita 52 continua PENDENTE, sem conclusão, e nenhuma interação "RT3 UI" foi gravada.

## Observações (sem falha)
- A mensagem do 409 é clara, mas não diz qual visita ocupa o dia. Na tela, o representante precisa descobrir sozinho que a visita já existe (no roteiro do dia 10/02). Sugestão opcional, não exigida pelo critério.
- Visitas duplicadas antigas (14 e 48 de HML-A3 em 15/12/2026; 16 e 21 de HML-A1 em 11/12/2026) continuam no banco. A correção só impede novas duplicações e não limpa dados existentes. Não mexi neles.

## Estado final
- Sessão do navegador encerrada ("Sair": tela /auth, sem `crm_sessao`), rascunhos de teste removidos e navegador de volta para "desktop".
- API 3398 no ar (health OK, banco crm_teste_agente_f3).
- Dados criados neste reteste:
  - Retornos 49 em diante (inclui os gerados pelas conclusões; a 52 ficou PENDENTE).
  - Interações 33 em diante.
- Nenhum arquivo do projeto foi alterado e só o banco crm_teste_agente_f3 foi usado.
