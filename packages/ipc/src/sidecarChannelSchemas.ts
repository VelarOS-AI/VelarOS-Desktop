import type { ChatStreamSnapshotRequest, SerializedMessage } from '@velaros-ai/agent/protocol'
import type { BrowserSiteContext } from '@velaros-ai/browser/core/contracts'
// 走 `/contracts` 而不是根入口：`@velaros/ipc` 是 browser-facing 包，根入口是 Node-capable 的
// （它带着 provider script 的 `runInThisContext` 那条链）。这里只要类型。
import type {
  ChatProviderId,
  ListProviderModelsRequest,
  ProviderModelCatalog,
  ValidateProviderRuntimeRequest,
} from '@velaros-ai/model/contracts'
import type { ProjectRootEntry } from '@velaros-ai/project/contracts'
import { z } from 'zod'

import { IpcChannel } from './channels'
import type {
  ChatLoadOlderMessagesRequest,
  ChatLoadOlderMessagesResponse,
  ChatPersistedMessageEnvelope,
} from './chatPersistenceContracts'
import {
  ChatStreamDeltaEnvelopeSchema,
  ChatStreamEventEnvelopeSchema,
  ChatStreamGapNoticeSchema,
  ChatStreamSnapshotCursorSchema,
  ChatStreamSnapshotSchema,
} from './chatStreamEventSchemas'
import type { ChatSendRequest } from './desktopChatContracts'
import type { DesktopProjectRootMutationRequest } from './desktopProjectContracts'
import type {
  DesktopIntegrationDescriptor,
  DesktopSessionRequest,
  DesktopSpaceOverview,
} from './desktopSpaceContracts'
import type {
  WorkspaceProjectContentSearchMatch,
  WorkspaceProjectDirectoryEntry,
  WorkspaceProjectListDirectoryRequest,
  WorkspaceProjectListDirectoryResult,
  WorkspaceProjectReadFileRequest,
  WorkspaceProjectReadFileResult,
  WorkspaceProjectSearchContentRequest,
  WorkspaceProjectSearchContentResult,
  WorkspaceProjectSearchEntriesRequest,
  WorkspaceProjectSearchEntriesResult,
} from './projectWorkspace'

/**
 * sidecar 服务通道的 zod 校验表。
 *
 * 与 `contracts.ts` 的 TS 契约**同址不同介质**：TS 那份是编译期形状，本文件是运行期形状。
 * headless sidecar-host 的传输层没有 Electron typed-ipc 那层编译期保证——帧从一条回环
 * WebSocket 上以 JSON 文本进来，任何字段都可能不是它自称的样子，因此每条已点亮的通道都要
 * 在进出两侧各校验一次。**主动推送同理**（`SidecarPushSchemas`）：推送是产品对壳的契约面，
 * 一帧形状不对的流事件在壳侧只会变成一次难查的渲染异常。
 *
 * 三条约定：
 *  1. **通道名原样复用** `IpcChannel`。sidecar 与 Electron 主进程说同一套 252 个通道名，
 *     改名 = 制造第二套词汇 = 漂移（见 VelarOS-Desktop-Vel 仓 0002 规格 §3）。
 *  2. **只描述信封里的载荷**，不重述业务域的形状。config 读回的是整棵配置树，它的权威
 *     schema 是 `src/main/config/Schema.ts` 与 `Normalizer.ts`；这里再写一遍等于第二份
 *     真值，两份默认值迟早漂移。所以配置类响应停在「是一个对象」这一层。
 *  3. **按域逐波补齐**。W2 点亮 storage/config 与 chat 只读域（4 条）；P2a-1 点亮 chat
 *     执行域与 model provider 配置面（请求 8 条 + 推送 2 条）；P3a-1 点亮 project 只读域
 *     与会话↔项目根绑定面（请求 8 条）。供 L4 生成器消费。
 *
 * `ChatStreamEvent` 那一族不在本文件里：它是**壳侧要生成 11-case 判别联合**的那份权威，
 * 单独住 `chatStreamEventSchemas.ts`（0003 裁决 2），本文件只引用。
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

/* ------------------------------------------------------------------------- *
 * chat 执行域（P2a-1；0003 规格裁决 1 与 3）
 * ------------------------------------------------------------------------- */

