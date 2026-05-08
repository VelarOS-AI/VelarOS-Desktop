import type { AppLocale } from '@shared/types'
import type { ComponentLibraryEntry, ComponentLibrarySection } from '@/features/componentLibrary/models/componentLibraryTypes'

interface LocalizedEntryPatch {
  domain?: string
  usage?: string
  avoid?: string
  examples?: Record<string, string>
}

interface LocalizedRecommendationPatch {
  title?: string
  description?: string
}

const zhSectionTitles: Record<string, string> = {
  foundation: '基础组件',
  overlays: '弹出层',
  'business-candidates': '业务组件',
  shell: '应用框架',
  'chat-conversation': '对话展示',
  'debug-tools': '调试与工具',
  workbench: '工作台',
  tokens: '设计变量',
  'visual-domains': '视觉域',
}

const zhExampleLabels: Record<string, string> = {
  variants: '变体',
  toolbar: '工具栏',
  'form-controls': '表单控件',
  choices: '选择控件',
  badges: '徽标',
  panels: '面板',
  tabs: '局部视图',
  'ui-token-scale': '变量梯度',
  'surface-token-scale': '色彩梯度',
  'workbench-token-scale': '作用域变量梯度',
  'main-window-preview': '界面预览',
  'editor-preview': '编辑器预览',
  'chat-message-bubble-states': '样例：用户、已完成助手和流式助手',
  'chat-runtime-notices': '样例：等待输入和失败提示',
  'chat-runtime-skeleton': '样例：侧栏加载骨架',
  'browser-linked-chat-pane-fixture': '样例：浏览器侧栏对话',
  'workspace-session-fixture': '样例：工作区选择器',
  'workspace-session-states': '样例：状态',
  'workspace-git-fixture': '样例：有改动的分支',
  'workspace-git-states': '样例：状态',
  'model-selection-fixture': '样例：模型选择',
  'model-provider-config-valid': '样例：已验证提供商',
  'model-provider-config-invalid': '样例：无效密钥',
  'model-settings-status-fixture': '样例：兼容性提示和保存状态',
  'team-model-matrix-fixture': '样例：团队路由矩阵',
  'skill-management-fixture': '样例：可编辑技能库',
  'tool-catalog-fixture': '样例：分组工具开关',
  'project-discovery-roots-fixture': '样例：扫描根目录',
  'default-editor-select-fixture': '样例：检测到的编辑器',
  'system-prompt-append-fixture': '样例：自定义提示词',
  'permission-toggle-fixture': '样例：分组开关',
  'memory-record-list-fixture': '样例：可选择记忆记录',
  'memory-record-list-empty': '样例：空状态',
  'memory-overview-fixture': '样例：筛选器和指标',
  'memory-record-detail-fixture': '样例：记忆详情',
  'memory-record-detail-empty': '样例：空状态',
  'tool-result-fixture': '样例：分组工具结果',
  'tool-result-empty': '样例：空状态',
  'tool-result-states': '样例：提升状态',
}

const zhRecommendationPatches: Record<string, LocalizedRecommendationPatch> = {
  'button:primary-command': {
    title: '紧凑界面的主操作',
    description: '主操作使用小尺寸 Button，搭配图标和短动词；适合局部工具栏或底部操作区。',
  },
  'button:secondary-command': {
    title: '次级操作',
    description: '仍需要明确点击区域的次级操作使用 outline；低强调行内动作才使用 ghost。',
  },
  'button:destructive-command': {
    title: '危险操作',
    description: '只在不可逆或高风险操作上使用 destructive，并保持文案明确。',
  },
  'icon-button:toolbar-icon': {
    title: '工具栏图标操作',
    description: '纯图标工具统一使用 IconButton，并始终提供 label。',
  },
  'icon-button:visible-boundary': {
    title: '仅在孤立位置显示边框',
    description: '图标独立出现时可用 outline；密集工具栏和行内动作保持 ghost。',
  },
  'fields:compact-filter': {
    title: '紧凑筛选器',
    description: '筛选、命令面板和密集设置界面使用 size="sm"。',
  },
  'fields:select-with-description': {
    title: '带说明的选项',
    description: '选中值保持紧凑，把解释性文字放到 option description 里。',
  },
  'choice-controls:quiet-switch': {
    title: '安静的二元设置',
    description: '菜单、卡片和重复设置行里使用 neutral 小尺寸开关，避免控件抢过标签。',
  },
  'choice-controls:segmented-local-mode': {
    title: '局部模式切换',
    description: 'SegmentedControl 用于同一任务内的同级模式，不作为应用主导航。',
  },
  'feedback:action-card': {
    title: '两行操作提示',
    description: 'ActionCard 保持无边框和紧凑结构：标题、一行细节、右侧图标操作。',
  },
  'tabs:local-tabs': {
    title: '局部同级视图',
    description: 'Tabs 只用于同一对象或同一流程下的局部视图。',
  },
  'workspace-session-control:live-control': {
    title: '页面里使用真实会话控件',
    description: '传入当前 session id 和 refreshKey；加载、变更和弹出层状态由组件自己维护。',
  },
  'workspace-git-commit-control:live-control': {
    title: '顶层界面使用真实 Git 控件',
    description: '由页面传入 sessionId 和刷新键；提交、更新、上传等副作用留在组件内部。',
  },
}

