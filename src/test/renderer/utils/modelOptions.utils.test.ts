import assert from 'node:assert/strict'

import { test } from 'bun:test'

import { buildComposerModelOptions } from '../../../renderer/src/utils/model/modelOptions.utils'

import '../../../shared/extensions'

test('composer model options replace AirJelly auto with resolved runtime model', () => {
  assert.deepEqual(
    buildComposerModelOptions({
      provider: 'airjelly',
      defaultModel: 'auto',
      selectedModel: 'anthropic/claude-sonnet-4.6',
      options: [{ value: 'auto', label: 'auto' }],
    }),
    [{ value: 'anthropic/claude-sonnet-4.6', label: 'anthropic/claude-sonnet-4.6' }]
  )
})

test('composer model options keep non-AirJelly options unchanged', () => {
  const options = [{ value: 'gpt-5.5', label: 'gpt-5.5' }]

  assert.equal(
    buildComposerModelOptions({
      provider: 'openai',
      defaultModel: 'gpt-5.5',
      selectedModel: '',
      options,
    }),
    options
  )
})
