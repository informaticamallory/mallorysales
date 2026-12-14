# Integração SAP — cargas de cadastros (Fase 1)

> **Layout provisório.** Não havia canal nem layout de cadastros do SAP no projeto (só
> `sap-files/outbound` para pedidos e `sap-files/inbound` para retorno de pedidos). O formato
> abaixo foi definido pelo CRM e **precisa ser confirmado com a equipe do SAP**. Se o SAP já
> exporta em outro formato, adapta-se só a leitura (`lerCsv` e os nomes de colunas em
> `backend/src/services/sapCadastrosService.js`); as regras de gravação continuam.

## Como os arquivos chegam

```text
<SAP_DIR>/cadastros/          (padrão: <raiz do projeto>/sap-files/cadastros)
  entrada/      o SAP (ou alguém) deposita os arquivos aqui
  processados/  arquivos lidos com sucesso ou parcialmente, renomeados NNNNNN_<nome>
  erro/         arquivos com falha estrutural (nada foi gravado)
```

Formas de processar:

| Forma | Quem | Origem registrada |
|---|---|---|
| Tela **Integração SAP** → "Processar pasta de entrada" | ADMIN | `PASTA` |
| Tela **Integração SAP** → "Enviar arquivo" (até 10 MB) | ADMIN | `ENVIO_MANUAL` |
| `npm run sap:cadastros` (backend) | servidor / agendador | `PASTA` |
| Tela → "Reprocessar" numa carga | ADMIN | `REPROCESSAMENTO` |

Só uma carga roda por vez (trava no MySQL). Uma segunda chamada simultânea recebe 409.
O script termina com código 0 quando todas as cargas deram SUCESSO e com 2 em qualquer outro
caso, o que serve para o agendador alertar.

**Agendamento automático: não configurado.** Ainda não existe o canal do SAP para cá. Quando
ele existir, basta agendar `npm run sap:cadastros` (no Agendador de Tarefas do Windows ou no cron)
no mesmo horário em que o SAP gera os arquivos.

## Arquivos

- CSV com cabeçalho na primeira linha, separador `;` (aceita `,` se não houver `;` no
  cabeçalho), UTF-8 (com ou sem BOM), campos entre aspas com `""` para aspas internas.
- O **tipo vem do início do nome**: `CONDICOES_PAGAMENTO*`, `PRODUTOS*`, `TABELAS_PRECO*`,
  `PRECOS*`, `CLIENTES*` (`.csv` ou `.txt`). Exemplo: `CLIENTES_20261210.csv`.
- Na pasta de entrada eles são processados **nesta ordem**: condições → produtos → tabelas →
  preços → clientes. Assim o preço já encontra o produto e o cliente já encontra a tabela.
- Números: `1.234,56` ou `1234.56`. Datas: `AAAA-MM-DD` ou `DD/MM/AAAA`.
  Sim/não: `S/N`, `SIM/NAO`, `1/0`, `A/I`.
- **Célula vazia mantém o valor atual** (não apaga). Coluna ausente também não altera nada.

| Tipo | Chave (identificador estável) | Obrigatórias | Opcionais |
|---|---|---|---|
| CONDICOES_PAGAMENTO | `codigo` | codigo, descricao | ativo, ordem |
| PRODUTOS | `codigo` | codigo, descricao | unidade, grupo, codigo_barras, ativo |
| TABELAS_PRECO | `codigo` | codigo, nome, vigencia_inicio | vigencia_fim, ativo |
| PRECOS | `tabela` + `produto` | tabela, produto, preco | desconto_max_pct, ativo |
| CLIENTES | `codigo` | codigo, razao_social | nome_fantasia, cnpj, inscricao_estadual, email, telefone, cep, endereco, rua, numero, complemento, bairro, cidade, uf, tabela_preco, condicao_pagamento, representante, limite_credito, ativo, bloqueado, ultima_compra |

Exemplos prontos (dados fictícios) em `docs/exemplos-sap-cadastros/`.

## Regras de gravação

