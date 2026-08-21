import {
  BrowserAutomationModes,
  BrowserSearchEngineIds,
} from '@velaros-ai/browser/core/contracts'
import { z } from 'zod'

import { SystemDefaultEditorDefinitions } from '@shared/constants/defaultEditor'

/** 持久化 role profile 的宽松 schema。 */
export const PersistedRoleProfileSchema = z.object({
  id: z.string().trim(),
  label: z.string().trim(),
  description: z.string().trim().default(''),
  skillMarkdown: z.string().trim().default(''),
  toolNames: z.array(z.string().trim()).default([]),
  workspacePolicy: z.enum(['ignore', 'prefer', 'require']).default('ignore'),
  allowedNextRoles: z.array(z.string().trim()).optional(),
})

/** 持久化 provider runtime 配置。 */
export const PersistedProviderAdapterConfigSchema = z.object({
  kind: z.literal('js').default('js'),
  providerId: z.string().trim().default(''),
  filename: z.string().default(''),
  source: z.string().default(''),
})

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

export const PersistedProviderRuntimeConfigSchema = z.object({
  provider: z.string().trim(),
  enabled: z.boolean().default(true),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  defaultModel: z.string().default(''),
  providerScript: PersistedProviderScriptManifestSchema.nullable().optional(),
  adapter: PersistedProviderAdapterConfigSchema.nullable().optional(),
})

/** OpenRouter 路由配置。 */
export const PersistedOpenRouterRoutingConfigSchema = z.object({
  useFreeModelsForDebug: z.boolean().default(false),
})

/** 知识库向量模型配置。 */
export const PersistedKnowledgeEmbeddingConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

/** 上下文语义压缩摘要模型配置。 */
export const PersistedContextSummarizerConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
})

/** 后台辅助任务模型配置。 */
export const PersistedAuxiliaryModelConfigSchema = z.object({
  provider: z.string().trim().optional(),
  model: z.string().default(''),
  enabled: z.boolean().optional(),
})

/** 高级运行时控制。 */
export const PersistedAdvancedRuntimeConfigSchema = z
  .object({
    // 退役档（如旧的 'tiny'）落到 undefined，等价回退 auto，不让历史配置卡住加载。
    runProfileOverride: z
      .enum(['auto', 'compact', 'balanced', 'expanded'])
      .optional()
      .catch(undefined),
    /** 旧配置迁移入口；当前权威字段是 system.memory.enabled。 */
    autoMemoryEnabled: z.boolean().optional(),
    maxConcurrentSubAgents: z.number().int().min(1).max(16).optional(),
    agentEnginesEnabled: z.boolean().optional(),
    workspaceSandboxEnabled: z.boolean().optional(),
    systemNotificationsEnabled: z.boolean().optional(),
    systemNotificationsPermissionStatus: z.enum(['granted', 'denied', 'unknown']).optional(),
    permissionConfirmationMode: z.enum(['standard-open', 'never-ask', 'ask-every-time']).optional(),
    /** 旧版 boolean，仅用于 ConfigNormalizer 迁移历史持久化配置。 */
    cautiousPermissionMode: z.boolean().optional(),
  })
  .partial()

/** 已退役的 Remote Host 配置，只为历史迁移 004 保留读取形状，不进入当前运行时配置。 */
const PersistedRemoteHostConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    label: z.string().optional(),
    url: z.string().optional(),
    pairingCode: z.string().optional(),
  })
  .partial()

/**
 * 上下文治理 v2 配置面（薄透传）。
 *
 * 全字段可选、无默认值、无区间校验——**钳制归治理器**（`resolveContextGovernanceConfig` 会把
 * 越界值夹进合法区间而不是拒绝）。持久层再校验一遍等于两处阈值，且会把用户手滑的配置直接抹掉，
 * 而不是钳到能用。`distill` 留 string 不收 enum 同理：认不出的档位在解析期回落默认档，
 * 用户写的值原样留在盘上（换版本回来还认）。
 */
