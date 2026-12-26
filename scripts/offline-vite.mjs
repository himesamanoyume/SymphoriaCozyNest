import { createServer } from 'vite';

/** 一次性回归只加载指定模块，不监听整个仓库或预扫描并发构建产生的临时目录。 */
export function offlineVite() {
  return createServer({
    configFile: false,
    publicDir: false,
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true, ws: false, hmr: false, watch: null, preTransformRequests: false },
  });
}
