/** 仅用于持久化与执行接缝的最小配置，不定义产品职业或预制人员。 */
import type { PersonTemplateSaveRequest } from '@velaros/ipc'

export function createPersonTemplateFixture(): PersonTemplateSaveRequest {
  return {
    id: null,
    expectedVersion: 0,
    name: 'Test template',
    description: 'Configuration used by the test.',
    categoryPath: [],
    tags: [],
    configuration: {
      instructions: 'Complete the requested task.',
      preferences: { responseStyle: 'concise', language: 'auto' },
      capabilities: [],
      tools: ['velaros:project', 'velaros:code'],
    },
  }
}
