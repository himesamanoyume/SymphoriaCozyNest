import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// 允许通过 Cloudflare 隧道等外部域名访问
const ALLOWED_HOSTS = [
  "nodev.tsukiyukimiyako.top",
  ".tsukiyukimiyako.top", // 以点开头 = 允许该域名的所有子域名
];

export default defineConfig({
  plugins: [react()],
  // 监听 0.0.0.0，局域网内其他设备可直接访问 http://<本机IP>:5173
  server: {
    host: "0.0.0.0",
    port: 5173,
    strictPort: true,
    allowedHosts: ALLOWED_HOSTS,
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
