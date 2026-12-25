# Общий образ для api, worker и queue-mock: APP задаёт папку в apps/.
FROM node:26-alpine AS base
WORKDIR /repo
RUN npm install -g pnpm@11.8.0
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml tsconfig.base.json ./
COPY apps/api/package.json apps/api/
COPY apps/queue-mock/package.json apps/queue-mock/
COPY apps/web/package.json apps/web/
ARG APP

# Зависимости не зависят от исходников: правка кода не запускает установку.
FROM base AS prod-deps
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --store-dir /pnpm/store --frozen-lockfile --prod --filter "@clinic/${APP}"

FROM base AS build
RUN --mount=type=cache,id=pnpm-store,target=/pnpm/store \
    pnpm install --store-dir /pnpm/store --frozen-lockfile --filter "@clinic/${APP}"
COPY apps/${APP} apps/${APP}
RUN cd "apps/${APP}" && node_modules/.bin/tsc -p tsconfig.build.json

FROM node:26-alpine
ARG APP
ENV NODE_ENV=production
COPY --from=prod-deps /repo/node_modules /repo/node_modules
COPY --from=prod-deps /repo/apps/${APP} /repo/apps/${APP}
COPY --from=build /repo/apps/${APP}/dist /repo/apps/${APP}/dist
WORKDIR /repo/apps/${APP}
USER node
CMD ["node", "--enable-source-maps", "dist/main.js"]
