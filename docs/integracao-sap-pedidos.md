# Integração de pedidos com o SAP (Fase 2)

> **Layout PROVISÓRIO.** O projeto não tem layout homologado pela equipe do SAP. O formato abaixo
> corrige o da Fase 0 (código SAP do representante, da condição e referência estável) e deve ser
> trocado pelo modelo oficial assim que ele for entregue. Os testes de envio rodam **somente em
> homologação**, com pastas de homologação.

## Pastas

| Pasta | Uso |
|---|---|
| `<SAP_DIR>/outbound` | o CRM grava um TXT por envio |
| `<SAP_DIR>/inbound` | o SAP (ou a rotina de homologação) deixa os arquivos de retorno |
| `<SAP_DIR>/inbound/processados` | o CRM move para cá cada retorno lido (nada é apagado) |

`SAP_DIR` padrão: `<raiz do projeto>/sap-files`. Configure no `backend/.env`.

## Envio — arquivo `PED_<referência>[_T<tentativa>].txt`

ASCII sem acentos (acentos são removidos; outros caracteres não ASCII viram `?`), linhas terminadas
em `\n`, campos separados por `|` e com **largura fixa**: texto completado com espaços à direita,
número com zeros à esquerda, valores em centavos. Nenhum campo é truncado: se um valor não cabe,
o envio é recusado com o motivo.

Cabeçalho (1 linha):

| # | Campo | Largura | Origem |
|---|---|---|---|
| 1 | `H` | 1 | fixo |
| 2 | Número do pedido | 12 | `pedidos.numero_interno` |
| 3 | Código SAP do cliente | 20 | `clientes.codigo_sap` |
| 4 | Código SAP do representante | 30 | `usuarios.codigo_representante_sap` do dono do pedido |
| 5 | Código SAP da condição de pagamento | 30 | `condicoes_pagamento.codigo_sap` |
| 6 | Data de faturamento (AAAA-MM-DD) | 10 | `pedidos.data_faturamento` (ou entrega) |
| 7 | Total em centavos | 12 | recalculado no backend |
| 8 | Referência do CRM | 15 | `CRM` + id do pedido com 9 dígitos (ex. `CRM000000123`) |

Itens (1 linha por item):

| # | Campo | Largura |
|---|---|---|
| 1 | `I` | 1 |
| 2 | Sequência | 3 |
| 3 | Código SAP do produto | 20 |
| 4 | Quantidade | 10 |
| 5 | Preço unitário em centavos | 12 |
| 6 | Total do item em centavos | 12 |

Bloqueiam o envio (HTTP 400 `DADOS_INVALIDOS`, lista em `problemas`; o pedido continua
"Aguardando envio" para correção): código SAP ausente do cliente, representante, condição ou
produto; campo maior que a largura; caractere `|`; pedido sem itens; valor negativo.

Só são enviados pedidos **Aguardando envio** (`PENDENTE_TXT`) ou **Rejeitados pelo SAP** (`ERRO_SAP`),
com as regras comerciais reavaliadas no momento do envio e cobertas por aprovação, se for o caso.

### Concorrência e resultado incerto

- Um envio por pedido de cada vez (trava `GET_LOCK` por pedido). Cliques ou chamadas simultâneas
  geram um único arquivo.
- Cada tentativa fica em `pedido_envios` (`PREPARANDO` → `ENVIADO`, ou `FALHA`).
- Falha ao gravar na pasta → `FALHA` (HTTP 502 `FALHA_COMUNICACAO`), nada é considerado enviado e o
  pedido segue "Aguardando envio".
- Se o processo cair no meio (tentativa presa em `PREPARANDO`), o próximo envio confere a pasta:
  arquivo presente → considera enviado sem gerar outro; arquivo ausente → `INCERTO`, e o pedido
  **não é reenviado** até o administrador conferir no SAP e registrar "SAP recebeu" ou "SAP não
  recebeu" (tela Integração SAP ou visualização do pedido).

## Retorno — qualquer `*.txt` em `<SAP_DIR>/inbound`

Uma ou mais linhas, separadas por `|`:

```text
CRM000000123|OK|4500012345|Pedido criado
CRM000000124|ERRO||Cliente bloqueado para faturamento no SAP
```

| Campo | Conteúdo |
|---|---|
| 1 | Referência do CRM (ou, para arquivos antigos da Fase 0, o número do pedido, se for único) |
| 2 | `OK` ou `ERRO` |
| 3 | Número do pedido no SAP (obrigatório com `OK`) |
| 4 | Mensagem |

- Lido automaticamente a cada `SAP_RETORNO_INTERVALO_SEG` segundos (padrão 60; `0` desliga), pelo
  botão "Ler retornos agora" ou por `npm run sap:retornos` (agendador do Windows, se preferir).
- `OK` com número SAP → pedido **Confirmado no SAP** com o número exibido. `ERRO` → **Rejeitado pelo
  SAP**, com mensagem amigável e o texto original em "Detalhe técnico"; o representante corrige e
  reenvia (nova tentativa, histórico mantido).
- Cada linha é registrada em `sap_retornos`. Ler de novo o mesmo retorno não repete efeito
  (`JA_APLICADO`). Linhas que não casam com um pedido (`SEM_PEDIDO`, `AMBIGUO`), mal formadas
  (`INVALIDO`) ou contraditórias (`CONFLITO`, ex. OK depois de confirmado com outro número) ficam
  visíveis em Integração SAP até o administrador marcar como conferidas.
- Falha de comunicação (não gravou / não se sabe se gravou) é diferente de rejeição do SAP: a
  primeira aparece em "Envios que pedem atenção"; a segunda só vem pelo arquivo de retorno.

## Cargas de estoque e títulos (mesmo processo dos cadastros da Fase 1)

| Arquivo | Colunas | Efeito |
|---|---|---|
| `ESTOQUE_*.csv` | `produto;quantidade` | atualiza estoque e a data de atualização do produto |
| `TITULOS_*.csv` | `cliente;documento;vencimento;saldo` (+ `parcela;emissao;valor`) | posição **completa** de títulos em aberto: substitui a anterior; se alguma linha for rejeitada, nada é aplicado |
| `CLIENTES_*.csv` | coluna `limite_credito` | atualiza limite e a data de atualização do crédito |

Exemplos em `docs/exemplos-sap-cadastros/` e `docs/exemplos-sap-retorno/`.

Sem carga (ou com dado mais velho que a validade configurada na regra), estoque, crédito e títulos
contam como **indisponíveis**, nunca como disponíveis, e seguem o efeito da regra
`*_INDISPONIVEL` (padrão: aprovação do gerente).
