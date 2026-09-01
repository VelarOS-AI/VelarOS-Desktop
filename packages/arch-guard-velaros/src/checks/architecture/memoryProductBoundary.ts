/**
 * 用途：记忆产品边界棘轮（并行防踩踏三层机械门之二，见 docs/kernel-contract.md §7/§8 与
 * docs/package-extraction-map.md 批 4）。
 *
 * 记忆是 Kernel 卫星域，经适配器接入、对 Kernel 零 import。本检查锁死三条方向棘轮，基线零违规：
 *   1. `@velaros-ai/kernel` 与 `@velaros-ai/agent` 禁 import `@velaros-ai/memory`——底层运行时和
 *      Agent 循环都不知道记忆存在（§7 永久不变量）。
 *   2. sibling `@velaros-ai/memory` 与 `@velaros-ai/memory/knowledge` 必须 host 无关且互不反向混入；
 *      可以消费 Agent 的纯协议子入口，但不得依赖 Agent 根运行时。
 *   3. sibling `@velaros-ai/memory/adapter-kernel`（唯一合法粘合点）本体 host 无关：禁 import electron /
 *      Desktop 传输 / renderer/main / 根 src 宿主路径——Electron 空闲信号实现由宿主经端口注入。
 *
 * 适配器是唯一被允许 import `@velaros-ai/memory` 的 kernel 侧包（它不在棘轮 1 的扫描集内），
 * 记忆域与 kernel 域因此只经它一处粘合。仿 kernelClusterBoundary 模板。
 */
import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import type { CheckReportSection, CheckRunContext } from '@velaros-ai/arch-guard/plugin'
import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { collectFiles, normalizePathSeparators, stripCodeComments } from '@velaros-ai/arch-guard/plugin'

const SourceExtensions = new Set(['.ts', '.tsx'])