/**
 * provider id。
 *
 * 协议里它是 `'openai' | … | (string & 品牌)` —— 内置闭集 **加上** provider script 注入的
 * 开放 id。zod 这边只能是「非空字符串」：把内置闭集抄进来会让任何注入 provider（本地
 * provider script 装的那些）在传输层被当场拒掉，而它们正是本波次「本地 API-key 形态先行」
 * 要服务的对象。
 */
const ProviderIdSchema: z.ZodType<ChatProviderId> = z.custom<ChatProviderId>(
  (value) => typeof value === 'string' && value.length > 0,
  { message: 'provider 必须是非空字符串。' }
)

/** 一条已序列化的会话消息；必填三格之外全部可选（协议原样）。 */
const SerializedMessageSchema: z.ZodType<SerializedMessage> = z.looseObject({
  role: z.union([z.literal('user'), z.literal('assistant')]),
  textBlocks: z.array(z.string()),
  toolCalls: z.array(
    z.looseObject({
      toolCallId: z.string(),
      toolName: z.string(),
      args: z.record(z.string(), z.unknown()),
      serializedResult: z.string().optional(),
    })
  ),
})

/**
 * `chat:send` 请求。
 *
 * **必填只有两格**（`sessionId` / `messages`），与协议一致；其余全是可选轴。用 `looseObject`
 * 而不是 `object` 是刻意的：请求上还挂着 `promptFeatures` / `executionModes` / `runProfile` /
 * `sessionLineage` 这些**产品自有的枚举与结构**，权威在 `@velaros/ipc` 的 TS 契约与
 * `resolveChatSendRequestOptions` 的归一化里（约定 2）。在这里把它们逐个抄成 zod 闭集，
 * 等于给每个枚举做第二份定义——产品加一档，sidecar 就会把合法请求拒掉，而红的地方在
 * 传输层，看上去像"壳发错了"。
 *
 * 所以这里钉住的是**执行链真正读的骨架**：会话 id、消息数组的结构、以及本波次分叉判据要用的
 * `pureChatMode` / `provider` / `model`。骨架不合当场拒；枚举轴交回归一化层。
 */
const ChatSendRequestSchema: z.ZodType<ChatSendRequest> = z.looseObject({
  sessionId: z.string().min(1),
  messages: z.array(SerializedMessageSchema),
  pureChatMode: z.boolean().optional(),
  provider: ProviderIdSchema.optional(),
  model: z.string().optional(),
})

/**
 * `chat:send` 响应：无返回值。
 *
 * 与 Electron 侧的 `IpcRequestContract<DesktopChatSendRequest, void>` 同解——发送**只表示
 * 受理**，一轮执行的结果全部经流事件下行。响应答 `null` 而不是等 run 结束：等下去会让
 * 一次多分钟的执行占住一个请求 id，而中途断线时壳既拿不到响应也丢了流。
 */
const ChatSendResponseSchema = z.null()

/** `chat:abort` 请求：按会话中止当前活跃执行。 */
const ChatAbortRequestSchema = z.object({ sessionId: z.string().min(1) })
/** `chat:abort` 响应：是否真的中止了一条在跑的执行（没有在跑 = false，不是错误）。 */
const ChatAbortResponseSchema = z.object({
  aborted: z.boolean(),
  retainedInputIds: z.array(z.string()).optional(),
})

/**
 * `chat:get-stream-snapshots` 请求：重放游标，可省。
 *
 * 省略（`null`）= 要全部非空 session 的快照，与 Electron 侧 `payload || undefined` 同解。
 */
