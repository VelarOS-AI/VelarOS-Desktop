// 用途：验证质量预算失败传播、取消以及真实子进程树回收，防止超时被报成成功。
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { qualityDeadline, runQualityProcess } from '../../../scripts/checks/qualityProcess.mjs'

const cwd = new URL('../../../', import.meta.url)

test('quality processes preserve failed exit codes and both diagnostic streams', async () => {
  const result = await runQualityProcess(
    process.execPath,
    ['-e', "console.log('out'); console.error('err'); process.exitCode=7"],
    { cwd, deadline: Date.now() + 10_000 }
  )
  assert.equal(result.exitCode, 7)
  assert.equal(result.timedOut, false)
  assert.match(result.output, /out/u)
  assert.match(result.output, /err/u)
})

test('expired and invalid inherited budgets never launch a check or report success', async () => {
  assert.throws(() => qualityDeadline(1000, 'invalid'), /Invalid quality deadline/u)
  assert.ok(qualityDeadline(1000, String(Date.now() + 100_000)) <= Date.now() + 1000)
  const result = await runQualityProcess(process.execPath, ['-e', "throw Error('must not run')"], {
    cwd,
    deadline: Date.now() - 1,
  })
  assert.equal(result.exitCode, null)
  assert.equal(result.timedOut, true)
  assert.doesNotMatch(result.output, /must not run/u)
})

test('quality timeout terminates the actual child process tree', async () => {
  const code = `const {spawn}=require('node:child_process'); const child=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{stdio:'ignore'}); console.log(child.pid); setInterval(()=>{},1000);`
  const result = await runQualityProcess(process.execPath, ['-e', code], {
    cwd,
    deadline: Date.now() + 2500,
  })
  assert.equal(result.timedOut, true)
  assert.notEqual(result.exitCode, 0)
  const pid = Number(result.output.trim())
  assert.ok(Number.isSafeInteger(pid) && pid > 0, result.output)
  // POSIX 的已退出子进程可能短暂保留 zombie，先给 init 一次回收机会。
  for (let attempt = 0; attempt < 20; attempt++) {
    try {
      process.kill(pid, 0)
    } catch (error) {
      assert.equal(error.code, 'ESRCH')
      return
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  assert.fail(`Timed out check left child ${pid} running`)
})

test('quality cancellation releases a running process before its deadline', async () => {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), 300)
  try {
    const result = await runQualityProcess(process.execPath, ['-e', 'setInterval(()=>{},1000)'], {
      cwd,
      deadline: Date.now() + 10_000,
      signal: controller.signal,
    })
    assert.equal(result.timedOut, true)
    assert.notEqual(result.exitCode, 0)
  } finally {
    clearTimeout(timer)
  }
})
