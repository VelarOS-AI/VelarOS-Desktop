import { expect, test } from 'bun:test'

import { isContentBlock } from '@velaros/ipc/protocol'
import type { OperationContext } from '@velaros-ai/velaros/kernel'

import { createConversationCuaModule } from '../../../../../src/main/application/runtime/ConversationCuaModule'
import { withViewedImages } from '../../../../../src/main/application/runtime/ConversationViewedImages'

const images = [
  { mediaType: 'image/jpeg', data: '/9j/' },
  { mediaType: 'image/png', data: 'iVBORw0KGgo=' },
]

test('工具图片在主会话按批展示，观察和子会话只走原模型通道', async () => {
  const attached: string[] = []
  const shown: string[][] = []
  const module = createConversationCuaModule({
    call: async () => ({ data: { ready: true }, images }),
  })
  const wrapped = withViewedImages(module, {
    sessionId: 'parent',
    showViewedImages: async (batch) => {
      shown.push(batch.map((image) => image.data))
    },
  })
  const input: OperationContext['invocation'] = {
    sessionId: 'parent',
    mode: 'execute',
    binding: module.binding,
    id: 'call',
    executionId: 'execution',
    input: {},
    inputFingerprint: 'input',
    requestFingerprint: 'request',
    operation: 'get_window_state',
  }
  const run = (invocation: typeof input) =>
    wrapped.operations.get_window_state!.run(
      {},
      {
        invocation,
        signal: new AbortController().signal,
        recordEffect: () => {},
        attach: (image) => attached.push(image.data),
      }
    )
  await run({ ...input, mode: 'observe' })
  await run({ ...input, sessionId: 'worker' })
  expect(shown).toEqual([])
  expect(await run(input)).toEqual({ ready: true })
  const data = images.map((image) => image.data)
  expect(attached).toEqual([...data, ...data, ...data])
  expect(shown).toEqual([data])
})

test('工具读取的图像只使用已保存的媒体资源', () => {
  const base = {
    type: 'media-generation',
    id: 'id',
    kind: 'image',
    status: 'ready',
    origin: 'tool',
  }
  const src =
    'velaros-media://generated/0123456789abcdef0123456789abcdef/00000000-0000-4000-8000-000000000000'
  for (const ext of ['png', 'jpg', 'webp', 'gif'])
    expect(isContentBlock({ ...base, src: src + '.' + ext })).toBe(true)
  for (const value of [
    'file:///tmp/private.png',
    'https://example.com/a.png',
    src + '.svg',
    src + '.mp4',
  ])
    expect(isContentBlock({ ...base, src: value })).toBe(false)
})
