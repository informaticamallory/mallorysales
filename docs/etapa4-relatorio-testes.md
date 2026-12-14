# Relatório de testes — Etapa 4 (PWA e pedidos offline)

- **Agente:** agente de testes independente (não o implementador).
- **Data do sistema:** 14/12/2026.
- **Aviso importante:** tudo foi validado por **emulação**: Chrome 158 de desktop, headless, controlado pelo Chrome DevTools
  Protocol. **Nada foi testado em aparelho físico** (celular Android/iOS real, rede móvel real, instalação real na tela inicial).
- A senha dos usuários de teste e os tokens de sessão não constam deste arquivo.

## Ambiente

- **Banco isolado:** `crm_teste_agente_e4`, clonado de `db_crm_homolog` (`npm run db:clonar -- db_crm_homolog crm_teste_agente_e4 --substituir`) e semeado com `npm run db:seed-homolog`.
  - A senha aleatória de 20 caracteres ficou num arquivo do scratchpad (já apagado). Os scripts liam esse arquivo e nunca imprimiam a senha.
  - `db_crm` e `db_crm_homolog` não foram lidos nem alterados. O banco isolado foi apagado no fim.
- **API:** Node 24.15, `PORT=3497`, `DB_NAME=crm_teste_agente_e4`, `CORS_ORIGENS=http://localhost:4297,http://127.0.0.1:4297`.
  - `SAP_DIR` e `ANEXOS_DIR` apontavam para pastas do scratchpad, e `SMTP_HOST` estava vazio.
  - O `/api/health` confirmou o banco `crm_teste_agente_e4`.
- **Frontend:** `VITE_API_URL=http://localhost:3497 npx vite build` e depois `vite preview --port 4297 --strictPort --host 127.0.0.1`.
  - O app foi aberto em `http://127.0.0.1:4297`.
  - O build gerou o `dist/sw.js` com o cache `mallosales-app-6e7a83284f30` (9 arquivos pré-cacheados).
- **Navegador:** Chrome 158.0.8127.108 headless, com perfil descartável (`--user-data-dir` no scratchpad, já apagado).
  - Um controlador em Node (só `WebSocket` nativo) mantinha as sessões CDP da página e de cada service worker.
  - A digitação nos campos React usou o setter nativo de `value` com o evento `input`/`change`. Os cliques foram feitos com `element.click()`.
  - As evidências vêm de `Runtime.evaluate` (DOM, IndexedDB `mallosales-offline`, `caches`, `navigator.serviceWorker`) e de `Page.captureScreenshot`.
  - Os PNGs ficaram no scratchpad do agente, fora do repositório.
- **Dados de teste (só no banco isolado):**
  - Criado o grupo "Grupo Teste E4" com HML-A1 e HML-A2, com `nome_fantasia` "Polo HML-A1" e "Polo HML-A2". O seed não cria grupos, e era preciso exercitar o filtro de grupo e o polo.
  - Alterações temporárias para os cenários: HML-B2 sem tabela, preços, transferência de cliente e expiração de sessão. Todas foram desfeitas ou descartadas com o banco.

## Como cada simulação foi feita

