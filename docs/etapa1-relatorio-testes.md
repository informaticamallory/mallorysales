# Etapa 1: relatório do agente de testes

Cópia do relatório do agente de testes separado (ambiente isolado `crm_teste_agente_e1`, já removido).
A senha dos usuários de teste não consta deste arquivo.

# Relatório de testes — Etapa 1 (Perfis, menus e cadastros do Admin)

- **Agente:** agente de testes independente (não o implementador).
- **Data do sistema:** 11/12/2026.
- **Ambiente:**
  - API em http://localhost:3398, banco `crm_teste_agente_e1` (confirmado por `/api/health`).
  - Frontend em http://127.0.0.1:5199.
  - `db_crm` e `db_crm_homolog` não foram lidos nem alterados.
- **Método:**
  - Caixa-preta pela API, com scripts Node que leem a senha do arquivo e nunca a imprimem.
  - Telas no navegador embutido, com a sessão injetada em `localStorage.crm_sessao`.
  - Conferência no banco por SQL de leitura.
  - Li o código só para descobrir os formatos de payload e as rotas. Todo resultado abaixo foi observado em execução.

## Resumo

| # | Item | Resultado | Motivo / observação |
|---|------|-----------|---------------------|
| 1 | Menu e rotas | **Passou** | Ressalva: no celular o nome do perfil não aparece (ver Usabilidade). |
| 2 | Carteira e ficha (Visão 360°) | **Passou** | Na API ainda existem rotas de agenda e retorno (ver Observações). |
| 3 | Permissões no backend | **Passou** | 68 de 68 chamadas responderam 403; checksums das tabelas iguais antes e depois; isolamento ok. |
| 4 | Representantes (LANDIX) | **Falhou** | Desvincular o Comercial pela tela não funciona (falha F1). Os demais pontos passaram. |
| 5 | Produtos (+ NCM) | **Passou** | — |
| 6 | Preços | **Passou** | — |
| 7 | NCM e IPI por vigência | **Passou** | — |
| 8 | CBS e IBS | **Passou** | — |
| 9 | Regressão | **Passou** | — |
| 10 | Celular (emulação 375x812) | **Passou** | Por emulação; ressalvas de usabilidade abaixo. |

## Falhas

### F1 — "Sem Comercial responsável" não desvincula o representante (item 4)

**Severidade: alta.** O Comercial continua vendo a carteira e aprovando pedidos de um representante que o Admin acredita ter desvinculado. A tela não dá nenhum erro, e o histórico não registra nada.

**Passos (tela, Admin):**
1. Administração > Representantes (LANDIX) > Editar "Representante Teste B".
2. Em "Comercial responsável", escolher "Gerente de Teste" e Salvar.
   - Funcionou: `gerente_id` = 7, e o Comercial passou a ver HML-B1 e HML-B2.
3. Editar de novo, escolher "Sem Comercial responsável" e Salvar.

**Esperado:**
- `gerente_id` = NULL.
- O Comercial deixa de ver HML-B1 e HML-B2.
- O histórico registra a mudança.

**Observado:**
- `PATCH /api/users/6` respondeu **200 OK**.
- A lista continuou mostrando "Gerente de Teste" na coluna Comercial / Equipe.
- No banco, `usuarios.gerente_id` continuou **7**.
- `GET /api/carteira` com o token do Comercial continuou trazendo `["HML-A1","HML-A2","HML-A3","HML-B1","HML-B2"]`.
- Nenhum evento novo em `cadastro_eventos` (o último evento do usuário 6 era o vínculo `null -> 7`).

**Causa provável (reproduzida pela API):**
- A tela envia `gerenteId: null`.
- O backend lê `body.gerenteId ?? body.gerente_id`, e `null ?? undefined` vira `undefined`, que o backend trata como "não alterar".
- Prova:

  | Corpo enviado | Resultado |
  |---|---|
  | `{gerenteId: null}` | 200, `gerenteId` continua 7 |
  | `{gerente_id: null}` | desvincula |
  | `{gerenteId: ''}` | desvincula |

- O mesmo vale para trocar o perfil de Representante para outro: a tela manda `gerenteId: null` e o vínculo antigo fica.

## Evidências por item

### 1. Menu e rotas — Passou
- **Menu por perfil (desktop):**

  | Perfil | Itens |
  |---|---|
  | Admin | Dashboard, Minha carteira, Clientes, Pedidos, Aprovações, Relatórios, Administração |
  | Comercial | os mesmos, sem Administração |
  | Representante | Dashboard, Minha carteira, Clientes, Pedidos, Relatórios |

  Nenhum perfil tem Roteiro do dia, Agenda ou Integração SAP.
