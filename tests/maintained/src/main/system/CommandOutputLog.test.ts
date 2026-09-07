import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { CommandOutputLog } from '@main/host/commands/CommandOutputLog'

void test('日志容量到达上限后保留完整 UTF-8 前缀并准确报告遗漏字节', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-budget-'))
  try {
    const log = new CommandOutputLog('quota', directory, { maxBytes: 5 })
    log.append('中🙂')
    log.append('尾')
    const path = await log.close()
    assert.ok(path)
    assert.equal(await readFile(path, 'utf8'), '中')
    assert.deepEqual(log.capture(), {
      status: 'truncated',
      encoding: 'utf-8',
      totalBytes: 10,
      storedBytes: 3,
      omittedBytes: 7,
      decodeErrors: 0,
    })
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

void test('有限写入队列不会随突发输出增长且关闭后产物仍可取回', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-queue-'))
  try {
    const log = new CommandOutputLog('queue', directory)
    for (let index = 0; index < 16; index += 1) log.append('x'.repeat(32 * 1024))
    const path = await log.close()
    assert.ok(path)
    const content = await readFile(path)
    assert.equal(content.length, 256 * 1024)
    assert.equal(log.capture().totalBytes, 512 * 1024)
    assert.equal(log.capture().omittedBytes, 256 * 1024)
    assert.equal(log.capture().status, 'truncated')
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})

void test('磁盘写入失败通过采集状态传播且关闭可完成', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-error-'))
  try {
    const log = new CommandOutputLog('failure', join(directory, 'missing'))
    log.append('诊断')
    assert.equal(await log.close(), null)
    assert.equal(log.capture().status, 'failed')
    assert.equal(log.capture().omittedBytes, 6)
    assert.match(log.capture().error ?? '', /ENOENT/u)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
})
