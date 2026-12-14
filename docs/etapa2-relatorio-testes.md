# Etapa 2: resultados dos testes

## 1. Resumo

| Bloco | Resultado |
|---|---|
| Testes automatizados (`npm test`, backend) | **176 de 176 passaram**. Inclui o arquivo novo `test/12-etapa2-grupos-polos.test.js`, com 24 testes de grupos, árvore, Visão 360° do polo, cliente novo, e-mail, falhas e nova tentativa, envios simultâneos e SMTP com autenticação. |
| Build do frontend (`vite build`) | OK. A checagem de tipos dos arquivos alterados só mostra os erros de tipagem de rota que já existiam. |
| Agente de testes independente, 1ª rodada | 10 cenários: **8 passaram e 2 falharam**; nenhum ficou sem executar. As 5 falhas (F1 a F5) estão no item 2. |
| Reteste das falhas F1 a F5 | **As 5 passaram**, assim como as regressões dos cenários 2, 6 e 7a. |
| Reteste 2: nova organização das telas (árvore no Dashboard, gestão de grupos e situação do cadastro em Clientes) | **18 de 18 passaram** |
| Reteste 3: correções O1 (troca rápida de grupo na lista) e O2 (modal atualiza depois de recusa) | **Todos passaram** |

O agente usou um ambiente isolado:
- banco `crm_teste_agente_e2`, clonado da homologação e já removido;
- API na porta 3398 e telas na 5199;
- servidor SMTP local que só grava as mensagens em arquivo, sem entregar a ninguém.

Os perfis testados foram Admin, Comercial e dois Representantes de carteiras diferentes. Os e-mails foram só para endereços de homologação: no fim, 46 mensagens, 23 para a Administração de Vendas e 23 para o Financeiro, cada uma enviada uma única vez. Nenhuma senha apareceu em e-mails, logs ou relatórios.

## 2. Falhas encontradas e correções

| # | Falha | Correção | Reteste |
|---|---|---|---|
| F1 | CNPJ duplicado era aceito quando dois cadastros chegavam ao mesmo tempo. | Os bloqueios por CNPJ e por chave de envio agora valem do início ao fim da gravação. | Passou: 1 cadastro gravado e os demais recusados com 409, também entre representantes diferentes. |
| F2 | A mesma chave enviada em paralelo respondia com erro. | Mesma correção da F1. | Passou: os envios repetidos devolvem o mesmo cliente, marcado como repetido. |
| F3 | A análise e a devolução respondiam com a situação anterior, e o selo da ficha não mudava. | A leitura passou a usar a mesma transação, e a tela atualiza o cabeçalho da ficha. | Passou. |
| F4 | O histórico dos destinatários de e-mail não abria. | A rota passou a aceitar `ADM_VENDAS` e `FINANCEIRO`, e a lista de e-mails fica legível. | Passou. |
| F5 | O nome do anexo perdia o início quando a categoria tinha "/". | O nome é montado sem "/". | Passou. |
| O1 | Para mudar o grupo de um polo era preciso salvar o cadastro completo do cliente. | A coluna "Grupo" da lista troca o grupo na hora, sem abrir o cadastro (Admin e Comercial). | Passou. |
| O2 | O modal Grupos não se atualizava depois de uma exclusão recusada. | O modal recarrega a lista depois da recusa. | Passou. |

Também foram ajustados pontos de usabilidade:
- nomes longos de grupo e polo quebram linha no celular em vez de serem cortados;
- na aba Notificações, a coluna Ações passou a ser a primeira;
- o total de tentativas inclui o reenvio manual;
- cliques simultâneos em "Reenviar" não mostram mais "tente de novo";
- a ficha do cliente abre na aba "Compras do polo".

## 3. Observações que ficaram (não são falhas)

- **O4:** excluir cliente ainda usa a caixa de confirmação do navegador. Isso é da tela antiga e está fora do escopo desta etapa.
- A seção "Referências comerciais – preenchimento obrigatório" do cadastro, que já existia, não é exigida na prática.
- Tentar criar um grupo com um nome já usado fora da carteira do Comercial revela que esse grupo existe.

## 4. Roteiro curto de homologação

Use os usuários de homologação: um Admin, um Comercial com equipe e dois Representantes de carteiras diferentes. Antes, cadastre destinatários de teste em **Administração → Notificações**.

### Menu
Para todos os perfis, o menu não tem "Grupos e polos" nem "Novos clientes".

### Dashboard: seção Grupos de clientes
1. **Comercial ou Admin:**
   - em **Clientes → Grupos**, crie o "Grupo Teste";
   - na coluna "Grupo", coloque nele dois polos do Representante A, com históricos diferentes.
2. **Representante A, no Dashboard:**
   - o Grupo Teste mostra os dois polos;
   - ao expandir cada polo, aparecem os produtos daquela unidade;
   - os totais somam só os dois polos.
3. **Representante B:** não vê os polos do Representante A, nem na árvore nem pela ficha. Abrir o endereço de um deles mostra "não encontrado".
4. Mude o período (atalhos de 3 e 24 meses) e use a busca.

### Ficha do cliente: aba Compras do polo
1. Abra um polo pela árvore ("Abrir polo").
2. Confira o ranking ordenado por quantidade e depois alterne para valor.
3. Mude o período: o ranking e o histórico mudam juntos.
4. Toque num produto do ranking: só ficam as compras daquele polo com o produto, e o item aparece destacado. "Ver todos" limpa o filtro.
5. Confira os selos **Compra**, **Pedido pendente** e **Orçamento**. Um pedido aguardando aprovação aparece como pendente e não entra no ranking.
6. Abra o outro polo do grupo: o ranking e as compras devem ser diferentes.
7. Num cliente sem pedidos, a tela avisa que não há histórico no CRM.

### Clientes: cliente novo e situação do cadastro
1. **Representante A, em Clientes → Novo cliente:**
   - preencha o cadastro e anexe um PDF na seção Anexos;
   - salve. O cliente aparece na lista com o selo "Cadastro: Em análise".
2. Confira que chegou **um** e-mail para a Administração de Vendas e **um** para o Financeiro, com o cliente, o responsável e o link da ficha.
3. Edite o cliente e salve de novo: não chega e-mail.
4. Tente incluir o mesmo CNPJ: o cadastro é recusado.
5. **Admin, na ficha do cliente:** clique em "Apontar pendência", com uma observação.
6. **Representante A:**
   - o filtro "Com pendência" da lista mostra o cliente, com o texto da pendência;
   - na ficha, clique em "Pendência resolvida: devolver para análise".
7. **Admin:** clique em "Concluir cadastro". Nenhuma dessas mudanças envia e-mail.

### Administração → Notificações (Admin)
1. Troque o destinatário do Financeiro por um endereço inválido do servidor de teste: `rejeitar.fin@homolog.local` gera falha permanente e `ocupado.fin@homolog.local` gera falha temporária.
2. Inclua um cliente novo. A Administração de Vendas recebe; o Financeiro aparece em "Falhas" ou com "Nova tentativa agendada".
3. Corrija o destinatário e clique em **Reenviar**, ou espere a nova tentativa automática. O Financeiro recebe **uma** vez e a Administração de Vendas não recebe de novo.
4. O ícone de relógio mostra o histórico de alterações dos destinatários.

### Permissões
- **Representante:**
  - não vê o botão "Grupos" nem a lista de seleção na coluna Grupo;
  - não vê a aba Notificações;
  - não analisa cadastro.
- **Comercial:**
  - gere grupos e vincula só polos da equipe;
  - não vê a Administração.

## 5. Relatório completo do agente de testes

