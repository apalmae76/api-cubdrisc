FROM node:20.16-alpine AS base

# Instalar dependencias de Chromium para Alpine
RUN apk add --no-cache \
    chromium \
    nss \
    freetype \
    harfbuzz \
    ca-certificates \
    ttf-freefont \
    font-noto-emoji \
    && rm -rf /var/cache/apk/*

# Configurar Puppeteer
ENV PUPPETEER_SKIP_CHROMIUM_DOWNLOAD=true \
    PUPPETEER_EXECUTABLE_PATH=/usr/bin/chromium-browser

FROM base AS deps
WORKDIR /app
COPY --chown=node:node package*.json ./
RUN npm ci --ignore-scripts

FROM base AS builder
WORKDIR /app
COPY --chown=node:node package*.json ./
COPY --from=deps /app/node_modules ./node_modules
COPY --chown=node:node . .
RUN npm run build

# Instala phantomjs-prebuilt como dependencia de producción
RUN npm install phantomjs-prebuilt --save
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

FROM base AS runner
USER node

# Crear directorio para Chromium
RUN mkdir -p /home/node/.cache/puppeteer && chown -R node:node /home/node/.cache

WORKDIR /app
COPY --chown=node:node package.json ./
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/dist ./app

EXPOSE 3002
CMD [ "node", "app/src/main.js" ]