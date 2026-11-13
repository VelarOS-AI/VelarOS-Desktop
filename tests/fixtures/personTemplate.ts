/** 仅用于持久化与执行接缝的最小配置，不定义产品职业或预制人员。 */
import type { PersonTemplate } from '@velaros/ipc'

export function createPersonTemplateFixture(): PersonTemplate {
  return {
    id: 'c44e379e-d1bb-47d5-9db3-3c07bd3d458a',
    version: 1,
    origin: 'server',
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
