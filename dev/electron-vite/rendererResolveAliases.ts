import { resolve } from 'node:path'

import type { AliasOptions } from 'vite'

/**
 * Renderer Vite resolve.alias（与 electron.vite.config.ts renderer 段一致）。
 * 组件库独立浏览器入口与 Electron 渲染进程共用，避免 workspace 包落到 stale dist。
 */
function createRendererResolveAliases(rootDir = process.cwd()): AliasOptions {
  const fromRoot = (...segments: string[]) => resolve(rootDir, ...segments)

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
      replacement: fromRoot('packages/browser-composition/src/index.ts'),
    },
    {
      find: /^@velaros\/conversation-ui$/,
      replacement: fromRoot('packages/conversation-ui/src/index.ts'),
    },
    {
      find: /^@velaros\/conversation-ui\/(.+)$/,
      replacement: fromRoot('packages/conversation-ui/src/$1'),
    },
    {
      find: /^@velaros\/core$/,
      replacement: fromRoot('packages/core/src/index.ts'),
    },
    {
      find: /^@velaros\/core\/types$/,
      replacement: fromRoot('packages/core/src/types/index.ts'),
    },
    {
      find: /^@velaros\/core\/(.+)$/,
      replacement: fromRoot('packages/core/src/$1'),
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
      replacement: fromRoot('packages/ui/src/index.ts'),
    },
    {
      find: /^@velaros\/ui\/(.+)$/,
      replacement: fromRoot('packages/ui/src/$1'),
    },
    {
      find: /^@velaros\/workbench$/,
      replacement: fromRoot('packages/workbench/src/index.ts'),
    },
    {
      find: /^@velaros\/workbench\/(.+)$/,
      replacement: fromRoot('packages/workbench/src/$1'),
    },
  ]
}

/** 组件库独立浏览器与 renderer 共用 alias；组件层不 import IPC，无需 stub。 */
function createComponentLibraryResolveAliases(rootDir = process.cwd()): AliasOptions {
  return createRendererResolveAliases(rootDir)
}

export { createComponentLibraryResolveAliases, createRendererResolveAliases }
