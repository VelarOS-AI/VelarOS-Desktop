import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import {
  collectFiles,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros-ai/arch-guard/plugin'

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
const ForbiddenLiveWorkbenchArtifacts = [
  {
    path: 'apps/desktop/src/renderer/src/pages/registry/pageDefinitions.tsx',
    pattern: /(?:id|path)\s*:\s*['"]\/?workbench['"]/u,
    message: 'Desktop 页面注册表不得恢复 Workbench 页面或路由。',
  },
  {
    path: 'apps/desktop/src/renderer/src/pages/registry/pageTypes.ts',
    pattern: /['"]workbench['"]/u,
    message: 'Desktop 页面类型不得恢复 Workbench page id。',
  },
  {
    path: 'apps/desktop/src/main/pet/ProductManual.ts',
    pattern: /(?:id|page)\s*:\s*['"]workbench['"]|sidebar-nav-workbench/u,
    message: 'Desktop 产品手册不得宣称存在 Workbench 页面或导航入口。',
  },
  {
    path: 'apps/desktop/src/main/realtimeAudio/Service.ts',
    pattern: /enum\s*:\s*\[[^\]]*['"]workbench['"]/u,
    message: 'Desktop 实时语音工具不得把 Workbench 当作可打开页面或本地功能。',
  },
  {
    path: 'scripts/tools/velar-hooks.mjs',
    pattern: /workbench-start|start_workbench_session|command\s*===\s*['"]workbench['"]/u,
    message: 'Desktop Hooks CLI 不得伪装成 Workbench 启动器。',
  },
  {
    path: 'apps/desktop/src/main/workspace/domain/signals/Coordinator.ts',
    pattern: /recordFromWorkbench|WorkbenchReportAgentWorkspaceSignalsRequest/u,
    message: 'Desktop 工作区信号协调器不得保留无调用方的内嵌 Workbench 编辑器桥。',
  },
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
    'Desktop 页面、产品手册与 Hooks CLI 不暴露 Workbench 页面或伪启动入口。',
    '旧 start_workbench_session 协议在 Desktop 边界明确拒绝，不得映射为聊天会话。',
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

    const packageJsonPath = resolve(context.rootDir, 'package.json')
    if (existsSync(packageJsonPath)) {
      const packageSource = context.cache.readSource(packageJsonPath)
      if (/"@velaros-ai\/workbench"\s*:/u.test(packageSource)) {
        section.add('package.json: Desktop 不得依赖 @velaros-ai/workbench。')
      }
    }

    for (const artifact of ForbiddenLiveWorkbenchArtifacts) {
      const file = resolve(context.rootDir, artifact.path)
      if (!existsSync(file)) continue
      const source = stripCodeComments(context.cache.readSource(file))
      if (artifact.pattern.test(source)) section.add(`${artifact.path}: ${artifact.message}`)
    }

    const sessionHandlersPath = resolve(
      context.rootDir,
      'apps/desktop/src/main/hooks/DesktopHookSessionHandlers.ts'
    )
    if (
      existsSync(sessionHandlersPath) &&
      /startWorkbenchSession\s*:/u.test(
        stripCodeComments(context.cache.readSource(sessionHandlersPath))
      )
    ) {
      section.add(
        'apps/desktop/src/main/hooks/DesktopHookSessionHandlers.ts: Desktop 不得把 Workbench 启动协议映射为聊天会话。'
      )
    }

    const hookGatewayPath = resolve(
      context.rootDir,
      'apps/desktop/src/main/hooks/VelarHookCommandGateway.ts'
    )
    if (existsSync(hookGatewayPath)) {
      const source = stripCodeComments(context.cache.readSource(hookGatewayPath))
      if (
        !/command\.kind\s*===\s*['"]start_workbench_session['"][\s\S]{0,500}code:\s*['"]UNSUPPORTED_PRODUCT['"]/u.test(
          source
        )
      ) {
        section.add(
          'apps/desktop/src/main/hooks/VelarHookCommandGateway.ts: 旧 start_workbench_session 协议必须明确返回 UNSUPPORTED_PRODUCT。'
        )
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
