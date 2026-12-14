# Etapa 1: perfis, menus e cadastros do Admin

Situação: **entregue para homologação, aguardando aprovação.** As Etapas 2 a 5 não foram iniciadas.

## 1. O que mudou

### Decisões tomadas com você antes de começar
- **Admin mantém acesso total.** Continua vendo e aprovando tudo e ganha os cadastros exclusivos.
  Motivo: em produção não há usuário Comercial, então hoje só o Admin aprova exceções.
- **Registro de atendimento na ficha do cliente** continua (resultado, motivo, observação, data). Sai o
  campo de agendar próximo contato, que não teria onde aparecer sem a Agenda.

### Perfis
- Os três perfis passam a se chamar **Admin**, **Comercial** e **Representante** em todas as telas e mensagens.
- Os códigos internos (`ADMIN`, `GERENTE`, `VENDEDOR`) não mudaram. Por isso usuários, sessões, carteiras e
  regras existentes continuam valendo sem migração de dados.
- O Comercial enxerga a própria carteira e a dos representantes vinculados a ele (campo "Comercial responsável"
  no cadastro do representante), como o gerente já fazia.
- A tela de usuários não permitia escolher o perfil Comercial (só Admin e Representante). Agora permite.

### Menu e fluxo
- **Saíram do menu e do fluxo:** "Roteiro do dia", "Agenda" e "Integração SAP".
- Os endereços antigos (`/agenda`, `/roteiro`, `/visita/...`, `/integracao`) redirecionam para a Carteira, ou para a
  Administração no caso de `/integracao`. Links e favoritos antigos não quebram.
- **Carteira:** saíram "Abrir agenda", os filtros de retorno (atrasados, retorno hoje, sem próxima ação) e o botão de agendar.
  Cada cliente mostra o último atendimento.
- **Ficha do cliente (Visão 360° atual):** saíram o botão "Agendar", a aba "Retornos" e o quadro "Próxima ação".
  O histórico de atendimentos continua.
- **Dados preservados:** retornos, visitas e interações continuam no banco.
- **Também fechado no servidor:** as rotas de Agenda, Roteiro e Visita respondem "retirado do CRM" (410), e o registro de
  atendimento recusa agendar próximo contato. Assim nenhum retorno novo é criado fora da vista das telas.
- As telas antigas foram guardadas em `arquivados/etapa1-agenda-roteiro-integracao/`. O projeto não tem controle
  de versão (git), então essa é a cópia de segurança.

### Integração SAP adiada
- A carga de cadastros do SAP fica **suspensa** e responde "carga suspensa".
  - Motivo: uma carga sobrescreveria produtos e preços mantidos pelo Admin.
  - Para reativar: `SAP_CADASTROS=ativo`.
- O histórico das cargas antigas continua consultável pela API.
- Na Etapa 1 **não mexi no envio do pedido** (arquivo TXT) nem na leitura de retornos. Sem eles, o pedido não teria
  situação final. Isso será tratado na Etapa 3 (seção 4).

### Cadastros exclusivos do Admin (Administração, 5 abas)
Todas as rotas de cadastro exigem o perfil Admin no servidor. Toda gravação entra numa trilha de alterações
com quem, quando, antes e depois, consultável pelo ícone de histórico de cada registro.

| Aba | O que faz |
|---|---|
| **Representantes (LANDIX)** | Dados de acesso, perfil, código de representante SAP (preservado), nova **Referência LANDIX** (única), Comercial responsável (equipe), situação. A lista mostra quantos clientes cada um tem na carteira. A senha nunca vai para a trilha. |
| **Produtos (+ NCM)** | Código, descrição, unidade, grupo, situação e **NCM**. NCM inexistente e código repetido são recusados. Produto não é excluído, só inativado, o que o tira da Entrada de Pedidos. A antiga tela e rota de Produtos deixaram de gravar (só consulta), para que toda alteração passe pela validação e pelo histórico. |
| **Preços** | Tabelas de preço com vigência. Por produto: preço base e desconto máximo, com o preço mínimo calculado. Inativar uma tabela usada por cliente ativo pede confirmação. **Pedidos já gravados não mudam**, porque cada pedido guarda o próprio preço. |
| **NCM e IPI** | Cadastro de NCM e histórico das alíquotas de IPI por vigência (início e fim). |
| **CBS e IBS** | Alíquotas de CBS e IBS por vigência, gerais (todos os produtos) ou por NCM. |

