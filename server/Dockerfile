# Build context: la cartella principale del repo (vedi docker-compose.yml)
FROM node:22-alpine

# Fuso orario per gli avvisi ricorrenti inviati dal server (TZ in docker-compose.yml)
RUN apk add --no-cache tzdata

WORKDIR /app
COPY server/server.js server/chat.js server/scheduler.js ./
COPY server/public ./public
COPY extension/schedule.js ./public/schedule.js

ENV PORT=8080 \
    DATA_DIR=/data \
    NODE_ENV=production

RUN mkdir -p /data && chown node:node /data
USER node
VOLUME ["/data"]
EXPOSE 8080

HEALTHCHECK --interval=30s --timeout=3s \
  CMD wget -qO- http://127.0.0.1:8080/health || exit 1

CMD ["node", "server.js"]
