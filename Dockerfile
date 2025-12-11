FROM node:20.16-alpine AS base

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
RUN npm ci --omit=dev --ignore-scripts && npm cache clean --force

# AÑADE ESTAS LÍNEAS PARA PHANTOMJS
RUN apk add --no-cache \
    phantomjs \
    fontconfig \
    freetype \
    ttf-dejavu \
    ttf-freefont \
    ttf-liberation

FROM base AS runner
USER node
COPY --chown=node:node package.json ./
COPY --chown=node:node --from=builder /app/node_modules ./node_modules
COPY --chown=node:node --from=builder /app/dist ./app

# Variable para PhantomJS
ENV PHANTOMJS_PATH=/usr/bin/phantomjs

EXPOSE 3002
CMD [ "node", "app/src/main.js" ]