| Simulação | Como |
|---|---|
| Modo avião | `Network.emulateNetworkConditions {offline:true, latency:0, downloadThroughput:-1, uploadThroughput:-1}` na página **e** em cada service worker. As sessões vieram por `Target.setAutoAttach`/`setDiscoverTargets` com `flatten:true`, e a emulação era reaplicada a cada alvo novo. Em todos os cenários offline ela foi **combinada com a parada real da API** (porta 3497 sem processo). Com isso, `navigator.onLine` ficava `false`. |
| Fechar e reabrir sem sinal | O processo do Chrome foi encerrado (`Browser.close` e depois `taskkill`). A **API e o `vite preview` foram parados**. O Chrome foi relançado com o **mesmo `--user-data-dir`**, com a emulação offline reaplicada, e foi aberta a página `http://127.0.0.1:4297/pedidos`. |
| Reconectar | A API e o preview foram ligados de novo e a emulação desligada (`offline:false`). Nenhum clique: a sincronização ocorreu pelos gatilhos automáticos do app. |
| Queda após gravação | Proxy HTTP em Node (só `node:http`) na porta **3497**, que é a URL da API embutida no build. Ele repassava para a API, que subiu na porta 3496. No **primeiro** `POST /api/offline/pedidos`, esperava a API responder (201, gravado) e **destruía o socket do cliente sem devolver a resposta**. Os demais pedidos passavam. Também foi enviado o mesmo payload duas vezes direto à API. |
| Sessão expirada | `UPDATE sessoes SET expira_em = NOW() - INTERVAL 1 MINUTE WHERE usuario_id = <teste_rep_a> AND revogado_em IS NULL AND expira_em > NOW()`, com o pedido pendente no aparelho. A sessão local continuava dentro da validade. |
| Celular | `Emulation.setDeviceMetricsOverride {width:375, height:812, deviceScaleFactor:2, mobile:true}` + `Emulation.setTouchEmulationEnabled`. |
| Instalabilidade | `Page.getAppManifest` e `Page.getInstallabilityErrors` via CDP. Os ícones foram baixados e o cabeçalho PNG (IHDR) foi conferido. |

## Resumo dos cenários

