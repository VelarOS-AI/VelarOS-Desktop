import { type FSWatcher, watch } from 'node:fs'

import { Log } from '@velaros-ai/velaros/core'
import { TimerScope } from '@velaros-ai/velaros/core/utils/TimerScope'

const DebounceMs = 180
const RestartMs = 2000
const IgnoredSegment = /(?:^|\/)(?:\.git|node_modules|\.velaros)(?:\/|$)/u

/** 一次侧栏订阅的文件监听；变更合并发送，关闭后不再重启或送达迟到事件。 */
export class ProjectFileWatch {
  private readonly timers = new TimerScope({ name: 'ProjectFileWatch' })
  private watcher: Nullable<FSWatcher> = null
  private closed = false
  private pending = false
  private restarting = false
  private readonly paths = new Set<string>()

  public constructor(
    private readonly root: string,
    private readonly changed: (paths: string[]) => void
  ) {
    this.start()
  }

  public close(): void {
    this.closed = true
    this.timers.dispose()
    this.watcher?.close()
    this.watcher = null
    this.paths.clear()
  }

  private start(): void {
    if (this.closed) return
    try {
      this.watcher = watch(
        this.root,
        { recursive: true, persistent: false },
        (_event, filename) => {
          const path = filename?.toString().replace(/\\/gu, '/') ?? ''
          if (!IgnoredSegment.test(path)) this.queue(path)
        }
      )
      this.watcher.on('error', (error) => this.restart(error))
      // @arch-guard:suspend code-style/require-error-logging 理由：restart 统一记录错误并安排重连，避免同一启动失败记录两次。
    } catch (error) {
      this.restart(error)
    }
  }

  private restart(error: unknown): void {
    if (this.closed || this.restarting) return
    this.restarting = true
    Log.tag('ProjectFileWatch').caught('文件监听中断，将重新连接', error)
    this.watcher?.close()
    this.watcher = null
    this.queue('')
    this.timers.after(RestartMs, () => {
      this.restarting = false
      this.start()
    })
  }

  private queue(path: string): void {
    if (this.closed) return
    if (this.paths.size < 1000) this.paths.add(path)
    else {
      this.paths.clear()
      this.paths.add('')
    }
    if (this.pending) return
    this.pending = true
    this.timers.after(DebounceMs, () => {
      this.pending = false
      const paths = [...this.paths]
      this.paths.clear()
      if (!this.closed) this.changed(paths.includes('') ? [] : paths)
    })
  }
}
