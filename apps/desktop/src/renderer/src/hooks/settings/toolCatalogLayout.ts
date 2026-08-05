import type { ToolCategoryId } from '@velaros-ai/agent/protocol'

import type { MessageKey } from '@/i18n'

/**
 * 设置页工具目录的**展示布局**：哪些运行时分类拼成一张卡、卡内怎么分组、组叫什么。
 *
 * **这里只排版，不定义身份。** `ToolCategoryId` 是审批门 / 空间配方 / mod 声明共用的承重墙，
 * 展示层再怎么重排也不许新增、改写或吞掉一个分类 id；卡片和分组的 id 是本模块自造的展示概念，
 * 除了做 React key 和 i18n 查表以外没有任何运行时含义。
 *
 * 布局表漏配的后果被限死成「排在最后」，不会是「从目录里消失」：
 * 新分类由 {@link ToolCatalogCardSpecs} 之外的兜底循环收。
 */

/**
 * 卡内分组方式。
 *
 * - `flat`：不分组，一张卡一列工具（分类本身已经足够小）。
 * - `by-category`：每个成员运行时分类各成一组，组名直接复用分类文案。
 *
 * 从前还有一档 `by-name`：用工具名规则表把 `general`（36 个）与 `browser`（41 个）两个巨类
 * 切成可读的组。运行时分类拆细之后这两张规则表逐组对上了真实分类，留着就是第二份会腐烂的
 * 归属声明——已整档删除。
 */
type ToolCatalogCardLayout = { kind: 'flat' } | { kind: 'by-category' }

interface ToolCatalogCardSpec {
  /** 卡身份，同时是卡片文案的查表 id（走既有 `tools.categoryLabels` / `categoryDescriptions`）。 */
  id: ToolCategoryId
  /** 参与这张卡的运行时分类；顺序即组顺序，也是组内工具的排布顺序。 */
  categoryIds: readonly ToolCategoryId[]
  /** 合并后语义已经不等于任何单个运行时分类时，用它覆盖卡标题。 */
  titleKey?: MessageKey
  descriptionKey?: MessageKey
  layout: ToolCatalogCardLayout
}

/**
 * 卡片表，顺序即设置页的展示顺序。
 *
 * 排序judgment：先按「日常最常翻」排（通用 / 浏览器 / 项目 / 系统），再是领域能力。
 * 从前是按 `ToolCategoryId` 字母序渲染的，于是「桌面控制」排第二、「联网」排最后，
 * 而单工具分类各占一张卡——卡数比信息量多，正是这次要拆掉的。
 *
 * 通用卡与浏览器卡曾用 `by-name` 规则表把两个巨类切成组；运行时分类拆细之后
 * （general → 控制面四页 + 桌宠 + 联网，browser → 七页）**分组即分类**，
 * 规则表整张退役——展示形态不变，但组的边界从此与「按类换入」的边界逐字一致。
 */
const ToolCatalogCardSpecs: readonly ToolCatalogCardSpec[] = [
  {
    // 卡身份借控制面第一页；语义是六页之和，故标题/描述走 bundle 文案覆盖。
    id: 'agent-control',
    categoryIds: ['agent-control', 'context', 'planning', 'interaction', 'web', 'pet'],
    titleKey: 'tools.bundleLabels.controlPlane',
    descriptionKey: 'tools.bundleDescriptions.controlPlane',
    layout: { kind: 'by-category' },
  },
  {
    // `browser` 是虚拟 bundle（无工具条目），标题/描述直接查它自己的分类文案。
    id: 'browser',
    categoryIds: [
      'browser-core',
      'browser-session',
      'browser-observe',
      'browser-network',
      'browser-events',
      'browser-files',
      'browser-advanced',
    ],
    layout: { kind: 'by-category' },
  },
  {
    id: 'project',
    // development-code 只有一个工具，但它是项目空间的能力，跟着项目卡走而不是自己开一张。
    categoryIds: ['project-files', 'project-changes', 'project-execution', 'development-code'],
    layout: { kind: 'by-category' },
  },
  {
    id: 'system',
    // computer-control 是插件式桌面控制，语义上就是系统空间的一个职责包。
    categoryIds: [
      'system-files',
      'system-execution',
      'system-processes',
      'system-desktop',
      'computer-control',
    ],
    layout: { kind: 'by-category' },
  },
  {
    id: 'memory',
    categoryIds: ['memory', 'knowledge'],
    titleKey: 'tools.bundleLabels.memoryKnowledge',
    descriptionKey: 'tools.bundleDescriptions.memoryKnowledge',
    layout: { kind: 'by-category' },
  },
  { id: 'office', categoryIds: ['office'], layout: { kind: 'flat' } },
  { id: 'scheduling', categoryIds: ['scheduling'], layout: { kind: 'flat' } },
  { id: 'game', categoryIds: ['game'], layout: { kind: 'flat' } },
]

export { ToolCatalogCardSpecs }
export type { ToolCatalogCardSpec }
