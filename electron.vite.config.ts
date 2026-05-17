import { resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

import { createRendererBuildCspPlugin, rendererDevCsp } from './dev/electron-vite/rendererCsp'
import {
  createDevComponentBoundaryVitePlugin,
  createDevScopedName,
} from './dev/electron-vite/rendererDevSupport'

function isEnabledEnv(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

export default defineConfig(({ mode }) => {
  const enableDevSourceMaps = isEnabledEnv(process.env.VELAROS_DEV_SOURCEMAP)
  const enableSourceMaps = mode !== 'production' && (mode !== 'development' || enableDevSourceMaps)
  const enableAirJelly = mode !== 'production'
  const enableDevComponentBoundary =
    mode === 'development' && isEnabledEnv(process.env.VELAROS_DEV_COMPONENT_BOUNDARY)
  const define = {
    __VELAROS_ENABLE_AIRJELLY__: JSON.stringify(enableAirJelly),
  }

  return {
    main: {
      define,
      build: {
        // Exclude internal ESM workspaces from externalization so Vite bundles
        // them as CJS-compatible code for Electron's main-process require.
        externalizeDeps: {
          exclude: [
            '@velaros/agent-runtime',
            '@velaros/browser-tools',
            '@velaros/browser-runtime',
            '@velaros/core',
            '@velaros/ipc',
            '@velaros/model-runtime',
            '@velaros/memory-knowledge',
            '@velaros/office-tools',
            '@velaros/system-tools',
            '@velaros/workspace',
            '@velaros/workspace-tools',
          ],
        },
        sourcemap: enableSourceMaps,
        rollupOptions: {
          treeshake: mode === 'development' ? false : undefined,
          // @napi-rs/canvas is optional/native — keep it external
          external: ['@napi-rs/canvas', 'gpt-tokenizer/encoding/o200k_base'],
        },
      },
      resolve: {
        alias: {
          '@velaros/agent-runtime': resolve('packages/agent-runtime/src'),
          '@velaros/browser-tools': resolve('packages/browser-tools/src'),
          '@velaros/browser-runtime': resolve('packages/browser-runtime/src'),
          '@velaros/core': resolve('packages/core/src'),
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@velaros/model-runtime': resolve('packages/model-runtime/src'),
          '@velaros/memory-knowledge': resolve('packages/memory-knowledge/src'),
          '@velaros/office-tools': resolve('packages/office-tools/src'),
          '@velaros/system-tools': resolve('packages/system-tools/src'),
          '@velaros/workspace': resolve('packages/workspace/src'),
          '@velaros/workspace-tools': resolve('packages/workspace-tools/src'),
          '@shared': resolve('src/shared'),
        },
      },
    },
    preload: {
      define,
      build: {
        externalizeDeps: {
          exclude: ['@velaros/core', '@velaros/ipc'],
        },
        sourcemap: enableSourceMaps,
      },
      resolve: {
        alias: {
          '@velaros/core': resolve('packages/core/src'),
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@shared': resolve('src/shared'),
        },
      },
    },
    renderer: {
      define,
      server: {
        headers: {
          'Content-Security-Policy': rendererDevCsp,
        },
        port: 5200,
      },
      resolve: {
        alias: [
          {
            find: /^@business$/,
            replacement: resolve('src/renderer/src/components/business/index.ts'),
          },
          {
            find: /^@business\/(.+)$/,
            replacement: resolve('src/renderer/src/components/business/$1'),
          },
          {
            find: /^@business-styles\/(.+)$/,
            replacement: resolve('src/renderer/src/styles/components/business/$1'),
          },
          { find: '@components', replacement: resolve('src/renderer/src/components') },
          { find: '@utils', replacement: resolve('src/renderer/src/utils') },
          { find: '@hooks', replacement: resolve('src/renderer/src/hooks') },
          { find: '@features', replacement: resolve('src/renderer/src/features') },
          { find: '@pages', replacement: resolve('src/renderer/src/pages') },
          { find: '@styles', replacement: resolve('src/renderer/src/styles') },
          { find: '@', replacement: resolve('src/renderer/src') },
          { find: '@shared', replacement: resolve('src/shared') },
          {
            find: /^@velaros\/core$/,
            replacement: resolve('packages/core/src/index.ts'),
          },
          {
            find: /^@velaros\/core\/(.+)$/,
            replacement: resolve('packages/core/src/$1'),
          },
          {
            find: /^@velaros\/ipc$/,
            replacement: resolve('packages/ipc/src/index.ts'),
          },
          {
            find: /^@velaros\/ipc\/(.+)$/,
            replacement: resolve('packages/ipc/src/$1'),
          },
          {
            find: /^@velaros\/ui-foundation$/,
            replacement: resolve('packages/ui-foundation/src/index.ts'),
          },
          {
            find: /^@velaros\/ui-foundation\/(.+)$/,
            replacement: resolve('packages/ui-foundation/src/$1'),
          },
          {
            find: /^@velaros\/ui-velar$/,
            replacement: resolve('packages/ui-velar/src/index.ts'),
          },
          {
            find: /^@velaros\/ui-velar\/(.+)$/,
            replacement: resolve('packages/ui-velar/src/$1'),
          },
        ],
      },
      css: {
        modules: {
          generateScopedName:
            mode === 'development' ? createDevScopedName : '[name]__[local]___[hash:base64:5]',
        },
      },
      plugins: [
        createRendererBuildCspPlugin(),
        ...(enableDevComponentBoundary ? [createDevComponentBoundaryVitePlugin()] : []),
        react(),
        tailwindcss(),
      ],
    },
  }
})