const ChatGetStreamSnapshotsRequestSchema: z.ZodType<Nullable<ChatStreamSnapshotRequest>> = z
  .object({ cursors: z.array(ChatStreamSnapshotCursorSchema).optional() })
  .nullable()
/** `chat:get-stream-snapshots` 响应：每会话一份有序快照。 */
const ChatGetStreamSnapshotsResponseSchema = z.array(ChatStreamSnapshotSchema)

/**
 * `chat:load-older-messages` 请求：向上翻页（0003 裁决 3 的分页读取通道）。
 *
 * **页游标是 `beforeIndex`——活跃 timeline 上的全局消息下标，不是不透明 token。**
 * 语义逐条：
 *  - 请求 `[?, beforeIndex)` 区间里最靠后的 `count` 条；
 *  - 服务端把区间起点**向后对齐到最近的一条用户消息**（不截断 assistant/tool 轮次中间），
 *    因此**实际返回的条数可以少于 `count`**；
 *  - 响应的 `loadedFromIndex` 是对齐后的真实起点，**它就是下一页的 `beforeIndex`**；
 *  - `hasMore` = `loadedFromIndex > 0`。
 *
 * 会话不存在 / timeline 为空时答空数组 + `hasMore: false`，不报错——「这个会话还没有更早的
 * 消息」是分页的正常终点，不是失败。
 */
const ChatLoadOlderMessagesRequestSchema: z.ZodType<ChatLoadOlderMessagesRequest> = z.object({
  sessionId: z.string().min(1),
  branchId: z.string().nullish(),
  beforeIndex: z.number().int().min(0),
  count: z.number().int().min(1),
})

/** 一条落盘消息信封；`blocks` 是产品自有的块结构（约定 2），停在「是数组」。 */
const ChatPersistedMessageEnvelopeSchema: z.ZodType<ChatPersistedMessageEnvelope> = z.looseObject({
  id: z.string(),
  role: z.string(),
  blocks: z.array(z.unknown()),
  timestamp: z.number(),
})

/** `chat:load-older-messages` 响应。 */
const ChatLoadOlderMessagesResponseSchema: z.ZodType<ChatLoadOlderMessagesResponse> = z.object({
  messages: z.array(ChatPersistedMessageEnvelopeSchema),
  loadedFromIndex: z.number().int().min(0),
  hasMore: z.boolean(),
})

/**
 * `chat:save-session-state` 请求：会话快照落盘。
 *
 * 分页读要有东西可读，就得先有人写；写路径的权威是 `ChatStateStore.saveSession`。
 * `session` 与 `blocks` 是**产品拥有的不透明结构**（renderer/壳 侧的会话模型），
 * 主进程只负责分片存取——所以两处都停在「是对象 / 是数组」这一层（约定 2）。
 */
const ChatSaveSessionStateRequestSchema = z.object({
  sessionId: z.string().min(1),
  snapshot: z
    .object({
      version: z.literal(1),
      session: z.looseObject({}),
      timelines: z.array(
        z.looseObject({
          key: z.string(),
          messages: z.array(ChatPersistedMessageEnvelopeSchema),
        })
      ),
      workerThreads: z.array(z.unknown()).optional(),
    })
    .optional(),
})
/** `chat:save-session-state` 响应：无返回值。 */
const ChatSaveSessionStateResponseSchema = z.null()

/* ------------------------------------------------------------------------- *
 * model provider 配置面（P2a-1；本地 API-key 形态）
 * ------------------------------------------------------------------------- */

