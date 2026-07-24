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

// kernel 簇(2026-07-24 K2)拆至 sibling 仓 velaros-kernel;@velaros/core 走 sibling src。
function kernelPkg(...segments: string[]): string {
  return resolve(repoRoot, '../velaros-kernel/packages', ...segments)
}

// ui 簇(2026-07-24 U2)拆至 sibling 仓 velaros-ui;@velaros/ui 走 sibling src。
function uiPkg(...segments: string[]): string {
  return resolve(repoRoot, '../velaros-ui/packages', ...segments)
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
    server: {
      // sibling 仓源码在 vite root 外,显式 allow 时默认工作区根推断被替换,须一并列入本仓根。
      fs: {
        allow: [
          repoRoot,
          resolve(repoRoot, '../velaros-kernel'),
          resolve(repoRoot, '../velaros-ui'),
        ],
      },
    },
    css: {
      modules: {
        // Workbench 页样式按 surface 拆成多个 module.css 段（styles/workbenchPageStyles.ts），
        // 跨段选择器（主题块引用编辑器/文件树类）要求所有段产出同一类名——固定 local 名,
        // 不用默认哈希（哈希按文件隔离,会打断跨段级联）。
        generateScopedName: 'wb_[local]',
      },
    },
    resolve: {
      extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
      alias: [
        { find: /^@velaros\/core\/types$/, replacement: kernelPkg('core/src/types/index.ts') },
        { find: /^@velaros\/core$/, replacement: kernelPkg('core/src/index.ts') },
        { find: /^@velaros\/core\/(.+)$/, replacement: kernelPkg('core/src/$1') },
        { find: /^@velaros\/ui$/, replacement: uiPkg('ui/src/index.ts') },
        { find: /^@velaros\/ui\/(.+)$/, replacement: uiPkg('ui/src/$1') },
        { find: /^@velaros\/workbench$/, replacement: pkg('workbench/src/index.ts') },
        { find: /^@velaros\/workbench\/(.+)$/, replacement: pkg('workbench/src/$1') },
      ],
    },
    plugins: [react()],
  },
})
