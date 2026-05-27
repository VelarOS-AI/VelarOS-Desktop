import { z } from 'zod'

import {
  structureToolDescriptionForModel as toolDescription,
} from '@velaros/core/utils/ToolDescription'

import {
  BrowserArtifactReadCapability,
  BrowserArtifactWriteCapability,
  BrowserControlCapability,
} from './Capabilities'
import {
  generateBrowserRecipeSkeleton,
  generateBrowserRecipeSkeletonFromSnapshot,
  readBrowserRecipeRun,
  readBrowserRecipeSkeleton,
  rerunBrowserRecipeFromRun,
} from './RecipeArtifacts'
import { runBrowserRecipeSkeleton } from './RecipeRun'
import type { VelaTool } from './Types'

/** 基于当前页面生成 recipe skeleton 的工具。 */
const browserGenerateRecipeSkeleton: VelaTool<{
  name?: string
  saveSnapshot?: boolean
  snapshotName?: string
  overwriteSnapshot?: boolean
  maxTextChars?: number
  overwrite?: boolean
  template?: 'login' | 'search' | 'pagination' | 'form_submit'
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '基于当前页面生成一个最小 recipe skeleton，并保存到当前网站工区的 recipes/ 目录。' +
      '适合在页面稳定后先沉淀候选流程步骤，再逐步补全成可执行自动化脚本。' +
      '可通过 template 选择预设模板（login/search/pagination/form_submit），自动在首部插入常用步骤骨架。',
  }),
  schema: z.object({
    name: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('可选 recipe 名字；默认根据当前页面 URL 生成'),
    saveSnapshot: z
      .boolean()
      .optional()
      .describe('生成 skeleton 前是否同步保存页面 snapshot；默认 true'),
    snapshotName: z
      .string()
      .min(1)
      .max(120)
      .optional()
      .describe('saveSnapshot=true 时可指定 snapshot 名字'),
    overwriteSnapshot: z
      .boolean()
      .optional()
      .describe('saveSnapshot=true 时是否覆盖同名 snapshot；默认 true'),
    maxTextChars: z
      .number()
      .int()
      .positive()
      .max(100000)
      .optional()
      .describe('生成 skeleton 时最多读取多少正文字符'),
    overwrite: z.boolean().optional().describe('目标文件已存在时是否允许覆盖'),
    template: z
      .enum(['login', 'search', 'pagination', 'form_submit'])
      .optional()
      .describe(
        'C3: 预设模板。login=登录、search=搜索、pagination=翻页、form_submit=表单提交；选定后自动在首部插入对应步骤骨架'
      ),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  // 具体流程放在 ArtifactHelper：inspect 页面 -> 可选保存 snapshot -> 保存 recipe。
  execute: generateBrowserRecipeSkeleton,
}

/** 基于已保存页面快照生成 recipe skeleton 的工具。 */
const browserGenerateRecipeSkeletonFromSnapshot: VelaTool<{
  path: string
  name?: string
  overwrite?: boolean
  template?: 'login' | 'search' | 'pagination' | 'form_submit'
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '从当前网站工区 pages/ 下已保存的页面快照生成 recipe skeleton。' +
      '适合复用自动快照或历史页面结构，不需要重新访问页面。' +
      '可通过 template 选择预设模板（login/search/pagination/form_submit），自动在首部插入常用步骤骨架。',
  }),
  schema: z.object({
    path: z.string().min(1).describe('当前网站浏览器工区内 pages/xxx.json 形式的页面快照路径'),
    name: z.string().min(1).max(120).optional().describe('可选 recipe 名字；默认根据快照 URL 生成'),
    overwrite: z.boolean().optional().describe('目标 recipe 已存在时是否允许覆盖'),
    template: z
      .enum(['login', 'search', 'pagination', 'form_submit'])
      .optional()
      .describe('C3: 预设模板；选定后自动在首部插入对应步骤骨架'),
  }),
  permissions: ['fs:read', 'fs:write'],
  capabilities: BrowserArtifactWriteCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  // helper 会校验 snapshot 路径和当前站点同源。
  execute: generateBrowserRecipeSkeletonFromSnapshot,
}

/** 读取并预览 recipe skeleton，不执行页面动作。 */
const browserReadRecipeSkeleton: VelaTool<{
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '读取并预览当前网站工区 recipes/ 下的 recipe skeleton。' +
      '会返回输入 schema、可执行步骤计划和缺失输入；只读当前网站 recipe，不执行页面动作。',
  }),
  schema: z.object({
    path: z
      .string()
      .min(1)
      .describe('当前网站浏览器工区内 recipes/xxx.json 形式的 recipe skeleton 路径'),
    inputs: z
      .record(z.string(), z.string())
      .optional()
      .describe('可选，用于预览哪些步骤 ready、哪些输入缺失'),
    maxSteps: z.number().int().positive().max(50).optional().describe('最多预览多少个可执行步骤'),
  }),
  permissions: ['fs:read'],
  capabilities: BrowserArtifactReadCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  // 只读预览可并发；不会修改页面或写 artifact。
  execute: readBrowserRecipeSkeleton,
}

