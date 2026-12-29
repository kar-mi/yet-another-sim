FROM oven/bun:1.5.0 AS build
WORKDIR /app
RUN chown bun:bun /app
USER bun
COPY --chown=bun:bun package.json bun.lock ./
RUN bun install --frozen-lockfile
COPY --chown=bun:bun . .
RUN bun run build

FROM oven/bun:1.5.0-slim AS deps
WORKDIR /app
RUN chown bun:bun /app
USER bun
COPY --chown=bun:bun package.json bun.lock ./
RUN bun install --frozen-lockfile --production

FROM oven/bun:1.5.0-slim
WORKDIR /app
RUN chown bun:bun /app
USER bun
COPY --chown=bun:bun package.json tsconfig.json ./
COPY --chown=bun:bun --from=deps /app/node_modules ./node_modules
COPY --chown=bun:bun raids ./raids
COPY --chown=bun:bun static ./static
COPY --chown=bun:bun src ./src
COPY --chown=bun:bun --from=build /app/.bundle ./.bundle

CMD ["bun", "src/server/server.ts"]
