# syntax=docker/dockerfile:1
FROM oven/bun:1.3.12 AS bun
FROM node:24-bookworm-slim AS toolchain
COPY --from=bun /usr/local/bin/bun /usr/local/bin/bun
WORKDIR /app
COPY package.json bun.lock ./

FROM toolchain AS builder
RUN bun install --frozen-lockfile
COPY build.mjs tsconfig.json ./
COPY licenses ./licenses
COPY src ./src
COPY server ./server
RUN bun run check && bun run build

FROM toolchain AS dependencies
RUN bun install --frozen-lockfile --production

FROM node:24-bookworm-slim AS runtime
# Sharp uses the system font collection to render Chinese document watermarks.
RUN apt-get update && apt-get install -y --no-install-recommends fonts-noto-cjk && rm -rf /var/lib/apt/lists/*
ENV NODE_ENV=production HOST=0.0.0.0 PORT=18878
WORKDIR /app
COPY --from=dependencies /app/node_modules ./node_modules
COPY --from=builder /app/dist ./dist
COPY --from=builder /app/licenses ./licenses
COPY package.json ./
COPY server ./server
COPY src/*.ts src/*.json ./src/
COPY src/vendor/dubias ./src/vendor/dubias/
COPY scripts/import-legacy.mjs scripts/refresh-directory.mjs scripts/check-encoding.mjs ./scripts/
RUN mkdir -p /app/.runtime && chown node:node /app/.runtime
USER node
RUN node --input-type=module -e "await import('./server/install.ts')"
EXPOSE 18878
# MySQL may still be applying schema migrations on a slow Windows volume.
HEALTHCHECK --interval=15s --timeout=7s --start-period=15m --retries=5 CMD ["node","-e","fetch('http://127.0.0.1:18878/healthz',{signal:AbortSignal.timeout(5500)}).then(r=>{if(!r.ok)throw Error('HTTP '+r.status)}).catch(e=>{console.error(e.cause?.code||e.message);process.exit(1)})"]
CMD ["node","server/main.ts"]