- **URLs antigas:**
  - Admin: `/agenda`, `/roteiro` e `/visita/1` levaram a `/carteira`; `/integracao` levou a `/admin`.
  - Representante: `/agenda` e `/visita/1` levaram a `/carteira`.
  - Representante em `/integracao`: foi para `/admin` e viu a tela "Acesso restrito". Não é tela de erro.
- **Links:** nenhum link ou botão com agenda, roteiro, visita, retorno ou "próxima" na Carteira nem na ficha. O único link da ficha leva a `/carteira`.
- **Cabeçalho (desktop):** "Admin · teste_admin", "Comercial · teste_gerente", "Representante · teste_rep_a".

### 2. Carteira e ficha — Passou
- **Abas da ficha:** Histórico, Pedidos e orçamentos, Anexos, Dados. Não há aba "Retornos" nem "próxima ação".
  - O cliente A3 tem um retorno pendente criado por mim pela API, e mesmo assim nada aparece na tela.
  - O cliente A1 tem um retorno antigo atrasado (09/12) que também não aparece.
- **Registrar atendimento:**
  - Campos: Canal, Resultado, Motivo (só para "Sem venda"), Data e hora, Observações. Não há campo de próximo contato.
  - "Sem venda" sem motivo bloqueou com "Informe o motivo da não venda.".
  - Com o motivo, gravou `interacoes.id=4`: SEM_VENDA, motivo 1, `data_hora` 2026-12-11 12:04, observação, e nenhum retorno criado.
- **Histórico:** passou de (1) para (2) e mostra o novo atendimento uma vez. O atendimento antigo do seed (06/12/2026) continua visível. No celular gravou o id 5, também uma vez.

### 3. Permissões — Passou
- **Rotas testadas** com os tokens de `teste_gerente` e `teste_rep_a`, em leitura e gravação:
  - `/api/users` (GET, POST, PUT, PATCH);
  - todas as `/api/admin/*`: histórico, produtos, tabelas-preco, itens, ncm, ipi, cbs-ibs, incluindo DELETE;
  - `/api/produtos` (POST, PUT, PATCH, DELETE).
- **Resultado:**
  - 68 de 68 responderam **403**.
  - `CHECKSUM TABLE` de usuarios, produtos, tabelas_preco, tabela_preco_itens, ncm, ncm_ipi_vigencias, aliquotas_cbs_ibs e cadastro_eventos ficou idêntico antes e depois.
  - O usuário `agt_hack` não foi criado.
- **Isolamento de carteira:**
  - rep_b recebeu **404** em: ficha do A1, PUT do cliente A1, interação no A1, GET/PUT/cancelar/solicitar aprovação/PDF do pedido 10 de rep_a, opções do pedido do A1, criar pedido para o A1, anexos e repetir último pedido.
  - rep_b recebeu **403** em DELETE do pedido e em aprovar (essas ações são exclusivas de outros perfis).
  - Nada mudou no banco.
  - rep_a recebeu 404 na ficha do B1.
  - O Comercial viu o A1 e o pedido 10 de rep_a (200). No B1 recebeu 404, tanto no GET quanto no PUT.
  - Carteiras: rep_a = A1, A2, A3; rep_b = B1, B2; Comercial = A1, A2, A3.

### 4. Representantes (LANDIX) — Falhou (F1)
- **Passou:**
  - **Criar:**
    - API: `agt_rep_c` com LANDIX AGT-LDX-01 e SAP AGTC (201).
    - Tela: `agt_rep_e` com SAP AGTE, LANDIX AGT-LDX-E e Comercial "Gerente de Teste".
  - **Editar:** LANDIX de AGT-LDX-01 para AGT-LDX-02 (200).
  - **LANDIX repetida:** 409 nas variações exata, minúscula e com espaços, tanto ao criar quanto ao editar. Na tela aparece "Já existe usuário com este login, e-mail, código SAP ou referência LANDIX.".
  - **Código SAP preservado:** rep_b editado (só LANDIX, e depois formulário completo sem o código SAP) manteve `TRB`.
  - **Vincular:** muda a visão do Comercial na requisição seguinte, e `/api/auth/me` do Comercial continua 200 (a sessão não cai).
  - **Validações:** vincular a um Representante ou a si mesmo dá 400 com mensagem clara.
  - **Carteira na lista:** "3 cliente(s)" para rep_a, "2 cliente(s)" para rep_b e br1, "0" para os novos.
  - **Histórico:** registra CRIADO e ALTERADO com antes e depois. A troca de senha aparece só como `senha: alterada`.
    - Varri `cadastro_eventos` e a resposta da API: não contêm a senha em claro nem o hash.
    - `GET /api/users` também não traz senha nem hash.