| # | Cenário | Resultado | Evidência principal |
|---|---|---|---|
| 1 | Preparar online | **Passou** | Indicador: "Online · Pronto para offline". Painel: última atualização 14/12/2026 11:25, 3 clientes (3 aptos), 10 produtos, 1 tabela, 4 condições, 0 pendentes, "Pronto para lançar pedidos sem conexão." Tudo confere com o banco (3 clientes ativos de A, tabela ativa, representante TRA, 10 produtos ativos, 4 condições ativas). SW `http://127.0.0.1:4297/sw.js` controlando. Caches `mallosales-app-6e7a83284f30` (9 itens) e `mallosales-cdn-v1` (CSS do Google Fonts, 2 `.woff2` do Inter, CSS e `.woff2` do Remix Icon; havia internet). Lista de pendências conferida à parte: HML-B2 sem tabela gerou "1 cliente(s) sem tabela de preço: Cliente Homologação B2 Ltda." e `clientes_aptos` 1, o que é verdadeiro; restaurado, a lista ficou vazia. |
| 2 | Pedido offline com vários itens + orçamento | **Passou** | Com a página recarregada offline (servida pelo SW): "Novo pedido (offline)". O grupo "Grupo Teste E4" filtrou a lista para HML-A1 (polo). Itens: 3× Produto A a 48,00; 2× Liq. Turbo a **280,00 digitado** (tabela 289,90); 5× Cafeteira a 189,90. Condição 30/60 DIAS, nº E4-OFF-001, total **R$ 1.653,50**, conferido no resumo e no rodapé. Toast "Pedido salvo no aparelho — Pendente de sincronização". Orçamento offline para HML-A3 (Forno + 4 Grill, À VISTA, R$ 1.529,50). Ambos aparecem em "Pedidos no aparelho" como "Pendente de sincronização", e o IndexedDB tem o payload completo (`criado_por`, `preco_tabela`, `tabela_preco_id`). |
| 3 | Fechar e reabrir sem sinal | **Passou** | Chrome relançado com API e preview parados: `/pedidos` abriu pelo SW (`controller` = `sw.js`) e a sessão local valeu (teste_rep_a, `expiraEm` no futuro). Os 2 registros continuam completos e pendentes: cliente, itens, quantidades, preços (inclusive os 280,00 digitados), total e condição. Fontes e ícones da CDN renderizados offline (screenshot `c3_reaberto_offline.png`). A navegação para `/dashboard` também funcionou offline. |
| 4 | Reconectar | **Passou** | Sincronizou sozinho **2,6 s** depois de a rede voltar. Toast "2 pedido(s) do aparelho sincronizado(s) com o CRM." Banco: **1 linha** por `chave_idempotencia`, com `origem='OFFLINE'`. Pedido id 10: E4-OFF-001, cliente 3, 30/60 DIAS, total 1.653,50, status PENDENTE_TXT, itens 3×48,00 / 2×280,00 (tabela 289,90) / 5×189,90. Orçamento id 11: ORCAMENTO, 1.529,50. Evento "Lançado offline em 14/12/2026, 11:27 e sincronizado." A Carteira mostra cada um uma única vez. O item local virou "Sincronizado — Gravado no CRM como nº E4-OFF-001", e "Abrir" abriu o drawer "Pedido #E4-OFF-001" com os mesmos dados. |
| 5 | Queda após gravação | **Passou** | O proxy registrou: `DERRUBADO POST … — API respondeu 201 {"pedido":{"id":12,…}}; conexão do cliente destruída` e, 1 s depois, `repassado POST … → 200` com o mesmo id 12. No app, `tentativas=2`: a nova tentativa foi do próprio app (sondagem e retomada da conexão), não do navegador. Situação final "Sincronizado", nº E4-OFF-005. Banco: **1 linha** com a chave e 1 pedido com esse número. Direto na API, com a mesma chave: 1º → **201** id 13; 2º → **200 `repetido:true`** id 13. Um 3º envio, com o payload alterado e a mesma chave, também devolveu 200 `repetido:true` id 13. Ficou 1 linha. |
| 6 | Preço alterado offline | **Passou** | Pedido pendente E4-OFF-006 (Produto B digitado 130,00 com tabela 135,00; Liq. Compact 159,90; Liq. Industrial 499,90). No banco: Produto B 135→142 e Compact 159,90→165. Ao reconectar: "Revisão necessária — 2 diferença(s)", e o payload continuou idêntico ao digitado. **Banco: 0 linhas** até a confirmação, mesmo após um clique em "Confirmar" sem escolha (botão desabilitado; pendência "Escolha o preço de 2 item(ns)…"). O painel mostra "tabela era R$ 135,00, agora R$ 142,00; você digitou R$ 130,00" para cada item. Escolhas: B → "Manter preço digitado", Compact → "Usar novo preço" (total recalculado para 1.514,90). Confirmado: toast "Pedido revisado e gravado no CRM — nº E4-OFF-006". Banco: 1 linha, total 1.514,90; itens B 130,00 (tabela 142), Compact 165,00 (tabela 165), Industrial 499,90. O original ficou guardado no IndexedDB. |
| 7 | Sessão expirada com pedido pendente | **Passou** (com ressalva D2) | Ao reconectar, o app foi sozinho para `/auth`. Aviso: "Sua sessão expirou. Entre novamente como teste_rep_a para sincronizar os 1 pedido(s) pendente(s)", com o login pré-preenchido. Banco: 0 linhas antes do login. Pedido mantido no aparelho. Depois do login de teste_rep_a, sincronizou (1 linha, OFFLINE, vendedor 5). Ressalva: o registro local ficou em `SINCRONIZANDO`, sem a mensagem "Sessão expirada", e não em `PENDENTE` (D2). |
| 8 | Troca de conta | **Passou** | A deixou E4-OFF-008 pendente e saiu offline. O confirm avisou do pedido pendente e da falta de internet; o pacote de A foi apagado e o pedido mantido. O login mostrou "Há 1 pedido(s) de teste_rep_a guardado(s) neste aparelho…". Como B: área "Pedidos no aparelho" ausente, indicador sem contador, painel "Pedidos pendentes 0" e o texto da tela sem E4-OFF-008. O pacote de B no IndexedDB não tem HML-A*. B lançou E4-OFF-B01 offline e sincronizou: só o dele foi gravado (vendedor 6); o de A continuou `PENDENTE`, com `tentativas=0` e **0 linhas** no banco. API com token de B: `criado_por` de A → **403 OUTRA_CONTA**; sem `criado_por` e cliente de A → **403 ACESSO_REVOGADO**; reaproveitando a chave do pedido de A → 403 ACESSO_REVOGADO; `GET /api/offline/pacote` → só HML-B1, HML-B2; token inválido → 401. A entrou de novo e E4-OFF-008 sincronizou (vendedor 5). |
| 9 | Acesso revogado | **Passou** | Pedido E4-OFF-009 para HML-A2, que depois foi transferido para B (`vendedor_id`). Ao reconectar: "Bloqueado — Você não tem mais acesso a este cliente/polo. O pedido não foi gravado." Toast de erro e **0 linhas** no banco. Extra: com o cliente devolvido a A, "Tentar de novo" sincronizou (1 linha). |
| 10 | Online continua funcionando | **Passou** | Pela Entrada de Pedidos online ("Novo pedido", sem "(offline)", com regras avaliadas ao vivo). teste_gerente (Comercial) gravou E4-WEB-GER para HML-A1 (`origem='WEB'`, user 7, vendedor 5, R$ 935,80). teste_rep_a gravou E4-WEB-REPA (`origem='WEB'`). O IndexedDB `pedidos` ficou com 8/8 registros antes e depois: a fila local não foi usada. |
| 11 | Leitura no celular (375x812) | **Passou com ressalva** (D1) | Sem rolagem horizontal da página (`scrollWidth` 375). O editor offline funcionou de ponta a ponta (pedido E4-MOB-011, R$ 977,70, sincronizado depois): resumo, total e botão "Confirmar pedido" (293×44 px) legíveis. A área "Pedidos no aparelho" cabe na tela (343 px) e os botões ficam dentro dela. **O painel do indicador sai da tela pela esquerda (D1).** Screenshots `c11_*.png`. |
| 12 | Instalabilidade | **Passou** | `Page.getAppManifest`: sem erros. name/short_name "MalloSales", `start_url` "/", `scope` "/", `display` "standalone", `id` "/". `Page.getInstallabilityErrors` → `[]`. Ícones 192×192, 512×512 e maskable 512×512: HTTP 200, `image/png`, assinatura PNG e IHDR com o tamanho declarado. Manifesto servido como `application/manifest+json`. O Chrome emitiu `beforeinstallprompt` (botão "Instalar aplicativo" no painel). |

