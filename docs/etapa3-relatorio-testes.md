# Etapa 3: Relatório de testes

O ambiente era isolado: o banco `crm_teste_agente_e3` (cópia de `db_crm_homolog`, com os usuários de teste), a API na porta 3398, a tela na porta 5199 e um SMTP local de captura (porta 2526), que não entrega nada a ninguém. Os destinatários usados foram só `@homolog.local` e `@homolog.test`. Ao final, o banco foi removido, os servidores foram parados e os arquivos temporários foram apagados. Nenhuma senha nem token aparece neste relatório.

## 1. Testes automatizados (backend)

`npm test`: **199 de 199 passaram**. Destes, 23 testes novos estão em `backend/test/13-etapa3-pedidos.test.js` e 2 testes antigos foram ajustados para a decisão "aviso em vez de aprovação".

| Bloco | Cobertura |
|---|---|
| Regras como aviso | A 009 deixa as regras em AVISO, com responsável. Um pedido abaixo do mínimo e sem dados do SAP vai direto para Aguardando envio. O menu Aprovações só aparece se o Admin reativar uma regra (o teste 08 confirma que o mecanismo de aprovação continua funcionando quando é reativado). |
| Entrada por perfil | O Comercial lança para a equipe, e o pedido fica no nome do dono da carteira. O Comercial e o Representante recebem 404 fora do escopo. O vendedor enviado pelo navegador é ignorado. Faltar preço, condição ou tabela devolve 400 sem gravar. |
| Transação | Um gatilho no banco de teste faz o 2º de 3 itens falhar: não sobra cabeçalho, item nem evento. |
| Idempotência | Envio repetido em sequência e 4 em paralelo resultam num só pedido. |
| Orçamento → pedido | Revalida pela tabela atual, mantém o vínculo com o original, e o orçamento guarda o preço do momento. |
| Carteira de Pedidos | Escopo por perfil. Linha com cliente, polo, grupo, representante e total. Filtros por cliente, grupo (inclusive "sem grupo"), situação, tipo, período e busca (inclusive pelo código do cliente). Representante fora do escopo dá 403; valores inválidos dão 400. As opções de filtro dependem do perfil. |
| Detalhe e preços | O detalhe mostra cliente, polo, grupo, representante, condição, situação, itens e e-mails do cadastro. Mudar a tabela vale para o pedido novo e não altera o gravado. Um pedido anterior continua com os valores originais e com PDF. |
| Segundo Representante | GET, PUT, cancelar e PDF de pedido de outra carteira dão 404 (excluir é só do Admin: 403). Nada muda no pedido. |
| E-mail | Pedido e orçamento vão com o PDF certo: começa com `%PDF-`, contém o número e tem o mesmo sha256 registrado. Repetir com a mesma chave não manda outro e-mail. Falha 550 e servidor fora do ar são registrados como FALHA com o motivo e o evento. Outro Representante recebe 404; destinatário inválido, lista vazia ou mais de 10 dão 400; rascunho dá 409. O Comercial da equipe também pode enviar. |

Os outros 176 testes (Fases 0–3, Etapas 1–2) continuam passando. O build do frontend passou. O `tsc` só mostra os erros de tipagem de rota que já existiam.

## 2. Agente de testes (independente, pela API e pelo banco)

| # | Cenário | Resultado |
|---|---|---|
| 1 | Comercial e Representante lançam dentro das permissões. O 2º Representante não consulta nem altera pedido de outra carteira (GET, PDF, PUT, PATCH, cancelar, e-mail, anexos, repetir: 404; excluir: 403). Vendedor forçado no corpo é ignorado. | Passou |
| 2 | A Carteira de Pedidos traz cliente, polo, grupo, representante e total correto (conferido nos 8 pedidos). Os filtros só devolvem o permitido (Admin 8, Comercial 3, rep A 3, rep B 1). Representante fora do escopo: 403. | Passou |
| 3 | Uma falha no 2º de 3 itens reverte tudo (contagens iguais). O mesmo vale no PUT. Item sem preço ou quantidade inválida: 400, nada gravado. | Passou |
| 4 | Mesma chave: 3 em sequência dão 1 pedido; 4 e 8 em paralelo também dão 1. Chave de outro usuário: 409. | Passou |
| 5 | Orçamento e pedido por e-mail: destinatários, assunto e PDF conferidos (sha256 igual ao registrado). Repetir não reenvia. 550 e 451 ficam registrados como FALHA. | Passou |
| 6 | Os pedidos anteriores (ids 2, 6, 8, 9) mantêm `valor_total`, itens e PDF. | Passou |
| 7 | A conversão de orçamento mantém a origem, aponta as mudanças de preço e não duplica quando repetida. | Passou |
| 8 | Preço novo na tabela vale só para o pedido novo. | Passou |
| 9 | Tela | O agente não fez (ele não digita senha a pedido de outro agente). **Feito por mim no navegador:** veja a seção 3. |

### Pontos de atenção do agente e o que foi feito
| Ponto | Situação |
|---|---|
| A busca não achava pelo código SAP do cliente | **Corrigido**, com teste. |
| Uma resposta "em andamento" (envios simultâneos) aparecia como "falhou" na tela | **Corrigido:** agora aparece "em andamento". |
| Mensagem "Quantidade inválido" | **Corrigido.** |
| Preço digitado muito acima da tabela não gera aviso na API | A tela avisa quando o preço passa 50% da tabela. Na API não há regra para isso. **Pendência:** ver a seção 4 da entrega. |
| Ao converter orçamento, um preço que **subiu** mantém o valor antigo (o que caiu é ajustado) | É o comportamento da Fase 2, e a mudança aparece para revisão. **Precisa de decisão sua:** ver a pendência. |
| Destinatário bom e rejeitado no mesmo envio: ninguém recebe e o envio fica como FALHA | É o comportamento esperado do SMTP. O motivo aparece, e dá para tentar de novo sem o endereço ruim. |
| O 451 (erro temporário) aparece com o mesmo texto do 550 e não tem nova tentativa automática | É o comportamento atual: o envio é síncrono e a tela oferece "Tentar de novo". |
| Quando a carteira de um cliente é transferida, os pedidos antigos continuam com o representante anterior | É o comportamento de antes desta etapa. Ver a pendência. |
| Um envio feito "por outra pessoa" no meio do teste | Fui eu, testando pela tela. |

## 3. Teste da tela (navegador, homologação local)

| Como | O que foi conferido | Resultado |
|---|---|---|
| Representante | A Carteira de pedidos abre com os filtros. Em Novo pedido: cliente/polo, produto com preço baixo (o aviso aparece na linha e no painel, com "Conferência do Comercial" para estoque e títulos, sem bloquear), resumo com preço por item e total. Ao confirmar, o pedido vai para **Aguardando envio**. O detalhe mostra polo, representante e condição. **Enviar por e-mail**: destinatário digitado → **Revisar envio** mostra a lista → **Enviar agora** → "E-mail enviado", registrado. | Passou |
| Comercial | Vê o pedido da equipe, tem o filtro de Representante e não tem o menu Aprovações. | Passou |
| Representante (seu ajuste) | Minha carteira sem "Registrar atendimento". **Editar cliente** abre o formulário de edição do cliente certo. | Passou |
