# Fluxo do pedido

## 1. Login

`POST /api/auth/login`. O backend devolve um token; o perfil e o código de representante vêm do
cadastro do usuário. Todas as chamadas seguintes usam esse token.

## 2. Abertura do pedido

Na tela **Pedidos → Novo pedido** o representante escolhe um cliente da própria carteira. O
frontend chama `GET /api/comercial/opcoes-pedido?cliente_id=` e recebe:

- vendedor (o dono da carteira, no formato `CÓDIGO - Nome`);
- tabela de preço do cliente e seus produtos com preço de tabela e preço mínimo;
- grupos de produtos, condições de pagamento, tipos de pedido e fretes cadastrados;
- `problemas`: cadastro faltando (cliente sem tabela, tabela inativa, representante sem código
  SAP, cliente inativo). Com problema, o botão **Confirmar** fica bloqueado e a mensagem aparece.

## 3. Montagem

O formulário valida enquanto o usuário digita: quantidade, preço abaixo do mínimo (desconto
acima do máximo da tabela) e número do pedido. Itens com erro ficam destacados.

## 4. Gravação

`POST /api/pedidos` (ou `PUT /api/pedidos/:id` na edição). O backend repete todas as validações
e grava cabeçalho e itens numa única transação. Em erro, nada é gravado, a mensagem aparece e o
formulário continua aberto com os dados.

Duplo clique ou reenvio: cada formulário aberto gera uma `chave_idempotencia`; reenvios com a
mesma chave devolvem o pedido já criado em vez de criar outro.

O pedido nasce com status `PENDENTE_TXT`. Preços, descrições e grupos ficam gravados nos itens.

## 5. Geração do TXT

Na lista de pedidos: botão de gerar carga por pedido ou **Gerar carga dos pendentes**.
`POST /api/pedidos/:id/gerar-carga` cria `sap-files/outbound/PED_<numero>.txt`, muda o status para
`TXT_GERADO` e registra o log. Cliques repetidos não geram carga duplicada.

## 6. Retorno do SAP

`POST /api/sap/import-return` (admin) lê um arquivo de `sap-files/inbound`:

```text
NUMERO_INTERNO|OK|NUMERO_SAP
NUMERO_INTERNO|ERRO||MENSAGEM_DO_ERRO
```

- `OK`: pedido vira `IMPORTADO` e recebe o número SAP.
- `ERRO`: pedido vira `ERRO_SAP` e guarda a mensagem.

Se o mesmo número interno existir em mais de um pedido aguardando retorno, a importação é
recusada (o número é único por cliente, não no sistema inteiro).
