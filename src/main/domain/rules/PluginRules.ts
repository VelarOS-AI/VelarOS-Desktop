import { z } from 'zod'
import { featureLocalizationFields } from '@velaros/ipc/feature-contract'
import { FeatureVersion, isPortableFeaturePath, refineFeatureText } from './FeatureRules'

/** 下载、展开和注册共用边界；插件清单是能力与权限的声明来源。 */
export const PluginLimits = {
  archiveBytes: 512 * 1024 * 1024,
  expandedBytes: 2 * 1024 * 1024 * 1024,
  files: 100_000,
  timeoutMs: 300_000,
} as const
const PluginIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u)
const PluginPermissionSchema = z.enum(['screen-recording', 'accessibility'])
export const PluginManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: PluginIdSchema,
    version: FeatureVersion,
    name: z.string().min(1).max(128),
    description: z.string().max(1024),
    ...featureLocalizationFields,
    runtime: z.enum(['browser', 'computeruse', 'markitdown', 'office', 'python']),
    skills: z
      .array(z.string().regex(/^skills\/[a-z][a-z0-9-]*$/u))
      .min(1)
      .max(64),
    permissions: z.array(PluginPermissionSchema).max(2),
  })
  .strict()
const Artifact = z.object({
  file: z
    .string()
    .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tar\.gz$/u)
    .refine(isPortableFeaturePath),
  sha256: z.string().regex(/^[a-f0-9]{64}$/u),
  size: z.number().int().positive().max(PluginLimits.archiveBytes),
})
export const AuthorDistributionId = z
  .string()
  .max(214)
  .regex(/^@(?!velaros-ai\/)[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/u)
export const PluginDistributionSchema = z.object({
  plugins: z.record(
    z.string(),
    z.object({
      version: PluginManifestSchema.shape.version,
      platforms: z.record(z.string(), Artifact),
    })
  ),
  authorFeatures: z
    .record(
      AuthorDistributionId,
      z
        .object({
          name: z.string().min(1).max(200),
          description: z.string().max(4096),
          ...featureLocalizationFields,
          version: PluginManifestSchema.shape.version,
          platforms: z.record(
            z.string(),
            Artifact.extend({
              file: z
                .string()
                .regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.zip$/u)
                .refine(isPortableFeaturePath),
            })
          ),
        })
        .superRefine(refineFeatureText)
    )
    .default({}),
})
