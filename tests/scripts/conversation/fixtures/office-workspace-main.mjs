// 在真实 Electron 主进程中运行会话的 Office 用例，脚本仍走普通 Node CLI。
import { join } from 'node:path'
import { run } from 'node:test'
import { inspect } from 'node:util'

import { app } from 'electron'

const [, , file, name] = process.argv
app.setPath('userData', join(import.meta.dirname, 'user-data'))
void app.whenReady().then(() => {
  const events = run({ files: [file], isolation: 'none' })
  events.on('data', ({ type, data }) => {
    if (type === 'test:fail') {
      process.stderr.write(`${inspect(data.details.error)}\n`, () => app.exit(1))
    }
    if (type === 'test:pass' && data.name === name) {
      process.stdout.write('OFFICE_WORKSPACE_VERIFIED\n', () => app.exit(0))
    }
  })
})