/**
 * `config:set` 请求：`[分区键, 整份分区值]`。
 *
 * 与 Electron 侧的元组契约同形。**整份替换**是产品语义（不是 patch），所以壳必须先
 * `config:get` 再改再写。分区值停在「是一个对象」——理由与 `config:get` 响应同一条
 * （权威在 `src/main/config/Schema.ts` 与 `Normalizer.ts`，抄一遍就是第二份默认值）。
 *
 * 这条通道就是「本地 API-key 路径」的写入面：把 `system.providerRuntimeConfigs` 里目标
 * provider 的 `apiKey` / `baseURL` / `enabled` 写进去，本机就能跑。云账号那条路（`velar`
 * provider 的托管额度）不在本波次——它要 account 域，见 SidecarChatExecution 的头注。
 */
const ConfigSetRequestSchema = z.tuple([ConfigGetRequestSchema, z.looseObject({})])
/** `config:set` 响应：无返回值。 */
const ConfigSetResponseSchema = z.null()

/** `model:list-provider-models` 请求。 */
const ModelListProviderModelsRequestSchema: z.ZodType<ListProviderModelsRequest> = z.object({
  provider: ProviderIdSchema,
  apiKey: z.string(),
  baseURL: z.string(),
  defaultModel: z.string().optional(),
  purpose: z.union([z.literal('chat'), z.literal('embedding')]).optional(),
})

/** `model:list-provider-models` 响应：provider 可见模型目录。 */
const ModelListProviderModelsResponseSchema: z.ZodType<ProviderModelCatalog> = z.object({
  provider: ProviderIdSchema,
  source: z.union([z.literal('remote'), z.literal('preset')]),
  models: z.array(
    z.object({
      id: z.string(),
      label: z.string(),
      contextWindow: z.number().optional(),
      inputModalities: z
        .array(z.union([z.literal('text'), z.literal('image'), z.literal('audio')]))
        .optional(),
      available: z.boolean().optional(),
      minPlan: z.string().optional(),
    })
  ),
  fetchedAt: z.number(),
  error: z.string().nullish(),
})

/**
 * `model:validate-provider-runtime` 请求：拿一组本地凭据去真探一次 provider。
 *
 * 这是「我的本地 API key 到底行不行」唯一诚实的答案——目录能列出来不代表密钥能用。
 */
const ModelValidateProviderRuntimeRequestSchema: z.ZodType<ValidateProviderRuntimeRequest> =
  z.object({
    provider: ProviderIdSchema,
    apiKey: z.string(),
    baseURL: z.string(),
    defaultModel: z.string().optional(),
  })

/** `model:validate-provider-runtime` 响应：探测结论 + 失败时的具名原因。 */
const ModelValidateProviderRuntimeResponseSchema = z.object({
  ok: z.boolean(),
  message: z.string().nullable(),
})

/* ------------------------------------------------------------------------- *
 * project 只读域（P3a-1；0005 规格裁决 1 —— 树 / 有界读 / 搜索，写入面后置）
 * ------------------------------------------------------------------------- */

/**
 * 会话寻址的项目请求：会话 id + 项目根。
 *
 * **两格都必填，且 `sessionId` 不接受空串**——这是本域与 Electron 侧唯一的形态差，也是它
 * 唯一诚实的形态。Electron 侧 `withResolvedDesktopSession` 在 `sessionId` 缺席时回落到
 * `window:{发送窗口 id}`，那条回落的前提是「请求来自一个窗口」；sidecar 没有窗口，回落只能
 * 编出一个 `window:0` 之类的假会话，而会话正是授权判据本身（`hasKnownUserRoot`）。
 * 所以这里把它钉成必填：壳必须说清楚这次读是**谁**的。
 */
const WorkspaceProjectRequestFields = {
  sessionId: z.string().min(1),
  projectRoot: z.string().min(1),
}

/**
 * 一条目录条目。
 *
 * `size` / `modifiedAt` 可为 null 是产品语义而非缺省兜底：树的热路径不为每个普通子项
 * 逐个 stat（见 `DirectoryListing.toDirectoryEntry` 的注释），精确 metadata 在文件被真正
 * 打开时由 `project:read-file` 给出。
 */
