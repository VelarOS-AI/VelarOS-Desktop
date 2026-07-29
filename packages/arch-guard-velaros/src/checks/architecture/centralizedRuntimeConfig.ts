import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { defineCheck } from '@velaros-ai/arch-guard/plugin'
import { stripCodeComments, toRelativePosix } from '@velaros-ai/arch-guard/plugin'

import { VelarosPaths } from '../../paths'
import { collectSourceFilesForCheck } from '../generic/_helpers'

const ActiveContextConfigBindings = [
  'ACTIVE_CONTEXT_FILE',
  'ACTIVE_CONTEXT_VERSION',
  'DefaultStaleAfterMs',
  'DefaultCompletedArchiveAfterMs',
  'DefaultMaxActiveArtifacts',
  'GovernanceIgnoreTtlMs',
  'MaxGovernanceDecisionRecords',
] as const

const ActiveContextConfigLiteralRules = [
  {
    pattern: /['"]active-context-v1\.json['"]/,
    label: '活动上下文存储文件名',
  },
  {
    pattern: /\bmaxActiveArtifacts\s*:\s*8\b/,
    label: '活动上下文默认活跃条目预算',
  },
  {
    pattern: /\b7\s*\*\s*24\s*\*\s*60\s*\*\s*60\s*\*\s*1000\b/,
    label: '活动上下文过期阈值',
  },
] as const

const RuntimeConfigRequiredSnippets = [
  'export const AppRuntimeConfig',
  'activeContext',
  'storage',
  'fileName',
  'schemaVersion',
  'governance',
  'staleAfterMs',
  'completedArchiveAfterMs',
  'maxActiveArtifacts',
  'ignoreTtlMs',
  'maxDecisionRecords',
] as const

const centralizedRuntimeConfig = defineCheck({
  id: 'velaros/centralized-runtime-config',
  title: 'Centralized Runtime Config',
  description:
    '运行时默认值必须收敛到分类配置对象，避免同一阈值、文件名和版本号在业务文件中重复定义。',
  verifies: [
    'apps/desktop/src/main/config/AppRuntimeConfig.ts 是否暴露 AppRuntimeConfig.activeContext.storage/governance 分组。',
    'active context 文件名、schema version、治理阈值和默认预算是否只从集中配置读取。',
    '源码中是否重新定义历史 active context 配置常量或硬编码默认预算。',
  ],
  tags: ['velaros', 'config'],
  defaultSeverity: 'error',
  run({ context, report }) {
    const runtimeConfigFile = resolve(context.rootDir, VelarosPaths.mainAppRuntimeConfigFile)
    const relativeRuntimeConfigFile = toRelativePosix(context.rootDir, runtimeConfigFile)
    const runtimeConfigSection = report.section('Runtime config source')

    if (!existsSync(runtimeConfigFile)) {
      runtimeConfigSection.add(
        'apps/desktop/src/main/config/AppRuntimeConfig.ts: 请创建统一的应用运行时配置对象。'
      )
    } else {
      const source = context.cache.readSource(runtimeConfigFile)
      for (const snippet of RuntimeConfigRequiredSnippets) {
        if (!source.includes(snippet)) {
          runtimeConfigSection.add(
            `${relativeRuntimeConfigFile}: AppRuntimeConfig 需要暴露 ${snippet}。`
          )
        }
      }
    }

    const activeContextSection = report.section('活动上下文配置单源')
    const bindingPattern = new RegExp(
      `\\bconst\\s+(${ActiveContextConfigBindings.join('|')})\\b`
    )
    const files = collectSourceFilesForCheck(context, {
      roots: ['apps/desktop/src', 'packages'],
      extensions: ['.ts', '.tsx'],
    })

    for (const file of files) {
      if (file === runtimeConfigFile) continue

      const source = stripCodeComments(context.cache.readSource(file))
      const lines = source.split('\n')
      const relativeFile = toRelativePosix(context.rootDir, file)
      for (const [index, line] of lines.entries()) {
        const bindingMatch = line.match(bindingPattern)
        const binding = bindingMatch?.[1]
        if (binding) {
          activeContextSection.add(
            `${relativeFile}:${index + 1}: ${binding} 应收敛到 AppRuntimeConfig.activeContext。`
          )
        }

        for (const rule of ActiveContextConfigLiteralRules) {
          if (rule.pattern.test(line)) {
            activeContextSection.add(
              `${relativeFile}:${index + 1}: ${rule.label} 必须从 AppRuntimeConfig.activeContext 读取。`
            )
          }
        }
      }
    }
  },
})

export { centralizedRuntimeConfig }
