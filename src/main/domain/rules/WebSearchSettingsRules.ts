import { z } from 'zod'

const ProviderSchema = z.enum(['browser', 'tavily', 'custom'])
const ApiKeySchema = z
  .string()
  .trim()
  .max(512)
  .regex(/^[\x21-\x7e]*$/u)
const CustomEndpointSchema = z.object({
  name: z.string().trim().min(1).max(80),
  endpoint: z
    .string()
    .trim()
    .max(2048)
    .refine((value) => {
      const url = URL.parse(value)
      return (
        url !== null &&
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        !url.username &&
        !url.password &&
        !url.hash &&
        !url.search
      )
    })
    .transform((value) => new URL(value).href),
  apiKey: ApiKeySchema,
})

export const WebSearchSettingsUpdateSchema = z.union([
  z.object({ action: z.literal('select'), provider: ProviderSchema }),
  z.object({ action: z.literal('remove'), provider: z.enum(['tavily', 'custom']) }),
  z.object({ action: z.literal('save'), provider: z.literal('tavily'), apiKey: ApiKeySchema }),
  CustomEndpointSchema.extend({ action: z.literal('save'), provider: z.literal('custom') }),
])

export const StoredWebSearchSettingsSchema = z
  .object({
    provider: ProviderSchema,
    tavilyApiKey: ApiKeySchema,
    custom: CustomEndpointSchema.nullable(),
  })
  .refine(
    ({ provider, tavilyApiKey, custom }) =>
      (provider !== 'tavily' || Boolean(tavilyApiKey)) &&
      (provider !== 'custom' || Boolean(custom?.apiKey))
  )

export type StoredWebSearchSettings = z.infer<typeof StoredWebSearchSettingsSchema>
