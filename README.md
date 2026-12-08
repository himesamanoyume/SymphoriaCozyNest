# 姫様の夢与西芙莉雅的爱巢

《蓝色星原：旅谣》家园配置工具：**工种配置上界**、**牧场每日期望**，以及**个人抓取进度记录**。

- 免登录。进度只存在访问者自己的浏览器（`localStorage`），不会上传，也没有账号体系。
- 两个页面：`/` 总览、`/progress` 抓取进度。
- 资质上界按**世界等级**累增换算（世界 2 +3、世界 3 +11、世界 4 +18），可在顶栏齿轮里改。
- 数据来源 [promilia.wiki](https://promilia.wiki)，国服公测 1.0.0.30（资源 3217420），共 215 只奇波。

## 本地开发

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # 产物在 dist/
```

## Docker

```bash
docker build -t symphoria-cozy-nest .
docker run -d --name cozy-nest -p 8080:80 --restart unless-stopped symphoria-cozy-nest
# 打开 http://localhost:8080
```

### 从 GHCR 拉取（推荐）

推送到 `main` 或打 `v*` 标签后，GitHub Actions 会自动构建并推送到：

```
ghcr.io/<你的用户名>/<仓库名>:latest
```

服务器上更新只需要：

```bash
docker pull ghcr.io/<你的用户名>/<仓库名>:latest
docker rm -f cozy-nest || true
docker run -d --name cozy-nest -p 8080:80 --restart unless-stopped \
  ghcr.io/<你的用户名>/<仓库名>:latest
```

或使用 compose：

```yaml
services:
  cozy-nest:
    image: ghcr.io/<你的用户名>/<仓库名>:latest
    container_name: cozy-nest
    ports:
      - "8080:80"
    restart: unless-stopped
```

> 私有仓库拉取需要先 `docker login ghcr.io -u <用户名> -p <具有 read:packages 的 token>`。

## 目录结构

```
src/
  data/         # 由 wiki 导出的静态数据（pets / talents / facilities / ranch）
  logic.ts      # 候选规则、产出公式、毕业判定
  store.ts      # 世界等级、进度记录（localStorage）
  pages/        # Overview / Progress
  components/   # PetRow 等
public/pets/    # 215 张奇波头像（webp）
nginx.conf      # SPA 回退 + 静态缓存 + 健康检查
Dockerfile      # node 构建 → nginx 运行
.github/workflows/docker-publish.yml
```

## 进度数据

进度页的「导出进度」会输出一段 JSON，可以备份或直接发给作者排查。换浏览器、清站点数据都会丢，建议偶尔导出一次。

## 免责声明

游戏文本、立绘与图标版权归《蓝色星原：旅谣》所有。本项目是非官方资料整理，数值为客户端配置的理论值，未必等于服务器实际表现。
