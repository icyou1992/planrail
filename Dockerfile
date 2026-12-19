FROM node:20-bookworm-slim
RUN apt-get update && apt-get install -y --no-install-recommends openssl ca-certificates && rm -rf /var/lib/apt/lists/* && npm i -g pnpm@12.15.0
WORKDIR /app
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY packages/outline/package.json packages/outline/
COPY packages/schedule/package.json packages/schedule/
COPY apps/web/package.json apps/web/
RUN pnpm install --frozen-lockfile
COPY packages ./packages
COPY apps/web ./apps/web
ENV NEXT_TELEMETRY_DISABLED=1
RUN DATABASE_URL=file:/tmp/build.db pnpm --filter @planrail/web build && mkdir -p /data && chown node:node /data && chown -R node:node apps/web/.next
ENV NODE_ENV=production DATABASE_URL=file:/data/planrail.db
USER node
WORKDIR /app/apps/web
EXPOSE 3100
CMD ["sh", "-c", "./node_modules/.bin/prisma migrate deploy && exec ./node_modules/.bin/next start -H 0.0.0.0 -p 3100"]
