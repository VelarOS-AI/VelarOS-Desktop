/** 仅用于持久化与执行接缝的最小配置，不定义产品职业或预制人员。 */
import type { PersonTemplate } from '@velaros/ipc'

import { AppError } from '@velaros-ai/velaros/core/error'

import { PersonTemplateStore } from '../../src/main/infrastructure/storage/PersonTemplateStore'

export function createPersonTemplateStoreFixture(root: string): PersonTemplateStore {
  return new PersonTemplateStore(root, {
    resolve: async () => {
      throw new AppError('INVARIANT', 'This fixture has no GitHub source.')
    },
  })
}

export function createPersonTemplateFixture(): PersonTemplate {
  return {
    id: 'c44e379e-d1bb-47d5-9db3-3c07bd3d458a',
    version: 1,
    origin: 'server',
    portrait: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+X2ZkAAAAASUVORK5CYII=',
    suggestedName: '林序',
    name: 'Test template',
    description: 'Configuration used by the test.',
    categoryPath: [],
    tags: [],
    configuration: {
      instructions: 'Complete the requested task.',
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [],
    },
  }
}