Regras das vigências (IPI e CBS/IBS), que preservam o histórico:
- Os períodos não se sobrepõem.
- Uma nova vigência sem fim encerra a vigência aberta anterior no dia anterior ao novo início.
- Vigência que já começou: alíquota e início ficam preservados; só o fim e a observação mudam.
- Só uma vigência futura pode ser excluída, e a exclusão fica registrada.

Comercial e Representante consultam produtos e preços do cliente pela Entrada de Pedidos atual, que já respeita a carteira.

### Banco
- Migração **`007_cadastros_admin.js`**. Só cria tabelas e acrescenta colunas; não altera nem apaga dados.
  - Cria: `usuarios.referencia_landix`, `ncm`, `produtos.ncm_codigo`, `ncm_ipi_vigencias`, `aliquotas_cbs_ibs` e `cadastro_eventos`.
- Aplicada em `db_crm_homolog`.
- **Produção (`db_crm`) não foi tocada.** Ela ainda está no esquema original, sem nenhuma das migrações 001 a 007.
  Aplicá-las depende de sua autorização separada.

### Testes automáticos
`npm test`: **152/152**, incluindo as fases anteriores. Novo arquivo `11-etapa1-admin.test.js` com 23 testes
(17 iniciais e 6 das correções do reteste):
- matriz de acesso;
- representantes;
- produtos;
- preços sem alterar pedidos gravados;
- vigências de IPI;
- CBS/IBS;
- carga SAP suspensa.

Build do frontend ok. A checagem de tipos não acusa erro nos arquivos alterados; os erros de tipagem de rotas e de
componentes de interface não usados já existiam.

### Como aplicar em homologação
1. Parar a API de homologação.
2. Na pasta `backend`:
   ```powershell
   npm run db:migrate
   ```
   Aplica a 007 no banco do `.env` (homolog). Hoje já está aplicada.
3. Subir a API (`npm start`) e publicar o build do frontend (`npm run build` na pasta `frontend`).
4. Para criar ou atualizar os usuários de teste (`teste_admin`, `teste_gerente`, `teste_rep_a`, `teste_rep_b`), na pasta `backend`:
   ```powershell
   $env:SEED_SENHA = '<senha de teste>'; npm run db:seed-homolog
   ```

## 2. Cenários testados

Validação feita por um **agente de testes separado**, com:
- Admin;
- Comercial (equipe = representante A);
- dois Representantes com carteiras diferentes.

Banco próprio clonado do homolog, API e frontend isolados.

Data do sistema nos testes: 11/12/2026. O celular foi testado por emulação (375x812), sem aparelho físico.

### Primeira rodada

| # | Cenário | Resultado | Observação |
|---|---|---|---|
| 1 | Menu e rotas: sem Roteiro, Agenda e Integração SAP; Administração só para o Admin; URLs antigas redirecionam | Passou | |
| 2 | Carteira e ficha: sem agendamento; "Registrar atendimento" grava e aparece uma vez no histórico; histórico antigo visível | Passou | |
| 3 | Permissões: Comercial e Representante recebem 403 em `/api/admin/*` e `/api/users` (68 de 68 chamadas), banco sem mudança; isolamento de carteira | Passou | |
| 4 | Representantes (LANDIX): criar, editar, LANDIX única, código SAP preservado, vínculo com o Comercial, histórico sem senha | **Falhou** | F1: "Sem Comercial responsável" não desvinculava |
| 5 | Produtos (+ NCM): NCM, validações, inativar some da Entrada de Pedidos, histórico | Passou | |
| 6 | Preços: novo preço vale para pedido novo; pedidos gravados e PDF sem mudança; validações; confirmação ao inativar tabela | Passou | Confirmar a inativação de tabela em uso: não executado (preservar os clientes de teste) |
| 7 | NCM e IPI por vigência | Passou | |
| 8 | CBS e IBS | Passou | Criação feita pela API; na tela, listagem e filtro |
| 9 | Regressão: pedido pela tela, aprovação pelo Comercial, pedidos antigos, carga SAP suspensa | Passou | |
| 10 | Celular (emulação) | Passou | Ressalvas de usabilidade |

