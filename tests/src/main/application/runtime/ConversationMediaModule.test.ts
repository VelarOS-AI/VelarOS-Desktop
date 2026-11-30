import type { MediaGenerationBlock } from '@velaros/ipc/protocol'
import { expect, test } from 'bun:test'

import { AppError } from '@velaros-ai/velaros/core/error'
import type { OperationContext } from '@velaros-ai/velaros/kernel'
import type { MediaGenerationResult } from '@velaros-ai/velaros/model'

import { ConversationMediaBatch } from '../../../../../src/main/application/runtime/ConversationMediaBatch'
import {
  createConversationMediaModule,
  createConversationMediaWorkflow,
} from '../../../../../src/main/application/runtime/ConversationMediaModule'

test('媒体工作分支直接交付可用模型入参和默认选择，仅主会话可见', async () => {
  const choices = [
    { provider: 'gateway', model: 'image-primary', label: 'Default image', kind: 'image' },
    { provider: 'gateway', model: 'image-alt', label: 'Alternate image', kind: 'image' },
    { provider: 'gateway', model: 'video', label: 'Video', kind: 'video' },
  ] as const
  let reads = 0
  const workflow = createConversationMediaWorkflow({
    async list() {
      reads++
      return [...choices]
    },
    resolve: () => Promise.reject(new AppError('INVARIANT', 'Discovery cannot generate media')),
  })
  const signal = new AbortController().signal
  const branches = await workflow({ audience: 'main', sessionId: 's', language: 'en' }, signal)
  const images = branches.find((branch) => branch.id === 'image')
  expect(images?.use).toEqual({ module: 'velaros:media', operation: 'generateImage' })
  expect(images?.resources).toMatchObject([
    { input: { provider: 'gateway', model: 'image-primary' }, default: true },
    { input: { provider: 'gateway', model: 'image-alt' }, default: false },
  ])
  expect(
    await workflow({ audience: 'worker', sessionId: 'worker', language: 'en' }, signal)
  ).toEqual([])
  await workflow({ audience: 'main', sessionId: 's', language: 'en' }, signal)
  expect(reads).toBe(1)
})

test('媒体工具按语言模型传入的模型和提示词并发交付，每份独立更新', async () => {
  const batch = new ConversationMediaBatch()
  const blocks: MediaGenerationBlock[] = []
  const model = {
    provider: 'gateway',
    model: 'image-model',
    kind: 'image',
    label: 'Image Model',
  } as const
  const prompts = ['第一张是日出', '第二张有两只猫', '第三张是晚霞']
  const outputs = prompts.map(() => Promise.withResolvers<MediaGenerationResult>())
  const entered = Promise.withResolvers<void>()
  const firstReady = Promise.withResolvers<void>()
  const calls: string[] = []
  const module = createConversationMediaModule({
    sessionId: 'conversation',
    assertCurrent: () => {},
    catalog: {
      list: async () => [model],
      resolve: async (selection) => {
        expect(selection).toEqual({
          provider: model.provider,
          model: model.model,
          kind: model.kind,
        })
        return {
          kind: model.kind,
          generate: (prompt) => {
            calls.push(prompt)
            if (calls.length === prompts.length) entered.resolve()
            return outputs[prompts.indexOf(prompt)]!.promise
          },
        }
      },
    },
    generate: (generator, items, signal) =>
      batch.generate({
        generator,
        prompts: items,
        signal,
        assertCurrent: () => {},
        prepared: async () => {},
        publish: (block) => {
          blocks.push(block)
          if (block.status === 'ready') firstReady.resolve()
        },
        save: async (id) => `velaros-media://generated/${id}.png`,
      }),
  })
  const input = { provider: model.provider, model: model.model, prompts }
  const effects: Array<Parameters<OperationContext['recordEffect']>[0]> = []
  const call: OperationContext = {
    invocation: {
      id: 'call',
      sessionId: 'conversation',
      executionId: 'test',
      binding: module.binding,
      operation: 'generateImage',
      input,
      inputFingerprint: 'test',
      requestFingerprint: 'test',
    },
    signal: new AbortController().signal,
    attach: () => {},
    recordEffect: (effect) => effects.push(effect),
  }
  expect(await module.operations.listModels.run(null, call)).toEqual([model])
  const result = module.operations.generateImage.run(input, call)
  await entered.promise
  expect(calls).toEqual(prompts)
  const ids = blocks.map((block) => block.id)
  expect(new Set(ids).size).toBe(3)
  expect(blocks.map((block) => block.status)).toEqual(['generating', 'generating', 'generating'])

  const media = { bytes: Uint8Array.of(1, 2, 3), mediaType: 'image/png' }
  outputs[2]!.resolve(media)
  await firstReady.promise
  expect(blocks[3]).toMatchObject({ id: ids[2], status: 'ready' })
  outputs[0]!.resolve(media)
  outputs[1]!.reject(new AppError('UNAVAILABLE', 'Test provider rejected this prompt.'))
  expect(await result).toEqual([
    { id: ids[0], status: 'ready' },
    { id: ids[1], status: 'failed' },
    { id: ids[2], status: 'ready' },
  ])
  expect(effects).toEqual(['none', 'unknown', 'committed'])
})
