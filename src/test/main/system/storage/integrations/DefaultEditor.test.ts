/**
 * @test-meta
 * title: 默认编辑器
 * summary: 主进程 · 系统持久化：默认编辑器的读写、路径与存储契约。
 * area: main
 */
import '../../../../../shared/extensions'

import assert from 'node:assert/strict'

import { mock, test } from 'bun:test'

import { DefaultEditorStore } from '../../../../../main/system/storage/integrations/DefaultEditor'
import type { SystemDefaultEditorDefinition } from '../../../../../shared/constants/defaultEditor'

let fileIconProbeCount = 0

Reflect.set(globalThis, 'Log', {
  tag: () => ({
    debug: (): void => undefined,
    info: (): void => undefined,
    warn: (): void => undefined,
    error: (): void => undefined,
  }),
})

void mock.module('file-icon', () => ({
  fileIconToBuffer: async (): Promise<Uint8Array> => {
    fileIconProbeCount += 1
    return new Uint8Array([1, 2, 3])
  },
}))

interface DefaultEditorStoreIconProbeAccess {
  loadEditorSystemIconDataUrl(
    definition: SystemDefaultEditorDefinition,
    applicationPath: Nullable<string>,
    commandPath: Nullable<string>
  ): Promise<Nullable<string>>
}

function restoreProcessPlatform(descriptor: PropertyDescriptor): void {
  Object.defineProperty(process, 'platform', descriptor)
}

test('DefaultEditorStore skips system icon probing when editor path is missing', async () => {
  const platformDescriptor = Object.getOwnPropertyDescriptor(process, 'platform')
  assert.ok(platformDescriptor)
  Object.defineProperty(process, 'platform', {
    value: 'darwin',
  })

  try {
    fileIconProbeCount = 0
    const store = new DefaultEditorStore({
      getShellEnv: async () => ({}),
    } as any) as any
    const missingEditor = {
      id: 'visual-studio-code',
      label: 'Visual Studio Code',
      darwinApplication: 'Visual Studio Code',
      command: 'code',
    } satisfies SystemDefaultEditorDefinition

    const icon = await store.loadEditorSystemIconDataUrl(missingEditor, null, null)

    assert.equal(icon, null)
    assert.equal(fileIconProbeCount, 0)
  } finally {
    restoreProcessPlatform(platformDescriptor)
  }
})
