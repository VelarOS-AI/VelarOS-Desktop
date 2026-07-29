import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import {
  collectFiles,
  defineCheck,
  extractImports,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.js', '.jsx', '.mjs', '.mts', '.ts', '.tsx'])
const RendererFacingSourceDirectories = Object.freeze([
  'apps/desktop/src/renderer',
  'apps/desktop/src/shared',
  'packages/ipc/src',
])
const PortablePackageEntries: ReadonlyMap<string, string> = new Map([
  ['@velaros-ai/browser/core', '@velaros-ai/browser/core/contracts'],
  ['@velaros-ai/memory/knowledge', '@velaros-ai/memory/knowledge/contracts'],
  ['@velaros-ai/memory', '@velaros-ai/memory/contracts'],
  ['@velaros-ai/model', '@velaros-ai/model/contracts'],
  ['@velaros-ai/system-tools', '@velaros-ai/system-tools/contracts'],
  ['@velaros-ai/workspace', '@velaros-ai/workspace/contracts'],
])

/**
 * Renderer 可见源码必须显式选择 browser-safe package entry。
 *
 * 根入口通常同时服务 Node host，会随着新导出增长而意外带入文件系统、进程、原生模块等实现。
 * 显式子入口让跨进程契约稳定，也让 package 自身可以独立验证 browser bundle。
 */
const rendererPortablePackageBoundary = defineCheck({
  id: 'velaros/renderer-portable-package-boundary',
  title: 'Renderer Portable Package Boundary',
  description: 'renderer、shared 与 renderer IPC 只消费明确声明为 browser-safe 的包入口。',
  verifies: [
    'renderer-facing 源码不从 Browser、Workspace、System、Model、Memory、Knowledge 根入口导入。',
    '违规项给出对应 contracts 子入口，避免依赖 type erasure 隐藏错误边界。',
  ],
  tags: ['velaros', 'renderer', 'packages', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Renderer portable package entries')

    for (const sourceDirectory of RendererFacingSourceDirectories) {
      const absoluteDirectory = resolve(context.rootDir, sourceDirectory)
      if (!existsSync(absoluteDirectory)) continue

      for (const file of collectFiles(absoluteDirectory, SourceExtensions)) {
        const relativePath = normalizePathSeparators(relative(context.rootDir, file))
        const source = stripCodeComments(context.cache.readSource(file))

        for (const specifier of extractImports(source)) {
          const portableEntry = PortablePackageEntries.get(specifier)
          if (!portableEntry) continue
          section.add(
            `${relativePath}: browser-facing 代码不得导入 Node-capable 根入口 ${specifier}；请改用 ${portableEntry}。`
          )
        }
      }
    }
  },
})

export { rendererPortablePackageBoundary }