**`cd backend; npm test`:** 225 testes, 50 suítes, **225 passaram, 0 falharam** (78 s), incluindo a suíte "Etapa 4 — sincronização de pedido offline".

## Defeitos encontrados

### D1 — Painel "Uso offline" sai da tela no celular (gravidade: média)

**Passos:**
1. Abra o app com viewport de 375×812 (mobile) e entre como teste_rep_a.
2. Toque no indicador de conexão do cabeçalho.

- **Esperado:** o painel inteiro dentro da tela.
- **Obtido:** o painel (345 px de largura) fica em `left = -74 px` e `right = 271 px`. Os rótulos aparecem cortados ("…alização", "…de pagamento", "…endentes"). O botão "Atualizar dados agora" e o texto final também ficam parcialmente fora (screenshot `c11_mobile_indicador.png`).
- **Provável causa:** `absolute right-0` ancorado ao botão do indicador, que não está na borda direita (à direita dele ficam o nome do usuário, o avatar e "Sair").
- **Impacto:** é justamente a tela que o Representante usa no celular para ver se está "Pronto para offline" e quando os dados foram atualizados.

### D2 — 401 na sincronização não atualiza o pedido do aparelho (gravidade: baixa)

**Passos:**
1. Com um pedido pendente no aparelho, expire a sessão no banco.
2. Reconecte.

- **Esperado (como no código e na documentação):** o pedido volta a `PENDENTE` com `ultimo_erro` "Sessão expirada: entre novamente para sincronizar."
- **Obtido:** na 1ª execução, o registro ficou em **`SINCRONIZANDO`**, com `ultimo_erro` nulo. Na 2ª, ficou com o estado anterior ("Sem conexão com o servidor.").
- **Causa (confirmada no código):** o `apiFetch` chama `encerrarSessaoLocal()` ao receber 401 **antes** de lançar o erro. Assim, no ramo 401 de `sync.ts`, `atualizarPedidoDaConta` encontra `usuarioAtualId() === null` e não grava nada.
- **Impacto:** nenhuma perda. O pedido fica no aparelho, a tela de login conta e avisa corretamente, e após o login a rotina devolve `SINCRONIZANDO` para `PENDENTE` e envia. O estado intermediário e a mensagem prevista é que ficam errados.

## Observações (não classificadas como defeito)

