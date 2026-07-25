import { existsSync } from 'node:fs'
import { relative, resolve } from 'node:path'

import {
  collectFiles,
  defineCheck,
  normalizePathSeparators,
  stripCodeComments,
} from '@velaros/arch-guard/plugin'

const SourceExtensions = new Set(['.ts'])
const ModelRuntimeImportPattern =
  /import\s*\{(?<bindings>[\s\S]*?)\}\s*from\s*['"]@velaros-ai\/model-runtime['"]/gu
const ForbiddenGlobalBindings = ['modelAdapterRegistry', 'providerScriptRegistry'] as const

/**
 * Desktop 模型运行时必须由进程组合根创建一次，再沿构造链显式注入。
 *
 * 这条门同时阻止旧 global registry import 和叶子服务自行 new resolver/runtime，
 * 避免同一进程出现无法隔离、无法测试的第二套 provider 状态。
 */
const modelRuntimeComposition = defineCheck({
  id: 'velaros/model-runtime-composition',
  title: 'Desktop Model Runtime Composition',
  description: 'Desktop 只允许 Bootstrap 创建一份 ModelRuntimeComposition 并显式注入。',
  verifies: [
    'Desktop main 不导入 model-runtime 的历史 global registry 标识。',
    'createModelRuntimeComposition 只在 Bootstrap 调用一次。',
    '叶子服务不自行 new AgentModelResolver 或 AgentModelRuntime。',
  ],
  tags: ['velaros', 'model', 'boundary'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const section = report.section('Desktop model runtime composition')
    const mainDir = resolve(context.rootDir, 'apps/desktop/src/main')
    if (!existsSync(mainDir)) return

    const compositionCallers: string[] = []
    for (const file of collectFiles(mainDir, SourceExtensions)) {
      const relativePath = normalizePathSeparators(relative(context.rootDir, file))
      const source = stripCodeComments(context.cache.readSource(file))

      for (const match of source.matchAll(ModelRuntimeImportPattern)) {
        const bindings = match.groups?.bindings ?? ''
        for (const binding of ForbiddenGlobalBindings) {
          if (new RegExp(`\\b${binding}\\b`, 'u').test(bindings)) {
            section.add(
              `${relativePath}: 不得从 @velaros-ai/model-runtime 导入 global ${binding}。`
            )
          }
        }
      }

      if (/\bnew\s+AgentModel(?:Resolver|Runtime)\s*\(/u.test(source)) {
        section.add(`${relativePath}: 模型 resolver/runtime 必须由 Bootstrap 组合根注入。`)
      }

      const callCount = [...source.matchAll(/\bcreateModelRuntimeComposition\s*\(/gu)].length
      for (let index = 0; index < callCount; index += 1) compositionCallers.push(relativePath)
    }

    const expectedCaller = 'apps/desktop/src/main/bootstrap/Bootstrap.ts'
    if (compositionCallers.length !== 1 || compositionCallers[0] !== expectedCaller) {
      section.add(
        `createModelRuntimeComposition 必须且只能在 ${expectedCaller} 调用一次；当前调用：${
          compositionCallers.join(', ') || 'none'
        }。`
      )
    }
  },
})

export { modelRuntimeComposition }