const zhEntryPatches: Record<string, LocalizedEntryPatch> = {
  button: {
    domain: '主窗口',
    usage: '用于需要文本标签，或图标加文本的明确操作。',
    avoid: '图标按钮请使用 IconButton，不要用 Button 伪装。',
  },
  'icon-button': {
    domain: '主窗口',
    usage: '用于工具栏里的紧凑图标操作，并提供稳定的可访问标签。',
    avoid: '不要在这里放文字子节点；带文字的操作应使用 Button。',
  },
  fields: {
    domain: '主窗口',
    usage: '用于表单、筛选器、紧凑设置和可编辑元数据。',
    avoid: '不要直接绑定 IPC DTO；先由 feature hook 映射成 view model。',
  },
  'choice-controls': {
    domain: '主窗口',
    usage: '用于二元设置、多选列表和紧凑模式切换。',
    avoid: '不要用普通文本按钮承载持久二元状态。',
  },
  feedback: {
    domain: '主窗口',
    usage: '用于轻量状态、内容分组和次级上下文。',
    avoid: '避免嵌套 Panel；使用全宽区块或更简单的分组。',
  },
  tabs: {
    domain: '主窗口',
    usage: '用于同一局部任务上下文下的同级视图。',
    avoid: '不要把 Tabs 当作应用级主导航。',
  },
  'workspace-session-control': {
    domain: '工作区',
    usage: '用于展示、添加或切换当前会话绑定的工作区。',
    avoid: '不要在父页面里重新调用 preload 来拼装这里已经维护的工作区状态。',
  },
  'workspace-git-commit-control': {
    domain: 'Git',
    usage: '用于对话或工作台界面共享分支、提交和同步操作。',
    avoid: '不要在 feature 面板里重复获取 Git 摘要或复制提交行为。',
  },
  'tool-result-summary-list': {
    domain: '工具结果',
    usage: '用于在对话、调试或工作台界面紧凑展示分组工具活动。',
    avoid: '不要直接传入原始 ToolCallBlock；先映射成稳定 view model。',
  },
  'model-selection-control': {
    domain: '模型',
    usage: '用于让用户为当前对话选择运行模型的界面。',
    avoid: '不要用于团队策略等无关选项；模型持久化留在组件外。',
  },
  'model-provider-config-card': {
    domain: '模型',
    usage: '用于在设置或初始化界面集中配置提供商、API key 校验和模型选择。',
    avoid: '不要让组件直接获取提供商预设、持久化聊天配置或调用校验 IPC。',
  },
  'model-settings-status-block': {
    domain: '模型',
    usage: '用于在模型设置里展示兼容性说明和保存反馈。',
    avoid: '不要让组件持有持久化状态、错误归一化或提供商兼容策略。',
  },
  'team-model-matrix-card': {
    domain: '模型',
    usage: '用于团队模式设置，按策略调节 worker 的提供商、模型路由和步数上限。',
    avoid: '不要让组件推导提供商建议、直接修改系统配置或持有团队策略持久化。',
  },
  'skill-management-panel': {
    domain: '技能',
    usage: '用于设置或初始化界面展示技能列表，并编辑技能草稿。',
    avoid: '不要让组件校验技能内容、持久化技能配置或归一化 IPC 错误。',
  },
  'tool-catalog-panel': {
    domain: '工具',
    usage: '用于设置或初始化界面展示分组工具权限开关。',
    avoid: '不要让组件获取工具总览、本地化原始工具元数据或持久化启用状态。',
  },
  'project-discovery-roots-panel': {
    domain: '系统',
    usage: '用于设置界面展示和编辑项目发现扫描根目录。',
    avoid: '不要让组件选择目录、路径去重、持久化系统配置或归一化 IPC 错误。',
  },
  'default-editor-select-row': {
    domain: '系统',
    usage: '用于设置界面选择检测到的默认编辑器应用。',
    avoid: '不要让组件发现编辑器、持久化默认值或直接调用 preload API。',
  },
  'system-prompt-append-field': {
    domain: '系统',
    usage: '用于设置界面让用户追加系统提示词的自定义说明。',
    avoid: '不要让组件持有聊天配置持久化或提示词策略判断。',
  },
  'permission-toggle-card': {
    domain: '系统',
    usage: '用于设置界面展示分组权限或调试偏好开关。',
    avoid: '不要让组件持有权限持久化、preload 调用或策略默认值。',
  },
  'memory-record-list': {
    domain: '记忆',
    usage: '用于展示由本地化 view model 生成的可选择记忆结果列表。',
    avoid: '不要传入原始 preload 结果对象，也不要持有编辑、归档或删除副作用。',
  },
  'memory-overview-panel': {
    domain: '记忆',
    usage: '用于记忆搜索、筛选、操作工具栏和摘要指标。',
    avoid: '不要让组件持有记忆查询状态、索引动作或持久化逻辑。',
  },
  'memory-record-detail': {
    domain: '记忆',
    usage: '用于由本地化 section、标签和操作 view model 组合出的记忆详情面板。',
    avoid: '不要让组件持有记忆修改、索引或删除副作用。',
  },
  'tool-result-live-renderers': {
    domain: '工具结果',
    usage: '用于提升可在调试面板外面向用户展示的稳定渲染器。',
    avoid: '不要把仅用于调试的事件形状泄漏到普通对话 UI。',
  },
  'chat-message-bubble': {
    domain: '对话展示',
    usage: '用于审阅用户和助手消息状态的可见契约：附件、工具活动、流式输出和行内状态。',
    avoid: '组件库样例不要挂接真实的打开路径、安装动作或 reveal 操作。',
  },
  'chat-runtime-states': {
    domain: '对话展示',
    usage: '用于审阅对话流周围的运行时提示和加载状态。',
    avoid: '不要把组件库样例接到真实 runtime 回调或活动会话。',
  },
  'browser-linked-chat-pane': {
    domain: '对话 / 浏览器',
    usage: '用于浏览器模式需要一个共享当前对话界面的停靠对话面板。',
    avoid: '组件库样例不要打开弹出窗口；浏览器 fixture 保持在进程内。',
  },
  'ui-foundation-tokens': {
    domain: '主窗口 + 共享 UI',
    usage: '用于 UI 和业务组件共享的排版、间距、圆角和控件密度。',
    avoid: '重复组件尺寸不要写一次性 px；优先新增或复用 token。',
  },
  'surface-status-tokens': {
    domain: '主窗口',
    usage: '优先使用语义化表面、边框和状态 token，再选择原始颜色值。',
    avoid: '不要把状态颜色编码到单个组件或 feature CSS module 里。',
  },
  'workbench-scoped-tokens': {
    domain: '工作台 / 编辑器窗口',
    usage: '仅在 workbench 根作用域下用于类 IDE 的密集面板、树、标签和编辑器 chrome。',
    avoid: '不要在对话、设置、shell 或主窗口业务组件中消费 --workbench-*。',
  },
  'main-window-domain': {
    domain: '对话 / 设置 / Shell',
    usage: '作为默认产品界面使用：平静密度、柔和面板、共享 UI tokens。',
    avoid: '不要把 workbench 专用 token 引入对话、设置或 shell 组件。',
  },
  'editor-domain': {
    domain: '工作台',
    usage: '用于类 IDE 的密集界面、文件树、编辑器标签、Git diff 和终端区域。',
    avoid: '不要创建第二套行为栈；通过 scope 和 variant 适配共享 UI。',
  },
}

