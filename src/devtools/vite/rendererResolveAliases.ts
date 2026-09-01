import { resolve } from 'node:path'

import type { AliasOptions } from 'vite'

/**
 * Renderer Vite resolve.alias（与 electron.vite.config.ts renderer 段一致）。
 */
function createRendererResolveAliases(rootDir = process.cwd()): AliasOptions {
  const fromRoot = (...segments: string[]) => resolve(rootDir, ...segments)
  return [
    {
      find: /^@business$/,
      replacement: fromRoot('src/renderer/src/components/business/index.ts'),
    },
    {
      find: /^@business\/(.+)$/,
      replacement: fromRoot('src/renderer/src/components/business/$1'),
    },
    {
      find: /^@business-styles\/(.+)$/,
      replacement: fromRoot('src/renderer/src/styles/components/business/$1'),
    },
    { find: '@components', replacement: fromRoot('src/renderer/src/components') },
    { find: '@utils', replacement: fromRoot('src/renderer/src/utils') },
    { find: '@hooks', replacement: fromRoot('src/renderer/src/hooks') },
    { find: '@features', replacement: fromRoot('src/renderer/src/features') },
    { find: '@pages', replacement: fromRoot('src/renderer/src/pages') },
    { find: '@styles', replacement: fromRoot('src/renderer/src/styles') },
    { find: '@agent-engines', replacement: fromRoot('src/agent-engines') },
    { find: '@mods', replacement: fromRoot('src/mods') },
    { find: '@plugins', replacement: fromRoot('src/plugins') },
    { find: '@', replacement: fromRoot('src/renderer/src') },
    { find: '@shared', replacement: fromRoot('src/shared') },
    {
      find: /^@velaros\/ipc$/,
      replacement: fromRoot('packages/ipc/src/index.ts'),
    },
    {
      find: /^@velaros\/ipc\/(.+)$/,
      replacement: fromRoot('packages/ipc/src/$1'),
    },
  ]
}

export { createRendererResolveAliases }