**F1 (falha grave):**
- **Passos:** vincular um representante a um Comercial, editar de novo, escolher "Sem Comercial responsável" e salvar.
- **Esperado:** o vínculo some e o Comercial deixa de ver a carteira.
- **Observado:** a gravação dava certo na tela, mas o vínculo continuava e o Comercial seguia vendo e aprovando.
- **Causa:** o servidor tratava o valor vazio enviado pela tela como "não alterar".

O agente também apontou, fora dos critérios:
- **A antiga rota de produtos:** deixava o Admin gravar e excluir sem histórico nem validação de NCM.
- **A API de Agenda e Roteiro:** continuava aceitando retornos, que ficariam ocultos.
- **Ajustes de texto e de tela no celular.**

Tudo isso foi corrigido.

### Reteste após as correções

| # | Cenário | Resultado |
|---|---|---|
| 1 | F1: vincular e desvincular pela tela. O Comercial passa a receber 404 na hora, o histórico registra "7 → vazio", e trocar o perfil deixa o vínculo consistente | Passou |
| 2 | Mensagens de duplicidade dizem o campo (LANDIX, código SAP, login) | Passou |
| 3 | Rota antiga de produtos só consulta (409 para o Admin gravar); `/produtos` leva à Administração | Passou |
| 4 | Agenda, Roteiro e Visita respondem 410 nas 11 rotas; atendimento com próximo contato é recusado (400) e sem ele grava (201); nenhum retorno novo; atendimento pela tela funciona | Passou |
| 5 | `/integracao` com o Representante leva à Carteira | Passou |
| 6 | Textos de validação e produto inativo citado por código e nome | Passou |
| 7 | Usabilidade: perfil visível no celular, ícones do NCM, código do produto, histórico legível | Passou |
| 7 | Usabilidade: aba tocada fica à vista no celular | Passou na 2ª correção (R1) |
| 8 | Regressão: pedido pela tela, Aprovações do Comercial, pedidos antigos e PDF | Passou |

## 3. Pendências

### Decisões de negócio
- **Grupos e polos pelo Representante:** criar e editar grupos e polos (Etapa 2) ainda precisa de confirmação.
  Até lá ficam preservadas as permissões de gravação atuais.
- **Quem analisa e libera novos clientes** (Etapa 2) e **quem aprova exceções comerciais.** Hoje aprovam o
  Comercial da equipe e o Admin, como já era.
- **Vigência das tabelas de preço:** hoje a Entrada de Pedidos usa a tabela do cliente enquanto ela estiver ativa;
  as datas são informativas. Falta decidir se a vigência passa a valer automaticamente.
- **CBS/IBS:** faltam os critérios aprovados pela empresa (por exemplo, por UF de destino ou classificação tributária)
  e a regra de cálculo. O cadastro guarda alíquotas e vigências, mas os pedidos não calculam CBS, IBS nem IPI.
- **Representante sem código SAP:** a regra atual de pedido exige o código SAP do representante. Com o SAP adiado,
  decidir na Etapa 3 se isso continua obrigatório.

### Integrações
- **LANDIX:** a forma de importar representantes não foi definida; por enquanto a referência é digitada.
- **SAP:** API, envio de TXT, leitura de retornos e sincronização de cadastros estão adiados. O envio de pedido ainda
  existe na tela de Pedidos e será revisto na Etapa 3, junto com a situação final do pedido dentro do CRM.
