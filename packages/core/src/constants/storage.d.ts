export declare const StoragePaths: {
    readonly DEV_ROOT_DIR: ".data";
    readonly APP_ROOT_DIR: "storage";
    readonly ELECTRON_USER_DATA_DIR: "electron";
    readonly LOGS_DIR: "logs";
    readonly CONFIG_DIR: "config";
    readonly DATABASE_DIR: "db";
    readonly DATABASE_FILE: "vela.sqlite";
    readonly EXECUTION_DIR: "executions";
    readonly EXECUTION_RECORDS_FILE: "execution-records.json";
    readonly FILE_CHANGE_SNAPSHOT_FILE: "file-change-snapshots.json";
    readonly VECTOR_DIR: "vector";
    readonly LANCE_DATABASE_DIR: "lancedb";
    /** chat 存储根（folders.json 注册表 + sessions/ 成员目录）。 */
    readonly CHAT_DIR: "chat";
    /** 成员会话容器目录名（storage/chat/sessions/<memberId>）。 */
    readonly CHAT_SESSIONS_DIR: "sessions";
    /** folder 注册表文件（虚拟文件夹的唯一落盘形态）。 */
    readonly CHAT_FOLDERS_FILE: "folders.json";
    /** chat 根格式引导头；客户端只读这个稳定头，不解析旧聊天协议。 */
    readonly CHAT_FORMAT_FILE: "storage-format.json";
    /** 成员目录下 app 私有存档区（manifest/消息/载荷/索引），永远在模型执行根之外。 */
    readonly CHAT_SESSION_ARCHIVE_DIR: "archive";
    /** 成员目录下 system 空间执行根（模型可见 scratch）。 */
    readonly CHAT_SESSION_SCRATCH_DIR: "workspace";
    /** 成员目录下浏览器站点工作区根（browser/<siteKey>）。 */
    readonly CHAT_SESSION_BROWSER_DIR: "browser";
    /** 历史聊天格式迁移的只读备份；不放进 chat 根，避免原子替换时被覆盖。 */
    readonly CHAT_MIGRATION_BACKUPS_DIR: "chat-migration-backups";
    /** 迁移 staging 与已下载 WASM 的短期工作目录。 */
    readonly CHAT_MIGRATION_WORK_DIR: "chat-migration-work";
    /** 任务级 sandbox worktree 的 app 受管容器目录。 */
    readonly SANDBOX_WORKTREE_DIR: "sandbox-worktrees";
    /** 定时任务单次运行 transcript 的单文件存储目录（每个 runId 一个 JSON）。 */
    readonly SCHEDULED_TASK_RUNS_DIR: "scheduled-task-runs";
    /** 定时任务任务级执行账本目录（每个 taskId 一个 memory.md）。 */
    readonly SCHEDULED_TASK_LEDGERS_DIR: "scheduled-task-ledgers";
    /** 用户在插件市场下载安装的资源插件根目录（结构与 out/resources 一致：<tool>/<pkg>）。 */
    readonly PLUGIN_RESOURCES_DIR: "plugin-resources";
    /** 用户按需下载的 workbench 语法插件根目录（每种语言一个子目录：<id>/index.js）。 */
    readonly LANGUAGE_GRAMMARS_DIR: "language-grammars";
    /** 文件式技能目录（每个技能一个 markdown 文件，frontmatter 带元数据）。 */
    readonly SKILLS_DIR: "skills";
    /** 文件式自定义子智能体目录（每个 agent 一个 markdown 文件，frontmatter 带元数据）。 */
    readonly AGENTS_DIR: "agents";
    /** 注意力路由回放记录目录（每个会话一个 JSONL，供 context:replay / context:benchmark 消费）。 */
    readonly CONTEXT_REPLAYS_DIR: "context-replays";
    /** 工作台本地历史快照根目录（按 项目根+文件路径 哈希分桶，每桶 index.json + <id>.snap）。 */
    readonly WORKBENCH_LOCAL_HISTORY_DIR: "workbench-local-history";
};
export declare const MemoryIndexStatuses: {
    readonly PENDING: "pending";
    readonly READY: "ready";
    readonly PARTIAL: "partial";
    readonly FAILED: "failed";
};
export declare const MemoryMatchTypes: {
    readonly VECTOR: "vector";
    readonly TEXT: "text";
    readonly HYBRID: "hybrid";
    readonly RECENT: "recent";
};
export declare const MemoryConfig: {
    readonly DEFAULT_LIST_LIMIT: 20;
    readonly DEFAULT_SEARCH_LIMIT: 8;
    readonly MAX_LIST_LIMIT: 100;
    readonly MAX_SEARCH_LIMIT: 50;
    readonly CHUNK_SIZE: 1200;
    readonly CHUNK_OVERLAP: 160;
    readonly MIN_CHUNK_LENGTH: 40;
    readonly MIN_BOUNDARY_OFFSET: 300;
    readonly TEXT_CANDIDATE_MULTIPLIER: 4;
    readonly VECTOR_CANDIDATE_MULTIPLIER: 4;
    readonly VECTOR_INDEX_MIN_ROWS: 64;
    readonly VECTOR_INDEX_WAIT_TIMEOUT_SECONDS: 120;
    readonly VECTOR_INDEX_PROBE_COUNT: 20;
    readonly VECTOR_FILTER_MEMORY_ID_LIMIT: 2048;
    readonly VECTOR_OPTIMIZE_WRITE_INTERVAL: 20;
    readonly VECTOR_OPTIMIZE_RETENTION_HOURS: 24;
    readonly TEXT_BM25_COLUMN_WEIGHTS: readonly [0, 10, 6, 1.5, 4];
    readonly TEXT_SCORE_BM25_WEIGHT: 0.85;
    readonly TEXT_SCORE_POSITION_WEIGHT: 0.15;
    readonly TEXT_SNIPPET_LENGTH: 180;
    readonly TEXT_SNIPPET_CONTEXT_CHARS: 72;
    readonly FRESHNESS_ACCESS_HALF_LIFE_DAYS: 7;
    readonly FRESHNESS_UPDATE_HALF_LIFE_DAYS: 30;
    readonly FRESHNESS_ACCESS_WEIGHT: 0.65;
    readonly FRESHNESS_UPDATE_WEIGHT: 0.35;
    readonly FRESHNESS_MIN_SCORE_MULTIPLIER: 0.72;
    readonly SESSION_AUTO_ARCHIVE_DAYS: 45;
    readonly SESSION_AUTO_ARCHIVE_BATCH_LIMIT: 64;
    readonly VECTOR_WEIGHT: 0.82;
    readonly TEXT_WEIGHT: 0.18;
    readonly SQLITE_BUSY_TIMEOUT_MS: 5000;
};
//# sourceMappingURL=storage.d.ts.map