# Etapa 5 — Regras de cálculo (metas, Dashboard e relatórios)

Este documento descreve de onde vem cada número do Dashboard (`/dashboard`), dos Relatórios (`/relatorios`) e das
metas. As mesmas funções do backend alimentam a tela, a tabela paginada e as exportações Excel/PDF, então os números
batem entre si.

## 1. Fonte de dados

| Indicador | Fonte |
|---|---|
| Quantidade | `SUM(pedido_itens.quantidade)` |
| Valor ("Valor em pedidos") | `SUM(pedido_itens.valor_total)`: valor líquido de desconto, sem impostos |
| Nº de pedidos | pedidos distintos que contam (abaixo) |
| Ticket médio | valor ÷ nº de pedidos |
| Clientes compradores | polos distintos com pedido que conta |

Tudo é calculado na hora da consulta. Nenhum total fica guardado.

## 2. Pedidos que contam no realizado

Entra no realizado o pedido que:

1. **não é orçamento** (`pedido_orcamento = 0`);
2. está em uma destas situações: `PENDENTE_TXT` (aguardando envio), `TXT_GERADO` ou `ENVIADO_SAP` (enviado ao SAP),
   `IMPORTADO` (confirmado no SAP);
3. tem **data do pedido** dentro do período, inclusive nas duas pontas.

**Não entram:** rascunho, aguardando aprovação, reprovado, rejeitado pelo SAP (`ERRO_SAP`), cancelado e orçamentos
(em aberto, convertidos ou perdidos). Orçamento convertido não conta em duplicidade, porque o que conta é o pedido gerado
na conversão. A aba Pedidos mostra todas as situações e indica, em cada uma, se ela entra no realizado.

### Data do pedido

A data usada é a **data de criação do pedido no CRM** (`DATE(COALESCE(created_at, criado_em))`). O campo
`pedidos.data_pedido` é um texto livre no formato pt-BR ("dd/mm/aaaa, hh:mm") e não serve para filtrar por período com
segurança. Essa é a mesma data usada pela Carteira de Pedidos e pela árvore de grupos (Etapa 2), o que garante que o
link "Abrir na Carteira" do Dashboard mostre exatamente os documentos contados.

### Cancelamentos

O cálculo é sempre feito ao vivo. Se um pedido que contava for cancelado, ele sai do realizado (e das metas) na próxima
consulta. Nada precisa ser reprocessado.

### Devoluções

Não são descontadas, porque ainda não existe fonte de dados de devolução (nem no CRM, nem no retorno do SAP). A tela e
os relatórios avisam isso.

## 3. Valor faturado e margem (pendências)

- **Valor faturado:** "Valor faturado: indisponível (sem retorno de faturamento do SAP)". O SAP hoje só confirma a
  importação do pedido, sem informar o faturamento. O valor faturado nunca aparece como 0.
- **Margem:** o realizado é `null`. A API devolve `margem: { disponivel: false, motivo: "Sem custo de produto
  cadastrado e sem definição de margem aprovada pela empresa." }`. A meta de margem (%) pode ser cadastrada, mas a tela
  mostra "Margem indisponível" no realizado, no saldo e no % atingido.

## 4. Pedidos ainda no aparelho (offline)

Pedidos lançados sem conexão que ainda não foram sincronizados existem só no aparelho e **nunca entram nos totais**. O
Dashboard mostra um bloco à parte, calculado no próprio navegador: "No aparelho (ainda não sincronizados): N pedido(s),
R$ X — fora dos totais do CRM". Depois de sincronizado, o pedido é gravado no CRM e passa a seguir as regras acima.

## 5. Escopo por perfil

A identidade vem sempre do token. Os IDs enviados pelo navegador (`cliente_id`, `grupo_id`, `vendedor_id`,
`produto_id`) só filtram e são validados contra o escopo do usuário.

| Perfil | Vê |
|---|---|
| Representante (VENDEDOR) | pedidos da própria carteira; não tem filtro de representante |
| Comercial (GERENTE) | a própria carteira e a da equipe (`usuarios.gerente_id`) |
| Admin | tudo |

