# Backend

API Node.js (módulo `http` nativo, ESM) sobre MySQL. Requer Node 22.9+.

## Scripts

```powershell
npm install
npm run dev          # API com recarga automática (http://localhost:3333/api)
npm start            # API sem recarga
npm test             # testes automatizados (criam e apagam bancos crm_teste_*)
npm run db:migrate   # ver database/README.md
npm run sap:cadastros # processa os arquivos de cadastro em sap-files/cadastros/entrada
```

Configuração: copie `.env.example` para `.env`. Nenhuma credencial fica no código.

## Autenticação

- `POST /api/auth/login` `{ login, password }` → `{ token, expiraEm, user }`.
- Demais rotas exigem `Authorization: Bearer <token>`. O token é aleatório; no banco fica só o
  hash (tabela `sessoes`) com validade (`SESSAO_TTL_HORAS`).
- Identidade, perfil e código de representante vêm sempre do banco. Cabeçalhos ou campos enviados
  pelo navegador (`vendedor_id`, `user_id`, `X-User-*`) não definem quem é o usuário.
- `GET /api/auth/me`, `POST /api/auth/logout` (revoga o token).
- Senhas em hash scrypt (`node:crypto`). Troca de senha, desativação ou mudança de perfil
  encerram as sessões abertas do usuário.

## Perfis e carteira

- Carteira do representante = clientes com `clientes.vendedor_id` = id dele; pedidos com
  `pedidos.vendedor_id` = id dele.
- `ADMIN` vê todas as carteiras. `GERENTE` (Fase 2) vê a própria carteira e a dos representantes
  vinculados a ele (`usuarios.gerente_id`, definido pelo admin) e aprova só os pedidos dessa equipe.
  Só `ADMIN` gerencia usuários, produtos, regras comerciais, exclui pedidos não enviados, confere
  envios incertos e processa retornos do SAP manualmente.
- Registro fora da carteira responde **404** (não revela que existe).
- **Etapa 1 — nomes dos perfis:** os códigos internos continuam `VENDEDOR` / `GERENTE` / `ADMIN`; na tela
  são **Representante** / **Comercial** / **Admin** (`perfilRotulo` em `/api/auth/me`). O Admin mantém acesso total.
- **Etapa 1 — integração SAP adiada:** a carga de cadastros do SAP fica suspensa (409) salvo `SAP_CADASTROS=ativo`;
  produtos, preços, NCM e alíquotas são mantidos no CRM pelo Admin.
- **Etapa 1 — Agenda e Roteiro retirados:** as rotas `/api/agenda`, `/api/roteiro` e `/api/visitas` respondem **410** e o
  registro de atendimento recusa `proxima_acao`/`concluir_retorno_id` (400), salvo `AGENDA=ativa` (usado só pelos testes
  de regressão das Fases 1 e 3). Os dados existentes de retornos e visitas ficam no banco.
- **Etapa 1 — produtos:** `/api/produtos` passa a ser só leitura (gravação responde 409); o Admin grava em `/api/admin/produtos`,
  que valida o NCM, não exclui e registra histórico.
- **Etapa 2 — grupos e polos:** polo = cada cliente (filial/unidade); `clientes.grupo_id` liga o polo a um grupo de clientes.
  A árvore e a Visão 360° mostram só os polos da carteira do usuário e os pedidos visíveis pela regra de pedidos (`pedidos.vendedor_id`).
  Admin e Comercial criam/editam grupos e vinculam polos da própria carteira; o Representante só consulta (403 ao gerir).
  Classificação: **compra** = pedido em `PENDENTE_TXT`/`TXT_GERADO`/`ENVIADO_SAP`/`IMPORTADO`; **pedido pendente** =
  `AGUARDANDO_APROVACAO`/`ERRO_SAP`/`RASCUNHO`; **orçamento** = `pedido_orcamento = 1`; cancelados e reprovados ficam de fora.
- **Etapa 2 — cliente novo:** o Representante mantém o cadastro direto (cliente ativo na carteira dele) e o cadastro fica
  "Em análise". Só o Admin conclui ou aponta pendência; quem tem o cliente na carteira devolve para análise. Cada cliente novo
  gera **um** aviso por e-mail para a Administração de Vendas e **um** para o Financeiro (fila com nova tentativa; ver abaixo).

## Rotas