// electron 值/类型导入、Desktop 传输 @velaros/ipc、Desktop renderer/main 别名、根 src 宿主路径。
// 每分支以闭合引号收尾，避免误伤 electron-store 之类前缀同形包名。
const ForbiddenHostImportPattern =
  /(?:from\s+|import\s*\(|require\()\s*['"](?:electron(?:\/[^'"]*)?|@electron\/[^'"]*|@velaros\/ipc(?:\/[^'"]*)?|@(?:components|features|hooks|pages|styles|shared)\/[^'"]*|@\/[^'"]*|@preload|@main\/[^'"]*|(?:\.\.\/)*src\/(?:main|renderer|shared)\/[^'"]*)['"]/

// 仅适配器域（`@velaros-ai/memory/adapter-kernel`）。用于 memory 禁反向依赖适配器。
const ForbiddenAdapterImportPattern =
  /(?:from\s+|import\s*\(|require\()\s*['"]@velaros-ai\/memory\/adapter-kernel(?:\/[^'"]*)?['"]/

const ForbiddenKnowledgeImportPattern =
  /(?:from\s+|import\s*\(|require\()\s*['"]@velaros-ai\/memory\/knowledge(?:\/[^'"]*)?['"]/

const ForbiddenMemoryImportPattern =
  /(?:from\s+|import\s*\(|require\()\s*['"]@velaros-ai\/memory(?:\/[^'"]*)?['"]/

// 真正的 Kernel 包。Memory 主干与 Knowledge 不得反向依赖任何 Kernel 切片。
const ForbiddenKernelImportPattern =
  /(?:from\s+|import\s*\(|require\()\s*['"]@velaros-ai\/kernel(?:\/[^'"]*)?['"]/

// Agent 根入口包含运行时；Memory 主干只可消费 ./protocol、./tool-contract 等纯契约子入口。
const ForbiddenAgentRuntimeImportPattern =
  /(?:from\s+|import\s*\(|require\()\s*['"]@velaros-ai\/agent['"]/

interface BoundaryProbe {
  readonly pattern: RegExp
  readonly message: string
}

/**
 * P7 合包后 memory / knowledge / adapter-kernel 三域住进同一个 `@velaros-ai/memory` 发布件，
 * 域坐标从「包名」降级为「dist 子树」，扫描口径随之改成 node_modules 相对产物路径。
 */
function scanDistribution(
  context: CheckRunContext,
  section: CheckReportSection,
  distributionPath: string,
  probes: readonly BoundaryProbe[],
  excludedSubtrees: readonly string[] = []
): void {
  const distributionDir = resolve(context.rootDir, 'node_modules', distributionPath)
  if (!existsSync(distributionDir)) {
    section.add(`node_modules/${distributionPath}: 私有包未安装或缺少发布产物。`)
    return
  }

  const excludedDirectories = excludedSubtrees.map((entry) => resolve(distributionDir, entry))
  for (const file of collectFiles(distributionDir, SourceExtensions)) {
    const normalizedFile = normalizePathSeparators(file)
    const isExcluded = excludedDirectories.some((entry) =>
      normalizedFile.startsWith(`${normalizePathSeparators(entry)}/`)
    )
    if (isExcluded) continue
    const source = stripCodeComments(context.cache.readSource(file))
    const lines = source.split('\n')
    const relativeFile = normalizePathSeparators(relative(context.rootDir, file))

    for (const [index, line] of lines.entries()) {
      for (const probe of probes) {
        if (!probe.pattern.test(line)) continue
        section.add(`${relativeFile}:${index + 1}: ${probe.message}`)
      }
    }
  }
}

const memoryProductBoundary = defineCheck({
  id: 'velaros/memory-product-boundary',
  title: 'Memory Product Boundary',
  description:
    '记忆域经适配器接入：Kernel 与 Agent 不反向依赖记忆；Memory 主干只消费纯协议，不依赖 Kernel 或 Agent 运行时；适配器保持 host 无关。',
  verifies: [
    '@velaros-ai/kernel 与 @velaros-ai/agent 是否 import @velaros-ai/memory。',
    '@velaros-ai/memory 与 @velaros-ai/memory/knowledge 是否保持宿主无关和双域分立。',
    '@velaros-ai/memory/adapter-kernel 是否 import electron / Desktop 传输 / renderer/main / 根 src 宿主路径。',
  ],
  tags: ['velaros', 'memory', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Memory product boundary')

    // 棘轮 1：底层 Kernel 与 Agent 循环都不认识 Memory；组装只发生在适配器与宿主。
    scanDistribution(context, section, '@velaros-ai/kernel/dist', [
      {
        pattern: ForbiddenMemoryImportPattern,
        message: '@velaros-ai/kernel 不得依赖 @velaros-ai/memory。',
      },
    ])
    scanDistribution(context, section, '@velaros-ai/agent/dist', [
      {
        pattern: ForbiddenMemoryImportPattern,
        message: '@velaros-ai/agent 不得依赖 @velaros-ai/memory。',
      },
    ])

    // 棘轮 2：记忆包 host 无关，且不反向依赖 kernel 与适配器。
    scanDistribution(context, section, '@velaros-ai/memory/dist', [
      {
        pattern: ForbiddenHostImportPattern,
        message:
          '@velaros-ai/memory 必须 host 无关：禁 import electron/@electron、Desktop 传输（@velaros/ipc）或 renderer/main/根 src 宿主路径（宿主注入数据库/嵌入/存储路径端口）。',
      },
      {
        pattern: ForbiddenKernelImportPattern,
        message: '@velaros-ai/memory 禁反向依赖 @velaros-ai/kernel。',
      },
      {
        pattern: ForbiddenAgentRuntimeImportPattern,
        message: '@velaros-ai/memory 主干不得依赖 @velaros-ai/agent 根运行时；请使用纯协议子入口。',
      },
      {
        pattern: ForbiddenAdapterImportPattern,
        message:
          '@velaros-ai/memory 禁反向依赖适配器：不得 import @velaros-ai/memory/adapter-kernel（粘合方向为 adapter→memory 单向）。',
      },
      {
        pattern: ForbiddenKnowledgeImportPattern,
        message: '@velaros-ai/memory 不得反向混入 @velaros-ai/memory/knowledge。',
      },
    ], ['knowledge', 'adapter-kernel'])

    scanDistribution(context, section, '@velaros-ai/memory/dist/knowledge', [
      {
        pattern: ForbiddenHostImportPattern,
        message: '@velaros-ai/memory/knowledge 必须保持宿主无关。',
      },
      {
        pattern: ForbiddenKernelImportPattern,
        message: '@velaros-ai/memory/knowledge 禁反向依赖 @velaros-ai/kernel。',
      },
      {
        pattern: ForbiddenAgentRuntimeImportPattern,
        message: '@velaros-ai/memory/knowledge 不得依赖 @velaros-ai/agent 根运行时。',
      },
      {
        pattern: ForbiddenMemoryImportPattern,
        message: '@velaros-ai/memory/knowledge 不得反向混入 @velaros-ai/memory。',
      },
      {
        pattern: ForbiddenAdapterImportPattern,
        message: '@velaros-ai/memory/knowledge 不得依赖 memory adapter。',
      },
    ])

    // 棘轮 3：适配器本体 host 无关（Electron 空闲信号实现由宿主经端口注入）。
    scanDistribution(context, section, '@velaros-ai/memory/dist/adapter-kernel', [
      {
        pattern: ForbiddenHostImportPattern,
        message:
          '@velaros-ai/memory/adapter-kernel 必须 host 无关：禁 import electron/@electron、Desktop 传输（@velaros/ipc）或 renderer/main/根 src 宿主路径（HostIdleSignalPort 的 Electron 实现留在 Desktop src 胶水）。',
      },
    ])
  },
})

export { memoryProductBoundary }
