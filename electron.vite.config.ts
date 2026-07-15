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
  const isProduction = mode === 'production'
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
            '@velaros/html-artifacts',
            '@velaros/ipc',
            '@velaros/model-runtime',
            '@velaros/memory',
            '@velaros/office-tools',
            '@velaros/system-tools',
            '@velaros/workspace',
          ],
        },
        sourcemap: enableSourceMaps,
        // 生产主进程同样压缩；这不是不可逆“加密”，但能减少体积并提高直接阅读成本。
        minify: isProduction,
        reportCompressedSize: !isProduction,
        // vendor 的 DevTools trace 引擎 bundle 里有懒加载 worker 的变量拼接 import，
        // 运行时不会触发，跳过 dynamic-import-vars 插件的转换检查。
        dynamicImportVarsOptions: {
          exclude: [resolve('packages/browser-runtime/vendor/**')],
        },
        rollupOptions: {
          input: {
            index: resolve('src/main/index.ts'),
            'workbench-language-worker': resolve(
              'src/main/workspace/workbench/LanguageServiceWorker.ts'
            ),
          },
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
        // workspace 源目录仍保留历史同名 .js 生成物；源码构建必须优先命中当前 .ts/.tsx。
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: {
          '@velaros/agent-runtime': resolve('packages/agent-runtime/src'),
          '@velaros/browser-tools': resolve('packages/browser-tools/src'),
          '@velaros/browser-runtime': resolve('packages/browser-runtime/src'),
          '@velaros/computer-runtime': resolve('packages/computer-runtime/src'),
          '@velaros/computer-tools': resolve('packages/computer-tools/src'),
          '@velaros/core/types': resolve('packages/core/src/types/index.ts'),
          '@velaros/core': resolve('packages/core/src'),
          '@velaros/html-artifacts': resolve('packages/html-artifacts/src/index.ts'),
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
        minify: isProduction,
        reportCompressedSize: !isProduction,
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: {
          '@velaros/core/types': resolve('packages/core/src/types/index.ts'),
          '@velaros/core': resolve('packages/core/src'),
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@shared': resolve('src/shared'),
        },
      },
    },
    renderer: {
      build: {
        // Renderer 任何模式都不输出 map；主进程/预加载仅允许显式 dev:sourcemap 调试。
        sourcemap: false,
        minify: isProduction,
        reportCompressedSize: !isProduction,
      },
      server: {
        headers: {
          'Content-Security-Policy': rendererDevCsp,
        },
        port: 5200,
        // PERF GUARD: Chat 是默认右侧路由；提前转换这些冷启动瀑布入口，避免页面首屏后
        // 再等 conversation / composer 的整条模块图。不要只留下 ChatPage 单文件，Vite dev
        // 不会替动态入口完整预热其子图。此配置仅影响 dev server，不改变生产分包。
        warmup: {
          clientFiles: [
            './src/pages/ChatPage.tsx',
            './src/components/chat/conversation/markdown/MessageMarkdownBlocks.tsx',
            './src/components/chat/composer/**/*.{ts,tsx}',
            './src/hooks/chat/composer/**/*.{ts,tsx}',
          ],
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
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