const WorkspaceProjectDirectoryEntrySchema: z.ZodType<WorkspaceProjectDirectoryEntry> = z.object({
  name: z.string(),
  path: z.string(),
  type: z.union([z.literal('directory'), z.literal('file')]),
  size: z.number().nullable(),
  modifiedAt: z.number().nullable(),
  hasChildren: z.boolean(),
  gitIgnored: z.boolean().optional(),
})

/**
 * `project:list-directory` 请求：列一层目录。
 *
 * 有界轴全部可选，**边界值本身不在 wire 上**：`limit` 缺省 1000、上限 5000，归一化在
 * `DirectoryListing.normalizeLimit` 里。把这两个数字抄进 zod 会造出第二份边界——产品调宽
 * 上限那天，sidecar 会把一个合法请求拒掉，而红的地方在传输层，看上去像壳发错了。
 * 这里只钉「是个正数」，越界交回产品的归一化夹取（与 Electron 侧
 * `WorkspaceProjectListDirectoryRequestSchema` 逐格同形）。
 */
const ProjectListDirectoryRequestSchema: z.ZodType<WorkspaceProjectListDirectoryRequest> = z.object(
  {
    ...WorkspaceProjectRequestFields,
    path: z.string().optional(),
    includeHidden: z.boolean().optional(),
    limit: z.number().positive().optional(),
  }
)

/** `project:list-directory` 响应：`truncated` 即「被 limit 截过」。 */
const ProjectListDirectoryResponseSchema: z.ZodType<WorkspaceProjectListDirectoryResult> = z.object(
  {
    projectRoot: z.string(),
    path: z.string(),
    entries: z.array(WorkspaceProjectDirectoryEntrySchema),
    truncated: z.boolean(),
  }
)

/**
 * `project:read-file` 请求：有界读一个文本文件。
 *
 * `maxChars` 同上只钉正数；缺省 300k 字符、上限 1.5M 的夹取在
 * `ProjectFileReader.normalizeReadMaxChars`。
 */
const ProjectReadFileRequestSchema: z.ZodType<WorkspaceProjectReadFileRequest> = z.object({
  ...WorkspaceProjectRequestFields,
  path: z.string().min(1),
  maxChars: z.number().positive().optional(),
})

/**
 * `project:read-file` 响应。
 *
 * `size` / `totalLines` 描述的是**整个文件**，`content` 只是它的前 `maxChars` 个字符；
 * `truncated` 为真时两者对不上正是预期——壳据此显示「还有更多」而不是以为文件就这么长。
 */
const ProjectReadFileResponseSchema: z.ZodType<WorkspaceProjectReadFileResult> = z.object({
  projectRoot: z.string(),
  path: z.string(),
  content: z.string(),
  size: z.number(),
  modifiedAt: z.number(),
  totalLines: z.number(),
  truncated: z.boolean(),
})

/** `project:search-entries` 请求：按名字/路径找条目。 */
const ProjectSearchEntriesRequestSchema: z.ZodType<WorkspaceProjectSearchEntriesRequest> = z.object(
  {
    ...WorkspaceProjectRequestFields,
    query: z.string(),
    path: z.string().optional(),
    includeHidden: z.boolean().optional(),
    limit: z.number().positive().optional(),
    maxDepth: z.number().nonnegative().optional(),
  }
)

/**
 * `project:search-entries` 响应。
 *
 * `query` 回吐的是**归一化后**的串（trim + 折叠空白）；空查询答空结果集而不是报错——
 * 「还没输入」不是失败。
 */
const ProjectSearchEntriesResponseSchema: z.ZodType<WorkspaceProjectSearchEntriesResult> = z.object(
  {
    projectRoot: z.string(),
    query: z.string(),
    entries: z.array(WorkspaceProjectDirectoryEntrySchema),
    truncated: z.boolean(),
  }
)

