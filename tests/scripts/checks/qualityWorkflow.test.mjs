// 用途：锁定本地与 CI 的同一质量入口，避免 CI 重复跑测试或重新放宽五分钟限制。
import assert from 'node:assert/strict'
import { access, readFile } from 'node:fs/promises'
import { test } from 'node:test'

import ts from 'typescript'
import { parse } from 'yaml'

test('CI partitions the complete local gate once within read-only five-minute jobs', async () => {
  const workflow = parse(
    await readFile(new URL('../../../.github/workflows/ci.yml', import.meta.url), 'utf8')
  )
  assert.deepEqual(Object.keys(workflow.on).sort(), ['pull_request', 'push', 'workflow_dispatch'])
  assert.deepEqual(workflow.permissions, { contents: 'read' })
  assert.equal(workflow.concurrency['cancel-in-progress'], true)
  assert.equal(workflow.jobs.check['timeout-minutes'], 5)
  const { matrix } = workflow.jobs.check.strategy
  assert.deepEqual(matrix.scope, ['source', 'tests'])
  assert.deepEqual(matrix.runner, ['ubuntu-22.04'])
  assert.deepEqual(matrix.include, [
    { runner: 'macos-26', scope: 'native' },
    { runner: 'windows-2022', scope: 'native' },
  ])
  assert.equal(workflow.jobs.check['runs-on'], '${{ matrix.runner }}')
  assert.equal(workflow.jobs.check.strategy['fail-fast'], false)
  const commands = workflow.jobs.check.steps.map((step) => step.run).filter(Boolean)
  assert.deepEqual(
    commands.filter((command) => command.startsWith('bun run check')),
    ['bun run check -- --scope ${{ matrix.scope }}']
  )
  assert.ok(commands.includes('node scripts/publishing/platformSnapshot.mjs'))
  assert.ok(commands.includes('bun install --frozen-lockfile'))
  const steps = workflow.jobs.check.steps
  assert.equal(
    steps.find((step) => step.run?.startsWith('bun run check')).if,
    "matrix.scope != 'native'"
  )
  const batches = steps.filter((step) => step.run?.startsWith('bun run test'))
  assert.equal(batches.length, 2)
  function filesFor(condition) {
    const matches = batches.filter((step) => step.if === condition)
    assert.equal(matches.length, 1, condition)
    const [bun, run, test, separator, ...files] = matches[0].run.trim().split(/\s+/u)
    assert.deepEqual([bun, run, test, separator], ['bun', 'run', 'test', '--'])
    assert.equal(new Set(files).size, files.length)
    return files
  }
  const files = filesFor("matrix.scope == 'native'")
  const windows = filesFor("runner.os == 'Windows'")
  assert.ok(windows.includes('tests/scripts/build/windowsUpdate.test.mjs'))
  assert.ok(windows.includes('tests/src/main/infrastructure/native/WindowsArchiveUpdater.test.ts'))
  assert.ok(windows.every((file) => !files.includes(file)))
  for (const name of [
    'FeatureImport.test.ts',
    'FeatureStoragePaths.test.ts',
    'RuntimeSeed.test.ts',
    'DesktopFeatureProfile.test.ts',
    'portableFeatureSkill.test.mjs',
  ]) {
    assert(
      files.some((file) => file.endsWith(`/${name}`)),
      name
    )
  }
  for (const file of [...files, ...windows])
    await access(new URL(`../../../${file}`, import.meta.url))
  const share = steps.find((step) => step.run?.startsWith('bun test ./tests/'))
  assert.equal(share.if, "matrix.scope == 'native'")
  const [, file, filter] = /^bun test (\S+\/FeatureService\.test\.ts) -t '([^']+)'$/u.exec(
    share.run
  )
  const source = await readFile(new URL(`../../../${file}`, import.meta.url), 'utf8')
  const syntax = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true)
  const titles = []
  for (const statement of syntax.statements) {
    if (!ts.isExpressionStatement(statement) || !ts.isCallExpression(statement.expression)) continue
    const call = statement.expression
    if (
      ts.isIdentifier(call.expression) &&
      call.expression.text === 'test' &&
      call.arguments[0] &&
      ts.isStringLiteralLike(call.arguments[0])
    )
      titles.push(call.arguments[0].text)
  }
  const selected = titles.filter((title) => new RegExp(filter, 'u').test(title))
  assert(selected.some((title) => title.includes('分享开发 Skill')))
  assert(selected.some((title) => title.includes('目录作者包')))
  for (const step of workflow.jobs.check.steps.filter((step) => step.uses))
    assert.match(step.uses, /@[a-f0-9]{40}$/u)
})
