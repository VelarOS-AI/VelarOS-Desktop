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
    /** chat 存储根（folders.json 注册表 + sessions/ 成员目录）。 */
    CHAT_DIR: 'chat',
    /** 成员会话容器目录名（storage/chat/sessions/<memberId>）。 */
    CHAT_SESSIONS_DIR: 'sessions',
    /** folder 注册表文件（虚拟文件夹的唯一落盘形态）。 */
    CHAT_FOLDERS_FILE: 'folders.json',
    /** chat 根格式引导头；客户端只读这个稳定头，不解析旧聊天协议。 */
    CHAT_FORMAT_FILE: 'storage-format.json',
    /** 成员目录下 app 私有存档区（manifest/消息/载荷/索引），永远在模型执行根之外。 */
    CHAT_SESSION_ARCHIVE_DIR: 'archive',
    /** 成员目录下 system 空间执行根（模型可见 scratch）。 */
    CHAT_SESSION_SCRATCH_DIR: 'workspace',
    /** 成员目录下浏览器站点工作区根（browser/<siteKey>）。 */
    CHAT_SESSION_BROWSER_DIR: 'browser',
    /** 历史聊天格式迁移的只读备份；不放进 chat 根，避免原子替换时被覆盖。 */
    CHAT_MIGRATION_BACKUPS_DIR: 'chat-migration-backups',
    /** 迁移 staging 与已下载 WASM 的短期工作目录。 */
    CHAT_MIGRATION_WORK_DIR: 'chat-migration-work',
    /** 任务级 sandbox worktree 的 app 受管容器目录。 */
    SANDBOX_WORKTREE_DIR: 'sandbox-worktrees',
    /** 定时任务单次运行 transcript 的单文件存储目录（每个 runId 一个 JSON）。 */
    SCHEDULED_TASK_RUNS_DIR: 'scheduled-task-runs',
    /** 定时任务任务级执行账本目录（每个 taskId 一个 memory.md）。 */
    SCHEDULED_TASK_LEDGERS_DIR: 'scheduled-task-ledgers',
    /** 用户在插件市场下载安装的资源插件根目录（结构与 out/resources 一致：<tool>/<pkg>）。 */
    PLUGIN_RESOURCES_DIR: 'plugin-resources',
    /** 用户按需下载的 workbench 语法插件根目录（每种语言一个子目录：<id>/index.js）。 */
    LANGUAGE_GRAMMARS_DIR: 'language-grammars',
    /** 文件式技能目录（每个技能一个 markdown 文件，frontmatter 带元数据）。 */
    SKILLS_DIR: 'skills',
    /** 文件式自定义子智能体目录（每个 agent 一个 markdown 文件，frontmatter 带元数据）。 */
    AGENTS_DIR: 'agents',
    /** 注意力路由回放记录目录（每个会话一个 JSONL，供 context:replay / context:benchmark 消费）。 */
    CONTEXT_REPLAYS_DIR: 'context-replays',
    /** 工作台本地历史快照根目录（按 项目根+文件路径 哈希分桶，每桶 index.json + <id>.snap）。 */
    WORKBENCH_LOCAL_HISTORY_DIR: 'workbench-local-history',
};
export const MemoryIndexStatuses = {
    PENDING: 'pending',
    READY: 'ready',
    PARTIAL: 'partial',
    FAILED: 'failed',
};
export const MemoryMatchTypes = {
    VECTOR: 'vector',
    TEXT: 'text',
    HYBRID: 'hybrid',
    RECENT: 'recent',
};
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
    TEXT_BM25_COLUMN_WEIGHTS: [0, 10, 6, 1.5, 4],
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
};
//# sourceMappingURL=storage.js.map