| Rota | Observação |
|---|---|
| `GET /api/health` | pública |
| `GET/POST /api/users`, `PUT/PATCH /api/users/:id` | ADMIN; aceita `referenciaLandix` (única); a lista traz `clientesCarteira` e `equipe` |
| `GET/POST /api/admin/produtos`, `PUT/PATCH /api/admin/produtos/:id` | ADMIN (Etapa 1): código, descrição, unidade, grupo, `ncm_codigo`, situação |
| `GET/POST /api/admin/tabelas-preco`, `PUT/PATCH /api/admin/tabelas-preco/:id` | ADMIN: tabela e vigência; inativar tabela usada por cliente ativo exige `confirmar_inativacao` |
| `GET/PUT /api/admin/tabelas-preco/:id/itens` | ADMIN: preço base e desconto máximo por produto (PUT inclui ou altera) |
| `GET/POST /api/admin/ncm`, `PUT/PATCH /api/admin/ncm/:codigo` | ADMIN: NCM de 8 dígitos |
| `GET/POST /api/admin/ncm/:codigo/ipi`, `PUT/PATCH/DELETE /api/admin/ipi/:id` | ADMIN: IPI por vigência (sem sobreposição; vigência iniciada só muda fim/observação; só futura é excluída) |
| `GET/POST /api/admin/cbs-ibs`, `PUT/PATCH/DELETE /api/admin/cbs-ibs/:id` | ADMIN: CBS/IBS por vigência; `ncm_codigo` vazio = geral |
| `GET /api/admin/historico/:entidade/:id` | ADMIN: trilha (`usuario`, `produto`, `tabela_preco`, `preco`, `ncm`, `ipi`, `cbs_ibs`) |
| `GET /api/comercial/listas` | condições de pagamento, tipos de pedido, fretes |
| `GET /api/comercial/opcoes-pedido?cliente_id=` | vendedor, tabela, produtos com preço e preço mínimo, grupos, condições e `problemas[]` |
| `GET /api/pedidos?de=&ate=&status=&tipo=&cliente_id=&grupo_id=&vendedor_id=&busca=` | Etapa 3 — Carteira de Pedidos: filtros no servidor, sempre dentro da carteira (Representante: a própria; Comercial: a equipe; Admin: tudo). `vendedor_id` fora do escopo → 403; `grupo_id=sem` = polos sem grupo; até 1000 linhas (`truncado`) |
| `GET /api/pedidos/filtros` | representantes e grupos que o usuário pode filtrar; `pode_filtrar_representante` |
| `POST /api/pedidos/:id/email` | Etapa 3: `{ destinatarios[], mensagem?, copia_para_mim?, chave_idempotencia }` → envia o PDF dos dados gravados; 201 com `envio` (`ENVIADO` ou `FALHA` + `erro`), 200 `repetido` para a mesma chave; até 10 destinatários; rascunho/cancelado → 409; fora da carteira → 404 |
| `GET/POST /api/pedidos`, `GET/PUT/PATCH/DELETE /api/pedidos/:id` | POST/PUT aceitam `acao` = `rascunho` \| `confirmar` \| `orcamento`, `solicitar_aprovacao`, `justificativa` e `chave_idempotencia` (reenvio devolve o mesmo pedido). 409 `REQUER_APROVACAO` / 400 `BLOQUEADO` trazem `regras[]` |
| `POST /api/pedidos/avaliar` | avalia as regras comerciais sem gravar |
| `POST /api/pedidos/:id/enviar` (alias `gerar-carga`) | gera `<SAP_DIR>/outbound/PED_CRM<id>[_T<n>].txt`; só `PENDENTE_TXT`/`ERRO_SAP` com regras cobertas |
| `POST /api/pedidos/:id/envio/conferir` | ADMIN, `{ resultado: RECEBIDO\|NAO_RECEBIDO, observacao }` para envio incerto |
| `POST /api/pedidos/:id/solicitar-aprovacao`, `POST /api/pedidos/:id/aprovar\|reprovar` | decisão exige `versao`; reprovação exige `motivo` |
| `GET /api/aprovacoes?situacao=pendentes\|decididas` | GERENTE (equipe) e ADMIN |
| `GET /api/offline/pacote` | Etapa 4: dados para lançar pedidos sem conexão, só da carteira do usuário (clientes ativos com `problemas[]`, grupos, representantes, tabelas usadas com produtos/preços, condições, tipos, fretes, `resumo`, `pendencias[]`) |
| `POST /api/offline/pedidos` | Etapa 4: sincroniza um pedido lançado offline. 201 gravado (`origem=OFFLINE`); 200 `repetido` (mesma chave, sem revalidar); 400 chave/ação inválida; 403 `OUTRA_CONTA` / `ACESSO_REVOGADO`; 409 chave de outro usuário; 409 `REVISAO_NECESSARIA` (`diferencas[]` + `atual`, nada gravado); 422 `NAO_SINCRONIZAVEL` (`problemas[]`); 401 sem sessão |
| `POST /api/pedidos/:id/converter` | orçamento → pedido (uma vez; repetir devolve o mesmo pedido) |
| `POST /api/pedidos/:id/repetir`, `POST /api/clientes/:id/repetir-ultimo-pedido` | novo rascunho com revalidação; aceita `chave_idempotencia` |
| `POST /api/pedidos/:id/cancelar` | `{ motivo }`; orçamento vira "perdido" |
| `GET /api/pedidos/:id/pdf` | PDF gerado dos dados gravados |
| `GET /api/pedidos/:id/anexos`, `GET/POST /api/clientes/:id/anexos`, `GET /api/anexos/:id/download`, `DELETE /api/anexos/:id` | PDF/PNG/JPG até 10 MB, escopo de carteira |
| `POST /api/pedidos/:id/anexar-pdf` | compatibilidade Fase 0: `{ fileName, contentBase64 }` |
| `GET /api/regras-comerciais`, `PUT/PATCH /api/regras-comerciais/:codigo` | leitura para todos; alteração ADMIN (`efeito`, `validade_horas`) |
| `POST /api/sap/retornos/processar`, `GET /api/sap/integracao?pendencias=1`, `POST /api/sap/retornos/:id/conferir` | ADMIN; ver `docs/integracao-sap-pedidos.md` |
| `POST /api/sap/import-return` | compatibilidade: ADMIN, `{ fileName }` de `<SAP_DIR>/inbound` |
| `GET /api/pedido_itens` | itens dos pedidos da carteira |
| `/api/clientes`, `/api/contatos`, `/api/negocios` | CRUD com escopo de carteira |
| `GET /api/produtos` | consulta (gravação desativada na Etapa 1: use `/api/admin/produtos`) |
| `GET /api/crm/listas` | canais, motivos de não venda e resultados de contato |
| `POST /api/crm/motivos`, `PUT/PATCH /api/crm/motivos/:id`, `POST /api/crm/canais`, `PUT/PATCH /api/crm/canais/:codigo` | ADMIN |
| `GET /api/carteira?busca=&filtro=&dias=` | Minha carteira: contadores e clientes (filtros `todos`, `atrasados`, `hoje`, `sem_compra`, `indisponivel`, `orcamentos`, `sem_retorno`) |
| `GET /api/carteira/clientes/:id` | ficha: cadastro, contatos, interações, retornos, pedidos e situação de compra |
| `POST /api/carteira/clientes/:id/interacoes` | registra contato; opcional `proxima_acao` e `concluir_retorno_id` (mesma transação); `chave_idempotencia` devolve o mesmo registro no reenvio |
| `GET/POST /api/agenda`, `POST /api/agenda/:id/reagendar\|concluir\|cancelar` | **410 desde a Etapa 1** (assim como roteiro e visitas abaixo; funcionam só com `AGENDA=ativa`). Retornos; `situacao=atrasados\|hoje\|proximos\|concluidos\|cancelados`; POST aceita `chave_idempotencia` |
| `GET /api/roteiro?data=&responsavel_id=` | Fase 3: visitas do dia na ordem das paradas, reagendadas para outro dia, retornos de visita de outros dias que podem entrar no roteiro; gerente/admin escolhem o representante do escopo |
| `POST /api/roteiro/visitas` | nova visita (retorno do tipo VISITA): `cliente_id`, `data`, `hora`, `objetivo`, `chave_idempotencia`; 409 se o cliente já tem visita pendente no dia |
| `POST /api/roteiro/incluir` | `{ retorno_id, data }`: traz um retorno de visita já agendado para o roteiro do dia (registra o reagendamento) |
| `PUT /api/roteiro/ordem` | `{ data, ids[] }` com todas as visitas do dia na nova ordem; 409 se o roteiro mudou |
| `GET /api/visitas/:id`, `POST /api/visitas/:id/atendimento` | ficha da visita; atendimento = interação (canal VISITA) + conclusão + próximo contato opcional, numa transação, com `chave_idempotencia` |
| `GET /api/sap/cadastros`, `GET /api/sap/cadastros/cargas/:id` | ADMIN: cargas, ocorrências, divergências de carteira |
| `POST /api/sap/cadastros/processar`, `POST /api/sap/cadastros/enviar`, `POST /api/sap/cadastros/cargas/:id/reprocessar` | ADMIN; ver `docs/integracao-sap-cadastros.md` |
| `GET /api/grupos-clientes/arvore?de=&ate=&busca=` | Etapa 2: Grupo → Polo → produtos mais comprados no período (padrão: 12 meses), com totais só do que o usuário vê; `sem_grupo` traz os polos sem grupo |
| `POST /api/grupos-clientes`, `PUT/PATCH/DELETE /api/grupos-clientes/:id` | ADMIN e GERENTE (nome único; excluir só grupo vazio) |
| `PUT /api/polos/:id/grupo` | ADMIN e GERENTE: `{ grupo_id }` (`null` retira do grupo) |
| `GET /api/polos/:id/visao?de=&ate=&ordem=quantidade\|valor&produto_id=` | Visão 360° do polo: ranking (só compras, com última compra), histórico (compra/pendente/orçamento com itens; com `produto_id`, só os documentos com o produto), totais e aviso sobre histórico anterior ao CRM |
| `POST /api/clientes/novo` | `{ chave_idempotencia, dados, grupo_id? }`: inclui cliente (201) ou devolve o mesmo (200, `repetido`); 409 para CNPJ já cadastrado |
| `GET /api/clientes/cadastros?situacao=`, `GET /api/clientes/:id/cadastro` | acompanhamento da situação do cadastro (escopo de carteira) |
| `POST /api/clientes/:id/cadastro/analise`, `POST /api/clientes/:id/cadastro/devolver` | ADMIN `{ situacao: CONCLUIDO\|PENDENCIA\|EM_ANALISE, observacao }` (pendência exige observação); devolver: só de `PENDENCIA` |
| `GET /api/admin/notificacoes/destinatarios`, `PUT /api/admin/notificacoes/destinatarios/ADM_VENDAS\|FINANCEIRO` | ADMIN: `{ emails: [] }` (até 20; histórico em `notificacao_destinatarios`) |
| `GET /api/admin/notificacoes/envios?situacao=`, `GET .../envios/:id/tentativas`, `POST .../envios/:id/reenviar`, `POST /api/admin/notificacoes/processar` | ADMIN: resultado por área, falhas, tentativas e reenvio só do que não foi enviado |
| `GET /api/indicadores/filtros` | Etapa 5: período padrão, grupos, polos, produtos e representantes que o usuário pode filtrar; `pode_filtrar_representante`, `pode_gerir_metas`, `margem`, `valor_faturado` |
| `GET /api/indicadores/resumo\|pedidos\|clientes\|produtos?de=&ate=&grupo_id=&cliente_id=&produto_id=&vendedor_id=` | Etapa 5: indicadores do Dashboard (filtros comuns abaixo); `produtos` aceita `ordem=quantidade\|valor`; `pedidos` ignora `produto_id` |
| `GET /api/metas?…filtros&situacao=ativas\|inativas\|todas&tipo=`, `GET /api/metas/:id` | Etapa 5: metas do escopo com `realizado`, `saldo`, `atingido_pct` e `totais`; fora do escopo → 404 |
| `POST /api/metas`, `PUT/PATCH /api/metas/:id`, `DELETE /api/metas/:id` | Etapa 5: ADMIN e GERENTE (Representante → 403). 400 validação, 404 cliente/meta fora do escopo, 403 representante fora da equipe, 409 meta ativa igual. DELETE = desativar (histórico em `meta_eventos`) |
| `GET /api/relatorios/pedidos\|clientes\|produtos\|metas?…filtros&pagina=&por_pagina=` | Etapa 5: tabela paginada (50 por página, máx. 200) com `total_registros`, `totais` e `linha_total` do resultado completo; `pedidos` aceita `status`/`tipo`, `produtos` `ordem`, `metas` `situacao` |
| `GET /api/relatorios/<tipo>.xlsx\|.pdf` (ou `?formato=xlsx\|pdf`) | Etapa 5: mesmo resultado completo da tela em Excel/PDF; vazio → 422 `RELATORIO_VAZIO`; acima de 50.000 linhas → 422 `LIMITE_EXPORTACAO` |

