# The web version: the same gallery, for phones and other browsers. Your photos are mounted read-only at /library.
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
# The Electron binary is only needed on Windows.
RUN ELECTRON_SKIP_BINARY_DOWNLOAD=1 npm ci --no-audit --no-fund
COPY scripts scripts
COPY src src
RUN node scripts/build.mjs && npm prune --omit=dev --no-audit --no-fund

FROM node:24-alpine
RUN apk add --no-cache ffmpeg
WORKDIR /app
COPY --from=build /app/node_modules node_modules
COPY --from=build /app/package.json ./
COPY --from=build /app/dist dist
RUN rm -f dist/main/main.cjs dist/main/preload.cjs && mkdir -p /data /cache /shared && chown node:node /data /cache /shared
ENV NODE_ENV=production NODE_NO_WARNINGS=1 PORT=8080
USER node
EXPOSE 8080
HEALTHCHECK --interval=60s --timeout=10s --start-period=60s CMD wget -qO- http://127.0.0.1:8080/healthz || exit 1
CMD ["node", "dist/main/server.cjs"]