export const PersistedContextGovernanceConfigSchema = z
  .object({
    cap: z.number().optional(),
    tailProtectTurns: z.number().optional(),
    tailProtectMaxRecords: z.number().optional(),
    epochTriggerPercent: z.number().optional(),
    epochTargetPercent: z.number().optional(),
    minEpochSavingPercent: z.number().optional(),
    admission: z
      .object({
        inlineMaxChars: z.number().optional(),
        userInlineMaxChars: z.number().optional(),
        excerptMaxChars: z.number().optional(),
      })
      .partial()
      .optional(),
    instruments: z
      .object({
        skeleton: z.boolean().optional(),
        distill: z.string().optional(),
      })
      .partial()
      .optional(),
    eviction: z
      .object({
        lowAnchorDensityPerKiloChar: z.number().optional(),
        staleRefetchableTurnDistance: z.number().optional(),
      })
      .partial()
      .optional(),
    handoff: z
      .object({
        lowSavingStreak: z.number().optional(),
        occupancyPercent: z.number().optional(),
      })
      .partial()
      .optional(),
    // 嵌套 object 是 strip 语义：这里没列的键会在读写两侧被静默丢掉。所以治理配置每加一层
    // 旋钮都必须同步补进来——少一层不是"暂不支持"，是"用户写了但永远不生效"。
    distillation: z
      .object({
        maxSegmentsPerEpoch: z.number().optional(),
        maxInputChars: z.number().optional(),
        targetChars: z.number().optional(),
        timeoutMs: z.number().optional(),
        maxRequiredAnchors: z.number().optional(),
        minSegmentChars: z.number().optional(),
        adaptive: z
          .object({
            minShortfallPercent: z.number().optional(),
            minNarrativeChars: z.number().optional(),
            maxAnchorDensityPerKiloChar: z.number().optional(),
            minSavingToCostRatio: z.number().optional(),
            amortizationRequests: z.number().optional(),
          })
          .partial()
          .optional(),
      })
      .partial()
      .optional(),
    dashboard: z.boolean().optional(),
  })
  .partial()

/** 记忆树无界面第一版运行配置。 */
export const PersistedMemoryConfigSchema = z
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

export const PersistedProactiveCompanionConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    voiceEnabled: z.boolean().optional(),
    observeMemory: z.boolean().optional(),
    quietHoursEnabled: z.boolean().optional(),
    quietHoursStart: z.number().int().min(0).max(23).optional(),
    quietHoursEnd: z.number().int().min(0).max(23).optional(),
    dailyInterruptionLimit: z.number().int().min(0).max(24).optional(),
    globalCooldownMinutes: z.number().int().min(1).max(1440).optional(),
    topicCooldownMinutes: z.number().int().min(1).max(10080).optional(),
    upcomingTaskLeadMinutes: z.number().int().min(1).max(1440).optional(),
  })
  .partial()

/**
 * 浏览器默认行为配置。
 *
 * 两个闭集从 `@velaros-ai/browser/core/contracts` 取——加一个搜索引擎只改浏览器包一处，
 * 持久层不再各写一份字面量（类型对齐了但校验没对齐，等于没对齐）。
 */
export const PersistedBrowserConfigSchema = z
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
    sshKeyPath: z.string().optional(),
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
export const PersistedMcpServerConfigSchema = z.object({
  name: z.string().trim().default(''),
  command: z.string().trim().default(''),
  args: z.array(z.string()).default([]),
  env: z.record(z.string(), z.string()).default({}),
  cwd: z.string().trim().nullable().default(null),
  enabled: z.boolean().default(true),
  autoApprove: z.union([z.boolean(), z.array(z.string().trim())]).default(false),
})

/** 应用资源插件（插件市场）配置：仅记录用户手动停用的插件。 */
export const PersistedAppResourcePluginConfigSchema = z
  .object({
    disabled: z.array(z.string().trim()).optional(),
  })
  .partial()

/** 哈基米实时语音的非敏感配置；API Key 单独进入系统安全存储。 */
const PersistedRealtimeAudioProviderConfigSchema = z
  .object({
    baseURL: z.string().optional(),
    model: z.string().optional(),
    voice: z.string().optional(),
    reasoningEffort: z.enum(['low', 'medium', 'high']).optional(),
  })
  .partial()

export const PersistedRealtimeAudioConfigSchema = z
  .object({
    enabled: z.boolean().optional(),
    provider: z.enum(['velar', 'openai', 'google']).optional(),
    providers: z
      .object({
        openai: PersistedRealtimeAudioProviderConfigSchema.optional(),
        google: PersistedRealtimeAudioProviderConfigSchema.optional(),
      })
      .partial()
      .optional(),
  })
  .partial()