## Uso offline (Etapa 4)

- O app (PWA) baixa `GET /api/offline/pacote` e guarda no aparelho; offline, o Representante lança pedido ou orçamento,
  que fica no aparelho até `POST /api/offline/pedidos`. Detalhes e como testar no celular: `docs/etapa4-pwa-offline.md`.
- `chave_idempotencia` = id local do pedido (UUID). A sincronização confere, nesta ordem: formato da chave; `criado_por`
  igual ao usuário do token (senão 403 `OUTRA_CONTA` — é só conferência, a identidade vem do token); chave já usada →
  devolve o pedido gravado (200, sem revalidar preços); acesso ao cliente (fora da carteira → 403 `ACESSO_REVOGADO`);
  cadastro impeditivo (cliente inativo, sem tabela, tabela inativa/sem produtos, representante sem código SAP → 422
  `NAO_SINCRONIZAVEL`); diferenças → 409 `REVISAO_NECESSARIA`.
- Diferenças (`diferencas[].tipo`): `PRECO_TABELA` (preço de tabela capturado ≠ atual), `PRODUTO_INDISPONIVEL`,
  `TABELA_ALTERADA`, `CONDICAO_INATIVA`, `TIPO_PEDIDO_INATIVO`, `NUMERO_DUPLICADO`, `REGRA` (avaliação `BLOQUEADO`, ou
  `REQUER_APROVACAO` sem `solicitar_aprovacao`) e `VALIDACAO` (campo inválido, ex.: pedido sem número). Não existe
  "aceitar tudo": o app reenvia o pedido revisado com `preco_tabela` igual ao atual.
