# Fase 2 — Orçamentos, pedidos e integração com o SAP: entrega para homologação

Data: 10/12/2026. Ambiente: `db_crm_homolog` (migração 005 aplicada). **Produção (`db_crm`) não foi
alterada**: aplicar a 005 lá exige sua autorização separada.

## 1. O que mudou

### Banco — migração 005 (`database/migrations/005_orcamentos_aprovacao_envio_sap.js`)

Só acrescenta (não altera nem apaga dados). Ensaiada numa cópia do homolog com `db:comparar` OK
(usuários 3, clientes 2, produtos 10, pedidos 4, soma 14.275,60, sem itens órfãos).

- `usuarios.gerente_id` (equipe do gerente).
- Pedidos:
  - novos status: aguardando aprovação, reprovado, orçamento, orçamento convertido, orçamento perdido;
  - `numero_interno` opcional (rascunho e orçamento);
  - novas colunas: `versao`, vínculos orçamento ↔ pedido e repetição, `referencia_sap` única, resultado das regras, revalidação, aprovação vigente, detalhe técnico do erro.
- Tabelas novas:
  - `regras_comerciais`: 9 regras, padrão "aprovação";
  - `pedido_aprovacoes`, `pedido_eventos` (histórico), `pedido_envios` (tentativas), `sap_retornos`;
  - `titulos_abertos`, `anexos`.
- Datas de atualização de estoque, crédito e títulos; cargas ESTOQUE e TITULOS.
- PDFs já ligados a pedidos na Fase 0 (`integracao_logs`) copiados para `anexos`.

### Backend

| Arquivo | Conteúdo |
|---|---|
| `services/pedidoService.js` (reescrito) | Orçamento, rascunho, confirmação, versão, aprovação; conversão e repetição idempotentes com revalidação; cancelamento; eventos |
| `services/regrasService.js` (novo) | Avaliação das regras (tabela, cliente bloqueado, desconto, estoque, crédito, títulos, dados indisponíveis) e configuração pelo admin |
| `services/sapService.js` (reescrito) | TXT provisório, envio com trava e reconciliação, conferência de envio incerto, leitura automática de retornos, painel |
| `services/anexoService.js` + `utils/pdf.js` (novos) | Anexos com escopo de carteira e PDF do pedido (sem dependência nova) |
| `services/acesso.js`, `auth/sessao.js` | Escopo do gerente pela equipe |
| `services/crmService.js`, `services/cadastroService.js` | Ajustes de escopo e da ficha |
| `services/usuarioService.js` | Vínculo com o gerente |
| `services/sapCadastrosService.js` | Cargas ESTOQUE, TITULOS e limite de crédito |
| `router.js`, `utils/http.js`, `server.js` | Rotas novas (lista em `backend/README.md`), download binário e leitura automática do retorno |
| `scripts/processar-retornos-sap.js` (`npm run sap:retornos`), `scripts/seed-homolog.js` | `teste_gerente` com `teste_rep_a` na equipe |

### Frontend

| Tela | O que tem |
|---|---|
| **Pedidos** | Filtros por situação; editor em modo pedido ou orçamento; salvar rascunho; regras avaliadas no servidor enquanto edita; pedido de aprovação com justificativa; revisão das diferenças ao converter ou repetir. Visualização com situação, nº SAP, motivo da rejeição e detalhe técnico, aprovações, envios, histórico, PDF e anexos. Ações: enviar, converter, repetir, cancelar ou marcar perdido, conferir envio incerto |
| **Ficha do cliente** | Novo orçamento, novo pedido, "Repetir último pedido"; crédito e títulos com data de atualização; aba Anexos; pedidos clicáveis com nº SAP |
| **Aprovações** (nova, gerente e admin) | Fila "aguardando decisão" e "decididas"; aprovar e reprovar com motivo |
| **Admin** | Gerente de cada usuário |
| **Integração SAP** | Envios que pedem atenção; retornos lidos com conferência; efeito e validade de cada regra comercial |

### Testes automatizados

`npm test`: **111/111**, incluindo as Fases 0 e 1.

- Novos: `08-fase2-pedidos` (18) e `09-fase2-sap-pdf-anexos` (17).
- Ajustados por mudança intencional de comportamento: `01`, `04`, `05` e `07`.