- **O1 — Aviso "Sem conexão" na tela de login demora a sumir (observado só sob emulação).**
  - Ao sair offline e depois religar a rede, a tela de login manteve "Sem conexão: o login precisa de internet" por **25 a 40 s**, até a sondagem de 30 s. Com `navigator.onLine` já `true`, o login funcionava normalmente.
  - Instrumentado: o `fetch` de `/api/health` disparado no evento `online` falhou em 1 ms ("Failed to fetch"). A emulação do Chrome ainda não tinha liberado a rede quando o evento disparou.
  - Não sei se isso acontece em aparelho real. Pode acontecer quando o evento `online` chega antes de a rede estar utilizável.
  - Sugestão: tentar de novo a sondagem após alguns segundos quando a primeira, feita no evento `online`, falhar.
- **O2 — Pacote local não é renovado após uma revisão (leitura de código, não executado).**
  - Após um 409 `REVISAO_NECESSARIA` por preço, o pacote do aparelho continua com os preços antigos até completar 1 h ou até "Atualizar dados agora".
  - Um novo pedido offline feito logo em seguida tende a cair de novo em revisão.

## Usabilidade

- **Indicador no celular:** abaixo de 640 px mostra só o ícone (wi-fi / wi-fi cortado) e, se não estiver pronto, um ícone de alerta. O texto "Offline" e "Pronto para offline" fica oculto. O fundo escuro no modo offline ajuda, mas a informação fica sutil.
- **Tabela de itens do editor no celular:** tem `min-width` de 860 px. A quantidade aparece cortada à direita, e o preço unitário e o total de cada linha exigem rolagem horizontal dentro da tabela. O resumo abaixo compensa, porque mostra quantidade × preço e o total legíveis.
- **Carteira offline após reabrir o app:** mostra "0 registro(s)" e os chips "(0)". A tabela explica "Sem conexão — exibindo só os pedidos do aparelho", mas o contador zerado pode confundir.
- **Itens sincronizados:** continuam na área "Pedidos no aparelho" até "Remover da lista". Com uso diário, a lista cresce. "Abrir" fica desabilitado offline, o que está correto.
- **Mensagens e decisões claras:** confirmações ao sair com pendentes, aviso de sessão expirada com login pré-preenchido, motivo do bloqueio e painel de revisão com preço antigo, novo e digitado. Nada é aplicado sem clique na revisão.

## Limpeza

- **Processos:** API (3497/3496), proxy, `vite preview` (4297), controlador CDP e Chrome do perfil descartável foram encerrados. As portas 3496, 3497, 4297, 9333 e 9444 ficaram livres, e nenhum Chrome com o perfil do agente continuou em execução.
- **Banco:** `crm_teste_agente_e4` foi apagado. Não sobrou nenhum banco `crm_teste_*`; os bancos que o `npm test` cria também foram removidos por ele.
- **Arquivos temporários:** o perfil do Chrome e o arquivo de senha foram apagados do scratchpad. Ficaram os scripts e os screenshots.
- **Código do produto:** sem alterações. Os 175 arquivos de `frontend/src`, `frontend/public`, `backend/src`, `backend/scripts` e `backend/test` têm a mesma data e o mesmo tamanho de antes, e `vite.config.ts` e `index.html` também não mudaram. Só o `frontend/dist` foi reconstruído, com `VITE_API_URL=http://localhost:3497`. **Rode o build de novo antes de usar o `dist` em outro ambiente.**

---

# Reteste após correções

O coordenador informou correções para D1, D2, O1 e O2. Repeti só os testes afetados, com o mesmo método: Chrome 158 headless + CDP, perfil descartável novo, emulação de rede na página e nos service workers combinada com a parada real da API. **Continua sendo validação por emulação, não em aparelho físico.**

## Ambiente do reteste

- **Banco isolado novo:** `crm_teste_agente_e4b`, clonado de `db_crm_homolog` e semeado com nova senha aleatória, guardada em arquivo e já apagada.
  - Mesmos IDs de antes: teste_rep_a = 5, teste_rep_b = 6, teste_gerente = 7; HML-A1..A3 = 3..5, HML-B1/B2 = 6/7.
  - Mesmos dados extras: "Grupo Teste E4" com HML-A1/A2.
