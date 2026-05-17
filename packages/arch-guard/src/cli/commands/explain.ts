import { loadConfig } from '../../config/loadConfig'
import { type ParsedArgs,toString } from '../argv'

/**
 * `arch-guard explain <check-id>`：打印某条 check 的完整说明。
 */
async function explainCommand(args: ParsedArgs): Promise<number> {
  const checkId = args.positionals[0]
  if (!checkId) {
    console.error('Usage: arch-guard explain <check-id>')
    return 2
  }

  const config = await loadConfig({
    configPath: toString(args.options.config),
    rootDir: toString(args.options.root),
  })

  const all = [...config.checks, ...config.plugins.flatMap((plugin) => plugin.checks ?? [])]
  const found = all.find((check) => check.id === checkId)
  if (!found) {
    console.error(`arch-guard: no check with id "${checkId}".`)
    return 2
  }

  console.log(`${found.id}`)
  console.log(`title: ${found.title}`)
  if (found.tags && found.tags.length > 0) {
    console.log(`tags: ${found.tags.join(', ')}`)
  }
  console.log(`severity: ${found.defaultSeverity ?? 'error'}`)
  console.log('')
  console.log(found.description)
  console.log('')
  console.log('Verifies:')
  for (const item of found.verifies) {
    console.log(`  - ${item}`)
  }
  return 0
}

export { explainCommand }
