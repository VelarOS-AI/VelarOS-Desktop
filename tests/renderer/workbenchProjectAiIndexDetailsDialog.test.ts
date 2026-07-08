import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'bun:test'

const repoRoot = join(import.meta.dir, '../..')

function readRepoFile(path: string): string {
  return readFileSync(join(repoRoot, path), 'utf8')
}

test('project AI index details dialog keeps the top area compact and localizes code index diagnostics', () => {
  const dialogSource = readRepoFile(
    'src/renderer/src/features/workbench/components/project/ProjectAiIndexDetailsDialog.tsx'
  )
  const zhMessages = readRepoFile('src/renderer/src/i18n/messages/zh-CN.ts')
  const enMessages = readRepoFile('src/renderer/src/i18n/messages/en-US.ts')

  assert.doesNotMatch(dialogSource, /DialogDescription/u)
  assert.doesNotMatch(dialogSource, /aiIndexDetailsProject/u)
  assert.doesNotMatch(dialogSource, /label:\s*'Code index/u)
  assert.doesNotMatch(dialogSource, /label:\s*'Code graph stats'/u)
  assert.doesNotMatch(dialogSource, /\?\s*'yes'\s*:\s*'no'/u)
  assert.match(dialogSource, /aiIndexDetailsCodeIndexProvider/u)
  assert.match(dialogSource, /aiIndexDetailsCodeGraphStatsValue/u)
  assert.match(dialogSource, /formatProjectAiIndexBoolean/u)

  assert.match(zhMessages, /aiIndexDetailsCodeIndexProvider:\s*'代码索引提供方'/u)
  assert.match(zhMessages, /aiIndexDetailsCodeGraphStats:\s*'代码图谱统计'/u)
  assert.match(zhMessages, /aiIndexDetailsYes:\s*'是'/u)
  assert.match(enMessages, /aiIndexDetailsCodeIndexProvider:\s*'Code index provider'/u)
  assert.match(enMessages, /aiIndexDetailsCodeGraphStats:\s*'Code graph stats'/u)
  assert.match(enMessages, /aiIndexDetailsYes:\s*'Yes'/u)
})
