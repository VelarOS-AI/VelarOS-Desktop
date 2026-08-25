import { isEmpty } from '@velaros-ai/core'
export const ActionCardGuideModules = ['basics', 'form', 'surfaces'] as const

/** interaction:show_action_cards 可按需加载的说明模块。 */
type ActionCardGuideModule = (typeof ActionCardGuideModules)[number]

/** 所有形态都适用的核心规则。 */
const CoreGuide = `# interaction:show_action_cards 使用指南

用 interaction:show_action_cards 在会话正文展示一组"用户动作卡片"：请求确认、开启插件、收集表单输入、或摆出可选操作。

核心规则：
- 只在有真实用户决策价值时调用；不要当通知刷屏。
- 展示位置固定为会话正文；位置由会话壳管理。
- 每张卡显式设置 blocking 和 actions。存在 blocking 卡时会等待用户完成/拒绝/超时后再返回。
- 需要用户在几个选项里拍板、且是真正的岔路口时，优先用 interaction:ask_user，而不是堆 interaction:show_action_cards。
- 卡片按钮文案由你决定；确认类默认用"批准/拒绝"。正向动作渲染成绿色、reject 渲染成红色。
- 卡片左侧图标由 tone/icon 或主 action 语义自动推导，一般无需手动指定 icon。
`

const BasicsGuide = `## 卡片字段（basics）

- title（必填）、description（可选）：卡片标题与副文案。
- tone：info | warning | success | danger —— 影响配色与默认图标。
- icon（可选）：info/warning/success/danger/plugin/plan/target/tool/workspace/memory —— 省略时按 tone 或主 action 推导。
- blocking：true 时阻塞等待用户；false 为非阻塞通知，约 20s 后自动折叠成一行（随时可展开继续操作，按钮不会失效）。
- timeoutMs：**真超时**倒计时（毫秒），只在你显式声明时生效。到点视为用户未处理：卡片结算、按钮永久失效、回你一条 actionKind='timeout'。省略即没有超时——非阻塞卡只会折叠，不会失效。设置后卡底部出现进度条；以卡片创建时刻为锚，重新进入不重头计时。
- actions：动作按钮数组，支持 5 类 kind：
  - acknowledge：确认/知道了（正向，绿色）。
  - reject：拒绝/取消（红色）；可带 input 收集拒绝理由。
  - submit_input：点击后在卡内展开单行输入，填完再提交。
  - submit_form：提交表单，需要配合 form 或 formPreset。
  - enable_prompt_features：开启插件/按需能力，传 promptFeatures（如 ["office"]）。插件卡默认配两个按钮：enable_prompt_features 标"批准" + 一个 reject 标"拒绝"，不要只给单个"开启插件"按钮。
- plan 选择卡：icon=plan + 同时含 acknowledge 和 reject/submit_input 时，渲染成带编号的方案选择样式。
`

const FormGuide = `## 表单（form）

form.fields 支持的字段类型：
- text / textarea：单行 / 多行文本，可设 placeholder、maxLength。
- number：数字，可设 min / max / step。
- select：下拉，需 options。
- radio：单选，需 options；option 可带 description 和 recommended（渲染"推荐"标记）。
- checkbox：单个勾选（如"我同意条款"）。
- checkboxes：多选，需 options。
每个 option = { value, label, description?, recommended? }。
字段校验：required、min/max（number）、maxLength（text/textarea）。
布局：渲染端自动紧凑排列——短字段（text/number/select/checkbox）自动并排，长字段（textarea/radio/checkboxes）独占整行；无需手动指定列。
表单卡只展示表单内容 + 右下角一个"提交"按钮，不显示图标/标题/描述那套卡壳。
含 submit_form 动作时必须提供 form 或 formPreset；二者只能二选一。
formPreset 内置需求收集表单：general_requirements、office_word_brief、office_presentation_brief、implementation_brief。
`

const SurfacesGuide = `## 形态（surfaces）

同一工具有多个输入形态，按能力/复杂度选：
- preset：低成本模型用；按 kind（info/plugin/form/confirm）快速生成，配 formPreset 或 promptFeatures。
- guided：结构化卡片组，用常用按钮、插件开启或内置 formPreset 表单；不传自定义 form。
- expert（默认）：完整结构，自定义 form、精细 action 配置。
需要自定义表单时用 expert（或 guided + formPreset）。绝大多数场景用默认（expert）即可。
`

const ModuleGuides: Record<ActionCardGuideModule, string> = {
  basics: BasicsGuide,
  form: FormGuide,
  surfaces: SurfacesGuide,
}

export function getActionCardGuide(modules: ActionCardGuideModule[]): string {
  const selected: ActionCardGuideModule[] = !isEmpty(modules) ? modules : ['basics']
  const seen = new Set<ActionCardGuideModule>()
  // 去重保序，避免重复请求同一模块导致说明膨胀。
  const sections = selected.flatMap((module) => {
    if (seen.has(module)) return []
    seen.add(module)
    return [ModuleGuides[module]]
  })

  return [CoreGuide, ...sections].join('\n')
}
