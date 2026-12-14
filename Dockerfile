# MalloSales: imagem única (API + telas no mesmo endereço). Usado pelo Easypanel (Hostinger VPS).
# Caminho de build no Easypanel: raiz do repositório ("/"), arquivo: Dockerfile.
# Nenhuma credencial entra na imagem: tudo vem das variáveis de ambiente do painel em tempo de execução.

# 1) Telas (Vite). Sem VITE_API_URL: a API é o mesmo endereço das telas.
FROM node:22-slim AS telas
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
# legacy-peer-deps: o lockfile já fixa as versões; o npm 10 da imagem recusa o aviso de peer do @tanstack/react-start (pede Vite 7).
RUN npm ci --legacy-peer-deps --no-audit --no-fund
COPY frontend/ ./
RUN npx vite build

# 2) API
FROM node:22-slim
ENV NODE_ENV=production \
    PORT=3333 \
    ANEXOS_DIR=/app/dados/anexos \
    SAP_DIR=/app/dados/sap
WORKDIR /app
COPY backend/package.json backend/package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund && npm cache clean --force
COPY backend/src ./src
COPY database/migrations ./database/migrations
COPY --from=telas /build/frontend/dist ./public
# /app/dados: monte um volume aqui no Easypanel para os anexos sobreviverem às atualizações.
RUN mkdir -p /app/dados/anexos /app/dados/sap && chown -R node:node /app/dados
USER node
EXPOSE 3333
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3333)+'/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "src/server.js"]
