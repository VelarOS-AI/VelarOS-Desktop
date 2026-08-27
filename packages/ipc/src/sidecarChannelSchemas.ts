import { z } from 'zod'

import { IpcChannel } from './channels'

/**
 * sidecar 服务通道的 zod 校验表（seed 集）。
 *
 * 与 `contracts.ts` 的 TS 契约**同址不同介质**：TS 那份是编译期形状，本文件是运行期形状。
 * headless sidecar-host 的传输层没有 Electron typed-ipc 那层编译期保证——帧从一条回环
 * WebSocket 上以 JSON 文本进来，任何字段都可能不是它自称的样子，因此每条已点亮的通道都要
 * 在进出两侧各校验一次。
 *
 * 三条约定：
 *  1. **通道名原样复用** `IpcChannel`。sidecar 与 Electron 主进程说同一套 252 个通道名，
 *     改名 = 制造第二套词汇 = 漂移（见 VelarOS-Desktop-Vel 仓 0002 规格 §3）。
 *  2. **只描述信封里的载荷**，不重述业务域的形状。config 读回的是整棵配置树，它的权威
 *     schema 是 `src/main/config/Schema.ts` 与 `Normalizer.ts`；这里再写一遍等于第二份
 *     真值，两份默认值迟早漂移。所以配置类响应停在「是一个对象」这一层。
 *  3. **按域逐波补齐**。W2 只点亮 storage/config 与 chat 只读域，故这里只有四条；
 *     后续每接一个域补一个域，供 L4 生成器消费。
 */

/** `app:get-version` 请求：无载荷。 */
const AppGetVersionRequestSchema = z.null()
/** `app:get-version` 响应：应用版本串。 */
const AppGetVersionResponseSchema = z.string().min(1)

/**
 * `config:get` 请求：配置分区键。
 *
 * 键的闭集是 `ConfigKey`（chat / system / project / browser）。这里写字面量联合而不是
 * 引 `ConfigKey` 的值，是因为 zod 的 `enum` 需要值数组，而 `ConfigKey` 是 const object；
 * 两边同步由 `AppConfigMap` 的 TS 类型在编译期兜住（见下方 `SidecarConfigGetRequest`）。
 */
const ConfigGetRequestSchema = z.enum(['chat', 'system', 'project', 'browser'])
/** `config:get` 响应：该分区的配置对象（形状权威在 Desktop 配置层，见文件头第 2 条）。 */
const ConfigGetResponseSchema = z.looseObject({})

/** 单条会话磁盘条目：会话 id + 产品会话快照的 JSON 字符串。 */
const ChatSessionStateDiskEntrySchema = z.object({
  sessionId: z.string().min(1),
  data: z.string(),
})

/** `chat:load-all-session-states` 请求：无载荷。 */
const ChatLoadAllSessionStatesRequestSchema = z.null()
/** `chat:load-all-session-states` 响应：全部会话磁盘条目（新数据根为空数组）。 */
const ChatLoadAllSessionStatesResponseSchema = z.array(ChatSessionStateDiskEntrySchema)

/** `chat:load-folder-registry` 请求：无载荷。 */
const ChatLoadFolderRegistryRequestSchema = z.null()
/**
 * `chat:load-folder-registry` 响应：folders.json 快照，缺失或损坏为 null。
 *
 * 只钉住侧边栏分组必需的顶层字段，folder 条目本身保持 loose：条目形状的权威是
 * `@velaros-ai/agent/protocol` 的 `ChatFolderRegistryEntry`，在这里复刻一遍就是第二份真值。
 */
const ChatFolderRegistrySnapshotSchema = z.object({
  version: z.literal(1),
  activeFolderId: z.string(),
  folders: z.array(z.looseObject({})),
  updatedAt: z.number(),
})
const ChatLoadFolderRegistryResponseSchema = ChatFolderRegistrySnapshotSchema.nullable()

/** 一条 sidecar 通道的请求 / 响应 zod 对。 */
interface SidecarChannelSchema {
  readonly request: z.ZodType
  readonly response: z.ZodType
}

/**
 * 已点亮的 sidecar 通道 → zod 对。
 *
 * 表里没有的通道 = 本波次没点亮的域，传输层按未知通道拒绝（不静默透传）。
 */
const SidecarChannelSchemas = {
  [IpcChannel.App_GetVersion]: {
    request: AppGetVersionRequestSchema,
    response: AppGetVersionResponseSchema,
  },
  [IpcChannel.Config_Get]: {
    request: ConfigGetRequestSchema,
    response: ConfigGetResponseSchema,
  },
  [IpcChannel.Chat_LoadAllSessionStates]: {
    request: ChatLoadAllSessionStatesRequestSchema,
    response: ChatLoadAllSessionStatesResponseSchema,
  },
  [IpcChannel.Chat_LoadFolderRegistry]: {
    request: ChatLoadFolderRegistryRequestSchema,
    response: ChatLoadFolderRegistryResponseSchema,
  },
} as const satisfies Readonly<Record<string, SidecarChannelSchema>>

/** 已点亮的 sidecar 通道名闭集。 */
type SidecarChannel = keyof typeof SidecarChannelSchemas

/** `config:get` 的请求键类型；与 `AppConfigMap` 的键在编译期对齐。 */
type SidecarConfigGetRequest = z.infer<typeof ConfigGetRequestSchema>

/** 判定一个任意字符串是不是本波次已点亮的通道。 */
function isSidecarChannel(value: string): value is SidecarChannel {
  return Object.hasOwn(SidecarChannelSchemas, value)
}

export {
  AppGetVersionRequestSchema,
  AppGetVersionResponseSchema,
  ChatLoadAllSessionStatesRequestSchema,
  ChatLoadAllSessionStatesResponseSchema,
  ChatLoadFolderRegistryRequestSchema,
  ChatLoadFolderRegistryResponseSchema,
  ChatSessionStateDiskEntrySchema,
  ConfigGetRequestSchema,
  ConfigGetResponseSchema,
  isSidecarChannel,
  SidecarChannelSchemas,
}
export type { SidecarChannel, SidecarChannelSchema, SidecarConfigGetRequest }