- **Condições de pagamento:** vinham do SAP e não estão entre os cinco cadastros do Admin. Hoje ficam como estão.
  Decidir se o Admin passa a mantê-las.

### Dados
- **Produção sem migrações:** `db_crm` não tem nenhuma das migrações 001 a 007. Aplicar depende de autorização.
- **Produtos sem NCM:** os produtos atuais não têm NCM; o filtro "Só sem NCM" da aba Produtos ajuda a completar.

### Testes
- **Sem aparelho físico:** o celular foi testado só por emulação.

- **Não executado:** confirmar a inativação de uma tabela em uso; envio ao SAP, e-mail e anexos (fora desta etapa);
  Relatórios e Dashboard (Etapa 5); concorrência entre dois Admins editando o mesmo registro.

**R1:**
- **Sintoma:** no celular, a aba tocada na Administração ficava parcialmente fora da tela.
- **Causa:** o roteador restaurava a rolagem antiga da barra de abas.
- **Correção:** a troca de aba passou a usar a navegação do roteador sem restaurar a rolagem.
- **Reteste:** passou nos três toques (Representantes, CBS e IBS, Produtos). A URL acompanha a aba, e Voltar e Avançar não quebram.
- **Desktop:** sem efeito colateral.

O relatório completo do agente, com as evidências, está em `docs/etapa1-relatorio-testes.md`.

### Usabilidade que fica para a Etapa 3
- Na Administração, a barra de abas não fica fixa: depois de rolar uma lista longa, é preciso voltar ao topo para
  trocar de aba.
- Em Pedidos, numa tela de 1024 px, o botão "Visualizar" fica fora da área visível e clicar na linha não abre o pedido.
  A tela de pedidos será refeita na Etapa 3.
- No celular, as tabelas da Administração exigem rolagem horizontal para ver as ações.

## 4. Roteiro curto para você testar

Use os usuários de teste do homolog. Com o Admin (`teste_admin`):
1. **Menu:** confira que não há "Roteiro do dia", "Agenda" nem "Integração SAP", e que há "Administração".
   Abra `/agenda` e `/roteiro` na barra de endereço: devem levar à Carteira.
2. **Representantes (LANDIX):**
   - Edite `teste_rep_b` e informe uma Referência LANDIX.
   - Tente a mesma referência em `teste_rep_a`: deve recusar.
   - Abra o histórico (ícone de relógio): a alteração aparece, sem senha.
3. **NCM e IPI:**
   - Crie o NCM `8471.30.12`.
   - Cadastre IPI de 10% a partir de 01/01/2026.
   - Depois cadastre 5% a partir de uma data futura: a primeira vigência fica encerrada na véspera.
   - Tente editar a alíquota da primeira: deve recusar.
4. **Produtos:**
   - Crie um produto com esse NCM.
   - Tente um NCM que não existe: deve recusar.
5. **Preços:**
   - Inclua o produto na tabela do cliente HML-A1 com preço e desconto máximo.
   - Anote o valor de um pedido antigo, altere o preço de um produto dele e reabra o pedido: o valor não muda.
6. **CBS e IBS:** cadastre CBS geral e IBS geral com vigência e filtre "Vigentes hoje".

Com o Comercial (`teste_gerente`):

7. O menu não tem "Administração".
   - Abrir `/admin` mostra "Acesso restrito".
   - A Carteira mostra os clientes de `teste_rep_a` e não os de `teste_rep_b`.

Com o Representante (`teste_rep_a`), de preferência no celular:

8. **Carteira:**
   - Não há agenda nem agendamento.
   - Em um cliente, use "Registrar atendimento" (sem venda exige motivo) e confira o histórico na ficha.
9. **Pedidos:** monte um pedido para HML-A1. Os produtos e preços são os da tabela do cliente, incluindo o produto novo do passo 5.
10. **Acesso negado:** abrir `/admin` mostra "Acesso restrito"; o servidor recusa as rotas de cadastro (403).
