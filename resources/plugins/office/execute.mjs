// 每个执行子进程只接一个已获准的操作。命令检查与执行通过父进程的会话端口。
import { homedir } from 'node:os'
import { resolve } from 'node:path'
import { officeOperations, VelarOfficeModule } from '@velaros-ai/capabilities/office'
import { AppError } from '@velaros-ai/velaros/core/error'
import { currentPlatform } from '@velaros-ai/velaros/core/platform'

const controller = new AbortController()
let reply
function host(type, args) {
  return new Promise((accept, reject) => {
    controller.signal.throwIfAborted()
    if (reply) throw new Error('Overlapping Office converter requests')
    reply = { accept, reject }
    process.send({ type, args })
  })
}
process.once('disconnect', () => process.exit(0))
let started = false
process.on('message', async (message) => {
  if (message.type === 'cancel') {
    controller.abort()
    // 活跃命令由宿主终止并排空。等待其回执之后才允许 Platform 清理临时文件。
    return
  }
  if (message.type === 'reply' && reply) {
    const pending = reply
    reply = undefined
    if (message.error) pending.reject(AppError.fromJSON(message.error))
    else pending.accept(message.value)
    return
  }
  if (message.type !== 'invoke' || started) return
  started = true
  try {
    const { operation, input, root, cwd } = message
    if (!VelarOfficeModule.methods.includes(operation)) throw new Error('Unknown Office operation')
    const result = await officeOperations[operation](input, {
      abortSignal: controller.signal,
      office: {
        getRootPath: () => root,
        resolvePath: (path) => resolve(cwd, currentPlatform.normalizeUserPathInput(path, homedir())),
        inspectEnvironment: (commands) => host('inspect', [commands]),
        runCommand: (command, options) => host('command', [command, options]),
      },
      attachImage: (image) => process.send({ type: 'image', image }),
      recordEffect: (effect) => process.send({ type: 'effect', effect }),
    })
    process.send({ type: 'result', value: result })
  } catch (error) {
    process.send({ type: 'error', error: AppError.from(error).toJSON(), unapplied: error.executionOutcome === 'not-applied' })
  }
})
