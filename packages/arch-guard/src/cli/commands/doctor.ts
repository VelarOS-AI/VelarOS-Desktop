import { existsSync } from 'node:fs'
import { resolve } from 'node:path'

import { loadConfig } from '../../config/loadConfig'
import { type ParsedArgs,toString } from '../argv'

/**
 * `arch-guard doctor`：配置健康检查。
 *
 * - 找不到配置文件时报警但不失败。
 * - 校验 plugin 列表中的每个 plugin.validate（如果定义）。
 * - 校验 check id 是否唯一。
 * - 校验 rules 中引用的 check id 是否真实存在。
 */
async function doctorCommand(args: ParsedArgs): Promise<number> {
  const config = await loadConfig({
    configPath: toString(args.options.config),
    rootDir: toString(args.options.root),
  })

  const issues: string[] = []

  if (!existsSync(resolve(config.rootDir, 'package.json'))) {
    issues.push(`rootDir ${config.rootDir} 中找不到 package.json，请确认 rootDir 配置。`)
  }

  for (const plugin of config.plugins) {
    if (typeof plugin.validate === 'function') {
      try {
        await plugin.validate({ rootDir: config.rootDir })
      } catch (error) {
        issues.push(
          `plugin "${plugin.name}" validate failed: ${error instanceof Error ? error.message : String(error)}`
        )
      }
    }
  }

  const idCounts = new Map<string, number>()
  for (const check of [...config.checks, ...config.plugins.flatMap((p) => p.checks ?? [])]) {
    idCounts.set(check.id, (idCounts.get(check.id) ?? 0) + 1)
  }
  for (const [id, count] of idCounts) {
    if (count > 1) issues.push(`check id "${id}" 出现了 ${count} 次（每个 id 必须唯一）。`)
  }

  if (config.rules) {
    const knownIds = new Set([
      ...config.checks.map((check) => check.id),
      ...config.plugins.flatMap((plugin) => (plugin.checks ?? []).map((check) => check.id)),
    ])
    for (const id of Object.keys(config.rules)) {
      if (!knownIds.has(id)) {
        issues.push(`rules 中引用了不存在的 check id "${id}"。`)
      }
    }
  }

  if (issues.length === 0) {
    console.info(`arch-guard: doctor 检查通过（rootDir=${config.rootDir}）。`)
    return 0
  }
  console.error(`arch-guard: doctor 发现 ${issues.length} 个问题：`)
  for (const issue of issues) {
    console.error(`  - ${issue}`)
  }
  return 1
}

export { doctorCommand }
