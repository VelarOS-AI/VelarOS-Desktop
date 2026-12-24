import { z } from 'zod'
import { Result } from '@velaros-ai/velaros/core/result'
import {
  featureManifestSdk,
  featureLocalizationFields,
  type LocalizedFeatureText,
  validateFeatureText,
} from '@velaros/ipc/feature-contract'

export const FeatureVersion = z
  .string()
  .min(1)
  .max(128)
  .refine(
    (version) => featureManifestSdk.satisfiesVersion(version, version),
    'Invalid Feature version'
  )

/** 将作者合同的跨语言校验接入清单解析，保留 SDK 给出的字段错误。 */
export function refineFeatureText(feature: LocalizedFeatureText, context: z.RefinementCtx): void {
  const result = Result.wrapSync(() => validateFeatureText(feature))
  if (!result.ok) context.addIssue({ code: 'custom', message: result.error.message })
}

/** ZIP 与 .skill 逐项流式展开，限制压缩体积、实际资源体积和包根嵌套。 */
export const FeatureArchiveLimits = Object.freeze({
  archiveBytes: 512 * 1024 * 1024,
  expandedBytes: 2 * 1024 * 1024 * 1024,
  files: 100_000,
  rootDepth: 32,
})

const WindowsDeviceName =
  /^(?:con|prn|aux|nul|conin\$|conout\$|com[1-9¹²³]|lpt[1-9¹²³]) *(?:\.|$)/iu

/** 包内路径用 / 分段。相同条目在 Windows 和 POSIX 都须能按原名写入。 */
export function isPortableFeaturePath(path: string): boolean {
  return (
    path.length <= 4096 &&
    !/[\\<>:"|?*\p{Cc}]/u.test(path) &&
    path
      .split('/')
      .every((part) => part.length > 0 && !/[. ]$/u.test(part) && !WindowsDeviceName.test(part))
  )
}

/** Codex 只转换展示及建议输入，来源调用策略随原 YAML 保留，不成为运行权限。 */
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
    ...featureLocalizationFields,
    version: FeatureVersion,
    prompt: z.string().max(32000).default(''),
    instructions: z.string().max(1024).optional(),
    source: z.enum(['native', 'markdown', 'codex']).default('native'),
    diagnostics: z.array(z.string().max(2048)).max(128).default([]),
    toolDependencies: z.array(z.string().max(2048)).max(128).default([]),
    distributionId: z.string().max(214).optional(),
    permissions: z
      .array(z.enum(['screen-recording', 'accessibility']))
      .max(2)
      .default([]),
  })
  .strict()
  .superRefine((feature, context) => {
    if (feature.defaultLocale !== undefined || feature.translations !== undefined) {
      refineFeatureText(feature, context)
    }
  })
