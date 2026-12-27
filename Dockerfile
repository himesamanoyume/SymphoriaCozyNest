# syntax=docker/dockerfile:1

# ---------- 构建 ----------
# 前端产物与架构无关：构建阶段固定在构建机架构（amd64）上执行，
# 避免 Buildx 在 QEMU 模拟的 arm64 里跑 Node/npm（会极慢甚至 SIGILL）。
FROM --platform=$BUILDPLATFORM node:24-alpine AS build
WORKDIR /app

COPY package.json package-lock.json* ./
RUN npm ci --no-audit --no-fund

COPY tsconfig.json vite.config.ts index.html LICENSE ./
# prebuild 校验战斗数据及规则锁，依赖 scripts/client 和 scripts/wiki 的相对导入。
COPY scripts ./scripts
COPY public ./public
COPY src ./src

RUN npm run build && printf 'server_tokens off;\n' > /app/00-tokens.conf

# ---------- 运行 ----------
FROM nginx:1.27-alpine AS runtime
LABEL org.opencontainers.image.licenses="LicenseRef-MITNC-1.1"

# 只替换 server 配置，保留官方镜像的 mime.types 等
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --chown=nginx:nginx --from=build /app/dist /usr/share/nginx/html
COPY --from=build /app/00-tokens.conf /etc/nginx/conf.d/00-tokens.conf

EXPOSE 80

HEALTHCHECK --interval=30s --timeout=3s --start-period=5s --retries=3 \
  CMD wget -qO- http://127.0.0.1/healthz || exit 1

CMD ["nginx", "-g", "daemon off;"]
