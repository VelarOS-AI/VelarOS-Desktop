import { IpcChannel, ConfigKey, type IpcRequestChannel } from '@velaros/ipc'
import type { IpcRequestArgsSchema } from '../../adapters/ipc/types'
import {
  LooseRecordSchema,
  EmptyArgsSchema,
  single,
  tuple,
} from '../../adapters/ipc/schemaPrimitives'

import { BrowserAutomationModes, BrowserSearchEngineIds } from '@velaros-ai/velaros/browser/contracts'
import { z } from 'zod'

const PersistedProviderScriptManifestSchema = z.object({
  id: z.string().trim(),
  label: z.string().trim(),
  description: z.string().default(''),
  defaultBaseURL: z.string().default(''),
  defaultApiKey: z.string().default(''),
  apiKeyOptional: z.boolean().default(false),
  baseURLConfigurable: z.boolean().default(false),
  enabledByDefault: z.boolean().default(true),
  defaultModel: z.string().default(''),
  models: z.array(
    z.object({
      id: z.string().trim(),
      label: z.string().trim(),
      contextWindow: z.number().int().positive().optional(),
      available: z.boolean().optional(),
      minPlan: z.string().trim().optional(),
    })
  ),
  embeddingModel: z.string().trim().optional(),
  embeddingModelLocked: z.boolean().optional(),
  inlineCompletionModel: z.string().trim().optional(),
})

const PersistedProviderRuntimeConfigSchema = z.object({
  provider: z.string().trim(),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  defaultModel: z.string().default(''),
  providerScript: PersistedProviderScriptManifestSchema.nullable().optional(),
})

/** OpenRouter 路由配置。 */
const PersistedOpenRouterRoutingConfigSchema = z.object({
  useFreeModelsForDebug: z.boolean().default(false),
})

/** 知识库向量模型配置。 */
const PersistedMemoryEmbeddingConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

/** 后台辅助任务模型配置。 */
const PersistedAuxiliaryModelConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
  enabled: z.boolean().optional(),
})

/** 高级运行时控制。 */
const PersistedAdvancedRuntimeConfigSchema = z
  .object({
    runProfileOverride: z
      .enum(['auto', 'compact', 'balanced', 'expanded'])
      .optional()
      .catch(undefined),
    maxConcurrentSubAgents: z.number().int().min(1).max(16).optional(),
    productAnalyticsEnabled: z.boolean().optional(),
    productAnalyticsNoticeRequired: z.boolean().optional(),
    productAnalyticsNoticeResolved: z.boolean().optional(),
    productAnalyticsConsentDecision: z.enum(['unresolved', 'allowed', 'declined']).optional(),
    productAnalyticsConsentReceiptRecorded: z.boolean().optional(),
    workspaceSandboxEnabled: z.boolean().optional(),
    systemNotificationsEnabled: z.boolean().optional(),
    systemNotificationsPermissionStatus: z.enum(['granted', 'denied', 'unknown']).optional(),
    permissionConfirmationMode: z.enum(['standard-open', 'never-ask', 'ask-every-time']).optional(),
  })
  .partial()

/** 记忆树无界面第一版运行配置。 */
const PersistedMemoryConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    backgroundGrowthEnabled: z.boolean().optional(),
    allowBatteryGrowth: z.boolean().optional(),
    automaticDeepRecallEnabled: z.boolean().optional(),
    capture: z
      .object({
        chat: z.boolean().optional(),
        workspace: z.boolean().optional(),
        computerUse: z.boolean().optional(),
        execution: z.boolean().optional(),
      })
      .partial()
      .optional(),
    // 后端 id 是开放集合（mod 装什么就有什么），因此不做 enum 收敛：认不出的 id 在解析期
    // 自然落空（= 那个后端没装），比在持久层把用户的选择抹掉好。
    storeBackends: z.array(z.string()).optional(),
    derivedIndexBackends: z.array(z.string()).optional(),
  })
  .partial()

/**
 * 浏览器默认行为配置。
 *
 * 两个闭集从 `@velaros-ai/velaros/browser/contracts` 取——加一个搜索引擎只改浏览器包一处，
 * 持久层不再各写一份字面量（类型对齐了但校验没对齐，等于没对齐）。
 */
const PersistedBrowserConfigSchema = z
  .object({
    searchEngine: z.enum(BrowserSearchEngineIds).optional(),
    automationMode: z.enum(BrowserAutomationModes).optional(),
  })
  .partial()

const PersistedProjectDiscoveryConfigSchema = z
  .object({
    scanRoots: z.array(z.string().trim()).optional(),
    maxDepth: z.number().int().min(0).max(12).optional(),
    excludeNames: z.array(z.string().trim()).optional(),
  })
  .partial()