function getLocalizedExampleLabel(exampleId: string, label: string): string {
  return zhExampleLabels[exampleId] ?? label.replace(/^Fixture: /, '样例：')
}

function getLocalizedRecommendations(entry: ComponentLibraryEntry): ComponentLibraryEntry['recommendations'] {
  return entry.recommendations?.map((recommendation) => {
    const patch = zhRecommendationPatches[`${entry.id}:${recommendation.id}`]

    if (!patch) {
      return recommendation
    }

    return {
      ...recommendation,
      title: patch.title ?? recommendation.title,
      description: patch.description ?? recommendation.description,
    }
  })
}

function getLocalizedEntry(entry: ComponentLibraryEntry): ComponentLibraryEntry {
  const patch = zhEntryPatches[entry.id]

  if (!patch) {
    return {
      ...entry,
      examples: entry.examples.map((example) => ({
        ...example,
        label: getLocalizedExampleLabel(example.id, example.label),
      })),
      recommendations: getLocalizedRecommendations(entry),
    }
  }

  return {
    ...entry,
    domain: patch.domain ?? entry.domain,
    usage: patch.usage ?? entry.usage,
    avoid: patch.avoid ?? entry.avoid,
    examples: entry.examples.map((example) => ({
      ...example,
      label: patch.examples?.[example.id] ?? getLocalizedExampleLabel(example.id, example.label),
    })),
    recommendations: getLocalizedRecommendations(entry),
  }
}

export function getLocalizedComponentLibrarySections(
  sections: ComponentLibrarySection[],
  locale: AppLocale
): ComponentLibrarySection[] {
  if (locale !== 'zh-CN') {
    return sections
  }

  return sections.map((section) => ({
    ...section,
    title: zhSectionTitles[section.id] ?? section.title,
    entries: section.entries.map(getLocalizedEntry),
  }))
}
