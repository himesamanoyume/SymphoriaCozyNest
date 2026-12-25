import { mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { defineConfig, devices } from "@playwright/test";

// 仅影响本次测试进程树。浏览器临时 profile 和追踪文件都与个人配置隔离。
const temp = resolve('tmp');
mkdirSync(temp, { recursive: true });
process.env.TMP = process.env.TEMP = process.env.TMPDIR = temp;

export default defineConfig({
  testDir: "./e2e",
  timeout: 60_000,
  fullyParallel: false,
  workers: 1,
  outputDir: './tmp/playwright-results',
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? "github" : "list",
  use: {
    baseURL: "http://127.0.0.1:5174",
    // 常规交互测试从已看过指引的用户开始；首次访问由 build-guide.spec.ts 用空存储验证。
    storageState: { cookies: [], origins: [{ origin: 'http://127.0.0.1:5174', localStorage: [
      { name: 'symphoria.buildGuide.v1', value: 'seen' },
      { name: 'symphoria.rotationGuide.v1', value: 'seen' },
    ] }] },
    trace: "retain-on-failure",
  },
  webServer: {
    command: "node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5174 --strictPort",
    url: "http://127.0.0.1:5174",
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  // Windows 直接使用完整 Edge 的无头模式，Playwright 管理独立临时配置和浏览器生命周期。
  projects: [process.platform === 'win32'
    ? { name: 'edge', use: { ...devices['Desktop Edge'], channel: 'msedge', headless: true,
        launchOptions: { args: ['--disable-background-mode'] } } }
    : { name: 'chromium', use: { ...devices['Desktop Chrome'], channel: 'chromium', headless: true } }],
});
