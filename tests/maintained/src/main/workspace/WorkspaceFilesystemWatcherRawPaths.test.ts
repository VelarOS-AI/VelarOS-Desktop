import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { describe, test } from 'node:test'

import { WorkspaceFilesystemWatcher } from '@mods/project/main/domain/signals/Watcher'

/** 平台监听的回调入口：事件何时到由操作系统决定，测试直接喂事件。 */
interface WatcherEventSink {
  handleWatchEvent(root: string, filename: Nullable<string>): void
}

void describe('filesystem watcher raw path observers', () => {
  void test('hand every event to raw observers before debouncing and filtering generated folders', async () => {
    const root = await mkdtemp(join(tmpdir(), 'velaros-watcher-raw-'))
    const watcher = new WorkspaceFilesystemWatcher(
      {} as never,
      { addTouches: () => undefined } as never,
      async () => undefined,
      () => undefined
    )
    try {
      const paths: string[] = []
      let errors = 0
      const observation = await watcher.observeRawPaths(root, {
        onPath: (path) => paths.push(path),
        onError: () => {
          errors += 1
        },
      })
      const sink = watcher as unknown as WatcherEventSink
      sink.handleWatchEvent(resolve(root), 'build/out.js')
      sink.handleWatchEvent(resolve(root), join('src', 'a.ts'))
      sink.handleWatchEvent(resolve(root), '../outside.ts')
      // 平台丢了路径细节：观察者要知道从这里起可能漏了事件。
      sink.handleWatchEvent(resolve(root), null)
      assert.deepEqual(paths, ['build/out.js', 'src/a.ts'])
      assert.equal(errors, 1)

      observation.stop()
      sink.handleWatchEvent(resolve(root), 'src/b.ts')
      assert.deepEqual(paths, ['build/out.js', 'src/a.ts'])

      // 根目录监听不起来：交给账本记下「监听不可用」。
      await assert.rejects(
        watcher.observeRawPaths(join(root, 'missing'), {
          onPath: () => undefined,
          onError: () => undefined,
        })
      )
    } finally {
      watcher.dispose()
      await rm(root, { recursive: true, force: true })
    }
  })
})
