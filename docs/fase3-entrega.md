# Fase 3 — Trabalho de campo: entrega para homologação

Data: 10/12/2026. Ambiente: `db_crm_homolog` (migração 006 aplicada). **Produção (`db_crm`) não foi
alterada**: aplicar a 006 (e a 005, ainda pendente lá) exige sua autorização separada.

Escopo aprovado: agenda e roteiro de visitas, registro do atendimento em campo, acesso a orçamento e
pedido a partir da visita. **GPS/check-in e modo offline ficaram fora** (ver seção 5).

## 1. Decisões de modelagem (premissas)

- **Uma visita é um retorno da agenda do tipo "Visita".** Não há cadastro paralelo: a agenda e o
  roteiro mostram o mesmo registro, os retornos de visita já cadastrados aparecem no roteiro do dia
  automaticamente, e um retorno de visita de outro dia entra no roteiro com "Trazer" (muda a data do
  mesmo registro e fica no histórico).
- **Roteiro do dia** = visitas do representante naquela data, na ordem manual das paradas (setas
  subir/descer). Visita nova ou reagendada entra no fim da lista do dia.
- **Uma visita pendente por cliente por dia** (adicionar, trazer e reagendar recusam a segunda).
  Isso vale também para "Novo retorno" do tipo visita na agenda e para o próximo contato do tipo
  visita agendado ao concluir um atendimento.
- **Concluir a visita = registrar o atendimento**: grava a interação (canal Visita, resultado,
  motivo, observação, horário), conclui a visita e agenda o próximo contato, numa única transação.
  A visita não pode ser concluída pelo botão genérico da agenda (sem atendimento não haveria
  histórico nem motivo de não venda).
- **Resultados**: os mesmos do CRM (venda realizada, sem venda, não atendeu/indisponível,
  acompanhamento). Motivo obrigatório para "sem venda", com o cadastro de motivos da Fase 1.
- **Duplicidade**: cada formulário gera uma chave de idempotência; clique repetido, nova tentativa
  depois de falha de rede ou envios simultâneos devolvem o registro já gravado.
- **Falha de gravação**: o atendimento digitado fica guardado no aparelho (por usuário) até gravar,
  inclusive se a página for recarregada; é apagado ao sair da sessão ou trocar de conta. Isso **não
  é modo offline**: sem conexão a visita não abre nem grava.
- **Mapa**: o botão abre a navegação do Google Maps com o endereço do cliente. O endereço só sai do
  aparelho quando o representante toca no botão. Sem rua/endereço cadastrado (só cidade), não há
  navegação e a tela avisa.
- **Permissões**: as da carteira (Fase 1/2). Representante: só as próprias visitas e clientes;
  gerente: a própria e a da equipe (escolhe o representante no roteiro); admin: todas. Fora do
  escopo a resposta é 404.

## 2. O que mudou

### Banco — migração 006 (`database/migrations/006_roteiro_de_visitas.js`)

Só acrescenta colunas e índices (não altera nem apaga dados):
- `retornos.ordem_roteiro` (ordem das paradas);
- `retornos.chave_idempotencia` e `interacoes.chave_idempotencia` (únicas);
- índice `idx_retornos_roteiro (responsavel_id, data, canal)`.

### Backend

| Arquivo | Conteúdo |
|---|---|
| `services/roteiroService.js` (novo) | Roteiro do dia, nova visita, trazer retorno, ordem das paradas, ficha da visita, registro do atendimento |
| `services/crmService.js` | Idempotência de interações e retornos; reagendar visita tira da ordem do dia antigo e recusa dia com visita do mesmo cliente; visita não se conclui sem atendimento; rótulo "Não atendeu / indisponível" |
| `router.js` | Rotas `/api/roteiro`, `/api/roteiro/visitas`, `/api/roteiro/incluir`, `/api/roteiro/ordem`, `/api/visitas/:id`, `/api/visitas/:id/atendimento` (lista em `backend/README.md`) |
| `scripts/seed-homolog.js` | Cliente HML-A3, endereços (HML-A2 sem endereço de propósito) e um retorno de visita já agendado |

### Frontend