- **Falhou:** desvincular pela tela (F1).

### 5. Produtos (+ NCM) — Passou
- **NCM:** 8509.40.10 e 8516.60.00 criados (201). NCM duplicado deu 409; NCM com 4 dígitos deu 400.
- **Produto com NCM:**
  - Criado pela API (AGT-P1) e pela tela (AGT-P3).
  - NCM 99999999 foi recusado: 404 na API e "NCM não cadastrado" na tela.
  - Código repetido deu 409, inclusive em minúsculas e contra código legado (LIQ001).
- **Editar e inativar:**
  - Editar descrição e NCM deu 200; editar para código repetido deu 409.
  - CAF001 inativado: deixou de aparecer em `GET /api/comercial/opcoes-pedido?cliente_id=3` do rep_a (antes aparecia).
  - Avaliar um pedido com ele dá "não tem preço na tabela do cliente ou está inativo".
- **Histórico:** CRIADO e ALTERADO com `antes` e `depois` campo a campo (ex.: `{ativo:1} -> {ativo:0}`, `{ncm_codigo:null} -> {ncm_codigo:"85166000"}`).

### 6. Preços — Passou
- **Incluir e alterar:**
  - AGT-P1 incluído na Tabela Homologação a R$ 100,00, desconto máximo 10%.
  - LIQ001 de 289,90 / 8% para 300,00 / 5%.
  - LIQ002 de 159,90 para 170,50.
- **Valores inválidos recusados (400):** preço 0, preço -5, desconto 100,01, desconto 150, desconto -1, preço "abc", preço com 3 casas, preço vazio, e preço ativo para produto inativo.
- **Pedido novo usa o preço novo:**
  - AGT-NOVO1 (API): LIQ001 300,00, LIQ002 170,50, AGT-P1 100,00; total R$ 1.211,50.
  - Na tela "Novo pedido", LIQ001 aparece a R$ 300,00 / 5%. O PDF do novo pedido mostra os mesmos valores.
- **Pedidos já gravados não mudaram:**
  - `pedido_itens` e `pedidos` (todas as linhas, todos os campos de valor) ficaram idênticos antes e depois.
  - A API dos pedidos 10, 11 (rascunho) e 2 devolve os mesmos valores. O pedido 10 continua com LIQ001 289,90 e LIQ002 159,90, total 1.059,50.
  - O texto do PDF do pedido 10 ficou idêntico antes e depois.
- **Inativar tabela usada:**
  - API: 409 com "5 cliente(s) ativo(s) usam esta tabela... Confirme para inativar." e `exige_confirmacao: true`; a tabela continuou ativa.
  - Tela: aviso com o botão "Inativar mesmo assim". Cancelei, e a tabela continuou ativa.
  - Uma tabela sem clientes foi inativada direto (200).
- **Histórico:** preço com antes e depois (`preco_base 289.9 -> 300`, `desconto 8 -> 5`); tabela com CRIADO e ALTERADO.

### 7. NCM e IPI por vigência — Passou
- **Encerramento automático:**
  - A (3,25% desde 01/01/2026, sem fim) + B (6,5% desde 01/01/2027, sem fim): A foi encerrada em **31/12/2026**.
  - Na tela: 6,5% desde 01/03/2027 encerrou a anterior em 28/02/2027.
- **Sobreposição recusada (409):** período dentro de A, sem fim começando dentro de A, e sem fim começando antes de A. Também recusou fim anterior ao início, alíquota acima de 100, 5 casas decimais e data inválida.
- **Vigência iniciada (A):**
  - Mudar alíquota ou início deu 409.
  - Mudar observação deu 200, mesmo reenviando a alíquota e o início iguais.
  - Mudar o fim deu 200; o fim sobrepondo B deu 409.
- **Vigência futura (B):** alíquota alterada (200).
- **Exclusão:**
  - Só a futura foi excluída (200).
  - Iniciada, encerrada e "começando hoje" deram 409.
  - Na tela, as iniciadas só oferecem "Encerrar ou anotar"; as futuras oferecem "Editar" e "Excluir vigência futura".
