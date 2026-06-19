/**
 * @test-meta
 * title: 系统搜索 gitignore 策略
 * summary: Shared · Utils：验证系统搜索忽略策略支持 gitignore glob 和嵌套否定规则。
 * area: shared
 */
import '@velaros/core/extensions'

import assert from 'node:assert/strict'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'bun:test'

import { createSystemSearchIgnorePolicy } from '@velaros/core/utils/SystemSearchIgnorePolicy'

test('SystemSearchIgnorePolicy applies glob rules and nested negation in order', async () => {
  const rootPath = await mkdtemp(join(tmpdir(), 'velaros-system-ignore-policy-'))
  try {
    await mkdir(join(rootPath, '.git'), { recursive: true })
    await mkdir(join(rootPath, 'pkg'), { recursive: true })
    await writeFile(join(rootPath, '.gitignore'), '*.log\n')
    await writeFile(join(rootPath, 'pkg', '.gitignore'), '!keep.log\n')
    await writeFile(join(rootPath, 'pkg', 'keep.log'), 'keep\n')
    await writeFile(join(rootPath, 'pkg', 'drop.log'), 'drop\n')
    await writeFile(join(rootPath, 'pkg', 'trace.txt'), 'trace\n')

    const policy = await createSystemSearchIgnorePolicy(rootPath)

    assert.equal(await policy.shouldSkip(join(rootPath, 'pkg', 'keep.log'), false), false)
    assert.equal(await policy.shouldSkip(join(rootPath, 'pkg', 'drop.log'), false), true)
    assert.equal(await policy.shouldSkip(join(rootPath, 'pkg', 'trace.txt'), false), false)
  } finally {
    await rm(rootPath, { recursive: true, force: true })
  }
})