/** `project:search-content` 请求：全文找匹配行。 */
const ProjectSearchContentRequestSchema: z.ZodType<WorkspaceProjectSearchContentRequest> = z.object(
  {
    ...WorkspaceProjectRequestFields,
    query: z.string(),
    path: z.string().optional(),
    includeHidden: z.boolean().optional(),
    limit: z.number().positive().optional(),
    maxDepth: z.number().nonnegative().optional(),
    maxResultsPerFile: z.number().positive().optional(),
  }
)

/** 一条内容匹配；`line` / `column` 都是 1 起。 */
const WorkspaceProjectContentSearchMatchSchema: z.ZodType<WorkspaceProjectContentSearchMatch> =
  z.object({
    path: z.string(),
    line: z.number(),
    column: z.number(),
    excerpt: z.string(),
  })

/** `project:search-content` 响应。 */
const ProjectSearchContentResponseSchema: z.ZodType<WorkspaceProjectSearchContentResult> = z.object(
  {
    projectRoot: z.string(),
    query: z.string(),
    matches: z.array(WorkspaceProjectContentSearchMatchSchema),
    truncated: z.boolean(),
  }
)

/* ------------------------------------------------------------------------- *
 * 会话 ↔ 项目根的绑定面（P3a-1；0005 §1「会话与工作区的关联」）
 * ------------------------------------------------------------------------- */

/** 一条已登记的项目根。`source` 的闭集当前只有 `'project'` 一支（`ProjectRootSource`）。 */
const ProjectRootEntrySchema: z.ZodType<ProjectRootEntry> = z.object({
  path: z.string(),
  active: z.boolean(),
  exists: z.boolean(),
  removable: z.boolean(),
  source: z.literal('project'),
})

/**
 * 一个桌面集成能力描述符。
 *
 * headless 宿主答的永远是空数组——「打开路径 / 在访达里显示 / 唤起外部应用」这三件事都要一台
 * 有图形会话的机器。形状仍然照钉：壳读的是同一个 `DesktopSpaceOverview`，空数组是**这台宿主
 * 没有集成**，不是「这一格不存在」。
 */
const DesktopIntegrationDescriptorSchema: z.ZodType<DesktopIntegrationDescriptor> = z.object({
  id: z.string(),
  label: z.string(),
  description: z.string(),
  capabilities: z.array(
    z.union([z.literal('open-path'), z.literal('reveal-path'), z.literal('open-application')])
  ),
})

/** 会话当前绑定的浏览器站点上下文；browser 域未点亮时恒 null。 */
const BrowserSiteContextSchema: z.ZodType<BrowserSiteContext> = z.object({
  url: z.string(),
  workspaceRoot: z.string(),
})

/**
 * `desktop:get-space-overview` / 三条 root 变更通道共用的响应：一个会话的空间快照。
 *
 * `activeProjectRoot` 与 `projectRoots` 里 `active: true` 那条**可以不一致**：只有当活动根
 * 确实是 project 类（不是隐藏系统工作区、不是浏览器站点工作区）时前者才非空。壳要开项目
 * 看的是前者。
 */
const DesktopSpaceOverviewSchema: z.ZodType<DesktopSpaceOverview> = z.object({
  providers: z.array(DesktopIntegrationDescriptorSchema),
  projectRoots: z.array(ProjectRootEntrySchema),
  activeProjectRoot: z.string().nullable(),
  browserSiteContext: BrowserSiteContextSchema.nullable(),
})

/** `desktop:get-space-overview` 请求：只寻址会话（sessionId 必填，理由同上）。 */
const DesktopGetSpaceOverviewRequestSchema: z.ZodType<DesktopSessionRequest> = z.object({
  sessionId: z.string().min(1),
})

/**
 * `project:add-root` / `project:remove-root` / `project:set-active-root` 的共用请求。
 *
 * `scope` 的闭集当前只有 `'project'`；`activate` 只对 add 有意义（缺省 true = 加完即激活，
 * 恢复持久化 roots 时才关掉，免得抢占当前活动工作区）。
 */
