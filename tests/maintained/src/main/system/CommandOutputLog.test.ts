import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { CommandOutputStore } from '@main/platform/application/state/CommandOutputStore'
import { type CommandOutputLogApi } from '@main/platform/application/state/CommandOutputLog'

void test('日志容量到达上限后保留完整 UTF-8 前缀并准确报告遗漏字节', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-budget-'))
  const store = new CommandOutputStore()
  try {
    const log = store.open({ prefix: 'quota', directory, maxBytes: 5 })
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
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})

void test('有限写入队列不会随突发输出增长且关闭后产物仍可取回', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-queue-'))
  const store = new CommandOutputStore()
  try {
    const log = store.open({ prefix: 'queue', directory })
    for (let index = 0; index < 16; index += 1) log.append('x'.repeat(32 * 1024))
    const path = await log.close()
    assert.ok(path)
    const content = await readFile(path)
    assert.equal(content.length, 256 * 1024)
    assert.equal(log.capture().totalBytes, 512 * 1024)
    assert.equal(log.capture().omittedBytes, 256 * 1024)
    assert.equal(log.capture().status, 'truncated')
  } finally {
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})

void test('磁盘写入失败通过采集状态传播且关闭可完成', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-error-'))
  const store = new CommandOutputStore()
  try {
    const log = store.open({ prefix: 'failure', directory: join(directory, 'missing') })
    log.append('诊断')
    assert.equal(await log.close(), null)
    assert.equal(log.capture().status, 'failed')
    assert.equal(log.capture().omittedBytes, 6)
    assert.match(log.capture().error ?? '', /ENOENT/u)
  } finally {
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})

void test('存储关闭先封闭准入，再排空活动日志，共享一个关闭回执', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-shutdown-'))
  const store = new CommandOutputStore()
  try {
    const output = store.open({ prefix: 'shutdown', directory })
    const text = '日志🙂'.repeat(10_000)
    output.append(text)
    const closed = store.close()
    assert.equal(store.close(), closed)
    assert.throws(() => store.open({ prefix: 'late', directory }), /已关闭/u)
    assert.equal(output.close(), output.closed)
    await closed
    assert.equal(await readFile(output.path, 'utf8'), text)
    assert.equal(output.capture().storedBytes, Buffer.byteLength(text))
    assert.equal(output.capture().omittedBytes, 0)
    const capture = output.capture()
    output.append('迟到输出')
    assert.deepEqual(output.capture(), capture)
  } finally {
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})

void test('活动日志预算由实例持有，关闭文件后释放名额并拒绝重复路径', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-admission-'))
  const store = new CommandOutputStore()
  const independent = new CommandOutputStore()
  try {
    const outputs: CommandOutputLogApi[] = []
    for (let index = 0; index < 32; index++)
      outputs.push(store.open({ prefix: 'capacity', directory }))
    assert.throws(() => store.open({ prefix: 'overflow', directory }), /采集上限/u)
    const first = outputs[0]!
    first.append('完成')
    await first.close()
    const replacement = store.open({ prefix: 'replacement', directory })
    await outputs[1]!.close()
    assert.throws(() => store.open({ prefix: 'duplicate', path: replacement.path }), /正在使用/u)
    const other = independent.open({ prefix: 'independent', directory })
    other.append('另一实例')
    await independent.close()
    assert.equal(await readFile(other.path, 'utf8'), '另一实例')
  } finally {
    await Promise.all([store.close(), independent.close()])
    await rm(directory, { recursive: true, force: true })
  }
})

void test('保留期清理只处理已关闭的命令日志，活动文件和其他文件不受影响', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'velaros-log-retention-'))
  const store = new CommandOutputStore()
  const expired = join(directory, 'vela-command-expired.log')
  const unrelated = join(directory, 'user-output.log')
  try {
    const oldTime = new Date(Date.now() - 8 * 24 * 60 * 60 * 1000)
    await writeFile(expired, '过期日志')
    await writeFile(unrelated, '保留文件')
    await utimes(expired, oldTime, oldTime)
    await utimes(unrelated, oldTime, oldTime)
    const active = store.open({ prefix: 'vela-command-active', directory })
    active.append('持续写入')
    // 等待这一轮真实文件清理，不依赖内部集合或 Promise 的实现。
    let removed = false
    for (let attempt = 0; attempt < 100; attempt++) {
      removed = await stat(expired).then(
        () => false,
        (error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error
          return true
        }
      )
      if (removed) break
      await new Promise((resolve) => setTimeout(resolve, 10))
    }
    assert.equal(removed, true)
    await utimes(active.path, oldTime, oldTime)
    const next = store.open({ prefix: 'vela-command-trigger', directory })
    await next.close()
    assert.equal(await readFile(active.path, 'utf8'), '持续写入')
    assert.equal(await readFile(unrelated, 'utf8'), '保留文件')
  } finally {
    await store.close()
    await rm(directory, { recursive: true, force: true })
  }
})
