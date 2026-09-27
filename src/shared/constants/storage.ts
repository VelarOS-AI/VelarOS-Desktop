/** Desktop 持有存储布局，Kernel 不解释产品持久化路径。 */
export const StoragePaths = {
  DEV_ROOT_DIR: '.velaros/data',
  APP_ROOT_DIR: 'storage',
  ELECTRON_USER_DATA_DIR: 'electron',
  LOGS_DIR: 'logs',
  CONFIG_DIR: 'config',
  DATABASE_DIR: 'db',
  DATABASE_FILE: 'vela.sqlite',
  CHAT_DIR: 'chat',
  CHAT_SESSIONS_DIR: 'sessions',
  CHAT_FOLDERS_FILE: 'folders.json',
  CHAT_SESSION_ARCHIVE_DIR: 'archive',
  CHAT_SESSION_SCRATCH_DIR: 'workspace',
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
   * 用户脚本不属于某一个站点：在 A 站导入、匹配 B 站的脚本要在 B 站被找到，所以住在站点工作区的
   * 容器目录里（`browser-sites/_user-scripts`），跨站点、跨会话共用一份索引。
   */
  BROWSER_USER_SCRIPTS_DIR: '_user-scripts',
  /**
   * 外部浏览器的用户数据目录：用户没开着允许远程调试的 Chrome 时，VelarOS 自己拉起的那个 Chrome 用它，
   * 登录状态跨会话、跨重启都留着；几个会话同时用时共用这一个 Chrome，各开各的标签页。
   */
  EXTERNAL_BROWSER_PROFILE_DIR: 'external-browser-profile',
  /**
   * 长期记忆库：一个作用域一个子目录，一条记忆一个 Markdown 文件，人可读、可手改。
   * 旧版记忆住在 `memory/`（`MEMORY.md` 加 `entries/`），留在原处、不迁移，所以新库另起一个目录。
   */
  LONG_TERM_MEMORY_DIR: 'long-term-memory',
} as const

/** 应用数据库（`db/vela.sqlite`）的连接参数。 */
export const DatabaseConfig = {
  /** 另一个连接持着锁时，最多等这么久再报忙。 */
  SQLITE_BUSY_TIMEOUT_MS: 5000,
} as const