| Tela | O que tem |
|---|---|
| **Roteiro do dia** (nova, menu) | Navegação entre dias; destaque da próxima visita; paradas numeradas com horário, objetivo, endereço ou aviso "sem endereço", situação, resultado; subir/descer; Mapa, Ligar, Ficha; "Adicionar visita" (busca na carteira, data, horário, objetivo); "Retornos de visita de outros dias" com "Trazer"; visitas reagendadas para outro dia; seletor de representante para gerente/admin |
| **Visita** (nova) | Parada X de Y; cliente, objetivo, endereço, Mapa/Ligar/Ficha; Novo orçamento / Novo pedido (fluxo da Fase 2); registro do atendimento (resultado, motivo, observações, horário, contato, próximo contato); rascunho guardado no aparelho; Reagendar/Cancelar; após concluir: resumo e botão para a próxima visita; histórico da visita |
| **Agenda** | Visita abre a tela da visita (sem "Concluir" genérico); atalho "Roteiro do dia" |
| **Ficha do cliente / modais** | Registro de contato e novo retorno com chave de idempotência; títulos "visita" nos modais de visita |
| **Sessão** | Rascunhos locais apagados ao sair ou trocar de usuário |

### Testes automatizados

`npm test`: **129/129**, incluindo as Fases 0, 1 e 2.

- Novo: `10-fase3-roteiro` (18 testes: critérios 1, 2, 3 e 5 pela API, concorrência e idempotência,
  regressões de D1, D2 e O5).
- Ajustados por mudança intencional: `01` (lista de migrações) e `06` (o retorno concluído pelo
  botão genérico deixou de ser do tipo Visita).

## 3. Critérios de aceite

Validação feita por um **agente de testes separado**, que não recebeu as conclusões do
implementador: só os critérios e um ambiente isolado. Esse ambiente tinha banco próprio
`crm_teste_agente_f3`, clonado do homolog e semeado, com API e frontend próprios, e os usuários:
- `teste_rep_a` e `teste_rep_b`, com carteiras diferentes;
- `teste_gerente`, com `teste_rep_a` na equipe;
- `teste_admin`.

O agente testou pela API, como caixa-preta, e pelas telas, em **emulação de celular**
(375x812, user agent Android) no navegador embutido. **Não houve teste em aparelho físico.**

Foram quatro rodadas:
1. Primeira rodada: 2 defeitos (D1 e D2) e 9 observações de uso no celular.
2. Correções, depois reteste dos defeitos, dos ajustes de tela e regressão dos critérios 1, 2, 3 e 5.
3. Reteste dos três últimos ajustes de tela, que revelou o O5.
4. Reteste do O5.

| # | Critério | Resultado | Evidência principal |
|---|---|---|---|
| 1 | Pelo celular, planejar três visitas, mudar a ordem, incluir um retorno já agendado e abrir a ficha pelo roteiro | **Passou** (emulação) | Três visitas criadas pela tela. O retorno de visita do HML-A3 entrou com "Trazer", sem cadastro novo (só um evento de mudança de data). A ordem A3, A1, A2 continuou depois de recarregar. "Ficha" abriu o cliente certo |
| 2 | Reagendada ou cancelada aparece certo na agenda e no roteiro; cliente sem endereço continua disponível | **Passou** | Reagendada: sai do dia, aparece em "Reagendadas para outro dia", no roteiro do novo dia e em "Próximos" da agenda. Cancelada: riscada no roteiro, com o motivo, e em "Cancelados". HML-A2 sem endereço: aviso, Mapa desabilitado e atendimento registrado |
| 3 | Concluir sem venda, registrar motivo e agendar retorno; interação única no histórico; retorno na agenda | **Passou** | Sem motivo, o botão fica desabilitado e a API responde 400. Três toques e cinco envios simultâneos geraram **1** interação e **1** retorno. A ficha mostra a interação uma vez e a agenda mostra o retorno |
| 4 | Orçamento ou pedido a partir da visita, com o cliente certo e as validações da Fase 2 | **Passou** | Orçamento e pedido abriram com o cliente, o representante e a tabela certos. As regras da Fase 2 dispararam (desconto, estoque, títulos, crédito) e o pedido foi para aprovação. O representante não aprova o próprio pedido (403); o gerente aprovou |
| 5 | Outra carteira não consulta nem altera a visita, o roteiro ou os dados vinculados | **Passou** | `teste_rep_b` recebeu 404 em todas as tentativas: consultar, registrar atendimento, reagendar, cancelar, trazer, ordenar, ficha, agenda e pedidos. O registro ficou intacto. O gerente vê o roteiro da equipe, mas não o de outro representante (404) |
| 6 | GPS | **Fora do escopo aprovado** | Ver seção 5 |
| 7 | Offline | **Fora do escopo aprovado** | Ver seção 5 |
| 8 | Fluxos das fases anteriores (agenda, histórico, pedidos) | **Passou** | `npm test` 129/129, com as Fases 0 a 2. O agente também conferiu agenda, histórico e criação de pedidos pela tela e pela API |

