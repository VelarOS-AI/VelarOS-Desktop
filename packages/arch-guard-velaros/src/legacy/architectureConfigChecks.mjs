import { existsSync, readFileSync } from 'node:fs'
import { relative } from 'node:path'

import { normalizePathSeparators, stripCodeComments } from './architectureFileUtils.mjs'
import { MAIN_APP_RUNTIME_CONFIG_FILE, ROOT_DIR } from './architecturePaths.mjs'

const ACTIVE_CONTEXT_CONFIG_BINDINGS = [
  'ACTIVE_CONTEXT_FILE',
  'ACTIVE_CONTEXT_VERSION',
  'DefaultStaleAfterMs',
  'DefaultCompletedArchiveAfterMs',
  'DefaultMaxActiveArtifacts',
  'GovernanceIgnoreTtlMs',
  'MaxGovernanceDecisionRecords',
]

const ACTIVE_CONTEXT_CONFIG_LITERAL_RULES = [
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
]

const RUNTIME_CONFIG_REQUIRED_SNIPPETS = [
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
]

function formatRelativePath(file) {
  return normalizePathSeparators(relative(ROOT_DIR, file))
}

function checkRuntimeConfigShape(report) {
  const section = report.section('Runtime config source')

  if (!existsSync(MAIN_APP_RUNTIME_CONFIG_FILE)) {
    section.add(
      'src/main/config/AppRuntimeConfig.ts: 请创建统一的应用运行时配置对象。'
    )
    return
  }

  const source = readFileSync(MAIN_APP_RUNTIME_CONFIG_FILE, 'utf-8')
  for (const snippet of RUNTIME_CONFIG_REQUIRED_SNIPPETS) {
    if (!source.includes(snippet)) {
      section.add(
        `${formatRelativePath(MAIN_APP_RUNTIME_CONFIG_FILE)}: AppRuntimeConfig 需要暴露 ${snippet}。`
      )
    }
  }
}

function checkActiveContextConfigSingleSource(context, report) {
  const section = report.section('活动上下文配置单源')
  const bindingPattern = new RegExp(`\\bconst\\s+(${ACTIVE_CONTEXT_CONFIG_BINDINGS.join('|')})\\b`)

  for (const file of context.allTypeScriptFiles) {
    if (file === MAIN_APP_RUNTIME_CONFIG_FILE) {
      continue
    }

    const source = stripCodeComments(readFileSync(file, 'utf-8'))
    const lines = source.split('\n')
    for (const [index, line] of lines.entries()) {
      const bindingMatch = line.match(bindingPattern)
      if (bindingMatch) {
        section.add(
          `${formatRelativePath(file)}:${index + 1}: ${bindingMatch[1]} 应收敛到 AppRuntimeConfig.activeContext。`
        )
      }

      for (const rule of ACTIVE_CONTEXT_CONFIG_LITERAL_RULES) {
        if (rule.pattern.test(line)) {
          section.add(
            `${formatRelativePath(file)}:${index + 1}: ${rule.label} 必须从 AppRuntimeConfig.activeContext 读取。`
          )
        }
      }
    }
  }
}

function checkCentralizedRuntimeConfig(context, report) {
  checkRuntimeConfigShape(report)
  checkActiveContextConfigSingleSource(context, report)
}

export { checkCentralizedRuntimeConfig }