- **Histórico:** registra CRIADO, ENCERRADO (com o motivo "nova vigência"), ALTERADO (antes e depois) e EXCLUIDO (com o registro completo).

### 8. CBS e IBS — Passou
- **Independência entre geral e NCM:**
  - CBS geral vigente coexiste com CBS do NCM 8509.40.10 no mesmo período, e com IBS geral no mesmo período (201).
  - A sobreposição na mesma chave (CBS do mesmo NCM) deu 409.
- **Recusas:**
  - Tributo ICMS ou vazio: 400 "Informe o tributo: CBS ou IBS.".
  - 5 casas decimais, na criação e na alteração: 400. 4 casas (0,1234) foi aceita.
  - Alíquota negativa: 400. NCM inexistente: 404.
  - Filtro com tributo inválido: 400.
- **Filtro "vigentes hoje":** na API (`situacao=VIGENTE`) e na tela, trouxe só as 3 vigentes e excluiu as 2 futuras. Os filtros por tributo e por "geral" também funcionaram.

### 9. Regressão — Passou
- **Pedido do representante pela tela:**
  - Cliente A2, Tabela Homologação, LIQ001 com qtd 2 a R$ 240,00 (preço de tabela 300,00, mínimo 285,00).
  - A tela mostrou "Desconto acima de 5% (min. R$ 285,00): precisa de aprovação". Gravei com "Solicitar aprovação e gravar" e justificativa.
  - Pedido AGT-TELA1 (id 13) ficou "Aguardando aprovação".
- **Aprovação:**
  - O Comercial viu o pedido na tela Aprovações, com a regra "Desconto acima do máximo", e aprovou.
  - Banco: `pedido_aprovacoes` APROVADO por 7; pedido em `PENDENTE_TXT`; item com `preco_tabela` 300,00, `preco_unitario` 240,00, desconto 20%.
- **Pedidos antigos:**
  - 2, 6, 8 e 9 abrem pela API (200, itens presentes) e geram PDF (200, `application/pdf`).
  - O pedido #3 abre pela tela, em "Visualizar".
- **Carga SAP:**
  - `POST /api/sap/cadastros/processar` como Admin: **409** "A carga de cadastros do SAP está suspensa: produtos, preços e demais cadastros são mantidos no CRM pelo Admin.".
  - `/api/sap/cadastros/enviar` também deu 409.
  - Representante: 403. `sap_cargas` continuou com 0 linhas.

### 10. Celular (emulação 375x812) — Passou
- **Representante:**
  - Carteira e ficha sem rolagem horizontal da página (`scrollWidth` = 375); os cards e o botão "Registrar atendimento" ocupam a largura.
  - O formulário de atendimento coube na tela e gravou.
  - O menu abre pelo botão "Abrir menu".
- **Admin:** a Administração abre nas 5 abas, rola na vertical, e a página não estoura a largura. As tabelas rolam na horizontal dentro do próprio card.

## Observações de usabilidade (não são falhas)
1. **Celular, nome do perfil:** no celular o perfil ("Representante · teste_rep_a") fica oculto no cabeçalho, que mostra só o avatar "RT", e também não aparece no menu lateral.
2. **Celular, Administração:**
   - A aba ativa (ex.: "CBS e IBS") fica fora da área visível da barra de abas.
   - Colunas como Ref. LANDIX, Ações e Situação exigem rolagem horizontal dentro da tabela.
3. **Desktop, 1024 px:**
   - Em Pedidos, a coluna Ações ("Visualizar") fica fora da área visível, e clicar na linha não abre o pedido.
   - Em NCM e IPI, o ícone de histórico se sobrepõe ao código do NCM no cabeçalho do detalhe.
   - A tabela de Produtos corta a coluna Código.
4. **Mensagem de LANDIX repetida:** é genérica ("login, e-mail, código SAP ou referência LANDIX"); não diz qual campo conflitou.
5. **Histórico mostra nomes técnicos:** `gerente_id`, `referencia_landix`, `ativo: 1`, `perfil: VENDEDOR`, e `vazio` para null.
6. **Mensagens com concordância errada:**
   - "O preço inválido." (deveria ser "Preço inválido.");
   - "O início da vigência inválida (use AAAA-MM-DD).".
7. **Produto inativo identificado pelo id:** ao avaliar um pedido com produto inativo, a mensagem diz "O produto 9 não tem preço..." em vez do nome.
8. **Representante em `/integracao`:** cai em "Administração — Acesso restrito". Funciona, mas seria mais natural redirecionar para a Carteira.