O texto abaixo é a cópia do relatório do agente, com os títulos rebaixados em um nível. Os caminhos do scratchpad e o banco `crm_teste_agente_e2` citados nele já foram removidos.
## Relatório de testes independentes: Etapa 2 (MalloSales)

### Ambiente
- Data da execução: 11/12/2026, das 15:23 às 15:50, horário local.
- API: http://localhost:3398. `GET /api/health` respondeu `{"ok":true,"banco":"crm_teste_agente_e2"}`.
- Frontend: http://127.0.0.1:5199, no navegador embutido, em desktop e em celular (375x812).
- SMTP de captura: 127.0.0.1:2526. Os .eml ficam em `scratchpad/agente_e2/emails`.
- Banco usado: somente `crm_teste_agente_e2`. Os bancos `db_crm` e `db_crm_homolog` não foram lidos nem alterados.
- Usuários: teste_admin, teste_gerente, teste_rep_a e teste_rep_b.
- Sobre o login:
  - Pela API, um script lê a senha do arquivo `senha.txt`; a senha não aparece em nenhum comando nem saída.
  - Pela tela, o login foi feito gravando a sessão (token gerado pelo `/api/auth/login`) em `localStorage.crm_sessao`. Assim a senha não precisou ser digitada nem aparecer em comandos. Por isso, o formulário de login em si não foi testado.
- Nenhum arquivo do projeto foi alterado. Os servidores não foram parados nem reiniciados.
- Os scripts de teste estão em `scratchpad/agente_e2/t`: `api.cjs`, `db.cjs`, `c1.cjs`, `c2.cjs`, `c4.cjs`, `c5.cjs`, `c5b.cjs`, `eml.cjs`, `chk_senha.cjs` e `seed.sql`.

### Resumo dos cenários

| # | Cenário | Resultado |
|---|---|---|
| 1 | Árvore por perfil, totais, "Sem grupo", tela /grupos, período e busca | Passou |
| 2 | Polo Fortaleza (HML-A1) e Polo Sobral (HML-A2): ranking, período, filtro por produto, selos, mensagem de histórico, polo sem pedidos | Passou |
| 3 | Isolamento entre representantes e gerente | Passou |
| 4 | Gestão de grupos: permissões, duplicidade, exclusão, auditoria | Passou (há 1 falha de tela, F4, na trilha dos destinatários; ver abaixo) |
| 5 | Novo cliente (tela e API): carteira, situação, anexos, idempotência, CNPJ duplicado, edição sem aviso | **Falhou** (F1, F2 e F5) |
| 6 | E-mail: 1 aviso por área, conteúdo, link, sem senha | Passou |
| 7a | Falha temporária e nova tentativa automática | Passou |
| 7b | Falha permanente, contador de falhas e "Reenviar" | Passou |
| 7c | Sem destinatário: falha que exige intervenção | Passou |
| 8 | Análise do cadastro: pendência, devolução, conclusão, sem e-mail, 403 para o representante | **Falhou** (F3; o fluxo funciona, mas a resposta da API e um selo da tela ficam desatualizados) |
| 9 | Rotas admin de notificações (403) e `/api/clientes/cadastros` por carteira | Passou |
| 10 | Telas em desktop e 375 px, link "Abrir polo" | Passou com observações de usabilidade |

**Totais: 10 Passou (contando 7a, 7b e 7c separadamente), 2 Falhou, 0 Não executado.** Foram encontradas 5 falhas (F1 a F5) e 8 observações de usabilidade.

### Falhas encontradas

#### F1. CNPJ duplicado é aceito quando dois cadastros chegam ao mesmo tempo (gravidade média)
**Passos:**
1. Enviar ao mesmo tempo `POST /api/clientes/novo`, com o mesmo CNPJ e chaves diferentes:
   - 3 requisições do teste_rep_a com CNPJ 33.000.167/0001-01 (chaves `e2-api-concdoc-0001..0003`);
   - depois, 1 requisição do teste_rep_a e 1 do teste_rep_b com CNPJ 19.131.243/0001-97.

**Esperado:** grava 1 cadastro; os demais recebem 409 "Já existe cliente com este CNPJ" ou "CNPJ já cadastrado em outra carteira".

**Observado:** todas as requisições devolveram 201.
- Clientes 15, 16 e 17 com o mesmo CNPJ (rep_a).
- Clientes 18 (rep_b) e 19 (rep_a) com o mesmo CNPJ.
- Cada um gerou o próprio par de e-mails (3 avisos "E2 ConcDoc" para cada área).

**Evidência (SQL):**
```
SELECT id,cnpj,vendedor_id FROM clientes WHERE id IN (15,16,17,18,19)
→ 15/16/17: 33.000.167/0001-01 (vendedor 5); 18: vendedor 6 e 19: vendedor 5, ambos 19.131.243/0001-97
```
Sem concorrência, a verificação funciona: com o CNPJ do rep_b, o retorno é 409 sem revelar dados.

**Causa provável:** em `clienteCadastroService.criarCliente`, o `RELEASE_LOCK` roda no `finally`, dentro da transação e antes do COMMIT. A próxima requisição consegue o lock mas ainda não enxerga o INSERT, que não foi confirmado. A tabela também não tem índice único de CNPJ.

#### F2. Mesma `chave_idempotencia` enviada em paralelo devolve erro em vez de "repetido" (gravidade baixa/média)
**Passos:** enviar 4 `POST /api/clientes/novo` simultâneos com a chave `e2-api-concorrente-0001`.

**Esperado:** 1 resposta 201 e as demais 200 com `repetido: true` (mesmo cliente), sem novo aviso.

**Observado:** 1 resposta 201 e 3 respostas 409 "Já existe um registro com esses dados (valor duplicado)."

O dado ficou íntegro: o índice `uk_clientes_chave_cadastro` impediu o duplicado e houve só 1 par de e-mails. Mas quem reenvia porque a rede falhou ou clica duas vezes recebe uma mensagem de erro enganosa. O reenvio feito depois que o primeiro termina funciona: 200 com `repetido: true`.

#### F3. A análise e a devolução do cadastro respondem com a situação anterior (gravidade média, afeta a tela)
**Passos:**
1. `POST /api/clientes/9/cadastro/analise {"situacao":"CONCLUIDO","observacao":"Cadastro conferido."}` (admin).
2. Repetir com o cliente 10, situação PENDENCIA.

**Esperado:** a resposta traz a situação nova (CONCLUIDO ou PENDENCIA).

**Observado:**
- A resposta traz `"situacao":"EM_ANALISE"`, com a observação antiga.
- O banco grava o valor novo: `SELECT cadastro_situacao FROM clientes WHERE id=9` retorna CONCLUIDO.
- Ao mudar o cliente 10 de PENDENCIA para EM_ANALISE, a resposta trouxe `PENDENCIA`, ou seja, sempre um passo atrás.

**Causa provável:** `mudarSituacao` chama `cadastroDoCliente`, que usa `getPool()` (outra conexão) antes do COMMIT da transação.

**Efeito na tela:** depois de "Apontar pendência" na ficha `/cliente/9`, o quadro mostrou "Com pendência", mas o selo do cabeçalho continuou "Cadastro: Em análise" até recarregar a página. O mesmo aconteceu na devolução feita pelo representante.

#### F4. O histórico de alterações dos destinatários de e-mail não abre (gravidade baixa)
**Passos:** Administração → Notificações → ícone de relógio do quadro "Administração de Vendas".

**Esperado:** a lista de alterações dos destinatários.

**Observado:**
- O modal fica em "Carregando..." para sempre.
- Na rede: `GET /api/admin/historico/notificacao_destinatarios/ADM_VENDAS → 404 "Rota não encontrada"`.
- A rota do histórico só aceita id numérico (`[0-9]{1,20}`), mas a trilha é gravada com `entidade_id='ADM_VENDAS'` ou `'FINANCEIRO'`.
- A trilha existe no banco: `cadastro_eventos` tem 1 evento para ADM_VENDAS e 9 para FINANCEIRO. Só não é exibida.

