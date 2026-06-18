export const StoragePaths = {
  DEV_ROOT_DIR: '.data',
  DEV_WORKBENCH_WORKTREE_DIR: 'dev-workbench-worktrees',
  APP_ROOT_DIR: 'storage',
  ELECTRON_USER_DATA_DIR: 'electron',
  LOGS_DIR: 'logs',
  CONFIG_DIR: 'config',
  DATABASE_DIR: 'db',
  DATABASE_FILE: 'vela.sqlite',
  EXECUTION_DIR: 'executions',
  EXECUTION_RECORDS_FILE: 'execution-records.json',
  FILE_CHANGE_SNAPSHOT_FILE: 'file-change-snapshots.json',
  VECTOR_DIR: 'vector',
  LANCE_DATABASE_DIR: 'lancedb',
  SESSION_WORKSPACE_DIR: 'sessions',
  /** 任务级 sandbox worktree 的 app 受管容器目录。 */
  SANDBOX_WORKTREE_DIR: 'sandbox-worktrees',
  /** 定时任务单次运行 transcript 的单文件存储目录（每个 runId 一个 JSON）。 */
  SCHEDULED_TASK_RUNS_DIR: 'scheduled-task-runs',
} as const

/**
 * 记忆作用域（企业级分层）：由时间/任务/项目/用户边界界定，不包含「知识库文档」语义。
 * 可沉淀的事实应进入工作区 Knowledge 域；记忆层只保留 agent/用户上下文与运行记录。
 */
export const MemoryKinds = {
  SESSION: 'session',
  USER: 'user',
  PROJECT: 'project',
  TASK: 'task',
  /** 用户对「你该怎么工作」的纠正/确认（含 Why / How to apply），驱动 agent 自我改进。 */
  FEEDBACK: 'feedback',
  /** 指向外部资源的指针（dashboard / ticket / URL 等），本身不是事实而是入口。 */
  REFERENCE: 'reference',
} as const

const MEMORY_KIND_VALUE_SET = new Set<string>(Object.values(MemoryKinds))

/** 校验 IPC / 工具写入的 kind，拒绝历史或幻觉中的非法取值。 */
export function isMemoryKind(value: unknown): value is (typeof MemoryKinds)[keyof typeof MemoryKinds] {
  return isString(value) && MEMORY_KIND_VALUE_SET.has(value)
}

/**
 * 记忆 → 工作区知识库「沉淀」状态（metadata.memoryPromotion）。
 * 与 MemoryKinds 正交：kind 描述作用域；promotion 描述与 Knowledge 域文档的关联与生命周期。
 */
export const MemoryPromotionStates = {
  NONE: 'none',
  /** 已标记待沉淀，尚未绑定 KnowledgeRecord.id */
  CANDIDATE: 'candidate',
  /** 已绑定一条或多条知识库文档 */
  LINKED: 'linked',
  /** 权威内容已在文档/知识库侧，本条仅追溯 */
  SUPERSEDED: 'superseded',
} as const

const MEMORY_PROMOTION_STATE_SET = new Set<string>(Object.values(MemoryPromotionStates))

export type MemoryPromotionState =
  (typeof MemoryPromotionStates)[keyof typeof MemoryPromotionStates]

export function isMemoryPromotionState(value: unknown): value is MemoryPromotionState {
  return isString(value) && MEMORY_PROMOTION_STATE_SET.has(value)
}

/** metadata.memoryPromotion 当前写入版本；升级解析逻辑时递增。 */
export const MEMORY_PROMOTION_META_SCHEMA_VERSION = 1 as const

export type MemoryPromotionMetaSchemaVersion = typeof MEMORY_PROMOTION_META_SCHEMA_VERSION

export const MemoryIndexStatuses = {
  PENDING: 'pending',
  READY: 'ready',
  PARTIAL: 'partial',
  FAILED: 'failed',
} as const

export const MemoryMatchTypes = {
  VECTOR: 'vector',
  TEXT: 'text',
  HYBRID: 'hybrid',
  RECENT: 'recent',
} as const

export const MemoryConfig = {
  DEFAULT_LIST_LIMIT: 20,
  DEFAULT_SEARCH_LIMIT: 8,
  MAX_LIST_LIMIT: 100,
  MAX_SEARCH_LIMIT: 50,
  CHUNK_SIZE: 1200,
  CHUNK_OVERLAP: 160,
  MIN_CHUNK_LENGTH: 40,
  MIN_BOUNDARY_OFFSET: 300,
  TEXT_CANDIDATE_MULTIPLIER: 4,
  VECTOR_CANDIDATE_MULTIPLIER: 4,
  VECTOR_INDEX_MIN_ROWS: 64,
  VECTOR_INDEX_WAIT_TIMEOUT_SECONDS: 120,
  VECTOR_INDEX_PROBE_COUNT: 20,
  VECTOR_FILTER_MEMORY_ID_LIMIT: 2048,
  VECTOR_OPTIMIZE_WRITE_INTERVAL: 20,
  VECTOR_OPTIMIZE_RETENTION_HOURS: 24,
  TEXT_BM25_COLUMN_WEIGHTS: [0, 10, 6, 1.5, 4] as const,
  TEXT_SCORE_BM25_WEIGHT: 0.85,
  TEXT_SCORE_POSITION_WEIGHT: 0.15,
  TEXT_SNIPPET_LENGTH: 180,
  TEXT_SNIPPET_CONTEXT_CHARS: 72,
  FRESHNESS_ACCESS_HALF_LIFE_DAYS: 7,
  FRESHNESS_UPDATE_HALF_LIFE_DAYS: 30,
  FRESHNESS_ACCESS_WEIGHT: 0.65,
  FRESHNESS_UPDATE_WEIGHT: 0.35,
  FRESHNESS_MIN_SCORE_MULTIPLIER: 0.72,
  SESSION_AUTO_ARCHIVE_DAYS: 45,
  SESSION_AUTO_ARCHIVE_BATCH_LIMIT: 64,
  VECTOR_WEIGHT: 0.82,
  TEXT_WEIGHT: 0.18,
  DEFAULT_EMBEDDING_MODEL: 'text-embedding-3-small',
  SQLITE_BUSY_TIMEOUT_MS: 5000,
} as const
