# Etapa 3: Operação de pedidos

Esta etapa parte da versão homologada da Etapa 2. A integração com o SAP continua adiada e o PWA offline fica para a Etapa 4. Nenhuma alteração foi feita no banco de produção (`db_crm`).

## 1. Resumo

| Fluxo pedido | O que foi entregue |
|---|---|
| 1. Entrada de pedidos (Comercial e Representante) | Em **Pedidos → Novo pedido / Novo orçamento**: escolha do **grupo de clientes** (opcional, quando há grupos) e do **cliente/polo** entre os que o usuário pode ver; a lista mostra o polo, o CNPJ e o grupo. Os produtos e preços vêm da tabela do cliente. A tela mostra o preço de tabela, o preço praticado e o total por item, e um **resumo antes de confirmar** com cada item, a condição de pagamento e o total. O que falta corrigir (cliente sem tabela, produto sem preço, condição ou tipo de pedido não escolhidos, quantidade inválida) aparece numa lista antes do botão. |
| Sem aprovação e sem bloqueio | Conforme sua decisão, **nenhuma venda para em aprovação**. Todas as regras comerciais viraram **aviso** (migração 009): o pedido confirmado vai direto para **Aguardando envio**. Preço abaixo do mínimo da tabela e preço digitado muito acima da tabela (mais de 50%) aparecem como aviso na linha do item, sem impedir a venda. Estoque, crédito e títulos aparecem como **"Conferência do Comercial"**. Os avisos ficam gravados no pedido. O menu **Aprovações** some enquanto nenhuma regra exigir aprovação. O Admin ainda pode reativar uma regra, e o mecanismo antigo volta a valer. |
| Validação no backend | A API recalcula preços e totais, confere a carteira, a tabela, a condição de pagamento e o tipo de pedido. O representante do pedido é sempre o **dono da carteira do cliente**. Quando o Comercial lança, o pedido fica no nome do representante da equipe e o Comercial aparece como quem lançou. `vendedor_id` ou `user_id` enviados pelo navegador são ignorados. Cabeçalho e itens são gravados na mesma transação: uma falha em qualquer item desfaz tudo. A chave de envio impede pedido duplicado, inclusive com cliques simultâneos. |
| Orçamento → pedido | O fluxo de orçamento foi mantido. **Converter em pedido** cria um rascunho ligado ao orçamento original e revalida pela tabela e pelas condições atuais. As diferenças (preço de tabela, produto que saiu da tabela, condição que deixou de valer) aparecem para revisão antes de confirmar. |
| 2. Carteira de Pedidos | A tela **Pedidos** virou a **Carteira de pedidos** (sem página nova). Ela tem filtros de **período**, **tipo** (pedido ou orçamento), **grupo**, **cliente/polo**, **busca** (número, número SAP, cliente, CNPJ) e **representante**. O filtro de representante aparece só para o Comercial e o Admin. Os chips de situação continuam com as contagens. A lista mostra cliente, polo, cidade, grupo, representante, data, situação e valor. Os filtros rodam na API, sempre dentro da carteira: o Representante vê só os próprios pedidos, o Comercial vê a equipe e o Admin vê tudo. Filtrar por um representante fora do escopo dá erro 403. |
| Detalhe do pedido | O detalhe mostra o cliente, o **polo/grupo**, o **representante** (com código), os itens com preço de tabela, preço praticado e total, a condição de pagamento, a **situação no CRM**, os avisos, a origem (orçamento) e o histórico de envios por e-mail. Os itens guardam os preços do momento da gravação: mudar a tabela vale para os pedidos novos e não altera os já gravados. |
| 3. Envio por e-mail | No detalhe e na lista, o botão **Enviar por e-mail** traz os e-mails do cadastro do cliente já marcados. Você pode acrescentar outros, pedir cópia para si e escrever uma mensagem. **Revisar envio** mostra o documento, o total e a lista final de destinatários. Só depois disso vem **Enviar agora**. O PDF é o mesmo do botão PDF, gerado dos dados gravados. O resultado (**enviado** ou **falhou**, com o motivo) fica registrado no documento, em "Envios por e-mail", e na trilha do pedido. Rascunhos e cancelados não são enviados. A API confere o acesso ao documento. |