#### F5. O nome do anexo perde o início quando a categoria tem "/" (gravidade baixa)
**Passos:** na tela /clientes → Novo cliente → Anexos, enviar um arquivo na linha "Contrato Social e/ou Certificado de MEI".

**Esperado:** o nome guardado e exibido é "Contrato Social e/ou Certificado de MEI - contrato_social_e2.pdf", ou outro que preserve a categoria.

**Observado:** `anexos.nome_original` = "ou Certificado de MEI - contrato_social_e2.pdf". O mesmo nome aparece na aba Anexos da ficha e no e-mail ("Anexos: ou Certificado de MEI - ...").

### Detalhes por cenário

#### 1. Árvore (Passou)
**Visibilidade por perfil** (período padrão de 11/12/2025 a 11/12/2026):

| Perfil | O que vê |
|---|---|
| Admin | Grupo A (polos 3 e 4), Grupo B (polo 6) e "Sem grupo" (1, 2, 5, 7 e os clientes novos) |
| Gerente | Grupo A e "Sem grupo" com HML-A3 |
| rep_a | Grupo A e "Sem grupo" com HML-A3 |
| rep_b | Grupo B (polo 6) e "Sem grupo" com HML-B2 |

Ninguém vê polos de fora da própria carteira. A árvore traz `permissoes` coerentes com o perfil (`gerir_grupos` e `vincular_polos` = false para representantes).

**Totais:**
- Grupo A: 2 polos, 4 compras, R$ 24.920,00 (21.000 + 3.920).
- "Sem grupo" do admin: 4 polos, 4 compras, R$ 14.275,60.
- As somas consideram só o que está visível.
- O pedido de 10/12/2025 (1 dia fora do período) não entrou.

**Período:**
- De 01/01/2025 a hoje: Fortaleza fica com 4 compras e R$ 46.550,00 (inclui o pedido antigo de 15/06/2025).
- Só maio/2026: aparece apenas Sobral, com R$ 3.440,00.
- Datas inválidas ou invertidas retornam 400 com mensagem clara.

**Busca:** funciona por nome do polo ("A2"), cidade ("Jundia") e nome do grupo. O rep_a buscando "B1" não recebe nada.

**Tela /grupos:** mostra Grupo → Polo → produtos ("Produtos mais comprados no período", com unidades e valores). O link "Abrir polo" leva a `/cliente/3?aba=compras`.

#### 2. Visão do polo (Passou)
**Fortaleza (HML-A1, id 3):**
- Ranking por quantidade: LIQ001 120 un. (R$ 6.000), depois FOR001 75 un. (R$ 15.000).
- Ranking por valor: FOR001 em 1º e LIQ001 em 2º.
- Histórico: F3 pendente (Aguardando aprovação), F4 orçamento, F2 compra e F1 compra.
- O cancelado (F5, 999 un.) não aparece.
- A compra antiga (F6, de 15/06/2025) e a de 10/12/2025 (F7) ficam fora do período padrão e entram com 24 meses.
- O CAF001, que só aparece no pedido pendente, não entra no ranking. Filtrado por ele, mostra só o pedido pendente, com `no_ranking:false`.

**Sobral (HML-A2, id 4):**
- Ranking: LIQ001 48 un. (R$ 2.640) e CAF001 32 un. (R$ 1.280).
- O pedido ERRO_SAP aparece como pendente ("Rejeitado pelo SAP").
- O pedido reprovado não aparece.
- O ranking é exclusivo da unidade: os números diferem dos de Fortaleza.

**Demais verificações:**
- O pedido F2 tem `created_at` NULL. A data usada foi o `criado_em` (20/08/2026), confirmando o COALESCE.
- Clicar no produto (na tela) filtra o histórico do polo com o item destacado. "Ver todos" limpa o filtro.
- Os filtros Compra, Pedido pendente e Orçamento do histórico funcionam.
- Mensagens sobre o histórico anterior ao CRM:
  - Fortaleza: "O CRM tem registros deste polo desde 15/06/2025. Compras anteriores, feitas fora do CRM, ainda não têm origem definida...".
  - HML-A3, sem pedidos: "Nenhum pedido deste polo foi registrado no CRM..." e "Nenhuma compra deste polo no período."
- `produto_id=abc` retorna 400. Um produto inexistente retorna histórico vazio.

#### 3. Dois representantes (Passou)
- Todos os casos abaixo retornam 404 "Cliente não encontrado.":
  - rep_a em `/api/polos/6|7/visao`, `/api/clientes/6/cadastro`, `/api/clientes/6/anexos` e `POST /api/clientes/6/anexos`;
  - rep_b nos polos 3 e 4;
  - gerente no polo 6.
- Na tela, o rep_a abrindo `/cliente/6?aba=compras` vê "Cliente não encontrado.".
- `GET /api/clientes` do gerente lista só HML-A1, A2 e A3.

#### 4. Gestão de grupos (Passou)
- rep_a e rep_b: 403 para criar, renomear e excluir grupo e para vincular polo ("Criar e editar grupos e vincular polos é feito pelo Comercial ou pelo Admin.").
- Gerente pela API:
  - criou o "Grupo de clientes A - rascunho" e o renomeou para "Grupo de clientes A";
  - vinculou os polos 3 e 4;
  - tentar vincular o polo 6 (rep_b) retornou 404;
  - não consegue renomear o Grupo B do admin (404).
- Validações:
  - nome duplicado retorna 409, inclusive com diferença de caixa e espaços;
  - nome vazio retorna 400;
  - excluir grupo com polos retorna 409 "O grupo ainda tem polos...";
  - grupo vazio pode ser excluído (200);
  - grupo inativo recusa vínculo (400 "O grupo está inativo.");
  - grupo inexistente ou excluído retorna 404.
- Pela tela (gerente):
  - criar com nome duplicado mostra "Já existe um grupo com este nome.";
  - criou o "Grupo de clientes C" e vinculou e desvinculou o HML-A3 ("Polo vinculado ao grupo." / "Polo retirado do grupo.");
  - grupo com polos não mostra o botão de excluir.
  - O excluir pela tela usa `confirm()`, que o navegador embutido cancela; por isso o Grupo C ficou criado.
- Auditoria, consultada pelo admin em `/api/admin/historico/...`:
  - `grupo_cliente/1`: CRIADO e ALTERADO, com "antes" e "depois" e o usuário.
  - `polo_grupo/3`: null → 1.
  - `polo_grupo/5`: vincular e desvincular.
  - Grupo temporário: CRIADO e EXCLUIDO.
  - O gerente recebe 403 nessas rotas.

#### 5. Novo cliente (Falhou, por F1, F2 e F5)
**Pela tela (rep_a, /clientes → Novo cliente):**
- Preenchi os campos obrigatórios e anexei 2 PDFs. Os arquivos foram colocados no `input[type=file]` via JavaScript (DataTransfer), porque o seletor de arquivos não abre no navegador embutido. O envio em si foi feito pela própria tela.
- Resultado:
  - toast "Cliente incluído e enviado para análise...";
  - cliente 9 com `vendedor_id=5`, `user_id=5`, EM_ANALISE e `chave_cadastro` gerada pela tela;
  - 2 anexos gravados (`POST /api/clientes/9/anexos` → 201);
  - 1 e-mail por área.
- A seção "Referências comerciais - preenchimento obrigatório" não foi exigida (ver observação de usabilidade).

