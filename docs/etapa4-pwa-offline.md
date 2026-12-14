# Etapa 4 — PWA e pedidos offline

## Arquitetura

- **Service worker** (`dist/sw.js`): escrito à mão e gerado no build por um plugin inline em `frontend/vite.config.ts`
  (sem dependência). Pré-cache de todos os arquivos do bundle (nomes com hash), de `public/` e do `index.html`; a versão
  do cache é um hash do conteúdo. Navegação: rede primeiro, cai no `index.html` guardado. Arquivos do próprio site: cache
  primeiro. Google Fonts e jsDelivr (remixicon): stale-while-revalidate. A API (origem de `VITE_API_URL`, ou `/api/`) nunca
  passa pelo cache. No `activate` apaga os caches antigos. Registro só no build de produção (`src/lib/offline/pwa.ts`);
  nova versão aparece como aviso "Atualizar" (o SW novo só assume após o clique). Botão "Instalar aplicativo" quando o
  navegador oferece (`beforeinstallprompt`). Manifesto em `public/manifest.webmanifest`; ícones gerados por
  `node scripts/gerar-icones.mjs` (PNG feito com `node:zlib`).
- **Conexão** (`src/lib/offline/conexao.ts`): offline = `navigator.onLine === false` ou a última chamada à API falhou por
  rede (`apiFetch` marca `codigo: "SEM_CONEXAO"`). Com a API inalcançável, sonda `/api/health` a cada 30 s; no evento `online` do
  navegador, sonda logo e de novo em 2 s, 5 s e 10 s. Uma sincronização que termine em revisão ou bloqueio baixa o pacote de
  novo na hora (os preços/cadastros do aparelho ficaram velhos).
- **Sessão offline** (`routes/_authenticated/route.tsx`): sem conexão, vale a sessão local enquanto `expiraEm` estiver no
  futuro. Vencida, o app vai ao login (que precisa de internet) e avisa quantos pedidos da conta continuam no aparelho.
  401 encerra a sessão local mas não apaga pedidos. "Sair" apaga o pacote offline da conta e mantém os pedidos pendentes.
- **IndexedDB** (`src/lib/offline/db.ts`): banco `mallosales-offline`, stores `pacotes` (chave `usuario_id`) e `pedidos`
  (chave `id_local`, índice `usuario_id`). Toda leitura/escrita filtra pela conta da sessão local.
- **Pacote** (`src/lib/offline/pacote.ts`, `GET /api/offline/pacote`): baixado ao entrar (se tiver mais de 1 h ou não
  existir) e pelo botão "Atualizar dados agora" no indicador do cabeçalho. "Pronto para offline" = pacote presente + service
  worker controlando a página + sem pendência impeditiva. Aviso quando o pacote tem mais de 24 h.
- **Sincronização** (`src/lib/offline/sync.ts`, `POST /api/offline/pedidos`): um pedido por vez, com trava (memória +
  `navigator.locks`). Gatilhos: abrir o app, evento `online`, volta da conexão com a API, volta para a aba, a cada 60 s com
  pendentes e o botão "Sincronizar agora". 201/200 → Sincronizado; 409 `REVISAO_NECESSARIA` → Revisão; 403/422 → Bloqueado
  com motivo; 401 → continua pendente e leva ao login; falha de rede → continua pendente.
- **Idempotência**: o id local do pedido (UUID) é a `chave_idempotencia`. Se o servidor gravou e a resposta se perdeu, o
  reenvio devolve o mesmo pedido (200) sem revalidar — mesmo que o preço tenha mudado depois.
- **Revisão**: "Revisar" (em Pedidos → "Pedidos no aparelho") abre o editor de pedido online com o pedido do aparelho e
  um painel de diferenças. Preço de tabela alterado: escolher "Manter preço digitado" ou "Usar novo preço da tabela";
  produto indisponível: remover; condição/tipo inativo: escolher outro; número duplicado: trocar. Nada é aplicado sem
  clique. "Confirmar revisão e sincronizar" grava o novo payload (preços de tabela atuais; o original fica guardado) e
  sincroniza esse pedido.

## Limitação de segurança

A separação por conta no aparelho é **lógica, não criptografada**: quem tiver acesso ao navegador/perfil do aparelho
consegue ler, pelas ferramentas do navegador, os clientes, preços e pedidos guardados. O pacote fica no aparelho até
"Sair" ou até ser substituído. Use em aparelhos da empresa, com bloqueio de tela.

## Como testar no celular pela rede local

1. Descubra o IP do computador na rede (ex.: `192.168.0.10`). A API roda na porta do `.env` (padrão 3333).
2. Na API, inclua a origem do app em `CORS_ORIGENS` (ex.: `CORS_ORIGENS=http://localhost:5173,http://192.168.0.10:4173`)
   e reinicie a API.
3. No frontend:
   ```powershell
   $env:VITE_API_URL = "http://192.168.0.10:3333"; npm run build
   npm run preview        # já usa --host 0.0.0.0, porta 4173
   ```
4. No Chrome do Android, abra `chrome://flags/#unsafely-treat-insecure-origin-as-secure`, informe
   `http://192.168.0.10:4173`, ative e reinicie o Chrome (service worker e "Instalar" exigem contexto seguro).
5. Abra `http://192.168.0.10:4173`, entre, aguarde "Pronto para offline" no indicador do topo (se aparecer "Aplicativo
   ainda não guardado para offline", recarregue a página uma vez). Depois, desligue a rede e lance pedidos em Pedidos.

Liberar o firewall do Windows para as portas 3333 e 4173 pode ser necessário.
