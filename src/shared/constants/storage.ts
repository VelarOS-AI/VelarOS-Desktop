/** Desktop 持有存储布局，Kernel 不解释产品持久化路径。 */
export const StoragePaths = {
  DEV_ROOT_DIR: '.data',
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
  CHAT_DIR: 'chat',
  CHAT_SESSIONS_DIR: 'sessions',
  CHAT_FOLDERS_FILE: 'folders.json',
  CHAT_LEDGER_DIR: 'ledger',
  CHAT_SESSION_ARCHIVE_DIR: 'archive',
  CHAT_SESSION_SCRATCH_DIR: 'workspace',
  /**
   * 会话下的浏览器工作区根（**历史位置**，现只读）。
   *
   * 站点资产 2026-08-05 起按 origin 落 {@link BROWSER_SITES_DIR}；这一格保留是为了让老会话
   * 攒下的 recipe / 快照 / 用户脚本仍读得出来（写只写新位置，不做一次性搬迁脚本）。
   */
  CHAT_SESSION_BROWSER_DIR: 'browser',
  /**
   * 站点浏览器工作区（**按站点分格，跨会话共享**）。
   *
   * 修的是「同一个『站点』被切成三条互不对齐的隔离轴」：登录态早已全局单 partition、
   * 站点记忆早已按 origin 分格，只有 recipe / 用户脚本 / 页面快照还按 sessionId 分家。
   * 于是用户昨天给 example.com 攒了半小时的 recipe，今天新开一个 example.com 会话——
   * 登录还在、记忆还在、recipe 全空，他会合理推断「这站的资产丢了」；反过来做安全推理时
   * 又会以为「每个浏览器会话是独立沙箱」，而 cookie 其实是全局共享的。
   * 空间 manifest 声明的 `identityStrategy: 'origin'` 现在在存储上是真的。
   */
  BROWSER_SITES_DIR: 'browser-sites',
  /**
   * 外部 agent 引擎分区（engine 空间会话）：turn WAL + 挂起审批。
   *
   * 与 archive/ 平行、在 workspace/ 执行根之外 —— 引擎在项目根上跑，Velar 的分区只存
   * 「这一轮跑到哪了」，绝不搬引擎自家账本（`~/.claude/projects` / `~/.codex/sessions`）。
   */
  CHAT_SESSION_ENGINE_DIR: 'engine',
  SANDBOX_WORKTREE_DIR: 'sandbox-worktrees',
  SCHEDULED_TASK_RUNS_DIR: 'scheduled-task-runs',
  SCHEDULED_TASK_LEDGERS_DIR: 'scheduled-task-ledgers',
  PLUGIN_RESOURCES_DIR: 'plugin-resources',
  LANGUAGE_GRAMMARS_DIR: 'language-grammars',
  SKILLS_DIR: 'skills',
  AGENTS_DIR: 'agents',
  MODS_DIR: 'mods',
  /** Mod 自有用户数据；与可删除/替换的安装产物目录物理分离。 */
  MOD_DATA_DIR: 'mod-data',
  /** Kernel module 的宿主管理状态；每个 module 一库，绝不并入全局记忆或业务表。 */
  KERNEL_MODULE_STATE_DIR: 'kernel-state',
  MOD_REGISTRY_FILE: 'mod-registry.json',
  /** mod 安装暂存目录（点前缀：安装器的 legacy 平铺扫描跳过 dot-prefixed 目录）。 */
  MOD_STAGING_DIR: '.staging',
  /**
   * 记忆权威层（`memory-files`）的全局面根目录。
   *
   * 里面是 `MEMORY.md` 索引 + `entries/*.md` 正文——**人可读、可手改、可 diff**，这正是
   * 权威层选文件的理由（§九 9.1）。与 {@link MEMORY_DERIVED_INDEX_DIR} 分开摆：那一格删了
   * 只是丢加速器，这一格是用户资产。
   */
  MEMORY_DIR: 'memory',
  /** 站点面记忆的容器（每个 origin 一个子目录）；住在全局面根下，便于用户一处翻阅。 */
  MEMORY_SITE_SCOPES_DIR: 'sites',
  /** 记忆派生索引根目录：派生物独占一格，卸载 = 整目录可删，权威内容一个字节不碰。 */
  MEMORY_DERIVED_INDEX_DIR: 'memory-derived-index',
  /** 驻留迁移事件日志（上下文治理 v2）：每会话一个 JSONL，可观测 + 离线重放的输入。 */
  CONTEXT_MIGRATIONS_DIR: 'context-migrations',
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
  SQLITE_BUSY_TIMEOUT_MS: 5000,
} as const
