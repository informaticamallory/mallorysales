# Fase 1 — CRM para o dia a dia e sincronização inicial de cadastros do SAP: entrega para homologação

Base: Fase 0 homologada. Schema versionado, regras de carteira e fluxo de pedido preservados.
Toda mudança de banco está na migração `004_crm_carteira_e_cargas_sap.js`, que só acrescenta.

## 1. O que mudou

### Banco: migração 004 (já aplicada em `db_crm_homolog`, não aplicada em `db_crm`)

| Objeto | Para quê |
|---|---|
| `interacoes` | contato registrado: cliente, usuário, contato (pessoa), canal, resultado, motivo de não venda, data/hora, observação |
| `retornos` + `retornos_eventos` | agenda: cliente, responsável, data, hora opcional, tipo de ação (canal), descrição, status PENDENTE/CONCLUIDO/CANCELADO, nº de reagendamentos; o histórico de cada criação/reagendamento/conclusão/cancelamento |
| `canais_contato` | Ligação, WhatsApp, Visita, E-mail, Outro (editável pelo admin) |
| `motivos_nao_venda` | **lista inicial criada nesta fase** (não havia lista no sistema): Preço acima do esperado; Cliente com estoque suficiente; Comprou de concorrente; Sem demanda no momento; Restrição de crédito; Produto indisponível; Responsável ausente; Outro. Editável em Integração SAP → Motivos |
| `sap_cargas` + `sap_carga_ocorrencias` | registro de cada carga de cadastro e de cada linha rejeitada ou com aviso |
| `codigo_sap` em `tabelas_preco` e `condicoes_pagamento` (únicos) | identificador estável para a carga |
| `tabela_preco_itens.ativo` | preço desativado pelo SAP sai das opções de novos pedidos |
| `clientes.representante_sap`, `ultima_compra_sap`, `historico_compras_sap_em`, `sincronizado_sap_em`; `produtos.sincronizado_sap_em` | controle da carga, divergência de carteira e situação de compra |

### Backend

- `services/crmService.js`: carteira (busca, filtros e contadores no servidor), ficha, registro de
  contato (com próxima ação e conclusão de retorno na mesma transação) e agenda (criar,
  reagendar, concluir, cancelar). Todas as leituras e ações verificam a carteira do usuário
  autenticado. Cliente ou retorno de outra carteira responde 404.
- `services/sapCadastrosService.js` + `scripts/importar-cadastros-sap.js` (`npm run sap:cadastros`):
  cargas de condições de pagamento, produtos, tabelas, preços e clientes (ver
  `docs/integracao-sap-cadastros.md`).
- `utils/datas.js` + `OPERACAO_FUSO` (padrão `America/Sao_Paulo`): "hoje" da agenda calculado no fuso da operação.
- Rotas novas em `router.js` (lista em `backend/README.md`).
- Ajustes pontuais: `cadastroService` (contatos passam a seguir a carteira do cliente, ver decisão 2);
  `comercialService` (preço ou produto inativo sai das opções de pedido); `seed-homolog` (cria
  contato e retornos de exemplo).

### Frontend (menu: Minha carteira, Agenda; Integração SAP só para admin)

- `/carteira` — Minha carteira: busca (nome, fantasia, código, cidade, CNPJ), filtros com
  contador (atrasados, retorno hoje, sem compra recente com período ajustável, histórico
  indisponível, orçamentos não enviados, sem próxima ação), cartão por cliente com próxima ação e
  situação de compra, botões Registrar contato / Agendar / Ligar, atalho para a agenda.
- `/cliente/:id` — Ficha: cabeçalho com situação de compra e próxima ação; abas Histórico,
  Retornos (com reagendar/concluir/cancelar), Pedidos e Dados (cadastro e contatos).
- `/agenda` — abas Atrasados / Hoje / Próximos (agrupados por dia) / Concluídos / Cancelados, com
  contadores; novo retorno; ações por retorno; link para a ficha.