## 2. Critérios de aceite

Validação feita por um agente de testes separado. Ele testou a API como caixa-preta, a partir dos
critérios, num banco próprio clonado do homolog: dois representantes de carteiras diferentes, um
gerente com equipe e um admin. As falhas foram corrigidas e os cenários afetados rodados de novo.
Depois disso fiz uma conferência visual das telas (representante → gerente → admin).

| # | Critério | Resultado | Evidência |
|---|---|---|---|
| 1 | Orçamento → status → pedido único | **Passou** | Orçamento criado, editado (v2) e consultado. 3 conversões simultâneas + 1 repetida → o mesmo pedido (201/200/200/200). Orçamento fica "convertido", com vínculo nos dois sentidos. Editar um orçamento convertido → 403 |
| 2 | Repetir último pedido com mudança de preço e disponibilidade | **Passou** | Com preço alterado, item fora da tabela e condição inativa, o rascunho mostra PRECO, CONDICAO e "removidos". O pedido original fica idêntico. Mesma chave → um só rascunho. Total falso no corpo é ignorado |
| 3 | Tabela, alçada, estoque, crédito, títulos, dado indisponível | **Passou** (falhou na 1ª rodada) | Desconto 43,20 → apto; 43,19 → aprovação. Estoque insuficiente com efeito aprovação, bloqueio e aviso. Crédito excedido e títulos vencidos disparam. Sem dado ou com dado de 30 h (validade 24 h) → indisponível. **Falha corrigida (S1):** o representante podia aumentar o limite de crédito pelo cadastro e escapar da regra. Agora, alterado no CRM, o limite deixa de valer como dado do SAP (regra "indisponível") até a próxima carga |
| 4 | Aprovação, equipe e revalidação | **Passou** | Rep não aprova (403). Decisão grava responsável, data, motivo e versão. Reprovar sem motivo → 400. Mudar quantidade depois de aprovado → nova aprovação; mudar observação mantém a aprovação. Estoque caiu depois da aprovação → envio pede nova aprovação. Gerente → 404 em tudo do rep B (fora da equipe). Ninguém aprova o que solicitou nem pedido da própria carteira. Rascunho, orçamento, aguardando, reprovado e cancelado não são enviados (409) |
| 5 | TXT com códigos corretos; código ausente bloqueia | **Passou** (pasta simulada) | `H\|TA-11…\|HML-A1…\|TRA…\|CV…\|…\|CRM000000011`, sem acentos. Sem código da condição, do cliente ou do rep, ou com campo maior que o layout → 400 com o motivo; o pedido segue "Aguardando envio" e editável |
| 6 | Envio e retorno automático até confirmado; rejeição com motivo | **Passou** (pasta simulada) | Retorno OK lido sozinho em < 20 s → "Confirmado no SAP" com o nº. ERRO → "Rejeitado pelo SAP" com mensagem e detalhe técnico; corrigir e reenviar gera a tentativa 2 com histórico. Retorno OK **sem** nº SAP não confirma (fica inválido) |
| 7 | Reprocessamento e falha com resultado incerto | **Passou** (falhou na 1ª rodada) | Mesmo retorno de novo → "já aplicado", sem efeito. Inválidos e sem pedido ficam visíveis. 3 envios simultâneos → 1 arquivo. Falha de gravação → registrada, sem envio. Envio interrompido → "incerto", bloqueia o reenvio até o admin conferir. **Falha corrigida (F1):** o retorno de rejeição antigo lido de novo depois do reenvio rejeitava a nova tentativa. Agora vira conflito visível, e o admin só aplica depois de conferir no SAP |
| 8 | PDF; anexo recuperável; outra carteira bloqueada | **Passou** | PDF com cliente, rep, itens, quantidades, valores, condição, situação e nº SAP. Anexos PDF e PNG gravados, listados de novo e baixados com hash idêntico. Rep B → 404. Tipo inválido → 400; acima de 10 MB → 413. *Não testado:* persistência depois de reiniciar o servidor (os arquivos ficam em disco e o registro no banco) |
| 9 | Fases 0 e 1 continuam funcionando | **Passou** | Login, carteira, ficha, contato, agenda e isolamento entre carteiras. `vendedor_id`, `usuario_id`, `status` e `aprovacao_id` no corpo são ignorados. Suíte das Fases 0 e 1 verde |