Requisitos adicionais verificados:

| Requisito | Resultado |
|---|---|
| Falha de gravação mantém os dados | **Passou**. Com a API parada, a tela mostrou "Seus dados continuam aqui" e manteve os campos; depois de recarregar, recuperou o que tinha sido digitado. A nova tentativa gravou **uma** vez |
| Cliques repetidos não duplicam | **Passou** (visita, atendimento, contato pela ficha, retorno) |

Defeitos encontrados e corrigidos:

| Id | Defeito | Correção | Reteste |
|---|---|---|---|
| D1 (média) | A visita podia ser concluída pelo botão genérico da agenda sem atendimento: ficava fora do histórico e sem motivo | O backend responde 409 ("registre o atendimento na tela da visita") e a agenda não mostra mais "Concluir" para visita | **Passou** |
| D2 (baixa/média) | Reagendar criava duas visitas do mesmo cliente no mesmo dia | Reagendar recusa com 409, como "Adicionar" e "Trazer" já faziam | **Passou** |
| Obs. | "Trazer" aumentava o contador de reagendamentos | Não conta mais; a mudança de data continua no histórico | **Passou** |
| Usab. | Atalho "Ficha" sem endereço e sem telefone; botão de resultado estourando; títulos "retorno" em visita; rótulos diferentes para "não atendeu"; aviso indevido em visita concluída; aviso duplicado em "Adicionar"; horário do atendimento | Ajustados | **Passou** |
| R1, O1, O2 | Nomes de clientes cortados no roteiro; aviso repetido em "Concluir visita"; horário parado na tela | Nomes quebram linha sem reticências; um toque conta uma vez; o campo acompanha o relógio enquanto não é alterado | **Passou** |
| O5 (baixa) | Próximo contato do tipo visita, agendado ao concluir uma visita, criava uma segunda visita pendente do cliente no mesmo dia | Regra de uma visita pendente por cliente por dia aplicada a toda criação de visita (roteiro, agenda e próximo contato); a recusa desfaz o atendimento inteiro e os dados ficam no formulário | **Passou** |

## 4. Pendências e observações

- **Não executado:** teste em aparelho físico (só emulação), abertura real do app de mapas (só o
  link foi conferido) e login digitando a senha na tela no reteste (a sessão foi injetada para não
  expor a senha de teste; o login não mudou nesta fase e está coberto por `02-auth`).
- **Editor de pedido no celular (Fase 2):** quando aberto pela visita, funciona, mas tem uso ruim
  no celular:
  - a tabela de itens rola para o lado;
  - o formulário é longo;
  - o aviso de número fica longe do campo;
  - não há volta para a visita depois de gravar.

  Não mexi nisso nesta fase. Sugiro tratar como ajuste próprio.
- **"Concluída em outro dia":** uma visita que saiu do dia e foi concluída em outra data aparece na
  lista "Reagendadas para outro dia" com esse texto. É coerente com o histórico.
- **Mudança de comportamento:** retorno do tipo **Visita** não se conclui mais pelo botão
  "Concluir" da agenda; só pela tela da visita, registrando o atendimento. Retornos de ligação,
  WhatsApp e e-mail não mudaram.
