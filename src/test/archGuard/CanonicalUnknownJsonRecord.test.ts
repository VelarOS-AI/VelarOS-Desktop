/**
 * @test-meta
 * title: 未知数据记录规范
 * summary: 架构护栏：禁止业务层克隆未知数据解析工具，须走核心模块。
 * area: arch-guard
 */
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { runArchGuard } from '../../../packages/arch-guard/src/core/runner'
import { canonicalUnknownJsonRecord } from '../../../packages/arch-guard-velaros/src/checks/code-style/canonicalUnknownJsonRecord'

const TestFile = 'packages/agent-runtime/src/sample.ts'

async function runCanonicalUnknownJsonRecordFix(source: string): Promise<string> {
  const root = mkdtempSync(join(tmpdir(), 'velaros-canonical-unknown-json-record-'))
  try {
    const absoluteFile = join(root, TestFile)
    mkdirSync(join(root, 'packages/agent-runtime/src'), { recursive: true })
    writeFileSync(absoluteFile, source)

    const result = await runArchGuard({
      config: {
        rootDir: root,
        plugins: [],
        checks: [canonicalUnknownJsonRecord as any],
        fix: true,
      },
      reporters: [],
      logLevel: 'silent',
      ignoreBaseline: true,
    })

    assert.equal(result.exitCode, 0)
    return readFileSync(absoluteFile, 'utf-8')
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

test('canonical unknown JSON record fix rewrites readString nullish chains to readFirstString', async () => {
  const fixed =
    await runCanonicalUnknownJsonRecordFix(`import { asRecord, readString } from '@velaros/core/utils/unknownJsonRecord'

function readSnapshot(record: LooseOptional<Record<string, unknown>>) {
  const snapshot = asRecord(record?.snapshot)
  return {
    path:
      readString(snapshot, 'path') ??
      readString(record, 'path') ??
      readString(record, 'relativePath'),
    revision: readString(snapshot, 'revision') ?? readString(record, 'revision') ?? 'head',
    status: readString(record, 'status'),
  }
}
`)

  assert.equal(
    fixed,
    `import { asRecord, readFirstString, readString } from '@velaros/core/utils/unknownJsonRecord'

function readSnapshot(record: LooseOptional<Record<string, unknown>>) {
  const snapshot = asRecord(record?.snapshot)
  return {
    path:
      readFirstString(snapshot?.path, record?.path, record?.relativePath),
    revision: readFirstString(snapshot?.revision, record?.revision) ?? 'head',
    status: readString(record, 'status'),
  }
}
`
  )
})

test('canonical unknown JSON record fix removes readString import when no readString calls remain', async () => {
  const fixed =
    await runCanonicalUnknownJsonRecordFix(`import { readString } from '@velaros/core/utils/unknownJsonRecord'

function readPath(record: LooseOptional<Record<string, unknown>>) {
  const snapshot = asRecord(record?.snapshot)
  return readString(record, 'path') ?? (snapshot ? readString(snapshot, 'path') : null) ?? 'fallback'
}
`)

  assert.equal(
    fixed,
    `import { readFirstString } from '@velaros/core/utils/unknownJsonRecord'

function readPath(record: LooseOptional<Record<string, unknown>>) {
  const snapshot = asRecord(record?.snapshot)
  return readFirstString(record?.path, snapshot?.path) ?? 'fallback'
}
`
  )
})
