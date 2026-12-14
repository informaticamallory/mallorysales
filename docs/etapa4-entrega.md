# Etapa 4 — PWA e pedidos offline: entrega para homologação

Detalhes técnicos: [etapa4-pwa-offline.md](etapa4-pwa-offline.md). Relatório completo dos testes: [etapa4-relatorio-testes.md](etapa4-relatorio-testes.md).

## 1. Resumo das mudanças

**Aplicativo instalável e utilizável offline**
- Manifest, ícones e service worker próprio, sem dependência nova. O MalloSales pode ser instalado ("Instalar aplicativo") e abre sem sinal.
- O service worker guarda a tela do aplicativo, as fontes e os ícones. Os dados de trabalho ficam no armazenamento do aparelho (IndexedDB), separados por conta.

**Carga para uso offline**
- Ao entrar com conexão, o app baixa um pacote com os dados da carteira de quem está logado: clientes e polos, grupos, tabelas com produtos e preços, condições de pagamento e tipos de pedido.
- O pacote é renovado a cada hora, pelo botão "Atualizar dados agora" e logo depois de uma sincronização que encontrou dados desatualizados.

**Indicador no cabeçalho**
- Mostra Online/Offline, "Pronto para offline" ou "Incompleto" e o número de pedidos no aparelho.
- O painel do indicador traz a data e hora da última atualização, as contagens e o que falta (ex.: "1 cliente(s) sem tabela de preço: ..."). Também traz os botões "Atualizar dados agora", "Sincronizar agora" e "Instalar aplicativo".

**Pedido e orçamento sem internet**
- É a mesma Entrada de Pedidos, alimentada pelo pacote local. O Representante escolhe grupo e polo, inclui produtos, informa quantidades e condição de pagamento e confere o total.
- O pedido fica salvo no aparelho como **"Pendente de sincronização"** e continua lá depois de fechar e reabrir o app.

**"Pedidos no aparelho" na Carteira de Pedidos**
- Mostra a situação de cada pedido: Pendente, Sincronizando, Revisão necessária, Bloqueado (com o motivo) ou Sincronizado (com o número e o botão "Abrir").
- Ações disponíveis: Revisar, Tentar de novo, Excluir do aparelho e Remover da lista.
- Cada conta vê e sincroniza apenas os próprios pedidos.

**Sincronização**
- É automática: ao abrir o app, quando a conexão volta, ao voltar para a aba e a cada 60 s enquanto houver pendentes. Também há o botão "Sincronizar agora".
- O identificador do pedido no aparelho é a chave de idempotência. Se o CRM gravou e a resposta se perdeu, o reenvio devolve o pedido já registrado, sem duplicar e sem revalidar.

**Revalidação no servidor**
- O servidor confere de novo o acesso ao cliente e ao polo e as condições comerciais.
- Exige **"Revisão necessária"**, sem gravar nada, quando:
  - mudou o preço de tabela de algum item;
  - um produto saiu da tabela;
  - a tabela do cliente mudou;
  - a condição de pagamento ou o tipo de pedido ficou inativo;
  - o número do pedido já existe;
  - uma regra comercial bloqueia o pedido.
- O Representante vê a diferença (preço antigo, novo e digitado) e decide item a item. Os dados digitados ficam preservados e nada muda sem a confirmação dele.
- **Acesso revogado:** a gravação é bloqueada e o motivo aparece.
- **Sessão expirada:** o pedido fica guardado e o login pede a mesma conta.

**Servidor:** duas rotas novas, `GET /api/offline/pacote` e `POST /api/offline/pedidos`. O pedido sincronizado é gravado com origem `OFFLINE` e com o evento "Lançado offline em ... e sincronizado". Não houve migração de banco.

**Ajuste visual:** no cabeçalho, o nome do usuário só aparece em telas largas, para caber o indicador.

## 2. Decisões tomadas

**Suas, confirmadas no início da etapa**
- O celular é homologado pela rede local, com a opção do Chrome Android que trata o endereço como seguro.
- O offline só funciona enquanto a sessão (12 h) for válida.
- Pedido e orçamento podem ser lançados offline.

**Minhas, dentro do escopo**
- "Sem sinal" vale tanto para o aparelho desconectado quanto para o servidor fora do alcance.
- O botão "Sair" apaga os clientes e preços baixados, mas mantém os pedidos pendentes.
- Erros de preenchimento detectados só no servidor (ex.: confirmar pedido sem número) viram revisão, e não erro, para que o Representante consiga corrigir.
- Se o Admin reativar a aprovação de regras, a revisão permite "solicitar aprovação" com uma caixa de marcar.

## 3. Resultados dos testes

- **Backend:** `npm test`, 225 de 225 passaram. São 26 testes novos da Etapa 4, entre eles pacote restrito à carteira, idempotência, envio repetido depois de mudança de preço, conta trocada, acesso revogado, revisão por preço, produto, tabela, condição, tipo e número, orçamento e sessão expirada.
- **Build e tsc:** o build passou. O tsc não tem erro novo de lógica; os 4 a mais são do tipo de rota que já existia.
- **Aceitação:** feita por um agente de testes separado, com Chrome headless controlado pelo protocolo de depuração, num perfil descartável e com o banco isolado `crm_teste_agente_e4`, já removido. O modo avião foi simulado pela emulação de rede do Chrome junto com a parada real dos servidores.