- **Servidores:** API na porta 3497 (`/api/health` → `crm_teste_agente_e4b`) e preview na 4297.
  - Frontend reconstruído com `VITE_API_URL=http://localhost:3497`; o novo `sw.js` tem `VERSAO "7c73cbc73db1"`.
- **Código conferido antes:**
  - `offline-indicador.tsx`: o painel é `fixed inset-x-2 top-16 … sm:absolute sm:right-0`, com `max-h` e `overflow-y-auto`.
  - `sync.ts`: no 401, `atualizarPedidoDaConta(…, p.usuario_id)`.
  - `automatico.ts`: `baixarPacote()` após revisão ou bloqueio.
  - `conexao.ts`: sondagens em 0, 2, 5 e 10 s após o evento `online`.
- **Instrumentação nova:** o controlador passou a registrar as requisições da página e do service worker para a API (`Network.requestWillBeSent`, `responseReceived`, `loadingFailed`). Cada requisição aparece duas vezes no log, uma pela página e outra pelo SW.

## Resultado

| # | Item | Resultado | Evidência |
|---|---|---|---|
| R1 | D1 — painel no celular (375×812) e em 1280 px | **Passou** | **375 online e offline:** painel `position: fixed`, `left 8`, `right 367`, largura 359. Todos os rótulos ("Última atualização", "Clientes", "Produtos", "Tabelas de preço", "Condições de pagamento", "Pedidos pendentes") e o botão "Atualizar dados agora" ficam inteiros dentro da tela (`r11_mobile_painel_online.png`, `r11_mobile_painel_offline.png`). **375×480:** o painel (até y 416) ainda cabe, sem precisar rolar. **1280×900:** `position: absolute`, `right` do painel = `right` do botão (1003 = 1003), logo abaixo dele (`r11_desktop_1280_painel.png`). |
| R2 | D2 — sessão expirada com pedido pendente | **Passou, com ressalva** | **Caminho corrigido (401 recebido pela própria sincronização):** com o pedido bloqueado, devolvi o cliente, expirei a sessão no servidor e cliquei em "Tentar de novo". O log mostra `POST /api/offline/pedidos ← 401` como primeira resposta. IndexedDB: `situacao=PENDENTE`, `ultimo_erro="Sessão expirada: entre novamente para sincronizar."`. O login avisou "Sua sessão expirou. Entre novamente como teste_rep_a para sincronizar os 1 pedido(s) pendente(s)", 0 linhas no banco; após o login, 1 linha (OFFLINE). **Fluxo natural (pedido offline → sessão expirada no banco → rede volta), 5 execuções:** em todas o pedido ficou `PENDENTE`, o login avisou e pré-preencheu a conta, e após o login ele sincronizou **uma única vez** (1 linha por chave e por número). Em **3 de 5** o `ultimo_erro` foi "Sessão expirada…" (log: as primeiras chamadas falharam com `ERR_INTERNET_DISCONNECTED` e o `POST` da sincronização recebeu 401). **Ressalva:** nas outras 2 (as primeiras, sem log de rede) ficou `ultimo_erro="Sem conexão com o servidor."` com `tentativas=1`. Ou seja, o envio caiu na falha de rede do instante em que a emulação religa, e a sessão foi encerrada por um 401 de outra requisição (só a sincronização grava `ultimo_erro`). Sem perda nem duplicidade; só a mensagem do registro local fica desatualizada nesse caso, que depende de tempo. |
| R3 | Cenário 6 + O2 — revisão por preço e renovação do pacote | **Passou** | Pedido offline E4-OFF-006 (Produto B digitado 130 com tabela 135; Compact 159,90). No banco, B → 142 e Compact → 165; ao religar, **REVISAO em 1,3 s**, com 0 linhas no banco. **Pacote renovado sem clique**: `baixado_em` passou de 14:54:43 para 14:57:29 e os preços de B e Compact no `pacotes` mudaram de 135/159,9 para **142/165**, no mesmo instante da revisão. A revisão ("manter digitado" em B, "novo preço" no Compact) gravou 1 linha: total 1.514,90; B 130 (tabela 142), Compact 165 (tabela 165). **Novo pedido offline em seguida** (E4-OFF-06B, mesmos produtos): capturou `preco_tabela` 142 e 165 e passou por `PENDENTE → SINCRONIZANDO → SINCRONIZADO` **sem revisão** (1 linha, OFFLINE, total 449,00). |
| R4 | O1 — aviso "Sem conexão" no login quando a rede volta | **Passou** | Duas situações, 2 execuções de cada: (a) **sessão expirada** no servidor e no aparelho (`expiraEm` no passado), app reaberto sem rede e redirecionado ao login com o aviso; (b) **"Sair" offline**. Com a API no ar e a emulação desligada, o aviso sumiu em **2,1 s, 2,1 s, 2,1 s e 2,2 s** (antes: 25 a 40 s). O log mostra a sondagem de 0 s falhando (`ERR_INTERNET_DISCONNECTED`) e a de 2 s respondendo `200 /api/health`. Login funcionou nas 4. |
| R5a | Regressão — cenário 3 (reabrir sem sinal) | **Passou** | Chrome encerrado e relançado com o mesmo perfil, API e preview parados: `/pedidos` abriu pelo SW, sessão local válida, os 2 registros completos e pendentes (itens, preços, inclusive o digitado 280,00; totais 1.653,50 e 1.529,50; condições). `/dashboard` também abriu. |
| R5b | Regressão — cenário 4 (reconectar) | **Passou** | Sincronizou sozinho em 2,6 s. **1 linha por chave** (`origem='OFFLINE'`) com valores iguais aos digitados; a Carteira mostra cada um uma vez. Os itens viraram "Sincronizado", e "Abrir" abriu o drawer "Pedido #E4-OFF-001". |
| R5c | Regressão — cenário 8 (troca de conta) | **Passou** | A saiu offline com E4-OFF-008 pendente; o pacote de A foi apagado e o pedido mantido. B não vê o pedido de A (área ausente, painel "Pedidos pendentes 0", pacote de B sem HML-A*). B sincronizou o próprio E4-OFF-B01, e o de A ficou `PENDENTE`, `tentativas=0`, com 0 linhas no banco. API com token de B: `criado_por` de A → 403 `OUTRA_CONTA`; cliente de A sem `criado_por` → 403 `ACESSO_REVOGADO`; pacote só HML-B1, HML-B2. A entrou de novo e E4-OFF-008 sincronizou (vendedor 5). |