## Outras observações técnicas (fora dos critérios, verificadas)
- **Agenda e roteiro ainda ativos na API:**
  - `GET /api/agenda` e `GET /api/roteiro` respondem 200.
  - `POST /api/carteira/clientes/:id/interacoes` com `proxima_acao` ainda cria retorno (criou `retornos.id=6`).
  - As telas não usam nada disso, mas os dados ficam ocultos e acumulam (retornos antigos pendentes ou atrasados continuam no banco).
- **Rota legada `/api/produtos` grava sem histórico:**
  - O Admin ainda cria, altera e **exclui fisicamente** produtos por ela (POST 201, PUT 200, DELETE 200).
  - Não gera nenhum evento em `cadastro_eventos` e não valida NCM.
  - Isso contorna o histórico exigido no item 5. Testei com um produto descartável (AGT-LEG1), que foi criado e excluído.
- **NCM inexistente:** responde 404 (não 400). É recusado do mesmo jeito.

## O que foi emulação e o que não foi testado
- **Celular:** só emulação no navegador embutido (375x812, user agent Android). Não houve aparelho físico, teclado virtual nem rede móvel.
- **Não testado:**
  - Envio de pedido ao SAP e geração de TXT.
  - E-mail do pedido.
  - Anexos.
  - Relatórios e Dashboard.
  - Telas legadas `/clientes`, `/contatos` e `/pipeline`.
  - Concorrência (dois Admins editando a mesma vigência).
  - Reativar a tabela após inativação confirmada: não confirmei a inativação da tabela em uso, para não quebrar os clientes de teste.
  - Exclusão de produto usado em pedido pela rota legada.
  - Ordenação e paginação com volume.
- **Edição de produto e preço pela tela:** só criação e validação. A edição foi pela API.
- **CBS e IBS pela tela:** testei listagem e filtro; criação e validação foram pela API.

## Dados criados no banco `crm_teste_agente_e1`
- **Usuários:**
  - `agt_rep_c` (id 8, LANDIX AGT-LDX-02, SAP AGTC, senha trocada uma vez).
  - `agt_rep_e` (id 13, LANDIX AGT-LDX-E, SAP AGTE, Comercial = teste_gerente; criado pela tela com uma senha descartável).
  - Alterações em `teste_rep_b`: LANDIX = AGT-LDX-B; `gerente_id` vinculado e depois desvinculado pela API, hoje NULL.
- **NCM:** 85094010 e 85166000.
- **Produtos:**
  - AGT-P1 (id 11, NCM 85166000) e AGT-P3 (id 12, NCM 85094010).
  - CAF001 (id 9) recebeu NCM 85166000 e foi **inativado**.
  - AGT-LEG1 (id 13) foi criado e excluído.
- **Preços na Tabela Homologação (id 2):**
  - LIQ001 = 300,00 / 5% (era 289,90 / 8%).
  - LIQ002 = 170,50 (era 159,90).
  - AGT-P1 = 100,00 / 10%.
- **Tabela de preço:** "AGT Tabela Teste" (id 3), criada e inativada.
- **IPI:** ids 1 a 7 (o id 5 foi excluído). **CBS/IBS:** ids 1 a 5.
- **Pedidos:**
  - 10 AGT-BASE1 (aguardando aprovação);
  - 11 rascunho (cliente A2);
  - 12 AGT-NOVO1 (aguardando aprovação);
  - 13 AGT-TELA1 (aprovado, PENDENTE_TXT).
