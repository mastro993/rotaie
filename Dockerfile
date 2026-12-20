# syntax=docker/dockerfile:1
# Builds the web app and the server in one stage, then ships only what runs.

FROM node:24-alpine AS build
WORKDIR /repo
RUN npm install -g pnpm@10.28.0
COPY pnpm-lock.yaml pnpm-workspace.yaml package.json ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
RUN pnpm install --frozen-lockfile
COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps
RUN pnpm build \
 && pnpm --filter @rotaie/server deploy --prod --legacy /out \
 && cp -r apps/server/dist /out/dist \
 && cp -r apps/web/dist /out/web

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    TZ=Europe/Rome \
    DATA_DIR=/data \
    WEB_DIR=/app/web \
    PORT=8736
COPY --from=build /out/node_modules ./node_modules
COPY --from=build /out/package.json ./
COPY --from=build /out/dist ./dist
COPY --from=build /out/web ./web

VOLUME /data
EXPOSE 8736
HEALTHCHECK --interval=60s --timeout=5s --start-period=60s CMD wget -qO- "http://127.0.0.1:${PORT}/api/config" > /dev/null || exit 1

CMD ["node", "--disable-warning=ExperimentalWarning", "dist/main.mjs"]