- **Sem duplicação.** Cada registro é localizado pelo código SAP (`codigo_sap`, único no banco).
  O preço é localizado por tabela + produto: a vigência é da tabela, não de cada preço (a tabela
  `tabela_preco_itens` tem uma linha por tabela e produto). Condição de pagamento ou tabela que já
  existia sem código é vinculada pelo nome/descrição, em vez de ser criada de novo.
- **Linha a linha.** Cada linha é validada e gravada isoladamente dentro da carga. Uma linha
  inválida é **rejeitada** e registrada com número da linha, chave, motivo e o conteúdo original.
  As demais são gravadas e a carga fica **PARCIAL**. Se todas as linhas forem rejeitadas, a carga
  fica **FALHA** ("nada foi gravado") e o arquivo vai para `erro/`. Linhas com a mesma chave no mesmo arquivo
  são rejeitadas, porque não dá para saber qual vale.
- **Falha estrutural** (coluna obrigatória ausente, arquivo vazio ou só com cabeçalho, aspas
  sem fechamento, erro inesperado): **nada** daquele arquivo é gravado. A carga fica **FALHA** e
  o arquivo vai para `erro/`. Os dados válidos de cargas anteriores continuam intactos.
- **Reprocessar.** Corrija o arquivo e coloque-o de novo em `entrada/` (ou envie pela tela), ou
  use "Reprocessar" para ler outra vez o arquivo guardado. Como a gravação é por chave, repetir
  uma carga resulta em "inalterados", nunca em duplicados. Arquivo idêntico a outro já carregado
  gera um aviso.
- **Inativação só explícita.** Um registro só é inativado com `ativo=N` na linha. Um registro que
  some do arquivo **não** é inativado: a regra de "carga completa" ainda não foi confirmada com a
  operação.
- **Preço novo não muda pedido salvo.** Cada item de pedido guarda preço e descrição do momento
  da gravação (Fase 0). Preço com `ativo=N` sai das opções de novos pedidos.
- **Carteira.** O código `representante` do SAP é comparado com `usuarios.codigo_representante_sap`:
  - cliente novo: entra na carteira do representante encontrado. Se o código não existir no
    CRM, o cliente fica sem carteira e isso vira aviso;
  - cliente existente sem carteira: é vinculado ao representante encontrado;
  - cliente existente com carteira diferente da informada: **a carteira do CRM é mantida**. O
    código informado fica em `clientes.representante_sap` e o caso aparece em "Divergência de
    carteira" na tela Integração SAP e na ficha do cliente (o admin vê os códigos; o
    representante vê só um aviso genérico de que o SAP informa outro representante).
  A fonte oficial do vínculo cliente → representante ainda precisa ser confirmada. Até lá, o
  CRM não troca carteira sozinho.
- **Interações, retornos e pedidos** ficam ligados ao `clientes.id` interno, que a carga nunca
  muda. Atualizar o cadastro não os afeta.
- **Última compra.** Com a coluna `ultima_compra`, o cliente passa a ter histórico de compras do
  SAP: preenchida, é a data da última compra; vazia, significa "sem compras registradas". Sem a
  coluna (ou antes da primeira carga), a ficha mostra "Histórico de compras indisponível".

## Registro de cada carga (`sap_cargas` e `sap_carga_ocorrencias`)

Data/hora, tipo, arquivo, hash SHA-256, origem, usuário, status (`SUCESSO`, `PARCIAL`, `FALHA`),
contagens (lidos, inseridos, atualizados, inalterados, rejeitados, avisos), mensagem e, por
ocorrência: linha, chave, nível (ERRO/AVISO), mensagem e conteúdo da linha.

## Pendências com o SAP

1. Confirmar o layout (nomes de colunas, separador, codificação, formato de datas e números).
2. Definir o canal (pasta compartilhada, SFTP, API) e o horário de geração. Depois, agendar o script.
3. Confirmar a fonte oficial do vínculo cliente → representante e o que fazer nas divergências.
4. Confirmar se haverá carga completa e se a ausência de um registro significa inativação.
5. Confirmar se o SAP consegue enviar `ultima_compra` (ou o histórico de faturamento).
6. Validar com arquivos reais em homologação.
