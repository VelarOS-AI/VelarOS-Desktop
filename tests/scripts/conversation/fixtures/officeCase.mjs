// 用途：将依赖 utilityProcess 的会话测试交给真实 Electron，普通脚本继续由 Node 执行。
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { copyFile, mkdir, mkdtemp } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { join, resolve } from 'node:path'
import { test as registerTest } from 'node:test'
import { promisify } from 'node:util'

const root = resolve(import.meta.dirname, '../../../..')
export const electronCase = process.versions.electron ? process.argv[3] : undefined
export const test = electronCase
  ? (...args) => {
      if (args[0] === electronCase) registerTest(...args)
    }
  : registerTest

export async function runOfficeCase(directory, file, name) {
  const application = await mkdtemp(join(directory, 'office-electron-'))
  await mkdir(join(application, 'resources'))
  await mkdir(join(application, 'user-data'))
  await copyFile(
    join(root, 'resources/office-utility.cjs'),
    join(application, 'resources/office-utility.cjs')
  )
  const entry = join(application, 'main.mjs')
  await copyFile(join(import.meta.dirname, 'office-workspace-main.mjs'), entry)
  const electron = createRequire(import.meta.url)('electron')
  const env = { ...process.env, VELAROS_OFFICE_TEST_NODE: process.execPath }
  delete env.ELECTRON_RUN_AS_NODE
  delete env.NODE_TEST_CONTEXT
  const options = process.platform === 'linux' ? ['--ozone-platform=headless'] : []
  const { stdout } = await promisify(execFile)(
    electron,
    [entry, file, name, ...options],
    { cwd: root, env, timeout: 110_000 }
  )
  assert.match(stdout, /OFFICE_WORKSPACE_VERIFIED/u)
}