**Pela API:**
- A chave da tela repetida (com outros dados) devolve 200, `repetido:true`, o mesmo cliente 9 e nenhum aviso novo.
- A mesma chave usada pelo rep_b devolve 409 "Esta chave de envio já foi usada." (sem revelar dados).
- Mandar `vendedor_id:6, user_id:6, cadastro_situacao:"CONCLUIDO"`:
  - o cliente 10 ficou com `vendedor_id=5`, `user_id=5` e EM_ANALISE, ou seja, o navegador não define o dono;
  - com `grupo_id` junto, a inclusão toda retornou 403 (o representante não vincula grupo).
- CNPJ duplicado:
  - de cliente do próprio representante (sem máscara): 409 "Já existe cliente com este CNPJ: E2 Polo Juazeiro (código 9).";
  - de cliente do rep_b: 409 "Este CNPJ já está cadastrado em outra carteira..." (sem revelar dados);
  - pela rota genérica `POST /api/clientes`: também 409.
- Sem CNPJ: 400. Chave inválida: 400.
- Anexo pela API: `POST /api/clientes/10/anexos` → 201.
- Edição: `PATCH /api/clientes/9` (telefone e complemento) e uma tentativa de forjar `vendedor_id` e `cadastro_situacao`. Os 2 campos forjados foram ignorados. `notificacoes` ficou com 9 registros, igual a antes, e nenhum .eml novo foi gerado.

**/novos-clientes:**
- Contadores corretos: rep_a ficou com 9 em análise, 1 com pendência e 1 concluído; o admin vê todos.
- Os filtros por situação funcionam.
- Cada item mostra quem cadastrou, a carteira, a quantidade de anexos e "aviso por e-mail enviado às duas áreas".

#### 6. E-mail (Passou)
- Os destinatários foram configurados na tela (aba Notificações): ADM_VENDAS = adm.vendas@homolog.local e FINANCEIRO = financeiro@homolog.local.
- E-mail inválido ("email-invalido") foi recusado com toast.
- Cada cliente novo gerou exatamente 1 .eml por área (ver contagem abaixo).
- Conteúdo:
  - Assunto: "[CRM] Novo cliente para análise: <nome fantasia>".
  - Corpo: cliente (razão social e fantasia), CNPJ, cidade/UF, grupo, representante da carteira, responsável pelo cadastro e lista de anexos.
  - Link: `http://127.0.0.1:5199/cliente/<id>`.
- Busca da senha em `scratchpad/agente_e2/t/chk_senha.cjs` (texto e base64): 27 arquivos verificados (26 .eml e o log da API), nenhuma ocorrência. O log da API tem só 3 linhas de inicialização.

#### 7. Falhas e nova tentativa (Passou)
**(a) Falha temporária:**
- FINANCEIRO = ocupado.fin@homolog.local; cliente 20 "E2 Falha Temporaria".
- ADM_VENDAS foi enviado. FINANCEIRO ficou PENDENTE, `proxima_tentativa_em` cerca de 1 min depois, com erro "451 4.3.0 ... tente mais tarde".
- Troquei para financeiro@homolog.local. A nova tentativa automática (15:37:31) enviou: ENVIADO, 2 tentativas.
- .eml de "E2 Falha Temporaria": 1 para adm.vendas e 1 para financeiro, sem reenvio da ADM_VENDAS.

**(b) Falha permanente:**
- FINANCEIRO = rejeitar.fin@homolog.local; cliente 21.
- Resultado FALHA "550 5.1.1 ... caixa inexistente". Na aba Notificações, "Falhas (1)" e o selo "Falha: exige intervenção".
- Corrigi o destinatário na tela e cliquei "Reenviar": "Aviso enviado." e "Falhas (0)".
- 1 .eml para financeiro e 1 para adm.vendas.
- Reenviar um aviso já enviado devolve 200 "Este aviso já foi enviado; nada foi reenviado.", sem .eml novo. Na tela, enviados não têm o botão "Reenviar".
- Extra: 4 cliques "Reenviar" em paralelo no mesmo aviso com falha (envio 26) geraram 1 único .eml; as outras 3 respostas foram "Não foi enviado: tente de novo.".
- Extra: com FINANCEIRO = [financeiro@, rejeitar.fin@], o envio inteiro falha e ninguém recebe. Depois da correção e do "Reenviar", sai 1 único .eml, sem duplicidade.

**(c) Sem destinatário:**
- Cliente 8 (rep_b), incluído antes de qualquer destinatário estar configurado.
- As 2 áreas ficaram FALHA "Nenhum destinatário ativo cadastrado para ...", com `proxima_tentativa_em` nulo; a tela mostrou "Falhas (2)".
- Depois de configurar os destinatários e "Reenviar", cada área recebeu 1 .eml.

#### 8. Análise do cadastro (Falhou, por F3)
- Admin na ficha `/cliente/9`:
  - "Apontar pendência" sem observação: recusado ("Descreva a pendência para o representante corrigir."); pela API, 400, inclusive com observação só de espaços;
  - com observação: situação "Com pendência".
- rep_a vê a pendência na ficha (quadro amarelo com o texto) e em /novos-clientes ("Com pendência (1)", com o texto da pendência).
- rep_a anexou o "comprovante_endereco_e2.pdf" pela aba Anexos e clicou "Pendência resolvida: devolver para análise", com observação: situação EM_ANALISE.
- Admin concluiu: situação CONCLUIDO.
- Trilha `cliente_cadastro/9`: CRIADO → PENDENCIA → EM_ANALISE → CONCLUIDO, com usuários e observações.
- Bloqueios:
  - rep_a e gerente em `/cadastro/analise`: 403 "A análise do cadastro é feita pelo Admin.";
  - rep_b devolvendo o cliente 9: 404;
  - devolver sem pendência: 409;
  - analisar cliente que não passou pelo fluxo de inclusão (HML-A1): 409.
- Nenhum e-mail novo: o total de .eml ficou em 26 antes e depois.
- Falhou por F3 (resposta da API e selo do cabeçalho desatualizados).

#### 9. Acessos (Passou)
- Gerente, rep_a e rep_b recebem 403 em:
  - GET e PUT de destinatários;
  - GET de envios;
  - POST processar;
  - POST reenviar;
  - GET tentativas.
- Sem token: 401.
- `GET /api/clientes/cadastros`:
  - rep_a lista só os da carteira dele (9, 10, 11, 15, 16, 17, 19 e depois 20 a 23);
  - rep_b lista só 8 e 18;
  - o gerente lista os da equipe (rep_a);
  - o admin lista todos.

#### 10. Telas (Passou com observações)
- Desktop:
  - /grupos, ficha e aba "Compras do polo" (cards Compra, Pedido pendente e Orçamento; ranking com Por quantidade e Por valor; histórico com selos de classe e de status);
  - /novos-clientes, modal Novo cliente e Administração → Notificações.
- Celular (375 px): /grupos (com busca), "Abrir polo" → Compras do polo, /novos-clientes, Novo cliente e Notificações. Não encontrei quebra de layout.
- O link "Abrir polo" abre `/cliente/<id>?aba=compras` com a aba certa selecionada.

### Observações de usabilidade (não bloqueantes)
1. No celular, o nome do polo na árvore é cortado ("Cliente Homologaç..."). Polos de nome parecido, como A1 e A2, ficam iguais e só se distinguem pela cidade, que também é igual.
2. Na aba Notificações em 800 px, a coluna "Ações" (botão Reenviar) fica fora da área visível e exige rolagem horizontal da tabela. No celular, a tabela inteira depende de rolagem horizontal.
3. O contador de tentativas não conta o reenvio manual:
   - o envio 2 tem 2 registros em `notificacao_tentativas` (SEM_DESTINATARIO e ENVIADO), mas `tentativas=1`;
   - a tela mostra "1 tentativa";
   - na nova tentativa automática, o contador sobe (envio 20 = 2).
