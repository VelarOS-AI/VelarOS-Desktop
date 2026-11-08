// 用途：防止长期测试重新散落到 src、scripts 或 packages 目录。
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve, sep } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'

const TEST_FILE_PATTERN = /(?:^|\/)(?:test\/|[^/]+\.(?:test|spec)\.[^/]+$)/u
const repoRoot = new URL('..', import.meta.url)

function assertTestLocations(root) {
  const rootPath = fileURLToPath(root)
  const trackedFiles = execFileSync(
    'git',
    ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    {
      cwd: rootPath,
      encoding: 'utf8',
    }
  )
    .split('\0')
    .filter((file) => file && existsSync(resolve(rootPath, file)))

  const scatteredTests = trackedFiles
    .filter((file) => TEST_FILE_PATTERN.test(file) && !file.startsWith('tests/'))
    .sort()

  assert.deepEqual(scatteredTests, [])
}

test('tracked tests live only under tests', () => {
  assertTestLocations(repoRoot)
})

test('the real Git inventory enforces locations in Chinese and space-containing paths', (t) => {
  const rootPath = mkdtempSync(join(tmpdir(), '测试 位置 policy-'))
  t.after(() => rmSync(rootPath, { recursive: true, force: true }))
  const root = pathToFileURL(`${rootPath}${sep}`)
  execFileSync('git', ['init', '--quiet', rootPath])
  const write = (path) => {
    const absolutePath = join(rootPath, path)
    mkdirSync(dirname(absolutePath), { recursive: true })
    writeFileSync(absolutePath, '// test location fixture\n')
  }
  write('tests/已跟踪 正常.test.mjs')
  write('tests/未跟踪 正常.spec.ts')
  execFileSync('git', ['add', '--', 'tests/已跟踪 正常.test.mjs'], { cwd: rootPath })
  assert.doesNotThrow(() => assertTestLocations(root))

  const misplaced = ['src/已跟踪 违规.test.mjs', 'src/未跟踪 违规.spec.ts']
  for (const path of misplaced) write(path)
  execFileSync('git', ['add', '--', misplaced[0]], { cwd: rootPath })
  assert.throws(() => assertTestLocations(root), {
    code: 'ERR_ASSERTION',
    actual: misplaced,
    expected: [],
  })
})