/** 提示词段启用状态覆盖。 */
export const PersistedPromptSegmentOverrideSchema = z.object({
  id: z.string().trim(),
  enabled: z.boolean().default(true),
  reason: z.string().trim().nullable().optional(),
  updatedAt: z.number().int().nonnegative().optional(),
})

/** 聊天配置持久化 schema。 */
export const PersistedChatConfigSchema = z.object({
  provider: z.string().trim().optional(),
  apiKey: z.string().default(''),
  baseURL: z.string().default(''),
  model: z.string().default(''),
  systemPromptAppend: z.string().default(''),
})

/**
 * 系统配置持久化 schema。
 *
 * looseObject 允许旧版本/未来版本字段留在文件里，真正使用时由 ConfigNormalizer 过滤。
 */
export const PersistedSystemConfigSchema = z.looseObject({
  thinkingDepth: z.enum(['fast', 'balanced', 'deep']).optional(),
  /**
   * 旧版思考翻译开关；**只读入口**，当前权威是 `auxiliaryModels.thinkingTranslation.enabled`。
   * 保留声明是为了 Normalizer 能在新位置缺席时把它搬过去（搬完不回写、不删盘上那份）。
   */
  autoTranslateThinking: z.boolean().optional(),
  // WS2 阶段 C 会话账本读路径开关；宽容：非法值（含已删的旧档 authoritative）落 undefined 由
  // Normalizer 回落 verify，不卡配置加载。
  sessionLedgerRead: z.enum(['off', 'verify']).optional().catch(undefined),
  defaultEditor: z
    .enum(
      SystemDefaultEditorDefinitions.map((definition) => definition.id) as [string, ...string[]]
    )
    .optional(),
  disabledToolNames: z.array(z.string()).optional(),
  // 迁移 003 的只读入口；当前配置写入 project 顶层域。
  projectDiscovery: PersistedProjectDiscoveryConfigSchema.optional(),
  git: PersistedProjectGitConfigSchema.optional(),
  prompt: z
    .object({
      segmentOverrides: z.array(PersistedPromptSegmentOverrideSchema).optional(),
    })
    .partial()
    .optional(),
  providerRuntimeConfigs: z.array(PersistedProviderRuntimeConfigSchema).optional(),
  openRouter: PersistedOpenRouterRoutingConfigSchema.optional(),
  knowledgeEmbedding: PersistedKnowledgeEmbeddingConfigSchema.optional(),
  contextSummarizer: PersistedContextSummarizerConfigSchema.optional(),
  auxiliaryModels: z.record(z.string(), PersistedAuxiliaryModelConfigSchema).optional(),
  browser: PersistedBrowserConfigSchema.optional(),
  appResourcePlugins: PersistedAppResourcePluginConfigSchema.optional(),
  realtimeAudio: PersistedRealtimeAudioConfigSchema.optional(),
  // 仅兼容读取旧客户端写入的字段；当前安装包通道由构建产物固定，不再进入 SystemConfig。
  softwareUpdates: z
    .object({
      channel: z.enum(['stable', 'beta', 'canary']).optional(),
    })
    .partial()
    .optional(),
  memory: PersistedMemoryConfigSchema.optional(),
  proactiveCompanion: PersistedProactiveCompanionConfigSchema.optional(),
  advancedRuntime: PersistedAdvancedRuntimeConfigSchema.optional(),
  remoteHost: PersistedRemoteHostConfigSchema.optional(),
  contextGovernance: PersistedContextGovernanceConfigSchema.optional(),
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
export const PersistedModSettingsShardSchema = z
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
  /**
   * 已应用到的配置迁移版本号（沿用 storage/migrations 的编号惯例：001 起连续）。
   *
   * 与 sqlite 的 `schema_migrations` 同语义、不同介质：settings.json 只需一个单调游标就能
   * 回答「这条一次性迁移跑过没有」——没有它，删除 / 搬迁类迁移会在每次启动复活旧数据。
   */
  configSchemaVersion: z.number().int().min(0).optional().catch(undefined),
})

export type PersistedConfigStoreInput = z.infer<typeof PersistedConfigStoreSchema>