const DesktopProjectRootMutationRequestSchema: z.ZodType<DesktopProjectRootMutationRequest> =
  z.object({
    sessionId: z.string().min(1),
    path: z.string().min(1),
    scope: z.literal('project').optional(),
    activate: z.boolean().optional(),
  })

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
  [IpcChannel.Chat_Send]: {
    request: ChatSendRequestSchema,
    response: ChatSendResponseSchema,
  },
  [IpcChannel.Chat_Abort]: {
    request: ChatAbortRequestSchema,
    response: ChatAbortResponseSchema,
  },
  [IpcChannel.Chat_GetStreamSnapshots]: {
    request: ChatGetStreamSnapshotsRequestSchema,
    response: ChatGetStreamSnapshotsResponseSchema,
  },
  [IpcChannel.Chat_LoadOlderMessages]: {
    request: ChatLoadOlderMessagesRequestSchema,
    response: ChatLoadOlderMessagesResponseSchema,
  },
  [IpcChannel.Chat_SaveSessionState]: {
    request: ChatSaveSessionStateRequestSchema,
    response: ChatSaveSessionStateResponseSchema,
  },
  [IpcChannel.Config_Set]: {
    request: ConfigSetRequestSchema,
    response: ConfigSetResponseSchema,
  },
  [IpcChannel.Model_ListProviderModels]: {
    request: ModelListProviderModelsRequestSchema,
    response: ModelListProviderModelsResponseSchema,
  },
  [IpcChannel.Model_ValidateProviderRuntime]: {
    request: ModelValidateProviderRuntimeRequestSchema,
    response: ModelValidateProviderRuntimeResponseSchema,
  },
  [IpcChannel.Project_ListDirectory]: {
    request: ProjectListDirectoryRequestSchema,
    response: ProjectListDirectoryResponseSchema,
  },
  [IpcChannel.Project_ReadFile]: {
    request: ProjectReadFileRequestSchema,
    response: ProjectReadFileResponseSchema,
  },
  [IpcChannel.Project_SearchEntries]: {
    request: ProjectSearchEntriesRequestSchema,
    response: ProjectSearchEntriesResponseSchema,
  },
  [IpcChannel.Project_SearchContent]: {
    request: ProjectSearchContentRequestSchema,
    response: ProjectSearchContentResponseSchema,
  },
  [IpcChannel.Desktop_GetSpaceOverview]: {
    request: DesktopGetSpaceOverviewRequestSchema,
    response: DesktopSpaceOverviewSchema,
  },
  [IpcChannel.Project_AddRoot]: {
    request: DesktopProjectRootMutationRequestSchema,
    response: DesktopSpaceOverviewSchema,
  },
  [IpcChannel.Project_RemoveRoot]: {
    request: DesktopProjectRootMutationRequestSchema,
    response: DesktopSpaceOverviewSchema,
  },
  [IpcChannel.Project_SetActiveRoot]: {
    request: DesktopProjectRootMutationRequestSchema,
    response: DesktopSpaceOverviewSchema,
  },
} as const satisfies Readonly<Record<string, SidecarChannelSchema>>

/**
 * 已点亮的**主动推送**通道 → 载荷 zod。
 *
 * 与请求表分开是因为它们是两种东西：请求表的键是「壳可以调什么」，推送表的键是
 * 「服务端可以主动发什么」。混成一张表会让传输层没法回答「这条通道该用哪个方向校验」。
 *
 * 推送帧的信封是 `{event, channel, payload}`（0002 §3）；这里校验的是 `payload` 那一格。
 *
 * **一个通道名可以同时在两张表里，各说各的方向**：`chat:get-stream-snapshots` 在请求表里是
 * 「壳来要重放」，在推送表里是「服务端说你缺了东西、去要重放」（P2a-3 的 `stream-gap`）。
 * 两条形状互不相干，正因为两张表是按方向分的，这里才写得下来。
 */