/** 执行或 dryRun 预检 recipe skeleton。 */
const browserRunRecipeSkeleton: VelaTool<{
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
  dryRun?: boolean
  stopOnMiss?: boolean
  saveRun?: boolean
  saveSnapshots?: boolean
  runName?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '执行当前网站工区 recipes/ 下的最小 recipe skeleton。' +
      '只执行 fill_field、click_action 和带 target 的 follow_link 步骤；不会读取普通 workspace，也不会运行任意脚本。' +
      'dryRun=false（默认）会真正执行页面操作（点击、输入、表单提交），操作不可撤销；首次执行新 recipe 时建议先传 dryRun=true 做预检，确认步骤无误后再真实执行。',
  }),
  schema: z.object({
    path: z
      .string()
      .min(1)
      .describe('当前网站浏览器工区内 recipes/xxx.json 形式的 recipe skeleton 路径'),
    inputs: z
      .record(z.string(), z.string())
      .optional()
      .describe('按 skeleton input.name 传入的字段值'),
    maxSteps: z.number().int().positive().max(50).optional().describe('最多执行多少个可执行步骤'),
    dryRun: z
      .boolean()
      .optional()
      .describe('只预检 recipe，不执行页面动作，也不写入 runs/；默认 false'),
    stopOnMiss: z.boolean().optional().describe('target 未命中时是否停止；默认 true'),
    saveRun: z.boolean().optional().describe('是否把执行记录保存到当前网站工区 runs/；默认 true'),
    saveSnapshots: z
      .boolean()
      .optional()
      .describe('真实执行时是否保存 before/after 页面快照并写入 run record；默认 true'),
    runName: z.string().min(1).max(120).optional().describe('保存 run artifact 时使用的可选名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  // run helper 负责输入校验、顺序执行、snapshot 和 run record。
  execute: runBrowserRecipeSkeleton,
}

/** 读取历史 recipe 运行记录。 */
const browserReadRecipeRun: VelaTool<{
  path: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '读取当前网站工区 runs/ 下的 recipe 运行记录。' +
      '用于查看上次执行的 step 结果、before/after snapshot、缺失输入和 run artifact 元数据。',
  }),
  schema: z.object({
    path: z.string().min(1).describe('当前网站浏览器工区内 runs/xxx.json 形式的运行记录路径'),
  }),
  permissions: ['fs:read'],
  capabilities: BrowserArtifactReadCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => true,
  // 只读当前站点 runs/ 下的记录。
  execute: readBrowserRecipeRun,
}

/** 从历史 run record 中解析 recipePath 并重跑。 */
const browserRerunRecipeFromRun: VelaTool<{
  path: string
  inputs?: Record<string, string>
  maxSteps?: number
  dryRun?: boolean
  stopOnMiss?: boolean
  saveRun?: boolean
  saveSnapshots?: boolean
  runName?: string
}> = {
  description: toolDescription({
    categoryId: 'browser',
    description:
      '从当前网站工区 runs/ 运行记录中读取 recipePath，并重新执行对应 recipe。' +
      '运行记录不会保存敏感输入值，重跑时需要显式传 inputs；仍会做当前网站同源校验。',
  }),
  schema: z.object({
    path: z.string().min(1).describe('当前网站浏览器工区内 runs/xxx.json 形式的运行记录路径'),
    inputs: z
      .record(z.string(), z.string())
      .optional()
      .describe('重跑时按 recipe input.name 传入的字段值'),
    maxSteps: z.number().int().positive().max(50).optional().describe('最多执行多少个可执行步骤'),
    dryRun: z.boolean().optional().describe('只预检，不执行页面动作；默认 false'),
    stopOnMiss: z.boolean().optional().describe('target 未命中时是否停止；默认 true'),
    saveRun: z.boolean().optional().describe('是否保存新的 run artifact；默认 true'),
    saveSnapshots: z.boolean().optional().describe('是否保存 before/after 页面快照；默认 true'),
    runName: z.string().min(1).max(120).optional().describe('保存新 run artifact 时使用的可选名称'),
  }),
  permissions: ['network', 'fs:read', 'fs:write'],
  capabilities: BrowserControlCapability,
  isAvailable: (ctx) => ctx.browser.isActive(),
  isConcurrencySafe: () => false,
  // 重跑不复用历史输入，调用方必须重新传 inputs。
  execute: rerunBrowserRecipeFromRun,
}

/** recipe 自动化工具出口。 */
const browserRecipeTools = {
  browser_generate_recipe_skeleton: browserGenerateRecipeSkeleton,
  browser_generate_recipe_skeleton_from_snapshot: browserGenerateRecipeSkeletonFromSnapshot,
  browser_read_recipe_skeleton: browserReadRecipeSkeleton,
  browser_run_recipe_skeleton: browserRunRecipeSkeleton,
  browser_read_recipe_run: browserReadRecipeRun,
  browser_rerun_recipe_from_run: browserRerunRecipeFromRun,
}

export { browserRecipeTools }