| # | Cenário | Resultado |
|---|---|---|
| 1 | Preparar online: indicador, contagens, o que falta e cache do app | Passou |
| 2 | Pedido offline com 3 itens (e orçamento): total conferido, "Pendente de sincronização" | Passou |
| 3 | Fechar e reabrir o app ainda sem sinal: pedido completo e pendente | Passou |
| 4 | Reconectar: o pedido aparece uma única vez, com origem OFFLINE, cliente, polo, itens e valores certos; "Abrir" funciona | Passou |
| 5 | Queda de conexão após a gravação (proxy derrubando a resposta): o CRM devolve o pedido já registrado | Passou |
| 6 | Preço alterado com o aparelho offline: revisão com a diferença; grava uma vez após a confirmação | Passou |
| 7 | Sessão expirada com pedido pendente: pedido preservado, login pede a mesma conta, sincroniza depois | Passou |
| 8 | Troca de conta: a segunda conta não vê nem sincroniza o pedido da primeira (tela e API) | Passou |
| 9 | Acesso ao cliente revogado: "Bloqueado" com o motivo, nada gravado | Passou |
| 10 | Entrada de pedidos online como Comercial e como Representante (origem WEB) | Passou |
| 11 | Leitura em tela de celular (375x812) | Passou depois da correção D1 |
| 12 | Instalabilidade (manifest, ícones, "Instalar aplicativo") | Passou |

**Defeitos encontrados e corrigidos (retestados)**
- **D1:** o painel "Uso offline" saía da tela no celular. Corrigido.
- **D2:** com a sessão expirada, o pedido ficava "Sincronizando..." sem mensagem. Corrigido.
- **Pacote desatualizado:** depois de uma revisão de preço, o pacote do aparelho continuava com o preço antigo até 1 h. Agora é renovado na hora.
- **Aviso no login:** o aviso "Sem conexão" demorava de 25 a 40 s para sumir depois que a rede voltava. Agora some em cerca de 2 s.

**Importante:** tudo foi validado por **emulação** (Chrome desktop em modo headless, viewport de celular). **Nenhum cenário foi validado em aparelho físico.**

## 4. Pendências
- **Teste em aparelho físico:** a fazer na sua homologação (roteiro abaixo).
- **Homologação sem HTTPS:** o service worker no celular depende da opção do Chrome. Para uso real, a homologação e a produção precisam de um endereço HTTPS.
- **Mensagem de sessão expirada (baixa):** às vezes o pedido fica com a mensagem "Sem conexão" em vez de "Sessão expirada". Isso acontece quando outra tela recebe o aviso de sessão vencida primeiro. A tela de login mostra o aviso certo e o pedido sincroniza normalmente depois do login.
- **Separação por conta:** é lógica, não criptografada. Quem tiver acesso técnico ao navegador do aparelho consegue ler o que foi baixado. Recomendação: usar aparelhos da empresa com bloqueio de tela.
- **Primeira abertura com o servidor fora:** a primeira abertura do app com a API inalcançável pode levar até 8 s. Depois disso o app já sabe que está offline.
- **Produção:** as migrações 001–009 ainda não foram aplicadas em `db_crm`. Isso exige sua autorização separada. Esta etapa não criou migração nova.
- **Integração com o SAP:** continua adiada.
- **Pendência da Etapa 3:** continua aberta. É o caso de preço que subiu na conversão de orçamento.

## 5. Roteiro curto para homologar pelo celular

**Preparação no computador** (detalhes em [etapa4-pwa-offline.md](etapa4-pwa-offline.md), seção "Como testar no celular pela rede local")
1. Coloque o celular e o computador na mesma rede e anote o IP do computador (ex.: `192.168.0.10`).
2. Na API de homologação, inclua `http://<IP>:4173` em `CORS_ORIGENS` e reinicie.
3. Gere o build com `VITE_API_URL=http://<IP>:<porta da API>` e rode `npm run preview`.
4. Libere no firewall do Windows a porta da API e a 4173.

**No celular (Chrome Android)**
1. Abra `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, informe `http://<IP>:4173`, ative a opção e reinicie o Chrome.
2. Abra `http://<IP>:4173` e entre como **teste_rep_a**.
3. Toque no indicador do topo. Confira a data da atualização e "Pronto para offline". Se aparecer "Aplicativo ainda não guardado para offline", recarregue a página uma vez. Toque em **Instalar aplicativo**.
4. Ative o **modo avião**. Abra o app instalado, vá em **Pedidos → Novo pedido**, escolha o polo, inclua 2 ou 3 produtos, informe o número, a quantidade e a condição, confira o total e confirme. O pedido aparece em "Pedidos no aparelho" como **Pendente de sincronização**.
5. Feche o app por completo e abra de novo, ainda em modo avião. O pedido continua lá, completo.
6. Desative o modo avião. Em alguns segundos o pedido vira **Sincronizado**, com o número. Toque em **Abrir** e confira o pedido na Carteira de Pedidos, que deve aparecer uma vez só.
7. **Preço alterado:** lance outro pedido offline. Peça a alguém (Admin) que altere o preço de um dos produtos na tabela do cliente e depois reconecte. O pedido deve ficar em **Revisão necessária**. Toque em **Revisar**, confira a diferença, escolha manter o preço ou usar o novo e confirme.
8. **Troca de conta:** com um pedido pendente, toque em **Sair** e entre como **teste_rep_b**. O pedido de A não deve aparecer. Volte para **teste_rep_a**: o pedido continua lá e sincroniza.
9. **Comercial:** confira que um pedido online feito como **teste_gerente** continua normal.