- Sem diferenças, grava pelo mesmo fluxo de `criarPedido` (transação, itens, regras, eventos) com `origem = 'OFFLINE'` e
  o evento de criação "Lançado offline em <data do aparelho> e sincronizado.". `/api/pedidos` continua gravando `WEB`.

## Metas, indicadores e relatórios (Etapa 5)

- Regras completas de cálculo: `docs/etapa5-regras-calculo.md`. Código: `src/services/indicadoresService.js`,
  `metaService.js`, `relatorioService.js`; Excel em `src/utils/xlsx.js` e PDF em `src/utils/pdf.js` (sem dependências).
- **Realizado** = itens (`pedido_itens`) dos pedidos que não são orçamento e estão em `PENDENTE_TXT`, `TXT_GERADO`,
  `ENVIADO_SAP` ou `IMPORTADO`, com a data do pedido (criação) no período, inclusive. Quantidade = soma de `quantidade`;
  valor = soma de `valor_total` ("Valor em pedidos"). Sempre calculado na consulta (nada guardado).
- **Valor faturado** e **margem** não são calculados: a API devolve `valor_faturado`/`margem` com `disponivel: false`
  e o motivo; nunca 0.
- **Filtros comuns** (`de`, `ate`, `grupo_id` — `sem` = sem grupo —, `cliente_id`, `produto_id`, `vendedor_id`): o
  navegador só filtra; o escopo vem do token. Data inválida ou `de > ate` → 400; cliente/grupo fora da carteira ou
  produto inexistente → 404; representante fora da equipe → 403. Sem `de`/`ate`: do dia 1 do mês até hoje.