**Fim a fim com o SAP de homologação: Não executado.** Não há acesso ao SAP. Os critérios 5, 6 e 7
foram validados com a pasta simulada: o "SAP" foi representado por arquivos colocados na pasta de
retorno.

### Ajustes feitos a partir das observações do agente

- Mensagens com o nome da situação em vez do código interno.
- O envio sem aprovação orienta "Solicitar aprovação".
- O número do pedido é limitado a 12 caracteres já na gravação (limite do TXT).
- Retorno sem separador → "Formato inválido".
- Anexo de outra carteira → "Anexo não encontrado".
- Mensagem de crédito indisponível explica a causa.
- "•" no PDF.
- Rascunho criado por conversão ou repetição já vem com faturamento = hoje.

## 3. SAP: o que foi testado e o que falta

| Item | Situação |
|---|---|
| Envio TXT | Pasta simulada; **layout provisório** (`docs/integracao-sap-pedidos.md`) |
| Retorno | Arquivos de exemplo na pasta de retorno |
| Estoque, crédito, títulos | Cargas CSV no formato provisório da Fase 1 |

Para fechar o fim a fim:

1. Layout oficial de envio e de retorno pela equipe do SAP, idealmente com a referência do CRM e o nº da tentativa no retorno.
2. Pastas de homologação compartilhadas com o SAP, configuradas em `SAP_DIR`.
3. Extração periódica de estoque, títulos e limite de crédito.
4. Códigos SAP das condições de pagamento: hoje **nenhuma condição do homolog tem código**, então todo envio é bloqueado com esse motivo até a carga.

## 4. Decisões (confirme ou peça ajuste)

1. **Desconto acima do máximo** → aprovação do gerente (sua escolha).
2. **Crédito, títulos e estoque**: efeito configurável, padrão aprovação; dado ausente ou mais velho que 24 h → "indisponível" (sua escolha).
   - **Consequência no homolog:** enquanto não houver cargas de estoque, crédito e títulos, **todo pedido pede aprovação**. O admin pode mudar o efeito em Integração SAP → Regras comerciais.
3. **Equipe**: o admin vincula rep → gerente; o gerente vê e aprova só a equipe; o admin aprova qualquer pedido (sua escolha).
   - Antes o GERENTE via todas as carteiras. Hoje não existe nenhum GERENTE em `db_crm` nem em `db_crm_homolog`, então ninguém perde acesso.
4. **TXT**: o atual foi corrigido e é provisório (sua escolha). Arquivo `PED_CRM<id>[_T<n>].txt`, referência `CRM` + 9 dígitos.
5. **Crédito disponível** = limite − saldo dos títulos em aberto. **Pedidos do CRM ainda não faturados não são descontados.** Diga se devem ser.
6. **Limite de crédito editado no CRM** (campo "Sugestão de limite" do cadastro) continua gravando, mas não vale para a regra até a próxima carga do SAP.
7. **Retorno repetido de tentativa anterior** não é aplicado sozinho: fica como conflito para o admin conferir e, se for resposta nova, aplicar.
8. **Pedido enviado ao SAP** não é editado nem excluído, nem pelo admin. Antes o admin podia.
9. **Ninguém aprova o próprio pedido** nem o que ele mesmo solicitou.

## 5. Pendências e observações

- **Critérios não executados:**
  - fim a fim com o SAP de homologação;
  - persistência dos anexos depois de reiniciar o servidor.
- Um pedido aprovado cujas condições pioraram (ex.: estoque caiu) continua mostrando "Enviar ao SAP". O envio é recusado com a orientação, e a tela passa a mostrar "Solicitar aprovação".
- Dois arquivos de exemplo antigos que estavam em `sap-files/inbound` (`00241_ok.txt`, `00241_erro.txt`) foram lidos pela leitura automática quando o servidor de homologação subiu. Ficaram registrados como "sem pedido", visíveis para conferência, e foram **movidos** (não apagados) para `sap-files/inbound/processados/`.
- Os usuários de teste ainda **não** existem no `db_crm_homolog`: rode o seed (seção 6) com a senha que você escolher.
- Decisões ainda em aberto da Fase 0: pedido id 8; `db_crm.schema_migrations` vazia.

