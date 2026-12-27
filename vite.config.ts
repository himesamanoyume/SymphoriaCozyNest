import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 允许通过 Cloudflare 隧道等外部域名访问
const ALLOWED_HOSTS = [
  "nodev.tsukiyukimiyako.top",
  ".tsukiyukimiyako.top", // 以点开头 = 允许该域名的所有子域名
];

export default defineConfig({
  plugins: [react(), {
    name: "include-project-license",
    apply: "build",
    generateBundle() {
      this.emitFile({ type: "asset", fileName: "LICENSE", source: readFileSync(new URL("./LICENSE", import.meta.url)) });
    },
  }],
  // 监听 0.0.0.0，局域网内其他设备可直接访问 http://<本机IP>:5173
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: ALLOWED_HOSTS,
    // 隔离重导、浏览器跟踪和测试缓存不参与页面热更新，避免冷启动遍历数万份临时文件。
    watch: { ignored: ["**/tmp/**", "**/.agent-trash/**"] },
  },
  preview: {
    host: "0.0.0.0",
    port: 4173,
    strictPort: true,
    allowedHosts: ALLOWED_HOSTS,
  },
  build: {
    outDir: "dist",
    chunkSizeWarningLimit: 1200,
  },
});