4. Nos reenvios simultâneos, os cliques que "perdem" recebem "Não foi enviado: tente de novo.", embora o aviso tenha sido enviado por outro clique. Uma mensagem melhor seria "já está sendo enviado" ou "já foi enviado".
5. A seção "Referências comerciais - PREENCHIMENTO OBRIGATÓRIO" do formulário de novo cliente não é obrigatória na prática: o cliente foi incluído sem preenchê-la.
6. Um nome de grupo que já existe fora da carteira do gerente (ex.: "Grupo de clientes B", do admin) é recusado com "Já existe um grupo com este nome.". Isso revela que o grupo existe, embora o gerente não o veja. É um vazamento pequeno.
7. A ficha abre por padrão na aba "Atendimentos". Só o link "Abrir polo" (`?aba=compras`) abre direto em "Compras do polo".
8. Tela de Notificações: em uma ocasião, o primeiro clique em "Salvar" do Financeiro, logo após salvar o da Adm. de Vendas, não teve efeito; o segundo clique salvou. Não reproduzi de novo.

### Dados criados no banco `crm_teste_agente_e2`
**Pedidos de histórico:** inseridos por SQL (arquivo `scratchpad/agente_e2/t/seed.sql`), com `observacao='E2TESTE'`.

Fortaleza (HML-A1, cliente 3):

| Pedido | Status | Data | Itens | Valor |
|---|---|---|---|---|
| 1001 (E2-F1) | TXT_GERADO | 10/03/2026 | LIQ001 70 + FOR001 40 | R$ 11.500 |
| 1002 (E2-F2) | ENVIADO_SAP | 20/08/2026 (`created_at` NULL) | LIQ001 50 + FOR001 35 | R$ 9.500 |
| 1003 (E2-F3) | AGUARDANDO_APROVACAO | 05/11/2026 | CAF001 10 | R$ 500 |
| 1004 (E2-F4) | orçamento | 01/10/2026 | LIQ001 30 | R$ 1.500 |
| 1005 (E2-F5) | CANCELADO | 01/09/2026 | LIQ001 999 | |
| 1006 (E2-F6) | IMPORTADO | 15/06/2025 | LIQ001 500 + ACE001 5 | |
| 1007 (E2-F7) | PENDENTE_TXT | 10/12/2025 | LIQ001 1 | |

Sobral (HML-A2, cliente 4):

| Pedido | Status | Data | Itens | Valor |
|---|---|---|---|---|
| 1011 | IMPORTADO | 05/05/2026 | LIQ001 48 + CAF001 20 | R$ 3.440 |
| 1012 | PENDENTE_TXT | 07/07/2026 | CAF001 12 | R$ 480 |
| 1013 | ERRO_SAP | 20/11/2026 | FOR001 5 | |
| 1014 | REPROVADO | 10/10/2026 | | |

HML-B1 (cliente 6):

| Pedido | Status | Data | Itens | Valor |
|---|---|---|---|---|
| 1021 | TXT_GERADO | 09/09/2026 | FOR001 9 + ACE001 3 | R$ 2.100 |
| 1022 | orçamento | 15/10/2026 | | R$ 400 |

**Grupos (finais):**
- 1 "Grupo de clientes A" (gerente): HML-A1 e HML-A2.
- 5 "Grupo de clientes B" (admin): HML-B1.
- 9 "Grupo de clientes C" (gerente, vazio).
- Os grupos 4 e 6 foram criados e excluídos durante o teste.

**Clientes novos:** 8 (rep_b), 9 (tela, rep_a, CONCLUIDO), 10 (PENDENCIA), 11, 15, 16, 17 (mesmo CNPJ, F1), 18 (rep_b) e 19 (rep_a, mesmo CNPJ, F1), 20, 21, 22 e 23.

**Anexos:** 1 e 2 (cliente 9, tela), 3 (cliente 10, API) e 4 (cliente 9, tela).

**Destinatários finais:** ADM_VENDAS = adm.vendas@homolog.local; FINANCEIRO = financeiro@homolog.local.

### Contagem final de .eml
26 no total, todos com situação ENVIADO em `notificacao_envios`.

| Destinatário | Quantidade |
|---|---|
| adm.vendas@homolog.local | 13 |
| financeiro@homolog.local | 13 |
| ocupado.fin@, rejeitar.fin@ | 0 (recusados pelo SMTP) |

Por cliente, 1 .eml por área para cada um. A exceção é "E2 ConcDoc", com 3 por área, porque são 3 clientes duplicados (F1).

---

### Reteste das falhas F1 a F5 (11/12/2026, 15:51 a 15:58)
- Ambiente: o mesmo. `GET /api/health` respondeu `crm_teste_agente_e2` depois do reinício da API.
- Login: igual ao do teste original (sessão injetada; a senha não foi exibida).
- Scripts: `t/r1.cjs` (concorrência) e os mesmos `c1`, `c2` e `eml`.

| Item | Resultado | Evidência |
|---|---|---|
| F1. CNPJ duplicado em paralelo | **Passou** | Ver detalhe 1 |
| F2. Mesma chave em paralelo | **Passou** | Ver detalhe 2 |
| F3. Situação nova na resposta e selo atualizado | **Passou** | Ver detalhe 3 |
| F4. Histórico dos destinatários | **Passou** | Ver detalhe 4 |
| F5. Nome do anexo com "/" | **Passou** | Ver detalhe 5 |
| Usabilidade: nomes quebram linha em 375 px | **Passou** | Ver detalhe 6 |
| Usabilidade: "Ações" como 1ª coluna na aba Notificações | **Passou** | Cabeçalho da tabela: AÇÕES, CLIENTE, ÁREA, SITUAÇÃO, DESTINATÁRIOS, DETALHE. O botão Reenviar fica visível em 800 px |
| Usabilidade: contagem de tentativas inclui o reenvio manual | **Passou** | Ver detalhe 7 |
| Usabilidade: cliques simultâneos em Reenviar | **Passou com ressalva** | Ver detalhe 8 |
| Usabilidade: ficha abre em "Compras do polo" | **Passou** | `/cliente/29` e `/cliente/3`, sem `?aba`, abrem na aba "Compras do polo" |
| Regressão do cenário 2 | **Passou** | Ver detalhe 9 |
| Regressão do cenário 6 | **Passou** | Ver detalhe 10 |
| Regressão do cenário 7a | **Passou** | Ver detalhe 11 |
| Limpeza: excluir o "Grupo de clientes C" | **Feito** | `DELETE /api/grupos-clientes/9` (gerente) retornou 200 `{"ok":true}`. Restam os grupos 1 (A) e 5 (B). A trilha do grupo 9 tem CRIADO e EXCLUIDO |

#### Detalhes do reteste

**1. F1 (CNPJ duplicado em paralelo):**
- 3 envios simultâneos do rep_a com o CNPJ 61.585.865/0001-51: 1 resposta 201 (cliente 24) e 2 respostas 409 "Já existe cliente com este CNPJ: RT F1 (código 24)".
- rep_a e rep_b ao mesmo tempo com o CNPJ 47.960.950/0001-21: 1 resposta 201 (cliente 25) e 1 resposta 409 "Este CNPJ já está cadastrado em outra carteira...".
- 5 envios mistos (rep_a e rep_b) com o CNPJ 00.360.305/0001-04: 1 resposta 201 (cliente 26) e 4 respostas 409.
- No banco, um único cliente por CNPJ. Os ids ficaram em sequência, sem buracos.
- Um par de e-mails por cliente.

