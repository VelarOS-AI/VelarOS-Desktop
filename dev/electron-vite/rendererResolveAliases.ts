import { resolve } from 'node:path'

import type { AliasOptions } from 'vite'

/**
 * Renderer Vite resolve.alias（与 electron.vite.config.ts renderer 段一致）。
 * 组件库独立浏览器入口与 Electron 渲染进程共用，避免 workspace 包落到 stale dist。
 */
function createRendererResolveAliases(rootDir = process.cwd()): AliasOptions {
  const fromRoot = (...segments: string[]) => resolve(rootDir, ...segments)
  // kernel 簇(2026-07-24 K2)/ui 簇(U2)/browser 簇(B2)拆至 sibling 仓;各簇别名指 sibling src
  // 保 dev 即改即生效。dev server 侧需配套 fs.allow(见 electron.vite.config.ts renderer 段)。
  const fromKernelRepo = (...segments: string[]) =>
    resolve(rootDir, '../velaros-kernel/packages', ...segments)
  const fromUiRepo = (...segments: string[]) =>
    resolve(rootDir, '../velaros-ui/packages', ...segments)
  const fromBrowserRepo = (...segments: string[]) =>
    resolve(rootDir, '../velaros-browser/packages', ...segments)

  return [
    {
      find: /^@business$/,
      replacement: fromRoot('apps/desktop/src/renderer/src/components/business/index.ts'),
    },
    {
      find: /^@business\/(.+)$/,
      replacement: fromRoot('apps/desktop/src/renderer/src/components/business/$1'),
    },
    {
      find: /^@business-styles\/(.+)$/,
      replacement: fromRoot('apps/desktop/src/renderer/src/styles/components/business/$1'),
    },
    { find: '@components', replacement: fromRoot('apps/desktop/src/renderer/src/components') },
    { find: '@utils', replacement: fromRoot('apps/desktop/src/renderer/src/utils') },
    { find: '@hooks', replacement: fromRoot('apps/desktop/src/renderer/src/hooks') },
    { find: '@features', replacement: fromRoot('apps/desktop/src/renderer/src/features') },
    { find: '@pages', replacement: fromRoot('apps/desktop/src/renderer/src/pages') },
    { find: '@styles', replacement: fromRoot('apps/desktop/src/renderer/src/styles') },
    { find: '@', replacement: fromRoot('apps/desktop/src/renderer/src') },
    { find: '@shared', replacement: fromRoot('apps/desktop/src/shared') },
    {
      find: /^@velaros\/browser-composition$/,
      replacement: fromBrowserRepo('browser-composition/src/index.ts'),
    },
    {
      find: /^@velaros\/conversation-ui$/,
      replacement: fromUiRepo('conversation-ui/src/index.ts'),
    },
    {
      find: /^@velaros\/conversation-ui\/(.+)$/,
      replacement: fromUiRepo('conversation-ui/src/$1'),
    },
    {
      find: /^@velaros\/core$/,
      replacement: fromKernelRepo('core/src/index.ts'),
    },
    {
      find: /^@velaros\/core\/types$/,
      replacement: fromKernelRepo('core/src/types/index.ts'),
    },
    {
      find: /^@velaros\/core\/(.+)$/,
      replacement: fromKernelRepo('core/src/$1'),
    },
    {
      find: /^@velaros\/ipc$/,
      replacement: fromRoot('packages/ipc/src/index.ts'),
    },
    {
      find: /^@velaros\/ipc\/(.+)$/,
      replacement: fromRoot('packages/ipc/src/$1'),
    },
    {
      find: /^@velaros\/ui$/,
      replacement: fromUiRepo('ui/src/index.ts'),
    },
    {
      find: /^@velaros\/ui\/(.+)$/,
      replacement: fromUiRepo('ui/src/$1'),
    },
  ]
}

/** 组件库独立浏览器与 renderer 共用 alias；组件层不 import IPC，无需 stub。 */
function createComponentLibraryResolveAliases(rootDir = process.cwd()): AliasOptions {
  return createRendererResolveAliases(rootDir)
}

export { createComponentLibraryResolveAliases, createRendererResolveAliases }
