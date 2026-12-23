import type { PublicApiApplication } from '@velaros/ipc'
import { z } from 'zod'

const ResourceIds = z.union([
  z.literal('all'),
  z.array(z.string().min(1)).refine((ids) => new Set(ids).size === ids.length),
])
/** Structural checks shared with IPC. Only the host registry can authorize scope and resource identities. */
export const PublicApiApplicationSchema = z.strictObject({
  appId: z
    .string()
    .max(128)
    .regex(/^[A-Za-z0-9][A-Za-z0-9._-]*$/u),
  name: z.string().trim().min(1).max(128),
  scopes: z
    .array(z.string().regex(/^[a-z][a-z0-9.-]*(?::[a-z][a-z0-9.-]*)+$/u))
    .refine((scopes) => new Set(scopes).size === scopes.length),
  resources: z.record(z.string().regex(/^[a-z][a-z0-9.-]*$/u), ResourceIds),
}) satisfies z.ZodType<PublicApiApplication>
export const PublicApiIssueSchema = PublicApiApplicationSchema.extend({
  resources: PublicApiApplicationSchema.shape.resources.default({}),
})