- `/integracao` — cargas (contagens, status, detalhes por linha), processar pasta, enviar arquivo,
  reprocessar, divergências de carteira, clientes sem carteira, motivos e canais.
- Modais (`components/crm-modais.tsx`) abrem de baixo em tela de celular e têm botões com
  altura mínima de 40 px.

### Testes automatizados

- `test/06-crm.test.js` (13 testes) e `test/07-sap-cadastros.test.js` (14 testes). Suíte completa
  (Fase 0 + Fase 1): **76/76**.

## 2. Resultado dos critérios de aceite

Validação feita em duas frentes: testes automatizados e um **agente de testes separado**. O
agente preparou os cenários a partir dos critérios e rodou numa instância isolada (banco
próprio clonado do homolog, dois representantes com carteiras distintas, API e tela, celular
375×812). Ele achou defeitos, eu corrigi e ele reexecutou os cenários afetados.

| # | Critério | Resultado | Evidência |
|---|---|---|---|
| 1 | Dois reps veem só o seu; backend bloqueia acesso direto | **Passou** | Ficha, interação, agenda, concluir/reagendar/cancelar e `opcoes-pedido` de outra carteira → 404; `responsavel_id` forjado → 400; `user_id`/`vendedor_id` no corpo ignorados; contadores separados |
| 2 | Busca e ficha; histórico indisponível tratado | **Passou** | Busca por razão (com/sem acento), fantasia, código, cidade, CNPJ; textos distintos para indisponível / sem compras / última compra |
| 3 | Contato com motivo de não venda + próxima ação | **Passou** | Sem motivo → recusado; contato no histórico e ação na agenda (API e tela) |
| 4 | Reagendar, concluir, cancelar; filtros refletem | **Passou** | Movimento entre atrasados/hoje/próximos com contadores; data passada → 400; fechar algo já fechado → 409 |
| 5 | Carga insere/atualiza; reprocessar não duplica | **Passou** | Segunda carga e "Reprocessar" só com inalterados; nenhum `codigo_sap` duplicado |
| 6 | Registro inválido identificado; corrigir e reprocessar | **Passou** | Linha, chave, motivo e conteúdo; arquivos corrigidos → SUCESSO; arquivo quebrado → FALHA sem gravar nada |
| 7 | Atualização preserva carteira, interações, retornos e pedidos antigos | **Passou** | Pedidos idênticos após carga de preço/descrição/cliente; carteira mantida com divergência visível |
| 8 | No celular: achar cliente, registrar contato, agendar | **Passou** | 375×812 no navegador: busca, ficha, contato com motivo e próxima ação, reagendar/cancelar na agenda |
| 9 | Fluxos da Fase 0 | **Passou** | Senha errada recusada, sem token 401, pedido gravado e idempotente, pedido fora da carteira 404 |

Não foi testado: upload pelo seletor de arquivo da tela (o navegador de teste não faz upload;
o mesmo envio foi testado pela API), carga simultânea (trava 409) e o perfil GERENTE (o seed não
cria um).

### Corrigido durante a validação

| Achado | Correção |
|---|---|
| Mensagem de "divergência" para cliente sem carteira cujo representante não existe no CRM (encontrado por mim nos arquivos de exemplo) | Aviso correto ("continua sem carteira"); a lista de divergências mostra só clientes com carteira |
| D1 — rep abria `/integracao` pela URL e via controles de admin (a API já recusava) | Tela verifica o perfil e mostra "Acesso restrito" |
| D2 — ficha fora da carteira ficava ~10 s em "Carregando..." (4 tentativas) | Sem novas tentativas em 4xx; `/cliente/abc` mostra "Cliente não encontrado." |
| D3 — chave repetida no arquivo gravava a 1ª ocorrência | Todas as ocorrências são rejeitadas ("nenhuma delas foi gravada") |
| N2 — carga com todas as linhas rejeitadas dizia "as válidas foram gravadas" | Mensagem "nada foi gravado" |
| Botões desabilitados sem explicação | Motivo exibido acima dos botões (visível no celular) |

