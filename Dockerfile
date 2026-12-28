# The TypeScript services. Build with "--target services" or "--target web".

FROM node:22-alpine AS manifests
WORKDIR /app
COPY package.json package-lock.json ./
COPY apps/api/package.json apps/api/
COPY apps/scheduler/package.json apps/scheduler/
COPY apps/web/package.json apps/web/
COPY packages/db/package.json packages/db/
COPY packages/metrics/package.json packages/metrics/
COPY packages/shared/package.json packages/shared/

FROM manifests AS build
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM manifests AS production
RUN npm ci --omit=dev --no-audit --no-fund -w @pulse/api -w @pulse/scheduler
COPY --from=build /app/apps/api/dist apps/api/dist
COPY --from=build /app/apps/scheduler/dist apps/scheduler/dist
COPY --from=build /app/packages/db/dist packages/db/dist
COPY --from=build /app/packages/metrics/dist packages/metrics/dist
COPY --from=build /app/packages/shared/dist packages/shared/dist
COPY db/migrations db/migrations

# The API, the scheduler and the migrations. The command decides which one runs.
FROM node:22-alpine AS services
ENV NODE_ENV=production
WORKDIR /app
COPY --from=production /app .
USER node
CMD ["node", "apps/api/dist/main.js"]

FROM nginxinc/nginx-unprivileged:1.30-alpine AS web
COPY infra/web/nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/apps/web/dist /usr/share/nginx/html
