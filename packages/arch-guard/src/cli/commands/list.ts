import { loadConfig } from '../../config/loadConfig'
import { type ParsedArgs, toBoolean, toString } from '../argv'

/**
 * `arch-guard list`：列出当前配置激活的所有 checks。
 *
 * 输出模式：
 *   - 默认：human-readable，按 id 顺序展开 title/tags/severity/description/verifies。
 *   - `--by-tag`：按 tag 分组，便于看清规则覆盖的领域分布。
 *   - `--json`：机器可读，AI agent / CI 解析友好。
 *   - `--ids-only`：只打印 id 列表，每行一个，方便管道。
 */
async function listCommand(args: ParsedArgs): Promise<number> {
  const config = await loadConfig({
    configPath: toString(args.options.config),
    rootDir: toString(args.options.root),
  })

  const allChecks = [
    ...config.checks,
    ...config.plugins.flatMap((plugin) => plugin.checks ?? []),
  ].slice().sort((a, b) => a.id.localeCompare(b.id))

  if (allChecks.length === 0) {
    if (toBoolean(args.options.json)) {
      console.log(JSON.stringify({ total: 0, checks: [] }, null, 2))
    } else {
      console.log(
        'arch-guard: no checks registered. Add a plugin or `checks` array to arch-guard.config.'
      )
    }
    return 0
  }

  if (toBoolean(args.options['ids-only'])) {
    for (const check of allChecks) console.log(check.id)
    return 0
  }

  if (toBoolean(args.options.json)) {
    const payload = {
      total: allChecks.length,
      checks: allChecks.map((check) => ({
        id: check.id,
        title: check.title,
        description: check.description,
        verifies: [...check.verifies],
        tags: check.tags ? [...check.tags] : [],
        severity: check.defaultSeverity ?? 'error',
      })),
    }
    console.log(JSON.stringify(payload, null, 2))
    return 0
  }

  if (toBoolean(args.options['by-tag'])) {
    const byTag = new Map<string, typeof allChecks>()
    for (const check of allChecks) {
      const tags = check.tags && check.tags.length > 0 ? check.tags : ['(untagged)']
      for (const tag of tags) {
        if (!byTag.has(tag)) byTag.set(tag, [])
        byTag.get(tag)!.push(check)
      }
    }
    const sortedTags = [...byTag.keys()].sort()
    console.log(`arch-guard: ${allChecks.length} checks across ${sortedTags.length} tags.\n`)
    for (const tag of sortedTags) {
      const checks = byTag.get(tag)!
      console.log(`# ${tag} (${checks.length})`)
      for (const check of checks) {
        console.log(`  ${check.id}  —  ${check.title}`)
      }
      console.log('')
    }
    return 0
  }

  console.log(`arch-guard: ${allChecks.length} checks registered.\n`)
  for (const check of allChecks) {
    console.log(`${check.id}`)
    console.log(`  title: ${check.title}`)
    if (check.tags && check.tags.length > 0) {
      console.log(`  tags: ${check.tags.join(', ')}`)
    }
    console.log(`  severity: ${check.defaultSeverity ?? 'error'}`)
    console.log(`  description: ${check.description}`)
    console.log('  verifies:')
    for (const item of check.verifies) {
      console.log(`    - ${item}`)
    }
    console.log('')
  }
  return 0
}

export { listCommand }