- **Metas** (`metas`, migração 010): tipo `CLIENTE` (polo; `cliente_id`) ou `PRODUTO` (`produto_id` + `vendedor_id`),
  vigência `data_inicio`..`data_fim` e objetivos de quantidade, valor e margem % (ao menos um > 0). Uma só meta ativa
  por tipo/alvo/representante/vigência (índice único em coluna gerada). Alterações e desativação ficam em `meta_eventos`.
- **Exportação**: usa a mesma consulta da tela, sem paginação, com cabeçalho (relatório, período, filtros, usuário e
  data) e a mesma linha de totais. PDF em paisagem com mais de 6 colunas e cabeçalho da tabela repetido por página.

## Notificações por e-mail (Etapa 2)

- Fila no banco: `notificacoes` (uma por cliente novo; chave única) e `notificacao_envios` (uma por área). Um processo da API
  lê a fila a cada `NOTIFICACAO_INTERVALO_SEG` (padrão 30 s); o aviso novo espera `NOTIFICACAO_ATRASO_SEG` (padrão 30 s)
  para incluir os anexos enviados logo depois do cadastro.
- Falha temporária (4xx do SMTP, servidor fora, tempo esgotado) → nova tentativa em 1, 5, 15 e 60 min (até 5 tentativas).
  Falha permanente (5xx, sem destinatário, SMTP não configurado, limite de tentativas) → situação `FALHA`, visível ao Admin.
