/**
 * 桌宠管家的产品手册（单源）—— 管家回答「功能怎么用/配置在哪」的资料库。
 *
 * 条目素材与静态新手引导文案（i18n tour 段）同宗；location 可直接喂给
 * pet_navigate，让管家「答得出、带得到」。
 * 内容是中文素材：用户用其他语言提问时由管家自行翻译后作答/出气泡。
 *
 * 维护约定：新功能上线或入口搬家时同步更新本表；anchorId 必须存在于
 * renderer tourAnchors 注册表（未知锚点气泡会降级居中，不会炸）。
 */

export interface ProductManualEntry {
  id: string
  /** 功能名（中文）。 */
  name: string
  /** 检索别名（英文/俗称/近义词，小写）。 */
  aliases: string[]
  /** 是什么 + 怎么用（几句话，管家的作答素材）。 */
  content: string
  /** 主窗口入口（pet_navigate 参数）。 */
  location?: {
    page: 'chat' | 'tasks' | 'archive' | 'profile' | 'token-usage' | 'mods' | 'settings'
    settingsTab?: string
    settingsFocus?: string
  }
  /** 与静态新手引导对齐的锚点元数据；不暴露给哈基米生成引导。 */
  anchorId?: string
}

export const ProductManualEntries: readonly ProductManualEntry[] = [
  {
    id: 'chat',
    name: '聊天页',
    aliases: ['chat', '对话', '会话', '主页', '输入框', '发消息'],
    content:
      '聊天页是与 AI 协作的主入口：布置任务、追问结果、派发长时间后台工作。输入框里键入 / 可唤起技能，用 @ 引用文件与评论；支持贴图。会话按文件夹组织，侧边栏可回看历史。',
    location: { page: 'chat' },
    anchorId: 'chat-composer',
  },
  {
    id: 'workspace-spaces',
    name: '工作区空间',
    aliases: ['space', '空间', '系统空间', '项目空间', '浏览器空间', 'workspace', '切换空间'],
    content:
      '每个会话工作在一个空间里：系统空间处理日常任务与轻量编码；项目空间面向具体代码仓库；浏览器空间让 AI 替你操作网页（撞到登录/验证页会停下来等你人工完成）。聊天页顶部的切换器可随时新增或切换空间。',
    location: { page: 'chat' },
    anchorId: 'workspace-dock',
  },
  {
    id: 'tasks',
    name: '定时任务',
    aliases: ['task', '任务', '定时', '后台任务', '计划任务', 'schedule', 'cron'],
    content:
      '任务页管理定时与后台任务：比如每天早上自动汇总信息、定期巡检项目，可查看每次运行的记录与结果。最快的创建方式是直接在聊天里说「每天九点帮我…」，AI 会替你建好。',
    location: { page: 'tasks' },
    anchorId: 'sidebar-nav-tasks',
  },
  {
    id: 'model-config',
    name: '模型配置',
    aliases: ['model', '模型', '服务商', 'provider', 'api key', '默认模型', '换模型', 'airjelly'],
    content:
      '设置 → 模型：「服务商」决定 AI 用谁的模型（AirJelly 官方直连免 Key，也支持自带 API Key 的任何服务商）；「默认模型」是聊天与项目工作区的主力；「辅助模型」可为翻译、摘要这类小任务单独指定更快的模型，省钱提速。',
    location: { page: 'settings', settingsTab: 'model', settingsFocus: 'provider' },
    anchorId: 'model-provider-card',
  },
  {
    id: 'memory',
    name: '记忆系统',
    aliases: ['memory', '记忆', '长期记忆', '偏好', '记住', '忘掉'],
    content:
      '设置 → 记忆：管理 AI 的长期记忆。你的偏好、项目背景、常用做法会自动沉淀，跨会话生效；记忆按空间作用域隔离（项目/站点/系统）。任何一条都可以查看、编辑或删除，也有总开关。',
    location: { page: 'settings', settingsTab: 'memory' },
    anchorId: 'settings-tab-memory',
  },
  {
    id: 'skills',
    name: '技能库',
    aliases: ['skill', '技能', '斜杠', '/命令', '工作流', '指令包'],
    content:
      '技能是打包好的工作流：在聊天输入框键入 / 即可唤起。技能不再是独立的扩展类别，而是 mod 的一根贡献轴——装了哪些技能在 Mods 页按 pack 看和启停；也可以直接把 Markdown 技能文件放进本地技能目录，放完即用。',
    location: { page: 'mods' },
  },
  {
    id: 'plugins',
    name: '插件市场',
    aliases: ['plugin', '插件', '市场', '扩展', '增强', '下载', '安装'],
    content:
      '设置 → 插件：可选增强能力按需下载——代码图谱（代码结构分析）、文档转换、桌面控制（Computer Use）、本地语音识别（Whisper，装完聊天输入框可按住说话）、AirJelly 官方模型直连。不装也有内置兜底。一卡一插件，装完即刻生效。',
    location: { page: 'settings', settingsTab: 'plugins' },
    anchorId: 'settings-tab-plugins',
  },
  {
    id: 'permissions',
    name: '权限确认',
    aliases: ['permission', '权限', '确认', '批准', '审批', '沙箱', 'sandbox', '安全'],
    content:
      '设置 → 权限：决定 AI 执行敏感操作（改文件、跑命令）前要不要先征求确认。默认稳妥模式会弹卡片等你批准；熟悉后可放宽让它更自主；破坏性命令始终有硬门槛。旁边还有沙箱与系统通知开关。',
    location: { page: 'settings', settingsTab: 'permissions' },
  },
  {
    id: 'agents',
    name: '自定义 Agent',
    aliases: ['agent', '子agent', 'subagent', '自定义助手', '角色'],
    content:
      '自定义 agent 是给特定工作定制的助手（自带提示词与工具边界），主 AI 可以把子任务派给它们并行干活。它与技能同理，是 mod 的一根贡献轴而不是独立扩展类别——随 pack 安装的在 Mods 页看和启停，也可以把 Markdown 文件直接放进本地 agents 目录。',
    location: { page: 'mods' },
  },
  {
    id: 'connectors',
    name: '外部 CLI 连接器',
    aliases: ['connector', 'cli', 'gh', 'github', '命令行工具', '接入'],
    content:
      '设置 → 连接器：把 gh（GitHub）这类外部命令行工具声明式接入，AI 就能直接调用它们。未安装/未登录时 AI 会引导你补齐。',
    location: { page: 'settings', settingsTab: 'connectors' },
  },
  {
    id: 'archive',
    name: '归档',
    aliases: ['archive', '归档', '历史会话', '旧会话'],
    content: '归档页存放收起的历史会话，随时可以翻找回看或恢复。',
    location: { page: 'archive' },
  },
  {
    id: 'token-usage',
    name: '用量与费用',
    aliases: ['usage', '用量', 'token', '消耗', '账单', '花费'],
    content: '用量与费用页统一查看 Token 趋势、费用估算、Velar Credits 余额和充值记录。',
    location: { page: 'token-usage' },
  },
  {
    id: 'onboarding-replay',
    name: '重看新手引导',
    aliases: ['引导', '教程', 'tour', '新手', 'onboarding', '重新看'],
    content: '想重新过一遍新手引导：设置 → 系统 → 新手引导，随时可以重看。',
    location: { page: 'settings', settingsTab: 'system' },
  },
  {
    id: 'pet',
    name: '桌宠哈基米（我自己）',
    aliases: ['pet', '桌宠', '猫', '哈基米', 'hajimi', 'hachimi', '宠物'],
    content:
      '我住在桌面上：点我开菜单可以选地方带你逛，输入框里直接吩咐我干活；按住拖我可以搬家（家搬到哪我就在附近遛弯）。想收回我：点开菜单说一声，或在设置 → 系统里关闭桌宠。',
    location: { page: 'settings', settingsTab: 'system' },
  },
  {
    id: 'voice-input',
    name: '语音输入',
    aliases: ['voice', '语音', '说话', 'whisper', '听写', '麦克风'],
    content:
      '装上插件市场里的 Whisper 本地语音识别后，聊天输入框可以按住说话，语音直接变文字发给模型；识别全程在本机完成。',
    location: { page: 'settings', settingsTab: 'plugins' },
    anchorId: 'settings-tab-plugins',
  },
]

/** 大小写不敏感的加权检索：命中名称 > 别名 > 正文；空查询返回全目录索引。 */
export function searchProductManual(query: string, limit: number = 3): ProductManualEntry[] {
  const normalized = query.trim().toLowerCase()
  if (!normalized) return [...ProductManualEntries]

  const terms = normalized.split(/[\s,，、/]+/).filter((term) => term.length > 0)
  const scored = ProductManualEntries.map((entry) => {
    const name = entry.name.toLowerCase()
    const aliases = entry.aliases.join(' ')
    const content = entry.content.toLowerCase()
    let score = 0
    for (const term of terms) {
      if (name.includes(term)) score += 5
      if (aliases.includes(term)) score += 3
      if (content.includes(term)) score += 1
    }
    return { entry, score }
  })
    .filter((item) => item.score > 0)
    .sort((a, b) => b.score - a.score)

  return scored.slice(0, limit).map((item) => item.entry)
}