### Decisões aplicadas
- **Regras como aviso.** Sua resposta: "já terá tabela para cada representante, assim como os desconto, estoque seria o comercial, assim como credito e titulos". Por isso, desconto, estoque, crédito e títulos não exigem aprovação. **Premissa minha:** "cliente bloqueado" e "tabela fora da vigência" também viraram aviso, porque você pediu "nenhum tipo de bloqueio". Se quiser que alguma delas volte a exigir aprovação, o Admin muda em uma linha (`PUT /api/regras-comerciais/<código>`).
- **Destinatário do e-mail:** vem do cadastro do cliente e pode ser editado; a confirmação mostra a lista final.
- **Carteira de Pedidos** = a tela Pedidos existente, para não criar página redundante.
- **Polo** = o cliente (filial/unidade). O grupo serve só como filtro para achar o polo.

## 2. Para homologar

### Atualizar a homologação
A migração 009 **já foi aplicada em `db_crm_homolog`**. Para repetir em outra cópia: faça backup, rode `npm run db:migrate` na pasta `backend` e reinicie a API e o frontend. A 009 acrescenta uma coluna, muda o efeito das regras de `APROVACAO` para `AVISO` e cria a tabela `pedido_emails`. Ela não apaga dados.

O envio por e-mail usa o mesmo SMTP das notificações da Etapa 2. Para testar sem enviar nada a ninguém, use o servidor local de captura, como na Etapa 2:

```powershell
node scripts/smtp-teste.js --porta 2525 --pasta C:\temp\emails-homolog
```

Com `SMTP_HOST=127.0.0.1`, `SMTP_PORTA=2525`, `SMTP_STARTTLS=nunca` e `SMTP_REMETENTE=crm-homolog@homolog.local` no `backend/.env`. Use destinatários `@homolog.local`.

### Produção
As migrações 001–009 **não** foram aplicadas em `db_crm`. Isso exige sua autorização separada.

### Ajustes pedidos durante a etapa
- **Minha carteira:** o botão "Registrar atendimento" saiu dos cards. No lugar dele há **Editar cliente**, que abre o formulário de edição do cliente (o mesmo da tela Clientes). O botão de ligar e o link para a ficha continuam. A ficha do cliente não foi alterada.
- **Formulário de cliente (Novo e Editar):** um seletor **Seções | Abas** no topo deixa cada usuário escolher a forma de trabalhar. A escolha fica guardada no navegador.
  - Cada parte mostra quantos campos obrigatórios (*) faltam. Ao passar o mouse, aparece quais são.
  - Quando os obrigatórios de uma parte ficam completos, o formulário passa para a próxima (abre a seção seguinte ou ativa a aba seguinte) e põe o cursor no primeiro campo vazio.
  - Em campo de texto, o avanço acontece quando o usuário sai da parte (Tab ou clique fora). Assim não pula no meio da digitação e ainda dá para preencher os campos opcionais da mesma parte.
  - Quando o último campo da parte é uma lista ou opção, o avanço é imediato.
  - Ao abrir a edição de um cliente que já está completo, nada pula sozinho.
  - Há também os botões **Próxima / Anterior**.
  - Anexos não têm obrigatórios, então não avançam sozinhos.
  - O que o servidor exige para salvar não mudou.

## 3. Resultados dos testes

Detalhes em `docs/etapa3-relatorio-testes.md`.