- **Interações e retornos:** interações 3 (A3, via API, com `proxima_acao`), 4 (A1, tela) e 5 (A1, celular); retorno 6 (A3, criado pela API).
- **Eventos:** 40 registros em `cadastro_eventos`.
- **Sessões:** várias, criadas por login nos scripts. As usadas no navegador (Admin, Comercial, rep_a) foram encerradas: Admin pelo botão "Sair", as outras por `/api/auth/logout`. As demais expiram sozinhas.
- **Arquivos** em `C:\Users\egoncalves\AppData\Local\Temp\claude\s\606405452604\scratchpad\agente_e1\`:
  - scripts `*.mjs`;
  - PDFs `pdf_10_*.pdf` e `pdf_12_*.pdf`;
  - este relatório.
  - Varredura: nenhum arquivo, além de `senha.txt`, contém a senha.

## Encerramento
- Sessão do navegador encerrada pelo botão "Sair": `localStorage.crm_sessao` = null, e o token do Admin passou a dar 401.
- Viewport de volta ao desktop.
- A API (`/api/health` 200, banco `crm_teste_agente_e1`) e o frontend ficaram no ar. Não parei nem reiniciei nada, e não alterei arquivos do projeto.

## Reteste

Reteste após as correções: mesma data do sistema (11/12/2026), mesma API (3398), mesmo banco `crm_teste_agente_e1` e mesmo frontend (5199). Mesmo método: caixa-preta pela API, telas no navegador embutido e conferência no banco.

### Resultado

| # | Cenário | Resultado |
|---|---------|-----------|
| 1 | F1: vincular e desvincular o Comercial pela tela, e trocar o perfil | **Passou** |
| 2 | Mensagens de LANDIX e de código SAP repetidos | **Passou** |
| 3 | Rota antiga `/api/produtos` e URL de tela `/produtos` | **Passou** |
| 4 | Agenda e Roteiro na API; atendimento pela tela | **Passou** |
| 5 | `/integracao` com o Representante | **Passou** |
| 6 | Textos das mensagens de validação | **Passou** |
| 7 | Correções de usabilidade | **Falhou parcialmente**: a aba ativa só fica visível quando a página carrega, não quando o usuário toca numa aba cortada (R1). Os demais pontos passaram. |
| 8 | Regressão rápida | **Passou** |

### Evidências

**1. F1 — Passou**
- **Vincular pela tela:** Editar "Representante Teste B" > "Gerente de Teste" > Salvar.
  - A lista mostrou "Gerente de Teste" e o banco ficou com `gerente_id` = 7.
  - Com o token do Comercial, `/api/carteira` passou a trazer HML-B1 e HML-B2, e `GET /api/carteira/clientes/6` deu 200.
- **Desvincular pela tela:** Editar > "Sem Comercial responsável" > Salvar.
  - A lista mostrou "—" e o banco ficou com `gerente_id` NULL.
  - Com o **mesmo token** do Comercial (a sessão continuou válida: `/api/auth/me` 200), a carteira voltou a A1, A2 e A3, e `GET /api/carteira/clientes/6` deu **404**.
  - `cadastro_eventos` id 42: `ALTERADO {gerente_id: 7} -> {gerente_id: null}`.
  - O histórico na tela mostra "Comercial responsável (id): 7 → vazio".
- **Troca de perfil pela tela** (agt_rep_e, que tinha Comercial = 7):
  - Representante → Admin: o select do Comercial ficou desabilitado ("Só para Representante"). Banco: `perfil` ADMIN, `gerente_id` NULL. Evento 43: `{perfil: VENDEDOR, gerente_id: 7} -> {perfil: ADMIN, gerente_id: null}`.
  - Admin → Representante: o select voltou habilitado em "Sem Comercial responsável". Banco: `perfil` VENDEDOR, `gerente_id` NULL, consistente. Evento 44: `{perfil: ADMIN} -> {perfil: VENDEDOR}`.

**2. Mensagens de duplicidade — Passou**
- Todos os casos responderam 409, pela API e na tela:

  | Situação | Mensagem |
  |---|---|
  | LANDIX repetida, ao criar e ao editar, inclusive em minúsculas | "Já existe outro usuário com esta referência LANDIX." |
  | Código SAP repetido, ao criar e ao editar | "Já existe outro usuário com este código de representante SAP." |
  | Login repetido | "Já existe outro usuário com este login." |

- Nada foi gravado: `agt_rep_f` não existe, e o usuário 8 continua com AGT-LDX-02 / AGTC.

**3. Rota antiga de produtos — Passou**
- **Admin:**
  - `POST`, `PATCH`, `PUT` e `DELETE /api/produtos[/12]` deram **409** "Produtos são mantidos em Administração > Produtos (+ NCM), com histórico de alterações.".
  - `GET /api/produtos` deu 200 (12 itens).
- **Representante:** 403 nas gravações e 200 no GET.
- **Banco:** `CHECKSUM TABLE produtos` igual antes e depois; nenhum evento novo.
- **URL de tela `/produtos`:**
  - Admin: `/admin?aba=produtos` com a lista de produtos.
  - Representante e Comercial: `/admin?aba=produtos` com "Acesso restrito — Os cadastros administrativos ficam disponíveis apenas para o perfil Admin.".

**4. Agenda e Roteiro — Passou**
- **410** com "A Agenda e o Roteiro do dia foram retirados do CRM. Registre o atendimento na ficha do cliente." em:
  - `GET` e `POST /api/agenda`;
  - `POST /api/agenda/2/{reagendar,concluir,cancelar}`;
  - `GET /api/roteiro`, `POST /api/roteiro/visitas`, `POST /api/roteiro/incluir`, `PUT /api/roteiro/ordem`;
  - `GET /api/visitas/1` e `POST /api/visitas/1/atendimento`.
  - O Admin também recebe 410 em `/api/agenda`.
- **Registrar atendimento:**
  - Com `proxima_acao` preenchida: **400** "A Agenda foi retirada do CRM: o atendimento não agenda próximo contato nem conclui retorno.".
  - Sem `proxima_acao`: **201** (interação 7).
  - Com `proxima_acao: null`: 201 (interação 6). Aceitável, porque não agenda nada.
  - `retornos` continuou com 6 linhas (maior id 6): nenhum retorno novo.
- **Pela tela:**
  - Card da Carteira, no celular, cliente A2, "Não atendeu": "Atendimento registrado." (interação 8).
  - Ficha do A2, no desktop, "Venda realizada" com observação (interação 9).
  - O histórico da ficha mostra os dois, uma vez cada.

**5. `/integracao` com o Representante — Passou**
- Redireciona para `/carteira` ("Minha carteira").

**6. Mensagens — Passou**
- Preço "abc": "Valor inválido para o preço.".
- Desconto "x": "Valor inválido para o desconto máximo (%).".
- Preço 0: "Valor fora do permitido para o preço: use de 0,01 a 9.999.999.999.".
- IPI e CBS/IBS com 5 casas: "Use no máximo 4 casas decimais para a alíquota (%).".
- Data inválida:
  - "Data inválida para o início da vigência (use AAAA-MM-DD)." (IPI 2026-02-30 e tabela 2026-13-01);
  - "Data inválida para o fim da vigência (use AAAA-MM-DD).".
- Pedido com produto inativo:
  - Avaliar: `O produto "CAF001 - Cafeteira Elétrica 30 Xícaras" não tem preço na tabela do cliente ou está inativo.`
  - Gravar: 400 com o mesmo texto.

**7. Usabilidade — Falhou parcialmente**
- **Perfil no menu:** no celular aparece "Perfil: Representante" abaixo de "MalloSales" no menu lateral. No desktop aparece "Perfil: Admin". **Passou.**
- **NCM e IPI (1024 px):** os botões (histórico, editar, nova vigência) foram para uma linha própria, abaixo do código e da descrição. Medição: código em y 298–322, botão de histórico em y 350–386, sem sobreposição. **Passou.**
- **Produtos:** a coluna Código usa `white-space: nowrap`; AGT-P1, AGT-P3, FOG001 etc. aparecem inteiros. **Passou.**
- **Histórico legível:** "Comercial responsável (id): 7 → vazio", "Referência LANDIX", "Código SAP", "Ativo: sim", "Perfil: Representante", "E-mail: vazio". **Passou.**
- **Aba ativa da Administração no celular:** **Falhou parcialmente** (R1).

**R1 — No celular, a aba tocada continua parcialmente fora da tela**
- **Passos:**
  1. Emulação 375x812, Admin. Abrir `/admin?aba=precos`. A barra de abas rola, e "Preços" aparece inteira na borda direita (289–375 px).
  2. Tocar na aba "Representantes (LANDIX)", que está cortada à esquerda (só "…ntes (LANDIX)" visível).
  3. Esperar 3 s.
- **Esperado:** a aba ativa rola para a área visível.
- **Observado:**
  - A aba muda (`?aba=representantes`), mas a barra não rola: `scrollLeft` fica em 116,8, e a aba ativa continua em −101…104 px (cerca de metade fora da tela).
  - Repetido duas vezes, com o mesmo resultado (−77…128 px na primeira tentativa).
- **Ao carregar pela URL funciona:** `?aba=cbs-ibs` deixa "CBS e IBS" em 270–375 px; `?aba=precos` deixa "Preços" visível.
- **Impacto:** baixo. É só visual; o conteúdo da aba abre normalmente.

**8. Regressão — Passou**
- **Pedido novo pela tela (rep_a):** AGT-RT1, cliente A3, LIQ003 com qtd 1 a R$ 499,90 (preço da tabela). Gravado com "Solicitar aprovação e gravar": pedido 14, `AGUARDANDO_APROVACAO`.
- **Comercial:** a tela Aprovações lista AGT-BASE1, AGT-NOVO1 e AGT-RT1. AGT-TELA1 já tinha sido aprovado no primeiro teste.
- **Pedidos antigos:**
  - Pela tela, o pedido #1 (Distribuidora ABC, 03/06/2026) abre em "Visualizar".
  - Pela API, os ids 2, 6, 8 e 9 dão 200 e o PDF dá 200 (`application/pdf`).

### Dados criados no reteste
- **Interações:** 6 e 7 (A3, pela API), 8 e 9 (A2, pela tela).
- **Pedido:** 14 (AGT-RT1).
- **Eventos:** 41–44 em `cadastro_eventos` (rep_b vinculado e desvinculado; agt_rep_e trocado para Admin e de volta).
- **Estado final:** rep_b e agt_rep_e estão sem Comercial (`gerente_id` NULL).
- **Nada gravado** pelas tentativas recusadas (`agt_rep_f`, AGT-LEG2, retornos).

### Encerramento do reteste
- **Sessões:**
  - a do navegador foi encerrada pelo botão "Sair" (`crm_sessao` = null; token do Admin com 401);
  - as de rep_a e do Comercial usadas no navegador, e a do Comercial do script, foram encerradas por `/api/auth/logout` (depois 401).
- **Viewport:** voltou para desktop.
- **Servidores:** a API (`/api/health` 200) e o frontend continuam no ar.
- **Arquivos:** não alterei arquivos do projeto, e a varredura do scratchpad não encontrou a senha em nenhum arquivo além de `senha.txt`.

**Reteste R1 (11/12/2026, correção com `navigate(..., replace: true, resetScroll: false)`): Passou.** Substitui o resultado anterior, que tinha falhado. Teste com o Admin, toques por coordenada, posições em px CSS. A página foi carregada do zero e rodou a versão atual do `admin.tsx` (`?t=1797003259089`, mesmo horário do arquivo, 12:34). (1) Celular, 375x812 (a tela tem 0–375): (a) de `?aba=precos` (scrollLeft 98, "Representantes" cortada em −82…118), toquei em "Representantes": URL `?aba=representantes`, scrollLeft 0, aba ativa inteira em 16–221; (b) de `?aba=representantes`, arrastei a barra até scrollLeft 300 ("CBS e IBS" cortada em 287–390) e toquei nela: URL `?aba=cbs-ibs`, scrollLeft 327, aba em 255–359; (c) dali, toquei em "Produtos (+ NCM)", cortada em −107…51: URL `?aba=produtos`, scrollLeft 204, aba em 16–177. Monitorando as gravações de rolagem, só aparece o ajuste do `admin.tsx`; o roteador não restaurou mais a barra. A troca de aba não cria entrada no histórico (`history.length` fica igual), então Voltar sai do Admin para a página anterior (`/auth` → `/dashboard`, sessão mantida) e Avançar volta a `/admin?aba=produtos` com a aba certa e inteira (213,9–375,1). Não quebrou. Ressalva sobre o ambiente: nas páginas abertas por Voltar/Avançar, o navegador usou do cache versões antigas do `admin.tsx` (transferSize 0, `?t=1797002299946` e `?t=1797003003296`), e numa delas o roteador ainda restaurou a barra. Ao recarregar, voltou a versão atual. Isso vem do cache do servidor de desenvolvimento; não sei se acontece no build de produção. (2) Rolagem vertical: a barra de abas não fica fixa. Com o conteúdo rolado 100 px, ela já fica escondida atrás do cabeçalho (topo em −19; com 500 px, em −419), então só dá para trocar de aba com pouca rolagem. Com rolagem de 40 px (barra em 41–84, parte dela sob o cabeçalho, que vai até 65): de Produtos para Representantes, o conteúdo voltou ao topo (40→0, sem nenhuma chamada de rolagem do app ou do roteador, provavelmente porque a lista recarregou e a altura mudou) e a barra ficou em 81; de Representantes para Produtos, a rolagem ficou em 40 (conteúdo com 1409 px) e a aba em 198–359. Em nenhum dos casos a página foi para um lugar estranho. Observação de usabilidade, não é falha: depois de rolar uma lista, é preciso voltar ao topo para trocar de aba. (3) Desktop 1280x800: a barra não rola (960/960, e 945/945 na aba Preços; scrollLeft 0), as abas ficam entre 288 e 962 px, e os cliques em CBS e IBS → Preços → NCM e IPI → Representantes trocaram a aba e a URL, com o conteúdo e a janela em 0.
