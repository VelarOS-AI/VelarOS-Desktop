import type { Plugin } from 'vite'

/** 主进程使用 Electron 原生 ESM，路径与包加载由各模块显式声明。 */
export function createMainNativeEsmPlugin(): Plugin {
  return {
    name: 'velaros-native-esm-main',
    enforce: 'pre',
    configResolved(config) {
      // electron-vite 的自动垫片会扫描依赖注释和模板内的 import 文本；原生入口无需注入 CJS 全局。
      const plugins = config.plugins as Plugin[]
      const shim = plugins.findIndex((plugin) => plugin.name === 'vite:esm-shim')
      if (shim !== -1) plugins.splice(shim, 1)
    },
  }
}
