import type { OperationSurface } from '@velaros-ai/velaros/kernel'

/** Desktop 问题反馈的按需代码合同，提交由当前会话的宿主确认。 */
export const AgentFeedbackCapability = {
  specifier: 'velaros:feedback',
  namespace: 'feedback',
  methods: ['submit'],
  revision: '1',
  declarations: `/** 向 VelarOS 官方反馈产品问题；宿主收集脱敏诊断并在上传前确认。 */
declare module 'velaros:feedback' {
  /** message 包含实际表现、预期表现、复现步骤、频率与时间；只在返回 submitted 和 id 后说明成功。 */
  export function submit(input: { message: string }): Promise<{ submitted: true; id: string }>
}`,
  template: `import { submit } from 'velaros:feedback'
const result = await submit({ message: '用户确认的问题描述与复现步骤' })`,
  operations: {
    submit: {
      summary: '整理 VelarOS 产品问题，收集本机脱敏诊断并经用户确认上传。',
      input: {
        type: 'object',
        properties: { message: { type: 'string', minLength: 1, maxLength: 10_000 } },
        required: ['message'],
        additionalProperties: false,
      },
      output: {
        type: 'object',
        properties: { submitted: { const: true }, id: { type: 'string' } },
        required: ['submitted', 'id'],
        additionalProperties: false,
      },
      effects: 'write',
      allowedModes: ['execute'],
      hasInput: true,
    },
  },
} satisfies OperationSurface
