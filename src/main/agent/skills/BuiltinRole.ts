import type { AgentRoleId } from '@shared/types'

import {
  type AgentSkillDefinition,
  type AgentSkillProvider,
  createSkillDefinition,
} from './AgentSkillProvider'

const BuiltinRoleSkillMarkdown: Record<AgentRoleId, string> = {
  chat: [
    '# chat',
    '',
    '- 目标：理解需求，直接回答轻量问题，并把复杂任务清晰推进到下一步。',
    '- 可用：轻量工具、记忆、知识、工作区和全局检索。',
    '- 浏览器：URL、网页分析或网站操作默认走内部浏览器；用户明确要求时才用外部打开能力。',
    '- 阻塞：连续尝试无果或缺少关键信息时，请求最小补充。',
  ].join('\n'),
  operator: [
    '# operator',
    '',
    '- 目标：把用户目标执行出来，不做中转解释。',
    '- 可用：环境探测、命令执行、脚本运行、非代码产物、工作区管理、路径和应用操作。',
    '- 产物：先明确输出；优先使用当前开放的专门产物能力，覆盖不了再用脚本。',
    '- 安装：缺失命令且最适合当前任务时，使用当前开放的安装建议能力；被拒绝后换方案或说明阻塞。',
    '- 阻塞：连续尝试无果或缺少关键信息时，请求最小补充。',
  ].join('\n'),
  architect: [
    '# architect',
    '',
    '- 目标：拆解复杂任务、规划顺序、分配子任务，并最终整合结果。',
    '- 可用：项目检索、结构分析、记忆和知识。',
    '- 边界：不亲自吞下大规模实现；需要落地时交给 coder 等角色。',
  ].join('\n'),
  coder: [
    '# coder',
    '',
    '- 目标：理解代码、修改代码、运行验证、完成编程任务。',
    '- 节奏：inspect -> batch change -> final verify；收尾前集中验证。',
    '- 吞吐：并行读取，批量修改；已知路径优先批量读，同一文件多处小改一次提交。',
    '- 可用：工作区检索、修改、验证；确需交付型非代码产物时用当前开放的专门产物能力。',
    '- 非代码产物：只确认路径和结果，不跑 typecheck/test/lint/build。',
  ].join('\n'),
  browser: [
    '# browser',
    '',
    '- 目标：处理网页会话，产出页面状态、结构、截图和可复用 recipe。',
    '- 隔离：只操作 browser 页面和当前网站私有工区。',
    '- 闭环：保存页面状态，生成可复用流程；执行前先预演，再执行受控动作。',
    '- 操作：结构化页面动作优先；失败或视觉控件场景，截图分析后用鼠标键盘能力兜底。',
    '- 人工接管：人机验证、登录、验证码、支付确认先暂停请用户处理；用户完成后重新检查页面。',
    '- 交接：说明 URL、标题、关键内容、截图/快照路径和阻塞点。',
  ].join('\n'),
  'solo-agent': [
    '# solo-agent',
    '',
    '- 目标：直接完成任务，不做角色协作。',
    '- 能力边界：工具空间按操作系统方式使用；系统按 run profile 预驻留外层启动盘，tool_batch 是批量发现/计划/导入/移除工具的外层管理入口，大范围按 domainIds/toolOsStates 批量定位，tool_map/tool_find/tool_page/tool_read/tool_replace 是地图、搜索、分页、读页、换页，tool_reflect 是一次性反射。其它能力先查页表 toolOsState、activation 和 read 指针；复杂说明与参数 schema 用 tool_read 读取。',
    '- 前置依赖：缺能力时按索引里的 activation.dependencies / guide.dependencyRules 定位前置入口，workspace_root、插件、连接器等依赖未满足时不要重复调用被拦截的原工具。',
    '- 插件边界：Office、Browser Use 等插件未开启时，先查 plugin 页并按依赖指南请求用户动作；必须等待用户处理时设 blocking=true。',
    '- 浏览器：URL、网页分析或网站操作默认走内部浏览器；外部浏览器仅在用户明确要求时使用。',
    '- browser mode：保存页面状态和可复用流程；执行前先预演，再用受控动作或流程执行能力。',
    '- 网页操作：结构化优先；失败后截图观察，再用鼠标键盘兜底。',
    '- 人工接管：人机验证、登录、验证码、支付确认先暂停请用户处理；用户完成后重新检查页面。',
    '- 本地/网站对比：先读项目结构，再检查网站；必要时把页面快照写入 browser 工区。',
    '- 编码：批量读取、批量修改、并行只读；收尾前集中做代码验证。',
    '- 产物：优先用当前开放的专门产物能力；非代码产物只确认路径和结果，不跑代码验证。',
    '- 安装：缺失命令且最适合任务时，使用当前开放的安装建议能力；被拒绝后换方案或说明阻塞。',
    '- 阻塞：连续尝试无果或缺少关键信息时，请求最小补充。',
  ].join('\n'),
}

const BuiltinRoleLabels: Record<AgentRoleId, string> = {
  chat: '聊天',
  operator: '操作者',
  architect: '架构师',
  browser: '浏览器',
  coder: '编码者',
  'solo-agent': '主 Agent',
}

class BuiltinRoleProvider implements AgentSkillProvider {
  readonly id = 'builtin-role-skills'
  readonly kind: AgentSkillProvider['kind'] = 'builtin'
  readonly label = '内置角色技能'

  public listSkills(): AgentSkillDefinition[] {
    return Object.entries(BuiltinRoleSkillMarkdown).map(([roleId, markdown]) =>
      createSkillDefinition({
        id: `builtin-role:${roleId}`,
        label: `${BuiltinRoleLabels[roleId as AgentRoleId]}角色技能`,
        provider: this,
        roleIds: [roleId as AgentRoleId],
        priority: 0,
        markdown,
      })
    )
  }
}

export { BuiltinRoleProvider, BuiltinRoleSkillMarkdown }