**2. F2 (mesma chave em paralelo):**
- 4 envios com a chave `rt-f2-chave-0001`: 1 resposta 201 (cliente 27) e 3 respostas 200 com `repetido:true` e o mesmo id 27.
- Saiu 1 único par de e-mails, "RT F2".
- Mesma chave nova enviada pelo rep_a e pelo rep_b ao mesmo tempo: 201 para o rep_a (cliente 28) e 409 "Esta chave de envio já foi usada." para o rep_b, sem revelar dados.

**3. F3 (situação nova na resposta):**
- Pela API, no cliente 24, a resposta trouxe a situação nova em cada passo, igual ao banco:
  - admin, PENDENCIA: a resposta traz PENDENCIA e `pode_devolver=true`;
  - rep_a, devolver: a resposta traz EM_ANALISE;
  - admin, CONCLUIDO: a resposta traz CONCLUIDO.
- O rep_a analisando recebe 403.
- Na tela, no cliente 29:
  - "Apontar pendência" (admin) mudou o selo do cabeçalho para "Cadastro: Com pendência" sem recarregar;
  - "Devolver para análise" (rep_a) mudou o selo para "Cadastro: Em análise" sem recarregar.

**4. F4 (histórico dos destinatários):**
- `GET /api/admin/historico/notificacao_destinatarios/ADM_VENDAS` retorna 200, com o evento `[]` → `["adm.vendas@homolog.local"]`.
- `.../FINANCEIRO` retorna 200 com 9 eventos.
- Um grupo inválido (`OUTRO`) retorna 404. O gerente recebe 403.
- Na tela, o modal "Histórico de alterações – Destinatários: Financeiro" lista os e-mails antes → depois, com data e usuário.

**5. F5 (nome do anexo):**
- Novo cliente pela tela (rep_a, cliente 29), com o arquivo na linha "Contrato Social e/ou Certificado de MEI".
- `anexos.nome_original` = "Contrato Social ou Certificado de MEI - contrato_rt_f5.pdf".
- O mesmo nome aparece nos 2 e-mails.

**6. Nomes em 375 px:** em /grupos, o nome "Cliente Homologação A1 Ltda" quebra em 3 linhas, completo, sem reticências. A coluna de texto ainda é estreita por causa dos dois botões à direita, mas fica legível.

**7. Contagem de tentativas:**
- A API passou a trazer `tentativas_total`. Envio 42: `tentativas_total=2` (ERRO_PERMANENTE e depois ENVIADO manual). O envio antigo 2 também mostra 2.
- A tela mostra "2 tentativas · enviado em ...".
- O campo `tentativas` continua 1; parece ser o contador da fila automática.

**8. Cliques simultâneos em Reenviar:**
- 4 `POST .../envios/42/reenviar` simultâneos: 1 resposta "Aviso enviado." (ENVIADO) e 3 respostas "Este aviso está sendo enviado agora." (situação ENVIANDO).
- Saiu 1 único .eml para financeiro@.
- A mensagem antiga, enganosa ("Não foi enviado: tente de novo."), não aparece mais.
- Ressalva: a mensagem não é "Aviso enviado.", como o esperado informado. Ela é coerente, porque essas respostas voltaram antes de o envio terminar. Um clique feito depois que o envio terminou responde "Este aviso já foi enviado; nada foi reenviado.".

**9. Regressão do cenário 2:**
- Fortaleza (polo 3):
  - por quantidade: LIQ001 120 e FOR001 75;
  - por valor: FOR001 e depois LIQ001;
  - `produto_id=6` mostra só F1 e F2, com o item destacado;
  - com 24 meses entram F6 e F7 (LIQ001 621 e ACE001 5);
  - cancelado e reprovado não aparecem.
- Sobral (polo 4): LIQ001 48 e CAF001 32; ERRO_SAP aparece como pendente.
- A3: mensagem "Nenhum pedido deste polo foi registrado no CRM...".
- Polos de fora da carteira retornam 404.
- Árvore do rep_a: Grupo A com R$ 24.920,00.
- A tela `/cliente/3` mostra os mesmos números.

**10. Regressão do cenário 6:**
- Cada cliente novo do reteste (24 a 31) gerou exatamente 1 .eml por área.
- Conteúdo e link conferidos, ex.: "Abrir no CRM: http://127.0.0.1:5199/cliente/29".
- Nenhuma senha nos 42 .eml nem no log da API: 43 arquivos verificados, 0 ocorrências.

**11. Regressão do cenário 7a:**
- FINANCEIRO = ocupado.fin@; cliente 30 "RT Temporaria".
- ADM_VENDAS foi enviado (1 .eml). FINANCEIRO ficou PENDENTE, com nova tentativa marcada para 15:55:54. Na tela: "Nova tentativa agendada".
- Troquei para financeiro@. A nova tentativa automática às 15:55:54 enviou: ENVIADO, 2 tentativas.
- .eml de "RT Temporaria": 1 para adm.vendas e 1 para financeiro.

#### Dados criados no reteste
- **Clientes do rep_a:**
  - 24 "RT F1" (CONCLUIDO);
  - 25 "RT Corrida a";
  - 26 "RT Mix";
  - 27 "RT F2";
  - 28 "RT F2b";
  - 29 "RT Anexo F5" (criado pela tela; EM_ANALISE depois de pendência e devolução);
  - 30 "RT Temporaria";
  - 31 "RT Reenvio Paralelo".
- **Anexo:** 5 (cliente 29).
- **Grupo de clientes C:** excluído.
- **Destinatários finais:** ADM_VENDAS = adm.vendas@homolog.local; FINANCEIRO = financeiro@homolog.local.

#### Contagem final de .eml (depois do reteste)
42 no total, todos ENVIADO em `notificacao_envios`.

| Destinatário | Quantidade |
|---|---|
| adm.vendas@homolog.local | 21 |
| financeiro@homolog.local | 21 |

---

### Reteste 2 – nova organização das telas

Data: 11/12/2026. Ambiente: frontend http://127.0.0.1:5199, API http://localhost:3398, banco crm_teste_agente_e2. O backend não mudou. Login na tela feito por sessão injetada no localStorage; a senha não foi digitada nem impressa.

**Resultado:** todos os itens passaram, sem falhas. Há 4 observações (O1–O4) no fim desta seção.

#### Resultado por item

| # | Item | Resultado |
|---|---|---|
| 1 | Menu sem "Grupos e polos" e sem "Novos clientes" (admin, gerente, rep_a, rep_b) | Passou |
| 2 | /grupos e /novos-clientes não abrem | Passou |
| 3 | Dashboard, "Grupos de clientes": números por perfil batem com a API | Passou |
| 4 | Dashboard: "Abrir polo" leva à aba Compras do polo | Passou |
| 5 | Dashboard em 375px sem quebra | Passou |
| 6 | Clientes: filtros e contadores de situação batem com GET /api/clientes/cadastros (4 perfis) | Passou |
| 7 | Clientes: filtro por grupo, incluindo "Sem grupo" | Passou |
| 8 | Clientes: coluna "Grupo" | Passou |
| 9 | Clientes: pendência aparece sob o status | Passou |
| 10 | Botão "Grupos" só para Admin e Comercial | Passou |
| 11 | Modal Grupos: criar e renomear o "Grupo de clientes D" | Passou |
| 12 | Novo cliente (gerente) já no Grupo D: coluna, árvore e 1 par de e-mails | Passou |
| 13 | Editar HML-A3 (id 5): vincular ao D e depois remover; histórico polo_grupo/5 | Passou (ver O1) |
| 14 | Excluir grupo com polos é recusado com mensagem | Passou (ver O2) |
| 15 | Excluir grupo vazio com confirmação em 2 passos, sem confirm() | Passou |
| 16 | rep_a vê o grupo só como texto; salvar não muda o grupo e não dá erro | Passou |
| 17 | Novo cliente do rep_a: Sem grupo, EM_ANALISE, 1 par de e-mails | Passou |
| 18 | Regressão: edição normal (telefone) salva e não envia e-mail | Passou |

