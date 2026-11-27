import type { OperationSurface } from '@velaros-ai/velaros/kernel'

export const MaxMediaPrompts = 16

function generationOperation(summary: string): OperationSurface['operations'][string] {
  return {
    summary,
    input: {
      type: 'object',
      properties: {
        provider: { type: 'string', minLength: 1 },
        model: { type: 'string', minLength: 1 },
        prompts: {
          type: 'array',
          minItems: 1,
          maxItems: MaxMediaPrompts,
          items: { type: 'string', minLength: 1 },
        },
      },
      required: ['provider', 'model', 'prompts'],
      additionalProperties: false,
    },
    output: { type: 'array', items: { type: 'object' } },
    effects: 'write',
    allowedModes: ['execute'],
    hasInput: true,
  }
}

/** 将已配置媒体模型交给语言模型选择，成品发布到发起调用的聊天。 */
export const MediaGenerationCapability = {
  specifier: 'velaros:media',
  namespace: 'media',
  revision: '1',
  methods: ['listModels', 'generateImage', 'generateVideo', 'generateAudio'],
  declarations: `/** 用户要求生成图片、视频、音频或语音时，使用此工具将媒体交付到当前聊天。 */
declare module 'velaros:media' {
  interface Model { provider: string; model: string; label: string; kind: 'image' | 'video' | 'audio' }
  interface Input { provider: string; model: string; prompts: readonly string[] }
  interface Result { id: string; status: 'ready' | 'failed' | 'cancelled' }
  /** 列出已配置且可用的媒体模型。根据 kind 和任务选择返回的 provider 与 model。 */
  export function listModels(): Promise<Model[]>
  /** 根据用户意图决定生成几张图片，每张写一条完整提示词，单次 1–${MaxMediaPrompts} 条。成品直接显示在聊天中。 */
  export function generateImage(input: Input): Promise<Result[]>
  /** 根据用户意图决定生成几段视频，每段写一条完整提示词，单次 1–${MaxMediaPrompts} 条。 */
  export function generateVideo(input: Input): Promise<Result[]>
  /** 根据用户意图决定生成几段音频，每段给一条内容，单次 1–${MaxMediaPrompts} 条。语音模型只传要朗读的正文。 */
  export function generateAudio(input: Input): Promise<Result[]>
}`,
  template: `import { listModels, generateImage } from 'velaros:media'
const models = await listModels()
const image = models.find((model) => model.kind === 'image')
if (image) await generateImage({ provider: image.provider, model: image.model, prompts: ['一张日出时的海岸照片'] })`,
  operations: {
    listModels: {
      summary: '查询可选的图片、视频和音频模型。',
      input: { type: 'null' },
      output: { type: 'array', items: { type: 'object' } },
      effects: 'none',
      allowedModes: ['execute', 'observe'],
      hasInput: false,
    },
    generateImage: generationOperation('用所选图片模型并行生成成品，提示词条数决定图片数量。'),
    generateVideo: generationOperation('用所选视频模型并行生成成品，提示词条数决定视频数量。'),
    generateAudio: generationOperation('用所选音频模型并行生成成品，提示词条数决定音频数量。'),
  },
} satisfies OperationSurface
