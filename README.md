# 姫様の夢与西芙莉雅的爱巢

> 本项目为完全 Vibe Coding 产物

《蓝色星原：旅谣》家园配置工具：**毕业牛马**（工种配置上界）、**毕业搭配**（配装与伤害）、**精灵笔记**（孵蛋保底、奇波与角色培养目标、设施记录）。

- 免登录。笔记只存在访问者自己的浏览器（`localStorage`），不会上传，也没有账号体系。
- 页面：`/` 毕业牛马、`/builds` 毕业搭配、`/progress` 精灵笔记。
- 用顶栏下拉框选择**世界等级**。资质上界按世界等级换算（世界 2 +3、世界 3 +11、世界 4–7 +18），加成可在齿轮里自定义。
- 数据来源 [promilia.wiki](https://promilia.wiki)，国服公测 1.0.0.30（资源 3217420），共 215 只奇波。

## 本地开发

```bash
npm install
npm run dev      # http://localhost:5173
npm run build    # 产物在 dist/
npm run typecheck
npm run lint
npm test         # Vitest 单元测试
npm run test:team
npm run test:axis
npm run test:e2e  # Playwright 冒烟（首次需 npx playwright install chromium）
npm run audit
```

## Docker

```bash
docker build -t symphoria-cozy-nest .
docker run -d --name cozy-nest -p 8080:80 --restart unless-stopped symphoria-cozy-nest
# 打开 http://localhost:8080
```

### 从 GHCR 拉取（推荐）

发版时只需提升 `package.json` 的 `version`（纯数字 `X.Y.Z`，同时同步 `package-lock.json`）并推送到 `main`。发布工作流只关注 `package.json`，并比较本次推送前后的版本值；发布前会先跑 typecheck、lint、Vitest 与两套回归，检查不过不会构建镜像。普通提交、只改依赖或脚本、以及打 Git 标签都不会构建新镜像。成功后只更新完整版本标签（如 `1.0.3`）和 `latest`，不生成提交哈希后缀，历史标签不变。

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

## 免责声明

游戏文本、立绘与图标版权归《蓝色星原：旅谣》所有。本项目是非官方资料整理，数值为客户端配置的理论值，未必等于服务器实际表现。