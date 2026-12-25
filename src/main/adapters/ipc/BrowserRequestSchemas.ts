import { IpcChannel, type IpcRequestChannel } from '@velaros/ipc'
import { z } from 'zod'

import { RequiredStringSchema, single } from './schemaPrimitives'
import type { IpcRequestArgsSchema } from './types'

const Dimension = z.number().int().positive()
const OptionalDimension = Dimension.optional()
const Session = z.strictObject({ sessionId: RequiredStringSchema })
const Screenshot = z.strictObject({
  path: z.string().optional(),
  width: OptionalDimension,
  height: OptionalDimension,
  waitForNetworkIdle: z.union([z.boolean(), z.number().finite().nonnegative()]).optional(),
  waitForDomStable: z
    .union([
      z.boolean(),
      z.strictObject({
        stableFrames: OptionalDimension,
        sampleIntervalMs: OptionalDimension,
        maxWaitMs: OptionalDimension,
      }),
    ])
    .optional(),
  fullPage: z
    .union([
      z.boolean(),
      z.strictObject({
        enabled: z.boolean().optional(),
        maxWidth: OptionalDimension,
        maxHeight: OptionalDimension,
      }),
    ])
    .optional(),
  region: z
    .strictObject({
      selector: z.string().optional(),
      x: z.number().finite().optional(),
      y: z.number().finite().optional(),
      width: OptionalDimension,
      height: OptionalDimension,
    })
    .optional(),
  includeModelImage: z
    .union([
      z.boolean(),
      z.strictObject({
        maxWidth: OptionalDimension,
        maxHeight: OptionalDimension,
        quality: z.number().finite().optional(),
        highlightViewport: z.boolean().optional(),
      }),
    ])
    .optional(),
  annotateElements: z
    .union([
      z.boolean(),
      z.strictObject({
        enabled: z.boolean().optional(),
        maxElements: OptionalDimension,
      }),
    ])
    .optional(),
  compareWithPrevious: z.boolean().optional(),
})
const ScriptFields = {
  name: z.string().nullish(),
  code: z.string().nullish(),
  description: z.string().nullish(),
  version: z.string().nullish(),
  match: z.array(z.string()).nullish(),
  excludeMatch: z.array(z.string()).nullish(),
  runAt: z.enum(['document-start', 'document-end', 'document-idle']).nullish(),
  world: z.enum(['isolated', 'main']).nullish(),
}
const UserScript = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('list') }),
  z.strictObject({ action: z.literal('read'), id: RequiredStringSchema }),
  z.strictObject({
    action: z.literal('create'),
    script: z.strictObject({
      ...ScriptFields,
      name: z.string(),
      code: z.string(),
      match: z.array(z.string()),
      enabled: z.boolean().nullish(),
      source: z.enum(['agent', 'user', 'user-import']).nullish(),
    }),
  }),
  z.strictObject({
    action: z.literal('update'),
    id: RequiredStringSchema,
    patch: z.strictObject(ScriptFields),
  }),
  z.strictObject({
    action: z.literal('set_enabled'),
    id: RequiredStringSchema,
    enabled: z.boolean(),
  }),
  z.strictObject({ action: z.literal('set_global_enabled'), enabled: z.boolean() }),
  z.strictObject({
    action: z.literal('move'),
    id: RequiredStringSchema,
    direction: z.enum(['up', 'down']),
  }),
  z.strictObject({ action: z.literal('delete'), id: RequiredStringSchema }),
  z.strictObject({ action: z.literal('run_now'), id: RequiredStringSchema }),
])

/** 独立浏览器窗口只暴露明确的宿主动作，运行时继续执行能力参数与路径校验。 */
export const BrowserIpcRequestArgSchemas = {
  [IpcChannel.Browser_ShowSessionWindow]: single(Session),
  [IpcChannel.Browser_ToggleSessionWindow]: single(Session),
  [IpcChannel.Browser_ShowPanelWindow]: single(
    Session.extend({ panel: z.enum(['artifacts', 'scripts']) })
  ),
  [IpcChannel.Browser_GetSessionState]: single(Session),
  [IpcChannel.Browser_OpenHome]: single(Session),
  [IpcChannel.Browser_SetViewport]: single(
    Session.extend({ width: Dimension, height: Dimension, mobile: z.boolean().optional() })
  ),
  [IpcChannel.Browser_SetPageZoom]: single(
    Session.extend({
      action: z.enum(['in', 'out', 'reset', 'set']),
      zoomFactor: z.number().finite().positive().optional(),
      step: z.number().finite().positive().optional(),
    })
  ),
  [IpcChannel.Browser_CapturePageScreenshot]: single(Session.extend(Screenshot.shape)),
  [IpcChannel.Browser_ManageUserScripts]: single(Session.extend({ request: UserScript })),
  [IpcChannel.Browser_GetWorkspaceArtifacts]: single(Session.extend({ limit: OptionalDimension })),
  [IpcChannel.Browser_ReadWorkspaceFile]: single(
    Session.extend({ path: RequiredStringSchema, maxChars: OptionalDimension })
  ),
  [IpcChannel.Browser_NavigatePage]: single(
    Session.extend({
      action: z.enum(['back', 'forward', 'reload', 'goto']),
      url: z.string().optional(),
    })
  ),
  [IpcChannel.Browser_EnterSite]: single(
    Session.extend({ url: RequiredStringSchema, present: z.boolean().optional() })
  ),
  [IpcChannel.Browser_PageCaptureFrozen]: single(
    z.strictObject({ freezeId: RequiredStringSchema })
  ),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
