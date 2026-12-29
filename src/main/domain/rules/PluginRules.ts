import { z } from 'zod'
import { FeatureCategories, featureLocalizationFields } from '@velaros/ipc/feature-contract'
import { FeatureVersion, refineFeatureText } from './FeatureRules'
import { PluginLimits, isPortableFeaturePath } from '@velaros-ai/host-runtime/FeatureArchivePolicy'

export { PluginLimits }

const PluginIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u)
const PluginPermissionSchema = z.enum(['screen-recording', 'accessibility'])
export const PluginManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    category: z.enum(FeatureCategories).default('tool'),
    id: PluginIdSchema,
    version: FeatureVersion,
    name: z.string().min(1).max(128),
    description: z.string().max(1024),
    ...featureLocalizationFields,
    runtime: z.enum(['browser', 'computeruse', 'markitdown', 'office']),
    skills: z
      .array(z.string().regex(/^skills\/[a-z][a-z0-9-]*$/u))
      .min(1)
      .max(64),
    permissions: z.array(PluginPermissionSchema).max(2),
  })
  .strict()
  // 双语覆盖由构建阶段检查，安装时只校验原文和已声明的译文。
  .superRefine(refineFeatureText)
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
          category: z.enum(FeatureCategories).default('extension'),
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