const PersistedProjectGitConfigSchema = z
  .object({
    githubToken: z.string().optional(),
    privateKeyPath: z.string().optional(),
  })
  .partial()

const PersistedProjectConfigSchema = z
  .object({
    discovery: PersistedProjectDiscoveryConfigSchema.optional(),
    git: PersistedProjectGitConfigSchema.optional(),
  })
  .partial()

/**
 * 外部 MCP 工具服务器声明（stdio 接入；改文件即生效，客户端设置 UI 不暴露）。
 *
 * 宽容形状：name/command 缺失时保留空串由 Normalizer 丢弃该条，避免一个坏条目打碎整份配置。
 */
const PersistedMcpServerConfigSchema = z.object({
  name: z.string().trim().default(''),
  command: z.string().trim().default(''),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  cwd: z.string().trim().nullable().default(null),
  enabled: z.boolean().default(true),
  autoApprove: z.union([z.boolean(), z.array(z.string().trim())]).default(false),
})

/** 应用资源插件（插件市场）配置：仅记录用户手动停用的插件。 */
const PersistedAppResourcePluginConfigSchema = z
  .object({
    disabled: z.array(z.string().trim()).optional(),
  })
  .partial()

/** 聊天配置持久化 schema。 */
const PersistedChatConfigSchema = z.object({
  provider: z.string().trim().optional(),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  model: z.string().default(''),
})

/** 系统配置持久化 schema；未知字段由归一化器过滤。 */
const PersistedSystemConfigSchema = z.looseObject({
  thinkingDepth: z.enum(['fast', 'balanced', 'deep']).optional(),
  // WS2 阶段 C 会话账本读路径开关；宽容：非法值（含已删的旧档 authoritative）落 undefined 由
  // Normalizer 回落 verify，不卡配置加载。
  providerRuntimeConfigs: z.array(PersistedProviderRuntimeConfigSchema).optional(),
  openRouter: PersistedOpenRouterRoutingConfigSchema.optional(),
  memoryEmbedding: PersistedMemoryEmbeddingConfigSchema.optional(),
  auxiliaryModels: z.record(z.string(), PersistedAuxiliaryModelConfigSchema).optional(),
  appResourcePlugins: PersistedAppResourcePluginConfigSchema.optional(),
  memory: PersistedMemoryConfigSchema.optional(),
  advancedRuntime: PersistedAdvancedRuntimeConfigSchema.optional(),
  // 一个坏条目不打碎整份配置：数组整体解析失败时回落到未提供（由 Normalizer 落空）。
  mcpServers: z.array(PersistedMcpServerConfigSchema).optional().catch(undefined),
})

/**
 * mod 设置值分片：`mods.<modId>.<key>`（蓝图 §3.5 修订第 4 条）。
 *
 * 值刻意留 `z.unknown()`——**不在持久层做类型收敛**：
 *  - 停用 / 卸载后按 §3.7 走 orphaned-but-preserved，字段声明消失了值也**不得被写回抹掉**；
 *  - 字段类型改版（toggle→select）时旧值同样要保住，等用户或迁移器处置。
 * 类型归一只发生在渲染取值那一刻（renderer 的 `resolveModSettingValue` 宽容解析）。
 * 每个 mod 一格 record：一个 mod 的分片坏掉不牵连别的 mod。
 */
const PersistedModSettingsShardSchema = z
  .record(z.string(), z.unknown())
  .optional()
  .catch(undefined)

/** 完整 settings 文件 schema。 */
export const PersistedConfigStoreSchema = z.looseObject({
  chat: PersistedChatConfigSchema.optional(),
  system: PersistedSystemConfigSchema.optional(),
  project: PersistedProjectConfigSchema.optional(),
  browser: PersistedBrowserConfigSchema.optional(),
  // 分片容器：per-mod 命名空间，避免单体 schema 成为跨 mod 共改热点。
  mods: z.record(z.string(), PersistedModSettingsShardSchema).optional().catch(undefined),
})

export const ModSettingValueSchema = z.union([z.boolean(), z.string(), z.number().finite()])

export const ModSettingsPatchRequestSchema = z.object({
  modId: z.string().trim().min(1),
  values: z.record(z.string().min(1), ModSettingValueSchema),
})

export const ConfigKeySchema = z.enum([
  ConfigKey.CHAT,
  ConfigKey.SYSTEM,
  ConfigKey.PROJECT,
  ConfigKey.BROWSER,
])

export const ConfigIpcRequestArgSchemas = {
  [IpcChannel.Config_Set]: tuple([ConfigKeySchema, LooseRecordSchema]),
  [IpcChannel.Config_GetModSettings]: EmptyArgsSchema,
  [IpcChannel.Config_PatchModSettings]: single(ModSettingsPatchRequestSchema),
} satisfies Partial<Record<IpcRequestChannel, IpcRequestArgsSchema>>
