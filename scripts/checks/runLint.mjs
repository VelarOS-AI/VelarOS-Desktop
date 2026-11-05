// 用途：逐分区隔离运行全部 ESLint 规则，避免同一进程长期缓存多个类型程序。
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

import { TypecheckPartitions } from '../typecheck/partitions.mjs'
import { qualityDeadline, runQualityProcess } from './qualityProcess.mjs'

const root = fileURLToPath(new URL('../..', import.meta.url))
const partitions = [
  ...TypecheckPartitions,
  { name: 'architecture', config: 'packages/arch-guard-velaros/tsconfig.json' },
]
const groups = []
const visited = new Set()
for (const partition of partitions) {
  const path = resolve(root, partition.config)
  const parsed = ts.getParsedCommandLineOfConfigFile(
    path,
    {},
    {
      ...ts.sys,
      onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
        throw new Error(ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n'))
      },
    }
  )
  if (!parsed || parsed.errors.length) throw new Error(`Invalid lint partition: ${path}`)
  const files = parsed.fileNames.filter(
    (file) => /\.tsx?$/u.test(file) && !/\.d\.ts$/u.test(file) && !visited.has(file)
  )
  files.forEach((file) => visited.add(file))
  groups.push({ ...partition, files })
}
groups.push({ name: 'scripts', files: ['**/*.{js,jsx,mjs,cjs}', '**/*.d.ts'] })
const args = process.argv.slice(2)
const fix = args.includes('--fix')
const partitionFlag = args.indexOf('--partition')

if (partitionFlag >= 0) {
  const group = groups.find((candidate) => candidate.name === args[partitionFlag + 1])
  if (!group) throw new Error('Unknown lint partition')
  const { ESLint } = await import('eslint')
  const engine = new ESLint({
    cwd: root,
    fix,
    ruleFilter: ({ severity }) => severity === 2,
    errorOnUnmatchedPattern: false,
    overrideConfig: group.config
      ? [
          {
            files: ['**/*.{ts,tsx}'],
            languageOptions: {
              parserOptions: { project: [resolve(root, group.config)], tsconfigRootDir: root },
            },
          },
        ]
      : [],
  })
  const results = group.files.length ? await engine.lintFiles(group.files) : []
  console.info(`[lint] ${group.name}: ${results.length} files`)
  if (fix) await ESLint.outputFixes(results)
  const failures = ESLint.getErrorResults(results)
  if (failures.length) {
    console.error((await engine.loadFormatter('stylish')).format(failures))
    process.exitCode = 1
  }
} else {
  if (args.some((arg) => arg !== '--fix')) throw new Error('Unknown lint option')
  const deadline = qualityDeadline(180_000)
  const results = []
  const controller = new AbortController()
  const stop = () => controller.abort()
  process.once('SIGINT', stop)
  process.once('SIGTERM', stop)
  for (const group of groups) {
    const result = await runQualityProcess(
      process.execPath,
      [
        '--max-old-space-size=2048',
        fileURLToPath(import.meta.url),
        '--partition',
        group.name,
        ...(fix ? ['--fix'] : []),
      ],
      { cwd: root, deadline: Math.min(deadline, Date.now() + 45_000), signal: controller.signal }
    )
    results.push({ name: group.name, ...result })
    console.info(`[lint] ${group.name} ${result.durationMs}ms exit=${result.exitCode}`)
    if (result.exitCode !== 0 || result.timedOut) console.error(result.output)
  }
  process.removeListener('SIGINT', stop)
  process.removeListener('SIGTERM', stop)
  const report = resolve(root, '.velaros/workspace/checks/lint.json')
  mkdirSync(dirname(report), { recursive: true })
  writeFileSync(report, JSON.stringify(results, null, 2) + '\n')
  if (
    controller.signal.aborted ||
    results.some((result) => result.exitCode !== 0 || result.timedOut)
  )
    process.exitCode = 1
}
