// 用途：防止长期测试重新散落到 src、scripts 或 packages 目录。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { test } from 'node:test'

const TEST_FILE_PATTERN = /(?:^|\/)(?:test\/|[^/]+\.(?:test|spec)\.[^/]+$)/u
const TEST_FIXTURE_ROOTS = ['src/devtools/agent-lab/tasks/']
const repoRoot = new URL('../..', import.meta.url)

test('tracked tests live only under tests/maintained', () => {
  const trackedFiles = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    {
      cwd: repoRoot,
      encoding: 'utf8',
    }
  )
    .split('\0')
    .filter((file) => file && existsSync(resolve(repoRoot.pathname, file)))

  const scatteredTests = trackedFiles.filter(
    (file) =>
      TEST_FILE_PATTERN.test(file) &&
      !file.startsWith('tests/maintained/') &&
      !TEST_FIXTURE_ROOTS.some((root) => file.startsWith(root))
  )

  assert.deepEqual(scatteredTests, [])
})
