import type { OperationSurface } from '@velaros-ai/velaros/kernel'

export const MaxShownImages = 8

/**
 * 对话展示面：把模型手里已有的图片直接显示到当前聊天。
 *
 * 与 `velaros:media` 分开——那边是"向模型供应商生成媒体"，这边只是"把已有文件摆到对话里"，
 * 不经过任何模型，也不消耗额度。成品复用会话里图片的渲染。
 */
export const ConversationDisplayCapability = {
  specifier: 'velaros:conversation',
  namespace: 'conversation',
  revision: '1',
  methods: ['showImage'],
  declarations: `/** 用户需要看到某张图片时，用它把本机图片直接显示在对话里。 */
declare module 'velaros:conversation' {
  interface Result { id: string; status: 'ready' | 'failed' | 'cancelled' }
  /** 一条路径一张图，单次 1–${MaxShownImages} 张。支持 png/jpg/webp/gif。图直接出现在对话里，不要再用文字复述图片内容。 */
  export function showImage(input: { paths: readonly string[] }): Promise<Result[]>
}`,
  template: `import { showImage } from 'velaros:conversation'
async function show(paths) {
  return await showImage({ paths });
}`,
  operations: {
    showImage: {
      summary: '把本机已有的图片文件直接显示到对话里。',
      input: {
        type: 'object',
        properties: {
          paths: {
            type: 'array',
            minItems: 1,
            maxItems: MaxShownImages,
            items: { type: 'string', minLength: 1 },
          },
        },
        required: ['paths'],
        additionalProperties: false,
      },
      output: { type: 'array', items: { type: 'object' } },
      effects: 'write',
      allowedModes: ['execute'],
      hasInput: true,
    },
  },
} satisfies OperationSurface
