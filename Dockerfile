# syntax=docker/dockerfile:1
# --------------------------------------------------------------------------
# Multi-stage build. The final image contains no compiler, no dev
# dependencies and no source — just dist/, public/, seed/ and prod modules.
# --------------------------------------------------------------------------

FROM node:22-bookworm-slim AS build
WORKDIR /app

# better-sqlite3 needs a toolchain to build its native addon.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 make g++ \
 && rm -rf /var/lib/apt/lists/*

COPY package.json package-lock.json ./
RUN npm ci

COPY tsconfig.json ./
COPY src ./src
RUN npm run build

# Reinstall production dependencies only, keeping the compiled native addon.
RUN npm ci --omit=dev


FROM node:22-bookworm-slim AS runtime
WORKDIR /app
ENV NODE_ENV=production

COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/dist ./dist
COPY package.json ./
COPY public ./public
COPY seed ./seed
COPY docs ./docs

# SQLite lives on a volume so the database survives container replacement.
RUN mkdir -p /app/data && chown -R node:node /app/data
VOLUME ["/app/data"]

ENV DEMO_MODE=true \
    HOST=0.0.0.0 \
    PORT=3000 \
    DATABASE_PATH=/app/data/concierge.db \
    SEED_ON_BOOT=true

USER node
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=4s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:'+(process.env.PORT||3000)+'/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"

CMD ["node", "dist/index.js"]
