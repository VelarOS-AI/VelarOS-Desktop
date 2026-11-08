// 用途：真实文件树组件只替换 Main IPC 与翻译边界，目录和两路搜索回执可独立交付。
import { flushSync } from 'react-dom'
import { createRoot } from 'react-dom/client'

import { AppError } from '@velaros-ai/velaros/core/error'
import { Result } from '@velaros-ai/velaros/core/result'

import { CodeViewerFileTree } from '@/features/codeViewer/CodeViewerFileTree'

const requests = []
const opened = []
let root
let props

const proof = {
  mount() {
    root ??= createRoot(document.getElementById('root'))
    flushSync(() => root.render(null))
    props = {
      sessionId: 'session-A',
      workspaceRootPath: '/workspace/a',
      selectedPath: 'readme.md',
      gitDecorations: new Map([['readme.md', 'modified']]),
      refreshKey: 0,
      onOpenFile: (path, options) => opened.push({ path, options: options ?? null }),
    }
    flushSync(() => root.render(<CodeViewerFileTree {...props} />))
  },
  render(patch) {
    props = { ...props, ...patch }
    flushSync(() => root.render(<CodeViewerFileTree {...props} />))
  },
  unmount() {
    flushSync(() => root.unmount())
    root = null
  },
  request(kind, input) {
    return new Promise((resolve, reject) =>
      requests.push({ kind, input, resolve, reject, settled: false })
    )
  },
  complete(index, { entries = [], matches = [], failure, reject } = {}) {
    const request = requests[index]
    request.settled = true
    if (reject) request.reject(new Error(reject))
    else if (failure) request.resolve(Result.fail(new AppError('IO', failure)))
    else
      request.resolve(
        Result.ok({
          projectRoot: request.input.projectRoot,
          ...(request.kind === 'directory'
            ? { path: request.input.path ?? '.' }
            : { query: request.input.query }),
          ...(request.kind === 'content' ? { matches } : { entries }),
          truncated: false,
        })
      )
  },
  snapshot() {
    return {
      requests: requests.map(({ kind, input, settled }) => ({ kind, input, settled })),
      opened,
    }
  },
}
window.fileTreeProof = proof
