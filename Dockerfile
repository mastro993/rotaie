FROM node:22-alpine

WORKDIR /app
ENV NODE_ENV=production \
    TZ=Europe/Rome \
    DATA_DIR=/data \
    PORT=8736

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY src ./src
COPY public ./public
COPY tools ./tools

VOLUME /data
EXPOSE 8736
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s CMD wget -qO- "http://127.0.0.1:${PORT}/api/config" > /dev/null || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "src/server.js"]