Respostas de erro dos filtros:

| Situação | Código |
|---|---|
| Data inválida ou `de` > `ate` | 400 |
| ID mal formado | 400 |
| Cliente (polo) fora da carteira ou inexistente | 404 |
| Grupo inexistente ou sem polo visível para o usuário (exceto Admin e o criador do grupo) | 404 |
| Produto inexistente | 404 |
| Representante fora da equipe | 403 |
| Representante inexistente | 404 |

Sem período informado, o padrão é do dia 1 do mês atual até hoje.

### Filtros ignorados

- A aba Pedidos e o relatório de Pedidos ignoram `produto_id`, porque contam documentos e não itens. A tela indica isso.
- A árvore Grupo → Polo (aba Clientes) usa só o período.

## 6. Metas

### Cadastro

- **CLIENTE:** meta de um polo. Exige `cliente_id` e não aceita `produto_id`. O `vendedor_id` é ignorado, e o
  representante exibido é o dono atual do cliente.
- **PRODUTO:** meta de um produto para um representante. Exige `produto_id` e `vendedor_id` (perfil VENDEDOR ou
  GERENTE) e não aceita `cliente_id`.
- Vigência `data_inicio`..`data_fim` (fim ≥ início). Objetivos de quantidade, valor (R$) e margem (%). Cada um é opcional
  e ≥ 0, mas ao menos um precisa ser > 0. A margem vai até 100.
- Não pode haver duas metas **ativas** iguais (mesmo tipo, alvo, representante e vigência) → 409. Um índice único sobre
  uma coluna gerada protege isso também contra gravações simultâneas.
- O tipo não muda depois de criado. "Excluir" = desativar (`ativo = 0`, idempotente). Criação, alteração, desativação e
  reativação ficam registradas em `meta_eventos` (antes/depois).

### Permissões

| Ação | Representante | Comercial | Admin |
|---|---|---|---|
| Consultar | metas da própria carteira | carteira + equipe | todas |
| Criar / alterar / desativar | 403 | clientes da carteira/equipe e representantes da equipe | tudo |

Meta fora do escopo → 404. Cliente fora da carteira → 404. Representante fora da equipe → 403.

### Realizado da meta

- **CLIENTE:** todos os pedidos que contam daquele polo, com data dentro da vigência da meta.
- **PRODUTO:** itens do produto nos pedidos que contam do representante (`pedidos.vendedor_id`), dentro da vigência.
- A vigência da meta é usada no cálculo. O período do filtro só seleciona quais metas aparecem (as que têm vigência
  cruzando o período).
- Saldo = meta − realizado (pode ser negativo, quando a meta foi superada). % atingido = realizado ÷ meta × 100, só
  quando a meta é > 0; sem objetivo naquela dimensão aparece "—".
- Totais por dimensão: somam apenas as metas que têm objetivo naquela dimensão.
- Filtros: cliente e grupo selecionam metas de CLIENTE; produto seleciona metas de PRODUTO; representante vale para
  as duas.

## 7. Relatórios e exportação

- Relatórios: Pedidos (um documento por linha, com a coluna "Conta no realizado"), Clientes (polos com compras no
  período), Produtos (quantidade, valor, pedidos e clientes) e Metas.
- A tabela é paginada no servidor (50 por página). O total de registros e a linha de totais são do resultado completo.
- Excel (.xlsx) e PDF são gerados no backend com a **mesma** consulta, sem paginação, até 50.000 linhas (acima disso,
  422 `LIMITE_EXPORTACAO`). O arquivo traz cabeçalho com relatório, período, filtros, usuário e data de geração, e a
  mesma linha de totais da tela.
- Consulta vazia: a tela mostra "Nenhum registro para os filtros selecionados" e desabilita a exportação. A API
  responde 422 `RELATORIO_VAZIO`.
- PDF em paisagem quando há mais de 6 colunas. O cabeçalho da tabela se repete em cada página.