const SidecarPushSchemas = {
  [IpcChannel.Chat_StreamDelta]: ChatStreamDeltaEnvelopeSchema,
  [IpcChannel.Chat_StreamEvent]: ChatStreamEventEnvelopeSchema,
  [IpcChannel.Chat_GetStreamSnapshots]: ChatStreamGapNoticeSchema,
} as const satisfies Readonly<Record<string, z.ZodType>>

/** 已点亮的 sidecar 请求通道名闭集。 */
type SidecarChannel = keyof typeof SidecarChannelSchemas

/** 已点亮的 sidecar 推送通道名闭集。 */
type SidecarPushChannel = keyof typeof SidecarPushSchemas

/** `config:get` 的请求键类型；与 `AppConfigMap` 的键在编译期对齐。 */
type SidecarConfigGetRequest = z.infer<typeof ConfigGetRequestSchema>

/** 判定一个任意字符串是不是本波次已点亮的请求通道。 */
function isSidecarChannel(value: string): value is SidecarChannel {
  return Object.hasOwn(SidecarChannelSchemas, value)
}

/** 判定一个任意字符串是不是本波次已点亮的推送通道。 */
function isSidecarPushChannel(value: string): value is SidecarPushChannel {
  return Object.hasOwn(SidecarPushSchemas, value)
}

export {
  AppGetVersionRequestSchema,
  AppGetVersionResponseSchema,
  ChatAbortRequestSchema,
  ChatAbortResponseSchema,
  ChatGetStreamSnapshotsRequestSchema,
  ChatGetStreamSnapshotsResponseSchema,
  ChatLoadAllSessionStatesRequestSchema,
  ChatLoadAllSessionStatesResponseSchema,
  ChatLoadFolderRegistryRequestSchema,
  ChatLoadFolderRegistryResponseSchema,
  ChatLoadOlderMessagesRequestSchema,
  ChatLoadOlderMessagesResponseSchema,
  ChatPersistedMessageEnvelopeSchema,
  ChatSaveSessionStateRequestSchema,
  ChatSaveSessionStateResponseSchema,
  ChatSendRequestSchema,
  ChatSendResponseSchema,
  ChatSessionStateDiskEntrySchema,
  ConfigGetRequestSchema,
  ConfigGetResponseSchema,
  ConfigSetRequestSchema,
  ConfigSetResponseSchema,
  DesktopGetSpaceOverviewRequestSchema,
  DesktopProjectRootMutationRequestSchema,
  DesktopSpaceOverviewSchema,
  isSidecarChannel,
  isSidecarPushChannel,
  ModelListProviderModelsRequestSchema,
  ModelListProviderModelsResponseSchema,
  ModelValidateProviderRuntimeRequestSchema,
  ModelValidateProviderRuntimeResponseSchema,
  ProjectListDirectoryRequestSchema,
  ProjectListDirectoryResponseSchema,
  ProjectReadFileRequestSchema,
  ProjectReadFileResponseSchema,
  ProjectSearchContentRequestSchema,
  ProjectSearchContentResponseSchema,
  ProjectSearchEntriesRequestSchema,
  ProjectSearchEntriesResponseSchema,
  ProviderIdSchema,
  SerializedMessageSchema,
  SidecarChannelSchemas,
  SidecarPushSchemas,
  WorkspaceProjectDirectoryEntrySchema,
}
// 推送载荷的 TS 形态随推送表一起转出：传输层只认这一个模块当 wire 权威的入口，
// 让它为了一个类型再去认第二个模块，等于把「权威住在哪」变成两个答案。
export type { ChatStreamGapNotice } from './chatStreamEventSchemas'
export type { SidecarChannel, SidecarChannelSchema, SidecarConfigGetRequest, SidecarPushChannel }