## 6. Implantação em homologação

Na pasta `backend` (PowerShell):

```powershell
npm run db:migrate
```

```powershell
$env:SEED_SENHA = '<senha de teste, 8+ caracteres>'; npm run db:seed-homolog
```

```powershell
npm run dev
```

Configuração opcional no `backend/.env`, sem credenciais no código (ver `.env.example`):

| Variável | Para que serve |
|---|---|
| `SAP_DIR` | Pastas `outbound`/`inbound` |
| `SAP_RETORNO_INTERVALO_SEG` | Intervalo da leitura automática do retorno (padrão 60 s; 0 desliga e usa `npm run sap:retornos` no agendador) |
| `ANEXOS_DIR` | Pasta dos anexos (padrão `arquivos/anexos`; **inclua no backup**) |

Frontend: `cd ..\frontend; npm run dev`. Produção (`db_crm`): só com autorização, seguindo o roteiro da Fase 0 (clonar → migrar a cópia → `db:comparar` → migrar).

Dados SAP de teste (como `teste_admin`, Integração SAP → "Enviar arquivo", de `docs\exemplos-sap-cadastros\`):

1. Carregue CONDICOES_PAGAMENTO, PRODUTOS, TABELAS_PRECO, PRECOS e CLIENTES (Fase 1).
2. Carregue ESTOQUE e TITULOS.
3. Para que um pedido possa ser enviado, a condição usada precisa ter código SAP.

## 7. Roteiro de teste (representante e gerente)

| # | Quem | Passos | Esperado |
|---|---|---|---|
| 1 | `teste_rep_a` | Ficha HML-A1 → Pedidos e orçamentos → **Novo orçamento**, 2 itens, salvar | "Orçamento em aberto"; regras aparecem como informativas |
| 2 | rep A | Abrir o orçamento → **Converter em pedido** (clique duas vezes) | Um só rascunho, com aviso das mudanças; o orçamento fica "convertido" |
| 3 | rep A | No rascunho, preço abaixo do mínimo → número do pedido → **Confirmar** | Quadro "precisa de aprovação" com a regra; justificativa → **Solicitar aprovação e gravar** → "Aguardando aprovação" |
| 4 | `teste_gerente` | Menu **Aprovações** | Vê o pedido do rep A, a regra e a justificativa; não vê nada do rep B |
| 5 | gerente | Reprovar sem motivo; depois com motivo | Sem motivo não deixa; com motivo, o rep vê "Reprovado" e o motivo |
| 6 | rep A | Corrigir o preço → Confirmar | Sem regras, vai para "Aguardando envio" |
| 7 | rep A | Abrir → **Enviar ao SAP** | "Enviado ao SAP"; arquivo em `sap-files\outbound` |
| 8 | admin | Criar em `sap-files\inbound` um `.txt` com `<referência>\|OK\|4500000001\|ok` (referência = último campo do cabeçalho do TXT) | Em até 60 s: "Confirmado no SAP" com o nº |
| 9 | rep A | Outro pedido enviado; retorno `<referência>\|ERRO\|\|Cliente bloqueado` | "Rejeitado pelo SAP", motivo e detalhe técnico; Editar → reenviar gera tentativa 2 |
| 10 | admin | Copiar de novo o mesmo arquivo de retorno OK | Integração SAP: "Já aplicado (sem efeito)"; nada muda no pedido |
| 11 | rep A | Ficha → **Repetir último pedido** | Novo rascunho com os preços de hoje; o pedido antigo não muda |
| 12 | rep A | Ficha → Anexos → anexar PDF; recarregar; baixar; **PDF** do pedido | O anexo continua lá; o PDF traz cliente, itens, situação e nº SAP |
| 13 | `teste_rep_b` | Tentar abrir `/cliente/<id do HML-A1>` e o pedido do rep A | "Não encontrado" |
| 14 | todos | Fases 0 e 1: login, carteira, agenda, registrar contato | Iguais à Fase 1 |
