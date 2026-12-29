# Publicação na Hostinger (homologação online)

Ambiente: **Hospedagem Business/Cloud** da Hostinger, com o app Node.js do hPanel, e **um subdomínio só**. As telas e a API ficam no mesmo endereço: as telas em `/` e a API em `/api`. O banco começa vazio, com a estrutura criada pelas migrações e um Admin inicial.

> Este ambiente é de **homologação**. A Etapa 5 ainda não foi aprovada. Os e-mails ficam travados para destinatários de teste (`EMAIL_DESTINOS_PERMITIDOS`).

## 1. Gerar o pacote (no seu computador)

```powershell
node scripts/empacotar-hostinger.mjs
```

O script gera `deploy/mallosales-hostinger.tar.gz`, com cerca de 0,5 MB. O pacote contém:

- `src/`: a API;
- `public/`: as telas já compiladas;
- `database/migrations/`;
- `package.json` e `package-lock.json`.

O pacote **não leva** `.env`, senhas, testes, `node_modules`, backups nem dados. O script falha se algum desses itens entrar por engano, ou se as telas ainda apontarem para `localhost`.

## 2. Criar o banco no hPanel

Caminho: **Bancos de dados → Gerenciamento → Criar banco MySQL**. Anote o nome do banco, o usuário e a senha. A senha fica só no painel da Hostinger. Não a coloque em arquivo, chat ou e-mail.

Deixe o banco vazio. As tabelas são criadas automaticamente quando o app sobe pela primeira vez (veja `MIGRAR_AO_INICIAR` abaixo).

## 3. Criar o app Node.js

Caminho: **Websites → Adicionar site → Node.js Web App**. Escolha **enviar arquivo (upload)** e selecione `mallosales-hostinger.tar.gz`.

| Campo | Valor |
|---|---|
| Versão do Node.js | **22** (ou 24). O app exige 22.9 ou superior. |
| Root directory | raiz do pacote (`./`) |
| Build command | vazio (não há build no servidor; as telas já vão compiladas) |
| Output directory | vazio |
| Entry file | `src/server.js` |

## 4. Variáveis de ambiente (no painel do app)

| Variável | Valor | Observação |
|---|---|---|
| `DB_HOST` | o host informado no hPanel (normalmente `localhost`) | |
| `DB_PORT` | `3306` | |
| `DB_NAME` / `DB_USER` / `DB_PASSWORD` | os dados do passo 2 | |
| `DB_FUSO` | `-03:00` (padrão, não precisa informar) | Fuso das datas gravadas pelo banco. O padrão é o horário de Brasília, mesmo com o MySQL em UTC. |
| `MIGRAR_AO_INICIAR` | `sim` | Cria e atualiza as tabelas ao subir. Pode ficar ligado. |
| `ADMIN_INICIAL_LOGIN` | ex.: `admin.mallory` | **Temporária.** Só tem efeito se não existir nenhum Admin. |
| `ADMIN_INICIAL_SENHA` | senha forte, com 10 ou mais caracteres | **Temporária.** Nunca aparece no log. |
| `APP_URL` | `https://<subdomínio>` | Usado nos links dos e-mails. |
| `CORS_ORIGENS` | `https://<subdomínio>` | |
| `OPERACAO_FUSO` | `America/Sao_Paulo` | |
| `SESSAO_TTL_HORAS` | `12` | |
| `EMAIL_DESTINOS_PERMITIDOS` | ex.: `@homolog.test,voce@mallory.com.br` | **Obrigatória na homologação.** Qualquer outro destinatário é bloqueado e o e-mail fica com erro na fila. Itens que começam com `@` liberam o domínio inteiro. |
| `SMTP_HOST`, `SMTP_PORTA`, `SMTP_USUARIO`, `SMTP_SENHA`, `SMTP_REMETENTE` | dados do e-mail | Opcional. Sem esses dados, os avisos ficam na fila sem envio. |
| `SAP_RETORNO_INTERVALO_SEG` | `0` | Desliga a leitura automática da pasta do SAP (veja as limitações). |
| `ANEXOS_DIR` | pasta fora do app, se a Hostinger permitir | Veja as limitações. |

Não defina `PORT` por conta própria, a menos que a Hostinger peça. O app usa a variável `PORT` quando ela existe.

