// 用途：真实 React/xterm 与命令台 owner，只控制 Main IPC 和外围消息反馈。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { Log } from '@velaros-ai/velaros/core'
import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { ChatCommandConsoleTerminal } from '@/features/chat/surfaces/ChatCommandConsoleTerminal'
import {
  acquireConsoleTerminal,
  deliverConsoleOutput,
  releaseConsoleTerminals,
} from '@/features/chat/surfaces/consoleTerminals'

const requests = []
const feedback = []
const logs = []
const initialCallbacks = []
const terminals = new Map()
let root
let currentTaskId
let resizeOutcome = 'ok'
const translate = (key, params) => (params?.count == null ? key : `${key} ${params.count}`)
Log.addTransport({
  id: 'console-browser-proof',
  write(record) {
    if (record.kind === 'message' && record.scope === 'ConsoleTerminals')
      logs.push({ message: record.message, level: record.level })
  },
})

function text(taskId) {
  const buffer = terminals.get(taskId).terminal.buffer.active
  return Array.from(
    { length: buffer.baseY + buffer.cursorY + 1 },
    (_, index) => buffer.getLine(index)?.translateToString(true) ?? ''
  ).join('\n')
}
const proof = {
  translate,
  message: {
    error: (notice) => feedback.push({ kind: 'error', ...notice }),
    open: (notice) => feedback.push({ kind: 'open', ...notice }),
  },
  mount(taskId) {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    releaseConsoleTerminals()
    currentTaskId = taskId
    // 留住正式 factory 给出的同一实例；组件挂载会安装真正的 UI 回调，不替换 xterm。
    const instance = acquireConsoleTerminal({
      sessionId: 'session',
      taskId,
      channel: 'pty',
      fontFamily: 'monospace',
      notices: {
        dropped: (count) => translate('commandConsole.outputDropped', { count }),
        unavailable: translate('commandConsole.outputUnavailable'),
      },
      onOpenLink: () => {},
      onInputRejected: (result) => initialCallbacks.push(result),
      onInputError: (error) => initialCallbacks.push(String(error)),
    })
    terminals.set(taskId, instance)
    const task = {
      taskId,
      source: 'human',
      command: 'test',
      cwd: '/workspace',
      startedAt: 1,
      status: 'running',
      acceptsInput: true,
      channel: 'pty',
      exitCode: null,
      signal: null,
      finishedAt: null,
    }
    flushSync(() =>
      root.render(<ChatCommandConsoleTerminal sessionId="session" task={task} focusRequest={1} />)
    )
  },
  close() {
    flushSync(() => root.render(null))
    releaseConsoleTerminals()
  },
  input(chunks) {
    const terminal = terminals.get(currentTaskId).terminal
    for (const chunk of chunks) terminal.input(chunk, true)
  },
  resize(outcome) {
    resizeOutcome = outcome
    const terminal = terminals.get(currentTaskId).terminal
    terminal.resize(terminal.cols + 1, terminal.rows + 1)
  },
  output({ taskId = currentTaskId, ...event }) {
    deliverConsoleOutput({ sessionId: 'session', taskId, ...event })
  },
  flush() {
    return new Promise((resolve) => terminals.get(currentTaskId).terminal.write('', resolve))
  },
  request(kind, input) {
    if (kind === 'resize') {
      const outcome = resizeOutcome
      resizeOutcome = 'ok'
      requests.push({ kind, input, settled: true })
      if (outcome === 'reject') return Promise.reject(new Error('resize transport failed'))
      if (outcome === 'failure')
        return Promise.resolve(Result.fail(new AppError('IO', 'resize result failed')))
      return Promise.resolve(
        Result.ok({ taskId: input.taskId, accepted: true, status: 'running', message: '' })
      )
    }
    return new Promise((resolve, reject) =>
      requests.push({ kind, input, resolve, reject, settled: false })
    )
  },
  complete(
    index,
    {
      text = '',
      cursor = 0,
      droppedChars = 0,
      accepted = true,
      status = 'running',
      message = '',
      failure,
      reject,
    } = {}
  ) {
    const request = requests[index]
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else
      request.resolve(
        Result.ok(
          request.kind === 'read'
            ? {
                taskId: request.input.taskId,
                text,
                cursor,
                droppedChars,
                status,
                acceptsInput: true,
              }
            : { taskId: request.input.taskId, accepted, status, message }
        )
      )
  },
  snapshot() {
    return {
      requests: requests.map(({ kind, input, settled }) => ({ kind, input, settled })),
      feedback,
      logs,
      initialCallbacks,
      opened: !!terminals.get(currentTaskId)?.terminal.element?.isConnected,
      texts: Object.fromEntries([...terminals.keys()].map((taskId) => [taskId, text(taskId)])),
    }
  },
  dispose() {
    proof.close()
    root.unmount()
    Log.removeTransport('console-browser-proof')
  },
}
window.consoleProof = proof
