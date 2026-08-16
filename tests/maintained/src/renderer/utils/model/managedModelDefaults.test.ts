import { describe, expect, test } from 'bun:test'

import type { CloudManagedModelConfig } from '@velaros/ipc'

import {
  buildVelarManagedModelOptions,
  getVelarManagedModelSelectionValue,
} from '../../../../../../apps/desktop/src/renderer/src/utils/model/modelOptions.utils'

const ManagedModel: CloudManagedModelConfig = {
  enabled: true,
  access: 'official-only',
  providerId: 'velar',
  displayName: 'Velar Auto',
  managed: true,
  protocol: 'openai-chat-completions',
  endpointPath: '/v1/model',
  defaultModel: 'velar/auto',
  models: [{ id: 'velar/auto', label: 'Velar Auto', task: 'auto' }],
}

const translate = (key: string): string => key

describe('Velar managed model defaults', () => {
  test('exposes one automatic model for official accounts', () => {
    expect(buildVelarManagedModelOptions(ManagedModel, translate)).toEqual([
      { value: 'velar/auto', label: 'Velar Auto' },
    ])
    expect(getVelarManagedModelSelectionValue(ManagedModel)).toBe('velar/auto')
  })
})