- Destinatários e conteúdo são lidos na hora do envio. Cada tentativa fica em `notificacao_tentativas`.
- Entrega "pelo menos uma vez": se a API cair depois de o servidor SMTP aceitar a mensagem e antes de gravar o resultado,
  aquela área pode receber o aviso de novo.
- SMTP: `SMTP_HOST`, `SMTP_PORTA` (587), `SMTP_SEGURO` (TLS direto, porta 465), `SMTP_STARTTLS` (`auto`|`sempre`|`nunca`),
  `SMTP_USUARIO`, `SMTP_SENHA`, `SMTP_REMETENTE`, `SMTP_TIMEOUT_SEG`; `APP_URL` monta o link para a ficha do cliente.
  A senha fica só no `.env` e não aparece em mensagens de erro.
- Teste local sem enviar a ninguém: `node scripts/smtp-teste.js --porta 2525 --pasta <pasta>` grava cada mensagem como `.eml`
  (destinatário que começa com `rejeitar` recebe 550; com `ocupado`, 451). Aponte `SMTP_HOST=127.0.0.1`, `SMTP_PORTA=2525`,
  `SMTP_STARTTLS=nunca`.

## Envio do orçamento/pedido por e-mail (Etapa 3)

- Síncrono, pelo mesmo SMTP das notificações: o usuário vê na hora se foi enviado. Não há nova tentativa automática;
  depois de uma falha, a tela permite tentar de novo (novo registro em `pedido_emails`).
- O PDF é o mesmo do botão "PDF" (dados gravados), gerado no momento do envio; o registro guarda nome, tamanho e sha256.
- Destinatários sugeridos: e-mails do cadastro do cliente (`email`, `email_xml`, `email_financeiro`, `email_agendamento`),
  editáveis na tela; a confirmação mostra a lista final antes de enviar.

## Fuso da operação

`OPERACAO_FUSO` (padrão `America/Sao_Paulo`) define o "hoje" da agenda e da carteira
(atrasado / hoje / próximo) e a data/hora padrão dos contatos, independente do fuso do servidor.

## Gravação do pedido

Cabeçalho e itens na **mesma transação**: qualquer falha desfaz tudo e a API devolve a mensagem
de erro (o formulário continua aberto). O backend recalcula preço de tabela, desconto e totais e
recusa: produto fora da tabela do cliente, condição de
pagamento/tipo de pedido não cadastrado ou inativo, cliente inativo, cliente sem tabela,
representante sem código SAP, número de pedido repetido para o mesmo cliente. Desde a Fase 2,
preço abaixo do mínimo não é erro: aciona a regra `DESCONTO_ACIMA_MAXIMO`. Desde a Etapa 3 (migração 009) todas as
regras ficam como **aviso**: o pedido confirmado vai direto para `PENDENTE_TXT` e os avisos ficam gravados em
`regras_resultado` (estoque, crédito e títulos marcados como conferência do Comercial). O mecanismo de aprovação continua
disponível se o Admin voltar alguma regra para `APROVACAO`; o menu "Aprovações" só aparece nesse caso.

O vendedor do pedido é sempre o dono da carteira do cliente (o Comercial lança em nome do representante da equipe);
`vendedor_id`/`user_id` enviados pelo navegador são ignorados.

Cada item guarda código, descrição, grupo, preço de tabela e preço praticado no momento da
gravação: mudanças posteriores de cadastro não alteram pedidos já salvos.

## Estrutura

```text
src/
  server.js            inicia (recusa subir com migração pendente)
  app.js               servidor HTTP e tratamento de erros (sem dados sensíveis no log)
  router.js            rotas
  config.js            variáveis de ambiente
  auth/                senha (scrypt) e sessão (token)
  db/                  pool MySQL e migrador
  services/            acesso (carteira), comercial, pedido, sap, cadastro, usuário,
                       crm (carteira, ficha, interações, agenda), roteiro (visitas em campo),
                       sapCadastros (cargas do SAP)
  utils/datas.js       datas no fuso da operação
scripts/               migrate, clonar-banco, comparar-migracao, seed-homolog, importar-cadastros-sap
test/                  testes node:test (fixtures com dados sintéticos)
```
