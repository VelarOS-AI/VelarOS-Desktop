import { z } from 'zod'

/** 下载、展开和注册共用边界；插件清单是能力与权限的声明来源。 */
export const PluginLimits = {
  archiveBytes: 512 * 1024 * 1024,
  expandedBytes: 2 * 1024 * 1024 * 1024,
  files: 100_000,
  timeoutMs: 300_000,
} as const
export const PluginIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/u)
export const PluginPermissionSchema = z.enum(['screen-recording', 'accessibility'])
export const PluginManifestSchema = z
  .object({
    schemaVersion: z.literal(1),
    id: PluginIdSchema,
    version: z.string().regex(/^\d+\.\d+\.\d+$/u),
    name: z.string().min(1).max(128),
    description: z.string().max(1024),
    runtime: z.literal('markitdown'),
    skills: z
      .array(z.string().regex(/^skills\/[a-z][a-z0-9-]*$/u))
      .min(1)
      .max(64),
    permissions: z.array(PluginPermissionSchema).max(2),
  })
  .strict()
const PluginRecordSchema = z
  .object({
    manifest: PluginManifestSchema,
    generation: z.string().uuid(),
    activation: z.string().uuid(),
    enabled: z.boolean(),
  })
  .strict()
export const PluginIndexSchema = z
  .object({ version: z.literal(1), plugins: z.array(PluginRecordSchema) })
  .strict()
export const PluginDistributionSchema = z.object({
  plugins: z.record(
    z.string(),
    z.object({
      version: z.string(),
      platforms: z.record(
        z.string(),
        z.object({
          file: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9._-]*\.tar\.gz$/u),
          sha256: z.string().regex(/^[a-f0-9]{64}$/u),
          size: z.number().int().positive().max(PluginLimits.archiveBytes),
        })
      ),
    })
  ),
})