- **Mudança de rótulo:** o resultado "Não conseguiu falar" passou a se chamar "Não atendeu /
  indisponível" em todo o CRM, valendo para ligação e visita. O código gravado não mudou.

## 5. GPS e offline — pendências de escopo

- **GPS/check-in (critério 6): Fora do escopo aprovado.** Para implementar, a operação precisa
  confirmar: (a) a finalidade do registro de localização; (b) quem pode consultar a localização;
  (c) se haverá regra de distância até o endereço do cliente e se o check-in será obrigatório;
  (d) de onde vêm as coordenadas dos clientes (carga do SAP, gravação no primeiro check-in com
  conferência do gerente, ou geocodificação por serviço externo, que envia os endereços para fora).
- **Offline (critério 7): Fora do escopo aprovado.** O fluxo continua online. O roteiro de
  homologação abaixo inclui um teste em área de sinal instável para levantar a necessidade.

## 6. Implantação

1. Backup do banco alvo (ver `database/README.md`).
2. Na pasta `backend`: `npm run db:migrate -- --status` e depois `npm run db:migrate` (aplica a 006).
   O servidor não sobe com migração pendente.
3. Reiniciar a API e publicar o frontend (`npm run build` na pasta `frontend`).
4. Homologação com usuários de teste: `$env:SEED_SENHA = '<senha de teste>'; npm run db:seed-homolog`
   (cria/atualiza HML-A3, endereços e o retorno de visita de exemplo; não sobrescreve endereço existente).

Nenhuma variável de ambiente nova. Nenhuma dependência nova.

## 7. Roteiro de teste pelo celular (homologação)

Entre pelo navegador do celular com `teste_rep_a`.

1. **Abrir o roteiro do dia**: menu → "Roteiro do dia". Confira a data de hoje.
2. **Planejar**: "Adicionar visita" → HML-A1, horário 09:00, objetivo "Apresentar tabela". Repita
   com HML-A2 (sem horário) e HML-A3. HML-A2 deve aparecer com "Sem endereço cadastrado".
   Se o retorno de visita de exemplo do HML-A3 aparecer em "Retornos de visita de outros dias", use
   "Trazer" em vez de adicionar.
3. **Reorganizar**: use as setas para colocar HML-A3 em primeiro. Recarregue a página: a ordem se mantém.
4. **Navegar**: na parada do HML-A1, toque em "Mapa" (abre o app de mapas) e em "Ficha" (abre o cliente).
5. **Atender sem venda**: abra a visita do HML-A3 → "Atendido, sem venda" → escolha o motivo →
   observação → deixe "Agendar próximo contato" marcado (+7 dias, Ligação) → "Concluir visita".
   Toque duas vezes de propósito.
6. **Conferir**: a visita aparece como concluída e o botão leva à próxima visita. Na ficha do
   HML-A3, aba de histórico: **uma** interação "Visita · Sem venda" com o motivo. Na Agenda →
   "Próximos": o retorno de ligação em 7 dias.
7. **Cliente sem endereço**: abra a visita do HML-A2 e registre "Não atendeu / indisponível".
8. **Reagendar e cancelar**: numa visita pendente, "Reagendar" para amanhã (aparece em "Reagendadas
   para outro dia" e no roteiro de amanhã); em outra, "Cancelar visita" com motivo (fica riscada).
9. **Orçamento/pedido**: na visita do HML-A1, "Novo orçamento" abre o editor com o cliente certo.
10. **Outra carteira**: entre com `teste_rep_b` e confirme que nenhuma visita do representante A aparece.
11. **Sinal instável (sem modo offline)**: preencha um atendimento, ative o modo avião e toque em
    "Concluir visita": deve aparecer a mensagem de falha com "Seus dados continuam aqui". Desative o
    modo avião e toque de novo: grava uma única vez. Anote quantas vezes, no dia a dia, os
    representantes ficam sem sinal; isso decide se o offline entra.
12. **Gerente**: entre com `teste_gerente` → "Roteiro do dia" → escolha o representante A.

GPS: fora do escopo aprovado (não há o que testar nesta entrega).