D1, D2 e D3 foram reexecutados pelo agente: passaram. N1 (texto de `/cliente/abc`), N2 e a
posição do aviso no modal foram corrigidos depois do reteste. N2 tem teste automatizado; N1 e o
aviso foram conferidos só por compilação (tipos e build) e ainda não foram vistos na tela.

## 3. O que foi validado com o SAP e o que foi simulado

- **Nenhuma validação com o SAP de homologação.** Não há no projeto canal, layout nem amostra de
  arquivos de cadastro do SAP. O layout CSV é **provisório**, definido pelo CRM.
- Carga validada com **arquivos de teste** (`docs/exemplos-sap-cadastros/`, dados fictícios):
  por execução manual do script (numa cópia do homolog), pela tela (envio de arquivo) e pelos
  testes automatizados.
- **Execução agendada: não configurada**, porque o canal não existe. Quando existir, agendar
  `npm run sap:cadastros`.
- Fonte do vínculo cliente → representante: **não definida**. O CRM preserva a carteira atual e
  mostra a divergência; não troca carteira sozinho.
- "Última compra": o CRM usa o último pedido salvo no próprio CRM e, se o SAP enviar,
  `ultima_compra`. Sem nenhum dos dois, mostra "Histórico de compras indisponível".

## 4. Decisões tomadas (confirme ou peça ajuste)

1. **Motivos de não venda**: lista inicial nova e editável (não havia lista no sistema).
2. **Contatos (pessoas) seguem a carteira do cliente.** Antes cada contato era visível só para
   quem o criou. Agora um contato de cliente aparece para o dono da carteira (e admin/gerente);
   contatos sem cliente continuam visíveis só para quem os criou. Motivo: a ficha do cliente
   precisa mostrar os contatos dele mesmo que outro usuário os tenha cadastrado.
3. **Atrasado / hoje / próximo por data** (não por hora) no fuso `OPERACAO_FUSO`. Um retorno de
   hoje às 09:00 continua "hoje" às 15:00; vira "atrasado" amanhã.
4. **Sem compra recente** = última compra (CRM ou SAP) há mais de N dias (padrão 90, ajustável na
   tela), mais os clientes que o SAP informa sem nenhuma compra. Os clientes de histórico
   indisponível ficam num filtro separado e não entram nessa conta.
5. **Orçamento aguardando retorno** = pedido marcado como orçamento ainda com status
   PENDENTE_TXT (não enviado). Não existe status de "resposta do cliente" no sistema. Por isso o
   filtro se chama "Orçamentos não enviados". A conversão de orçamento fica para a Fase 2.
6. **Carga**: célula vazia mantém o valor atual; inativação só com `ativo=N`; vigência é da
   tabela (o preço não tem vigência própria no modelo atual); divergência de representante não
   troca a carteira.
7. **Responsável por um retorno**: o próprio usuário ou o dono da carteira do cliente (o rep não
   cria tarefa para outro rep).
8. **Data do contato** pode ser retroativa (registrar uma visita de ontem), mas não futura.
9. **Pedido do CRM conta como compra** para "última compra", inclusive pendente de envio
   (orçamento e cancelado não contam). Se só pedido faturado deve contar, isso depende do retorno
   de faturamento do SAP (Fase 2). Confirme.