## 5. Subdomínio e HTTPS

Aponte o subdomínio (ex.: `vendas-homolog.mallory.com.br`) para o app e ative o SSL no hPanel. O modo offline (instalar no celular, service worker) **só funciona com HTTPS**.

## 6. Primeiro acesso

1. Abra `https://<subdomínio>` e entre com o Admin inicial.
2. Troque a senha em **Administração → Representantes → Editar**.
3. **Apague** `ADMIN_INICIAL_LOGIN` e `ADMIN_INICIAL_SENHA` do painel e reinicie o app.
4. Importe a planilha de representantes (**Administração → Representantes → Importar planilha**). Os usuários importados ficam **sem acesso até receberem senha**.
5. Confira os perfis e as áreas em **Administração → Perfis e áreas**.
6. Produtos, preços e tabelas: carregue pelas abas da Administração.

## 7. Atualizar a versão

Gere o pacote de novo (passo 1) e reenvie o arquivo no app. As migrações novas são aplicadas sozinhas ao subir, porque `MIGRAR_AO_INICIAR=sim`. Os dados do banco não são apagados.

## Limitações da hospedagem Business/Cloud (ler antes de decidir pela produção)

- **O app para quando fica sem acesso.** A Hostinger encerra o processo depois de um tempo sem visitas e o religa no próximo acesso. Com o app parado, **a fila de e-mails e a leitura dos retornos do SAP param**. Elas voltam quando alguém abre o sistema. A Hostinger não informa quanto tempo leva até o desligamento.
- **Integração SAP por pasta não funciona aqui.** O SAP precisaria ler e gravar arquivos numa pasta do servidor da Hostinger, e a hospedagem compartilhada não oferece isso. Enquanto o app estiver nessa hospedagem, envio e retorno de pedidos ao SAP ficam fora.
- **Anexos podem ser apagados na atualização.** A Hostinger informa que as pastas gerenciadas pelo deploy são sobrescritas a cada envio. Por padrão, os anexos ficam dentro do app. **Não sei** se a hospedagem permite gravar numa pasta fora do app (`ANEXOS_DIR`). Confirme com o suporte antes de anexar documentos que precisem ser guardados.
- Para **produção** (SAP, fila sempre ativa, anexos seguros), o caminho indicado é um **VPS**. O mesmo pacote roda lá, com PM2 e Nginx.

Referências: [Node.js Hosting Overview](https://docs.hostinger.com/node.js/overview), [Build Settings](https://docs.hostinger.com/node.js/build-settings), [Como adicionar um app Node.js](https://www.hostinger.com/support/how-to-deploy-a-nodejs-website-in-hostinger/), [Variáveis de ambiente](https://www.hostinger.com/support/how-to-add-environment-variables-during-node-js-application-deployment/).

## Easypanel (VPS da Hostinger): o caminho em uso

O Easypanel roda o app num container Docker. O processo não é desligado quando fica ocioso e os anexos ficam num volume. A imagem é montada pelo `Dockerfile` na raiz do repositório, que compila as telas e prepara a API na mesma imagem.

- **Fonte:** GitHub, branch principal. **Caminho de build: `/`** (a raiz do repositório, não `/backend`). Tipo de build: Dockerfile.
- **Domínio:** `vendas.malloryapp.com.br` apontando para a **porta 3333** do container, com HTTPS ligado.
- **Montagem (volume):** caminho no container `/app/dados`. É onde ficam os anexos e a pasta do SAP.
- **Variáveis:** as da tabela acima, mais `MIGRAR_AO_INICIAR=sim`, `EMAIL_DESTINOS_PERMITIDOS=...` e `SAP_DIR=/pedidos` (bind mount do host `/srv/erp-sftp/pedidos` em `/pedidos`). Não use `SAP_RETORNO_INTERVALO_SEG=0` aqui: isso desliga a leitura automática dos retornos do SAP (o padrão, 60 s, é o certo). `DB_HOST` é o nome interno do serviço MySQL, e `DB_USER`, `DB_PASSWORD` e `DB_NAME` vêm da aba de credenciais do serviço MySQL.
- **Atenção:** o Easypanel repassa as variáveis como `--build-arg` e elas aparecem no **log de build**. O Dockerfile não usa essas variáveis na imagem, mas quem tem acesso ao painel consegue ler os logs.
