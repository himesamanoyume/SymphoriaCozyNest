# syntax=docker/dockerfile:1

# ---------- 构建 ----------
FROM node:20-alpine AS build
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund || npm install --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html ./
COPY scripts/sync-version.mjs ./scripts/sync-version.mjs
COPY public ./public
COPY src ./src

RUN npm run build

# ---------- 运行 ----------
FROM nginx:1.27-alpine AS runtime

# 只替换 server 配置，保留官方镜像的 mime.types 等
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html

RUN printf 'server_tokens off;\n' > /etc/nginx/conf.d/00-tokens.conf \
    && chown -R nginx:nginx /usr/share/nginx/html

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