| Bloco | Resultado |
|---|---|
| Testes automatizados do backend | **199 de 199** passaram: 23 novos da Etapa 3 e 2 antigos ajustados para "aviso em vez de aprovação". |
| Build do frontend | OK. O `tsc` só mostra os erros de tipagem de rota que já existiam. |
| Agente de testes (ambiente isolado) | Cenários 1 a 8 **passaram**: permissões por perfil e 2º Representante, Carteira e filtros, reversão por falha de item, idempotência, e-mail de orçamento e de pedido com o PDF conferido por sha256, falha de envio registrada, pedidos anteriores intactos, conversão de orçamento, preço novo só para pedido novo. |
| Tela (navegador) | Pedido como Representante, aviso sem bloqueio, envio por e-mail com confirmação do destinatário, visão do Comercial e o ajuste da Minha carteira: **passou**. |
| Correções depois do agente | Busca pelo código do cliente, estado "em andamento" no envio e texto de quantidade inválida, todos retestados. |
| Limpeza | Banco de teste removido (nenhum `crm_teste_*` restante). Servidores parados. `db_crm_homolog` com 9 migrações; `db_crm` com 0. |

## 4. Pendências

1. **Produção:** as migrações 001–009 não foram aplicadas em `db_crm`. Isso exige sua autorização separada.
2. **Decisão sua:** ao converter um orçamento cujo preço de tabela **subiu**, o pedido mantém o preço do orçamento. O preço que **caiu** é ajustado. A mudança aparece para revisão antes de confirmar. Quer que o preço que subiu também seja atualizado?
3. **Aviso de preço muito acima da tabela:** a tela avisa quando o preço passa 50% da tabela, mas a API não grava esse aviso no pedido, como faz com o preço abaixo do mínimo. Posso incluir como regra configurável, se quiser.
4. **E-mail:** o envio é na hora, sem nova tentativa automática. Depois de uma falha, a tela oferece "Tentar de novo". O SMTP real será configurado no `.env` na implantação.
5. **Carteira transferida:** os pedidos antigos ficam com o representante que os lançou. O novo dono da carteira vê os pedidos novos, mas não os antigos daquele cliente. Esse comportamento já era assim antes desta etapa.
6. **Premissa a confirmar:** "cliente bloqueado" e "tabela fora da vigência" também viraram aviso.
7. **Adiados conforme o escopo:** integração com o SAP e PWA offline (Etapa 4).

## 5. Roteiro curto para você testar

Antes, inicie o servidor de captura de e-mail (seção 2) e entre na homologação.

**Como Representante** (ex.: `teste_rep_a`):
1. **Pedidos → Novo pedido**. Escolha o cliente/polo e confira que a lista mostra só os clientes da sua carteira.
2. Informe a quantidade de 2 produtos. Em um deles, digite um preço bem abaixo da tabela. O aviso aparece na linha e embaixo, sem bloquear.
3. Confira o **Resumo antes de confirmar** (preço por item, condição de pagamento, total). Informe o nº do pedido e clique em **Confirmar pedido**. O pedido vai para **Aguardando envio**.
4. No detalhe, confira o polo/grupo, o representante, a condição, os itens e os avisos. Clique em **Enviar por e-mail**, use um endereço `@homolog.local`, clique em **Revisar envio** (aparece a lista de destinatários) e depois em **Enviar agora**. Confira o `.eml` na pasta do servidor de captura (o PDF vai anexo) e a seção "Envios por e-mail" do pedido.
5. Repita o envio para `rejeitar@homolog.local`: aparece "O envio falhou" com o motivo, e o registro fica no pedido.
6. Crie um **Novo orçamento** e envie por e-mail: o anexo sai como `orcamento_<nº>.pdf`. Depois use **Converter em pedido**: o rascunho mostra a origem e as diferenças.
7. Em **Minha carteira**, use **Editar cliente** num card.

**Como Comercial** (ex.: `teste_gerente`):
1. Em **Pedidos**, confira que aparecem os pedidos da equipe (os do `teste_rep_a`) e não os do `teste_rep_b`.
2. Filtre por **Representante**, **Cliente/polo**, período e situação.
3. Lance um **Novo pedido** para um cliente da equipe. No detalhe, o representante é o dono da carteira do cliente.
4. Confira que o menu **Aprovações** não aparece.

**Segundo Representante** (`teste_rep_b`): a Carteira não mostra os pedidos do `teste_rep_a`.