import { resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

import { createRendererBuildCspPlugin, rendererDevCsp } from './dev/electron-vite/rendererCsp'
import {
  createDevBindDataComponentVitePlugin,
  createDevScopedName,
} from './dev/electron-vite/rendererDevSupport'
import { createRendererResolveAliases } from './dev/electron-vite/rendererResolveAliases'

function isEnabledEnv(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

export default defineConfig(({ mode }) => {
  const enableDevSourceMaps = isEnabledEnv(process.env.VELAROS_DEV_SOURCEMAP)
  const enableSourceMaps = mode !== 'production' && (mode !== 'development' || enableDevSourceMaps)
  const enableDevBindDataComponent =
    mode === 'development' && isEnabledEnv(process.env.VELAROS_DEV_BIND_DATA_COMPONENT)

  return {
    main: {
      build: {
        // Exclude internal ESM workspaces from externalization so Vite bundles
        // them as CJS-compatible code for Electron's main-process require.
        externalizeDeps: {
          exclude: [
            '@velaros/agent-runtime',
            '@velaros/browser-tools',
            '@velaros/browser-runtime',
            '@velaros/computer-runtime',
            '@velaros/computer-tools',
            '@velaros/core',
            '@velaros/ipc',
            '@velaros/model-runtime',
            '@velaros/memory',
            '@velaros/office-tools',
            '@velaros/system-tools',
            '@velaros/workspace',
          ],
        },
        sourcemap: enableSourceMaps,
        // vendor 的 DevTools trace 引擎 bundle 里有懒加载 worker 的变量拼接 import，
        // 运行时不会触发，跳过 dynamic-import-vars 插件的转换检查。
        dynamicImportVarsOptions: {
          exclude: [resolve('packages/browser-runtime/vendor/**')],
        },
        rollupOptions: {
          treeshake: mode === 'development' ? false : undefined,
          // @napi-rs/canvas is optional/native — keep it external
          external: (id: string) =>
            id === '@napi-rs/canvas' ||
            id === 'gpt-tokenizer/encoding/o200k_base' ||
            id === '@colbymchenry/codegraph' ||
            id.startsWith('@colbymchenry/codegraph-') ||
            id.startsWith('@modelcontextprotocol/sdk'),
        },
      },
      resolve: {
        alias: {
          '@velaros/agent-runtime': resolve('packages/agent-runtime/src'),
          '@velaros/browser-tools': resolve('packages/browser-tools/src'),
          '@velaros/browser-runtime': resolve('packages/browser-runtime/src'),
          '@velaros/computer-runtime': resolve('packages/computer-runtime/src'),
          '@velaros/computer-tools': resolve('packages/computer-tools/src'),
          '@velaros/core': resolve('packages/core/src'),
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@velaros/model-runtime': resolve('packages/model-runtime/src'),
          '@velaros/memory': resolve('packages/memory/src'),
          '@velaros/office-tools': resolve('packages/office-tools/src'),
          '@velaros/system-tools': resolve('packages/system-tools/src'),
          '@velaros/workspace': resolve('packages/workspace/src'),
          '@shared': resolve('src/shared'),
        },
      },
    },
    preload: {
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
      server: {
        headers: {
          'Content-Security-Policy': rendererDevCsp,
        },
        port: 5200,
      },
      resolve: {
        alias: createRendererResolveAliases(),
      },
      css: {
        modules: {
          generateScopedName:
            mode === 'development' ? createDevScopedName : '[name]__[local]___[hash:base64:5]',
        },
      },
      plugins: [
        createRendererBuildCspPlugin(),
        ...(enableDevBindDataComponent ? [createDevBindDataComponentVitePlugin()] : []),
        react(),
        tailwindcss(),
      ],
    },
  }
})
