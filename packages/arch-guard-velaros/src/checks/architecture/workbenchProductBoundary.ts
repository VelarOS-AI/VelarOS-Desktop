import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros/arch-guard/plugin'
import {
  collectFiles,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])
const WorkbenchPackageImportPattern =
  /(?:from\s+|import\s*\()\s*['"]@velaros\/workbench(?:\/[^'"]*)?['"]/u
const ForbiddenDesktopWorkbenchRoots = [
  'apps/workbench',
  'packages/workbench',
  'apps/desktop/src/main/workspace/workbench',
  'apps/desktop/src/renderer/src/features/workbench',
  'apps/desktop/src/renderer/src/runtime/workbench',
] as const

/**
 * Workbench 拆仓后的硬边界。
 *
 * Desktop 不消费 Workbench 包，也不保留 Workbench 产品实现；项目空间只留下聊天页自有的
 * 轻量只读查看器和命令台。独立产品的内部边界由 VelarOS-Workbench 仓自行检查。
 */
const workbenchProductBoundary = defineCheck({
  id: 'velaros/workbench-product-boundary',
  title: 'Workbench Repository Boundary',
  description: 'Desktop 必须与 Workbench 产品物理隔离，只保留聊天页轻量项目表面。',
  verifies: [
    'Desktop 仓内不存在 Workbench app、package 或产品 runtime 源码。',
    'Desktop 源码不导入 @velaros-ai/workbench。',
    '聊天页轻量项目表面仍由 Desktop 自持。',
  ],
  tags: ['velaros', 'workbench', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Workbench repository boundary')

    for (const relativePath of ForbiddenDesktopWorkbenchRoots) {
      if (existsSync(resolve(context.rootDir, relativePath))) {
        section.add(`${relativePath}: Workbench 产品源码不得留在 Desktop 仓。`)
      }
    }

    const desktopSourceDir = resolve(context.rootDir, 'apps/desktop/src')
    if (existsSync(desktopSourceDir)) {
      for (const file of collectFiles(desktopSourceDir, SourceExtensions)) {
        const source = stripCodeComments(context.cache.readSource(file))
        if (!WorkbenchPackageImportPattern.test(source)) continue

        section.add(
          `${normalizePathSeparators(relative(context.rootDir, file))}: Desktop 不得导入 @velaros-ai/workbench。`
        )
      }
    }

    for (const requiredPath of [
      'apps/desktop/src/main/workspace/project/Service.ts',
      'apps/desktop/src/renderer/src/features/chat/surfaces/ChatProjectWorkspaceStage.tsx',
      'apps/desktop/src/renderer/src/features/codeViewer/CodeViewerFileTree.tsx',
    ]) {
      if (!existsSync(resolve(context.rootDir, requiredPath))) {
        section.add(`${requiredPath}: Desktop 聊天页轻量项目表面不可缺失。`)
      }
    }

    const projectServicePath = resolve(
      context.rootDir,
      'apps/desktop/src/main/workspace/project/Service.ts'
    )
    if (existsSync(projectServicePath)) {
      const source = stripCodeComments(context.cache.readSource(projectServicePath))
      if (/\b(?:save|write|delete|rename|move|restore)File\s*\(/u.test(source)) {
        section.add(
          'apps/desktop/src/main/workspace/project/Service.ts: 轻量项目表面不得重新引入文件写能力。'
        )
      }
    }
  },
})

export { workbenchProductBoundary }