#### Evidências

**1. Menu.** Links lidos na tela de cada perfil:
- admin: /dashboard, /carteira, /clientes, /pedidos, /aprovacoes, /relatorios, /admin
- gerente: os mesmos, sem /admin
- rep_a e rep_b: Dashboard, Minha carteira, Clientes, Pedidos, Relatórios

**2. Rotas.** /grupos e /novos-clientes mostram "Página não encontrada".

**3. Dashboard.** Números da seção "Grupos de clientes" comparados com `GET /api/grupos-clientes/arvore`, período padrão de 12 meses:

| Perfil | Grupos | Sem grupo |
|---|---|---|
| admin | A: 2 polos · 4 compras · R$ 24.920,00<br>B: 1 polo · 1 compra · R$ 2.100,00 | 25 polos · 4 compras · R$ 14.275,60 |
| gerente | A: 2 · 4 · R$ 24.920,00 | 20 · 0 · R$ 0,00 |
| rep_a | A: 2 · 4 · R$ 24.920,00 | 20 · 0 · R$ 0,00 |
| rep_b | B: 1 · 1 · R$ 2.100,00 | 3 · 0 · R$ 0,00 |

- A seção é só leitura: não tem botões de gestão.
- A busca "A2", feita como rep_a, filtra para Grupo A com 1 polo e 2 compras, R$ 3.920,00. Expandindo o polo aparecem os produtos LIQ001 48 un. e CAF001 32 un.

**4. Abrir polo.** No polo A2, "Abrir polo" abriu /cliente/4?aba=compras, na aba "Compras do polo":
- Compra R$ 3.920,00 (2 documentos)
- Pedido pendente R$ 1.000,00
- ranking LIQ001 / CAF001

**5. Layout em 375px.**
- Medido como rep_a: largura do documento 375 = viewport, e nenhum elemento passa da borda direita.
- Na captura de tela, filtros, períodos, busca e cartões quebram em linhas sem corte.

**6. Contadores de situação.** Valores da API (`contadores`) e da tela (botões de filtro) iguais nos 4 perfis:

| Perfil | Em análise | Com pendência | Concluído | Linhas na tela |
|---|---|---|---|---|
| admin | 18 | 1 | 2 | 28 |
| gerente | 16 | 1 | 2 | 22 |
| rep_a | 16 | 1 | 2 | 22 |
| rep_b | 2 | 0 | 0 | 4 |

- Ao clicar em cada filtro, o número de linhas acompanha. Para rep_a: Em análise 16, Com pendência 1, Concluído 2, Todos 22.

**7. Filtro por grupo.**
- Opções por perfil:
  - admin: Todos, A, B, Sem grupo
  - gerente e rep_a: Todos, A, Sem grupo
  - rep_b: Todos, B, Sem grupo
- Testado como rep_a:
  - "Grupo de clientes A" mostra 2 linhas (Homologação A1 e A2);
  - "Sem grupo" mostra 20 linhas, sem A1 nem A2;
  - Sem grupo + Com pendência mostra 1 linha (cliente 10).

**8. Coluna Grupo.** Mostra "Grupo de clientes A", "Grupo de clientes D" ou "—", coerente com `clientes.grupo_id`.

**9. Pendência.** A linha do cliente 10 mostra "Cadastro: Com pendência" e, abaixo, "Teste E2: falta contrato social.".

**10. Botão Grupos.**
- admin: aparece.
- gerente: aparece.
- rep_a: não aparece.
- rep_b: não aparece.

**11. Criar e renomear.** Feito pelo modal Grupos, como gerente:
- "Novo grupo" → "Grupo D rascunho" → "Criar grupo": POST 201, grupo id 10.
- "Renomear" → "Grupo de clientes D" → "Salvar": nome alterado no banco.
- O histórico `grupo_cliente/10` registra CRIADO e ALTERADO (nome antes e depois).

**12. Novo cliente no Grupo D** (gerente):
- Campo "Grupo de clientes" no formulário com as opções Sem grupo, A, D. Escolhido D.
- Cliente 33 "Cliente RT2 Gerente Grupo D Ltda": grupo_id=10, EM_ANALISE.
- Coluna Grupo mostra "Grupo de clientes D".
- Árvore: D com 2 polos [5, 33] depois do passo 13.
- E-mails: exatamente 1 par, 0045 para adm.vendas@ e 0046 para financeiro@. O corpo traz "Grupo: Grupo de clientes D". Total passou de 44 para 46.

**13. HML-A3 (id 5)**, como gerente, pelo formulário Editar:
- Grupo D → "Cliente salvo".
- Depois Sem grupo → "Cliente salvo".
- `GET /api/admin/historico/polo_grupo/5`:
  - evento 70: null → 10 (16:11:49, Gerente de Teste)
  - evento 71: 10 → null (16:12:15)
- Nenhuma notificação nova (notificacoes continuou em 23).
- Veja O1: para salvar foi preciso preencher campos obrigatórios que o polo de teste não tinha.

**14. Exclusão de grupo com polos.**
- Pela tela: o Grupo A (3 polos) não mostra o botão Excluir. O rodapé do modal diz "Só grupos sem polos podem ser excluídos."
- Pela API:
  - DELETE /api/grupos-clientes/1 (gerente) → 409 "O grupo ainda tem polos. Desvincule os polos ou inative o grupo."
  - DELETE /api/grupos-clientes/10 com polo vinculado (admin) → mesmo 409.
- Corrida pela tela:
  - Com o modal aberto e o D vazio (botão Excluir visível), vinculei o polo 33 ao D pela API.
  - Excluir → Confirmar exclusão → aviso na tela com a mensagem do 409. O grupo não foi excluído.
- Veja O2.

**15. Exclusão de grupo vazio, em 2 passos.** Com o D vazio:
- "Excluir" troca o botão por "Confirmar exclusão" e "Cancelar", na mesma linha. Não abre confirm().
- "Cancelar" volta ao estado anterior; o grupo continua no banco.
- "Excluir" → "Confirmar exclusão" mostra o aviso "Grupo excluído." e o D some do modal.
- Banco: grupos_clientes ficou só com A (1) e B (5).
- Histórico: evento 75 EXCLUIDO.

**16. Representante (rep_a).**
- Editar A1 mostra "Grupo de clientes A (o Comercial ou o Admin define o grupo)" como texto, sem select.
- Editar o cliente 29, que vinculei ao Grupo A pela API para o teste, e trocar o telefone: "Cliente salvo", PATCH 200. grupo_id continuou 1.
- PATCH direto na API com `grupo_id:null` e com `grupo_id:5`: 200 nos dois, e grupo_id continuou 1. O campo é ignorado sem erro.

**17. Novo cliente do rep_a.**
- O formulário mostra "Sem grupo (o Comercial ou o Admin define o grupo)".
- Cliente 32 "Cliente RT2 Rep Novo Ltda": vendedor 5, grupo_id NULL, EM_ANALISE.
- Mensagem na tela: "Cliente incluído e enviado para análise...".
- E-mails: 1 par, 0043 para adm.vendas@ e 0044 para financeiro@. Total passou de 42 para 44.

**18. Regressão da edição normal.**
- Telefone do cliente 29 trocado pela tela (rep_a): salvo.
- O mesmo vale para as edições do item 13.
- notificacoes continuou em 21 e os .eml em 42 depois de 12 s (ciclo da fila de 10 s).

#### Observações (não são falhas, mas precisam de decisão)

