import { resolve } from 'node:path'

import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'
import type { Plugin } from 'vite'

import { createRendererBuildCspPlugin, rendererDevCsp } from './dev/electron-vite/rendererCsp'
import {
  createDevBindDataComponentVitePlugin,
  createDevScopedName,
} from './dev/electron-vite/rendererDevSupport'
import { createRendererResolveAliases } from './dev/electron-vite/rendererResolveAliases'

function isEnabledEnv(value: string | undefined): boolean {
  return value === '1' || value?.toLowerCase() === 'true'
}

function resolveDesktopUpdateChannel(value: string | undefined): 'stable' | 'canary' {
  const channel = value?.trim() || 'stable'
  if (channel === 'stable' || channel === 'canary') return channel
  throw new Error(`VELAROS_DESKTOP_UPDATE_CHANNEL 只支持 stable / canary，收到 ${channel}`)
}

const DesktopUpdateChannelModulePath = resolve('apps/desktop/src/main/updates/EmbeddedUpdateChannel.ts')

function createDesktopUpdateChannelPlugin(channel: 'stable' | 'canary'): Plugin {
  return {
    name: 'velaros-desktop-update-channel',
    load(id) {
      return id === DesktopUpdateChannelModulePath
        ? `export default ${JSON.stringify(channel)}`
        : null
    },
  }
}

export default defineConfig(({ mode }) => {
  const isProduction = mode === 'production'
  const desktopUpdateChannel = resolveDesktopUpdateChannel(
    process.env.VELAROS_DESKTOP_UPDATE_CHANNEL
  )
  const enableDevSourceMaps = isEnabledEnv(process.env.VELAROS_DEV_SOURCEMAP)
  const enableSourceMaps = mode !== 'production' && (mode !== 'development' || enableDevSourceMaps)
  const enableDevBindDataComponent =
    mode === 'development' && isEnabledEnv(process.env.VELAROS_DEV_BIND_DATA_COMPONENT)

  return {
    main: {
      plugins: [createDesktopUpdateChannelPlugin(desktopUpdateChannel)],
      build: {
        // Exclude internal ESM workspaces from externalization so Vite bundles
        // them as CJS-compatible code for Electron's main-process require.
        externalizeDeps: {
          exclude: [
            '@velaros/agent-runtime',
            '@velaros/browser-core',
            '@velaros/browser-tools',
            '@velaros/browser-runtime',
            '@velaros/computer-runtime',
            '@velaros/computer-tools',
            '@velaros/core',
            '@velaros/ipc',
            '@velaros/kernel-protocol',
            '@velaros/knowledge',
            '@velaros/model-runtime',
            '@velaros/memory',
            '@velaros/memory-adapter-kernel',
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
        // browser 簇(2026-07-24 B2)拆至 sibling 仓 velaros-browser,vendor 随包走 sibling。
        dynamicImportVarsOptions: {
          exclude: [resolve('../velaros-browser/packages/browser-core/vendor/**')],
        },
        rollupOptions: {
          input: {
            index: resolve('apps/desktop/src/main/index.ts'),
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
          // 独立产品仓别名指 sibling src，保留同机开发的即时生效；第三方依赖仍从本仓
          // node_modules 解析，不产生双实例。
          '@velaros/agent-runtime': resolve('../velaros-kernel/packages/agent-runtime/src'),
          '@velaros/browser-core': resolve('../velaros-browser/packages/browser-core/src'),
          '@velaros/browser-tools': resolve('../velaros-browser/packages/browser-tools/src'),
          '@velaros/browser-runtime': resolve('../velaros-browser/packages/browser-runtime/src'),
          '@velaros/computer-runtime': resolve('../velaros-kernel/packages/computer-runtime/src'),
          '@velaros/computer-tools': resolve('../velaros-kernel/packages/computer-tools/src'),
          '@velaros/core/types': resolve('../velaros-kernel/packages/core/src/types/index.ts'),
          '@velaros/core': resolve('../velaros-kernel/packages/core/src'),
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@velaros/kernel-protocol': resolve('../velaros-kernel/packages/kernel-protocol/src'),
          '@velaros/knowledge': resolve('../velaros-memory/packages/knowledge/src'),
          '@velaros/model-runtime': resolve('../velaros-kernel/packages/model-runtime/src'),
          '@velaros/memory-adapter-kernel': resolve(
            '../velaros-memory/packages/memory-adapter-kernel/src'
          ),
          '@velaros/memory': resolve('../velaros-memory/packages/memory/src'),
          '@velaros/office-tools': resolve('../velaros-kernel/packages/office-tools/src'),
          '@velaros/system-tools': resolve('../velaros-kernel/packages/system-tools/src'),
          '@velaros/workspace': resolve('../velaros-kernel/packages/workspace/src'),
          '@shared': resolve('apps/desktop/src/shared'),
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
        // src → apps/desktop/src 平移后，electron-vite 默认的 <root>/src/preload/index.ts 约定
        // 已失效，必须显式指定入口。
        rollupOptions: {
          input: resolve('apps/desktop/src/preload/index.ts'),
        },
      },
      resolve: {
        extensions: ['.ts', '.tsx', '.mts', '.js', '.mjs', '.json'],
        alias: {
          '@velaros/core/types': resolve('../velaros-kernel/packages/core/src/types/index.ts'),
          '@velaros/core': resolve('../velaros-kernel/packages/core/src'),
          '@velaros/ipc': resolve('packages/ipc/src'),
          '@shared': resolve('apps/desktop/src/shared'),
        },
      },
    },
    renderer: {
      // src → apps/desktop/src 平移后，renderer 的 vite root 与入口不再命中 electron-vite
      // 默认的 <root>/src/renderer 约定，必须显式指定 root 与 index.html 入口。
      root: resolve('apps/desktop/src/renderer'),
      build: {
        // Renderer 任何模式都不输出 map；主进程/预加载仅允许显式 dev:sourcemap 调试。
        sourcemap: false,
        minify: isProduction,
        reportCompressedSize: !isProduction,
        rollupOptions: {
          input: resolve('apps/desktop/src/renderer/index.html'),
        },
      },
      // STABILITY GUARD: 扫描全部 renderer 源码（含 React.lazy 的字面量动态 import）,
      // 让依赖预构建集合在 dev server 启动时一次性固化。默认只从 index.html 静态爬,
      // 懒加载路径首次触达新依赖会触发会话中途 re-optimization——deps chunk 全部换名而
      // ?v=browserHash 不变,已打开窗口的 immutable HTTP 缓存被毒化,聊天消息渲染必抛
      // 「Failed to fetch dynamically imported module」且无法页内恢复。依赖集固化后,
      // 重复预构建产物逐字节一致,并行 dev 实例共写 node_modules/.vite 也不再互相破坏。
      // glob 相对 vite root（src/renderer）解析。
      optimizeDeps: {
        entries: ['index.html', 'index.component-library.html', 'src/**/*.{ts,tsx}'],
      },
      server: {
        headers: {
          'Content-Security-Policy': rendererDevCsp,
        },
        // kernel/ui/browser 簇拆至 sibling 仓后 renderer 别名会引用仓外源码；显式 allow 时默认
        // 工作区根推断被替换，必须把本仓根一并列入。
        fs: {
          allow: [
            resolve('.'),
            resolve('../velaros-kernel'),
            resolve('../velaros-ui'),
            resolve('../velaros-browser'),
          ],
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
