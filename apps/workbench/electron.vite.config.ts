import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

/**
 * 独立 VelarOS Workbench 应用的 electron-vite 入口（构建级骨架）。
 *
 * 与 Desktop 一样把 workspace 包解析到源码（避免命中 stale dist），但只装配独立宿主壳需要的最小集合。
 * kernel 连接后续换 kernel-protocol 客户端；electron-builder 级打包不在本批范围。
 */
const appDir = dirname(fileURLToPath(import.meta.url))
const repoRoot = resolve(appDir, '../..')

function pkg(...segments: string[]): string {
  return resolve(repoRoot, 'packages', ...segments)
}

export default defineConfig({
  main: {
    build: {
      rollupOptions: {
        input: resolve(appDir, 'src/main/index.ts'),
      },
    },
  },
  preload: {
    build: {
      rollupOptions: {
        input: resolve(appDir, 'src/preload/index.ts'),
      },
    },
  },
  renderer: {
    root: resolve(appDir, 'src/renderer'),
    build: {
      rollupOptions: {
        input: resolve(appDir, 'src/renderer/index.html'),
      },
    },
    resolve: {
      extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
      alias: [
        { find: /^@velaros\/core\/types$/, replacement: pkg('core/src/types/index.ts') },
        { find: /^@velaros\/core$/, replacement: pkg('core/src/index.ts') },
        { find: /^@velaros\/core\/(.+)$/, replacement: pkg('core/src/$1') },
        { find: /^@velaros\/ui$/, replacement: pkg('ui/src/index.ts') },
        { find: /^@velaros\/ui\/(.+)$/, replacement: pkg('ui/src/$1') },
        { find: /^@velaros\/workbench$/, replacement: pkg('workbench/src/index.ts') },
        { find: /^@velaros\/workbench\/(.+)$/, replacement: pkg('workbench/src/$1') },
      ],
    },
    plugins: [react()],
  },
})