**`cd backend; npm test` (reteste):** 225 testes, **225 passaram, 0 falharam**.

## Situação dos defeitos e observações

| Item | Situação |
|---|---|
| D1 | **Corrigido** (confirmado em 375 px e em 1280 px). |
| D2 | **Corrigido** quando o 401 chega no envio da sincronização. Resta um caso dependente de tempo, de gravidade **baixa** e só cosmético: se o envio falhar por rede e outra requisição receber o 401, o registro fica `PENDENTE` com "Sem conexão com o servidor." em vez de "Sessão expirada…". O aviso da tela de login é o correto, e a sincronização após o login também. |
| O1 | **Resolvido** sob emulação: cerca de 2 s em vez de até 30 s. |
| O2 | **Resolvido**: o pacote é renovado logo após a revisão, e o pedido seguinte não cai em revisão. |

## Limpeza do reteste

- **Processos:** API, preview, controlador CDP e Chrome do perfil descartável encerrados. As portas 3496, 3497, 4297, 9333 e 9444 estão livres.
- **Banco:** `crm_teste_agente_e4b` apagado; não restou nenhum `crm_teste_*`. `db_crm` e `db_crm_homolog` presentes e intocados.
- **Arquivos temporários:** perfil do Chrome e arquivo de senha apagados.
- **Código do produto:** nenhuma alteração desde o início do reteste. Os 175 arquivos têm a mesma data e o mesmo tamanho, e não há arquivos novos; `vite.config.ts` e `index.html` também não mudaram. O `frontend/dist` ficou reconstruído para `http://localhost:3497`.