**O1. Para mudar o grupo pela tela é preciso ter o cadastro completo.**
- Passos: como gerente, Clientes → Editar "Cliente Homologação A3 Ltda" (polo de teste sem CNPJ, IE, tributação, capital/interior e telefone) → Grupo D → Salvar alterações.
- Observado: o navegador bloqueia o envio ("Preencha este campo." no CNPJ). Nada é salvo e não há aviso de que só o grupo mudaria.
- Para concluir o item 13, preenchi CNPJ 61.337.042/0001-07, IE ISENTO, SIMPLES NACIONAL, INTERIOR e telefone (19) 3000-0003.
- Impacto: o modal diz "Para colocar um polo num grupo, edite o cliente". Esse passa a ser o único caminho na tela, já que a tela antiga de grupos saiu.
- Risco: não sei se há clientes reais (importados do SAP ou antigos) com cadastro incompleto. Se houver, o Comercial não consegue agrupá-los sem completar o cadastro.

**O2. O modal Grupos não se atualiza depois da recusa (409).**
- Depois do 409 no teste de corrida, o Grupo D continuou como "0 polos" e com o botão Excluir, mesmo 4 s depois.
- Só atualizou ao fechar e abrir o modal.
- O aviso com a mensagem certa aparece, então é só uma questão visual.

**O3. Sobra um comentário no código.** `frontend/src/routes/_authenticated/clientes.tsx:137` ainda cita "Novos clientes" (`?novo=1`). É só comentário: não há link nem rota para /novos-clientes no frontend (busca em src/).

**O4. Excluir cliente ainda usa confirm().** Na tela Clientes, o botão "Deletar" da linha do cliente abre um confirm(). Isso está fora do escopo do pedido, que trata da exclusão de grupo. Um clique acidental meu no Deletar do cliente 3 foi cancelado automaticamente pelo painel e o cliente continua ativo.

#### Dados criados ou alterados no Reteste 2
- **Grupo de clientes D (id 10):** criado, renomeado e excluído no fim. Estava vazio.
- **Cliente 32** "Cliente RT2 Rep Novo Ltda" (rep_a): Sem grupo, EM_ANALISE.
- **Cliente 33** "Cliente RT2 Gerente Grupo D Ltda" (gerente): criado no D e movido para Sem grupo antes da exclusão do D. EM_ANALISE.
- **Cliente 5 (HML-A3):** recebeu CNPJ, IE, tributação, capital/interior e telefone (ver O1). Grupo final: Sem grupo.
- **Cliente 29:** passou para o Grupo de clientes A (pela API, como admin) e o telefone mudou para (88) 3600-1111.
- **Grupos finais:** A (polos 3, 4, 29) e B (polo 6).

#### Contagem final de .eml (depois do Reteste 2)
46 no total.

| Destinatário | Quantidade |
|---|---|
| adm.vendas@homolog.local | 23 |
| financeiro@homolog.local | 23 |

---

### Reteste 3 – correções O1 e O2

Data: 11/12/2026. Mesmo ambiente e mesmas regras: sessão injetada, senha não digitada nem impressa.

**Resultado:** todos os itens passaram, sem falhas.

| # | Item | Resultado |
|---|---|---|
| O1a | Coluna "Grupo" virou lista de seleção para Admin e gerente; vincula e retira o polo na hora, sem abrir o cadastro, mesmo com cadastro incompleto | Passou |
| O1b | Mensagem de sucesso, árvore do Dashboard e trilha polo_grupo atualizadas; nenhum e-mail | Passou |
| O1c | rep_a: coluna continua só texto | Passou |
| O1d | Gerente não consegue mexer em polo fora da equipe | Passou |
| O2 | Modal Grupos se atualiza sozinho depois de uma recusa 409 | Passou |
| O3 | Comentário corrigido | Passou |
| O4 | Fora do escopo; fica como observação | — |

#### Evidências

**O1a / O1b, como gerente, com HML-A2 (id 4, sem CNPJ e sem IE).**
- Coluna Grupo de A2 → "Sem grupo":
  - aviso "Polo retirado do grupo.", sem modal;
  - banco: grupo_id NULL, cnpj continua NULL;
  - Dashboard do gerente: A 2 polos · 2 compras · R$ 21.000,00; Sem grupo 22 · 2 · R$ 3.920,00 (igual à API).
- Coluna → "Grupo de clientes A":
  - aviso "Polo vinculado ao grupo.";
  - árvore volta a A [3, 4, 29] · 4 compras · R$ 24.920,00.
- Trilha `polo_grupo/4`:
  - evento 76: 1 → null (16:17:20, Gerente de Teste)
  - evento 77: null → 1 (16:17:44)

**O1a / O1b, como admin, com o cliente 10 "E2 API Forjado"** (sem IE e sem telefone, cadastro em PENDENCIA):
- Opções da coluna: Sem grupo, A, B.
- Sem grupo → Grupo A: "Polo vinculado ao grupo.".
  - Dashboard do admin: A 4 polos · 4 compras · R$ 24.920,00.
  - Dashboard do rep_a: A 4 polos; Sem grupo 19.
  - A pendência continua visível na linha.
- Grupo A → Sem grupo: "Polo retirado do grupo.".
- Trilha `polo_grupo/10`:
  - evento 78: null → 1 (Admin de Teste)
  - evento 79: 1 → null
- E-mails: notificacoes continuou em 23 e os .eml em 46 (23 + 23), mais de 10 s depois (ciclo da fila).

**O1c, como rep_a.**
- Nenhum `<select>` na tabela (0).
- Com o cliente 10 no Grupo A, a coluna mostra o texto "Grupo de clientes A".
- Não aparece o botão "Grupos".
- API: `PUT /api/polos/10/grupo` → 403 "Criar e editar grupos e vincular polos é feito pelo Comercial ou pelo Admin."

**O1d, como gerente.**
- A lista tem 24 clientes e não inclui HML-B2 (7) nem B1 (6), que são do rep_b, fora da equipe.
- As opções da coluna são só Sem grupo e A.
- Pela API:
  - `PUT /api/polos/7/grupo {grupo_id:1}` → 404 "Cliente não encontrado."
  - `PUT /api/polos/6/grupo {grupo_id:null}` → 404 "Cliente não encontrado."
  - `PUT /api/polos/10/grupo {grupo_id:5}` (Grupo B, fora da visão dele) → 404 "Grupo não encontrado."
- Nada mudou no banco.

**O2, como admin.**
- Criei pelo modal o grupo temporário "Grupo de clientes E (teste O2)" (id 11): "0 polos" e botão Excluir.
- Com o modal aberto, vinculei o polo 10 ao E pela API.
- "Excluir" → "Confirmar exclusão":
  - aviso "O grupo ainda tem polos. Desvincule os polos ou inative o grupo.";
  - a linha do E passou sozinha para "1 polo na sua carteira", só com "Renomear" e sem Excluir;
  - a coluna Grupo do cliente 10 na lista também passou para "Grupo de clientes E (teste O2)".
- Limpeza:
  - cliente 10 → Sem grupo pela coluna;
  - E excluído pelo modal em 2 passos ("Grupo excluído.").
- O texto de ajuda do modal agora diz "escolha o grupo na coluna 'Grupo' da lista de clientes (ou no cadastro do cliente)".

**O3.** A busca por "Novos clientes" e "novos-clientes" em frontend/src não encontra nada.

**O4.** Sem mudança. "Deletar" na linha do cliente ainda usa confirm(); fica como observação, fora do escopo.

#### Estado final
- Grupos: A (polos 3, 4, 29) e B (polo 6), como antes. O grupo E (id 11) foi criado e excluído; o cliente 10 voltou a Sem grupo.
- E-mails: 46 .eml (23 adm.vendas@homolog.local, 23 financeiro@homolog.local), todos ENVIADO. Nenhum e-mail foi gerado neste reteste.

