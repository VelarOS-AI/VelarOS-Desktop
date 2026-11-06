import { z } from 'zod'

/** ZIP 与 .skill 逐项流式展开，限制压缩体积、实际资源体积和包根嵌套。 */
export const FeatureArchiveLimits = Object.freeze({
  archiveBytes: 512 * 1024 * 1024,
  expandedBytes: 2 * 1024 * 1024 * 1024,
  files: 100_000,
  rootDepth: 32,
})

/** 内置产品标题统一用 PascalCase，内部安装身份保持稳定。 */
export const BuiltinFeatureNames: Readonly<Record<string, string>> = Object.freeze({
  '@velaros-ai/skill-browser': 'Browser',
  '@velaros-ai/skill-jsts': 'JsTs',
  '@velaros-ai/skill-office': 'Office',
  '@velaros-ai/skill-computeruse': 'ComputerUse',
  '@velaros-ai/skill-problem-feedback': 'ProblemFeedback',
})

/** Codex 的展示与调用策略只转换已支持字段，原 YAML 随资源保留。 */
export const CodexSkillMetadataSchema = z
  .object({
    interface: z
      .object({
        display_name: z.string().optional(),
        short_description: z.string().optional(),
        default_prompt: z.string().optional(),
      })
      .passthrough()
      .optional(),
    policy: z
      .object({ allow_implicit_invocation: z.boolean().optional() })
      .passthrough()
      .optional(),
    dependencies: z
      .object({ tools: z.array(z.record(z.string(), z.unknown())).optional() })
      .passthrough()
      .optional(),
  })
  .passthrough()

/** Feature 清单只描述贡献；代码和 npm 仍使用运行包自己的合同。 */
export const FeatureDefinitionSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: z
      .string()
      .regex(/^(?:@[a-z0-9][a-z0-9._-]*\/)?[a-z0-9][a-z0-9._-]*$/u)
      .max(214),
    name: z.string().min(1).max(200),
    description: z.string().max(4096),
    version: z.string().regex(/^\d+\.\d+\.\d+(?:-[a-zA-Z0-9.-]+)?$/u),
    prompt: z.string().max(32000).default(''),
    instructions: z.string().max(1024).optional(),
    implicit: z.boolean().default(true),
    source: z.enum(['native', 'markdown', 'codex', 'legacy']).default('native'),
    diagnostics: z.array(z.string().max(2048)).max(128).default([]),
    toolDependencies: z.array(z.string().max(2048)).max(128).default([]),
    distributionId: z.string().max(128).optional(),
    permissions: z
      .array(z.enum(['screen-recording', 'accessibility']))
      .max(2)
      .default([]),
  })
  .strict()

/** 启停代次与安装代次分开，重新启用不会复活旧会话授权。 */
export const FeatureStateSchema = z
  .object({
    version: z.literal(1),
    features: z.record(
      z.string(),
      z
        .object({
          enabled: z.boolean(),
          activation: z.string().uuid(),
        })
        .strict()
    ),
  })
  .strict()

export type FeatureState = z.infer<typeof FeatureStateSchema>