10. **Divergência de carteira para o representante**: ele vê só um aviso genérico ("o SAP informa
    outro representante"); os códigos aparecem só para o admin.
11. **Todas as linhas rejeitadas** → carga FALHA (nada gravado), além das falhas estruturais.

## 5. Pendências

- Com o SAP: confirmar o layout, o canal e o horário, a fonte da carteira, a regra de carga
  completa e o envio de última compra (lista em `docs/integracao-sap-cadastros.md`).
- Decisões da Fase 0 ainda sem resposta: pedido id 8; GERENTE vê todas as carteiras;
  vigência/bloqueado na regra do pedido; remover `db_crm.schema_migrations` vazia.
- Produção (`db_crm`) não foi alterada. Aplicar a migração 004 lá exige sua autorização.

## 6. Como implantar e migrar em homologação

Na pasta `backend` (PowerShell). **Não** recrie o homolog a partir da produção: isso apagaria os
dados de teste já criados.

```powershell
npm run db:migrate                 # aplica a 004 (no db_crm_homolog já está aplicada)
$env:SEED_SENHA = '<senha de teste, 8+ caracteres>'
npm run db:seed-homolog            # perfis de teste + contato e retornos de exemplo
npm run dev
```

Frontend: `cd ..\frontend; npm run dev -- --port 5173`.

Carga de teste (como `teste_admin`, tela **Integração SAP**):

1. "Enviar arquivo" com cada arquivo de `docs\exemplos-sap-cadastros\`, nesta ordem:
   CONDICOES_PAGAMENTO, PRODUTOS, TABELAS_PRECO, PRECOS, CLIENTES. Outra opção: copie os cinco
   para `sap-files\cadastros\entrada\` e clique em "Processar pasta de entrada" (ou rode
   `npm run sap:cadastros`).
2. Esperado: PRECOS **PARCIAL** (linha 4 preço 0; linha 5 produto HML-P99 inexistente);
   CLIENTES **PARCIAL** (linha 5 UF "SPX"; aviso de divergência em HML-B1: SAP diz TRA, carteira
   continua do rep B).
3. Envie os arquivos de `docs\exemplos-sap-cadastros\corrigido\` → os dois com **SUCESSO**.
4. Envie de novo os arquivos do passo 1 → nada inserido (só "inalterados") e as mesmas rejeitadas.
5. (Roteiro, passo 9) `reajuste\PRECOS_reajuste.csv` muda o preço do HML-P01 para 139,90 → 1 atualizado.

## 7. Roteiro curto de homologação

| # | Passos | Esperado |
|---|---|---|
| 1 | Celular (ou janela estreita): entrar como `teste_rep_a` → Minha carteira | Só HML-A*; HML-A1 com retorno **atrasado** (faixa vermelha), HML-A2 **hoje** |
| 2 | Buscar "A2", depois o código "HML-A1", depois a cidade (após a carga) | Cliente certo; nada do rep B |
| 3 | Abrir HML-A1 → Registrar contato → Ligação, **Sem venda** | Pede o motivo; sem motivo não salva |
| 4 | Escolher motivo, marcar "Concluir o retorno…", agendar próxima ação para amanhã → Salvar | Contato no Histórico; retorno antigo concluído; novo em Retornos e na Agenda → Próximos |
| 5 | Agenda → Hoje → HML-A2 → Reagendar para +7 dias | Sai de Hoje, aparece em Próximos; contadores mudam |
| 6 | Agenda → Próximos → Cancelar (motivo) e outro → Concluir | Vão para Cancelados / Concluídos |
| 7 | Entrar como `teste_rep_b` | Só HML-B*; não vê contatos/retornos do rep A |
| 8 | Admin → carga de teste (seção 6) → abrir HML-A1 | Dados novos (cidade Campinas, "Tabela SAP Homologação", última compra 15/11/2026); histórico e retornos intactos; carteira igual |
| 9 | Rep A → pedido para HML-A1 com Produto Homologação 01 (R$ 125,50). Admin → enviar `reajuste\PRECOS_reajuste.csv` (R$ 139,90). Reabrir o pedido e iniciar outro | Pedido salvo continua com 125,50; o novo pedido oferece 139,90 |
| 10 | Fase 0: senha errada, pedido novo, pedido para cliente de outra carteira | Recusa, grava, recusa |
