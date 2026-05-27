import { z } from 'zod'

import { decideToolCategoryAccess } from '@velaros/agent-runtime'
import {
  getPromptFeatureLabel,
  getPromptFeatureManifest,
  isOfficePromptFeature,
  normalizePromptFeatures,
  PluginPromptFeatures,
} from '@velaros/core/constants/promptFeatures'
import {
  DefaultEnabledToolCategories,
  expandWorkspaceBundleInCategoryList,
  ToolCategoryDefinitions,
} from '@velaros/core/constants/toolCategories'

import type {
  CapabilityAutoApprovalNotice,
  ChatPromptFeatureId,
  ToolCategoryId,
} from '@shared/types'

import {
  renderParameterDescription as parameterDescription,
  structureToolDescriptionForModel as toolDescription,
} from '../../ToolDescription'
import type { ToolContext, VelaTool } from '../../ToolTypes'
import { ENABLE_TOOL_CATEGORIES_SCHEMA_HINT, PluginBackedToolCategoryIds, PluginFeatureDescriptions, PluginIntentFeatureMap, buildCapabilityAutoApprovalNotice, buildPluginEntries, disableToolCategoriesSchema, enableToolCategoriesSchema, formatCategoryLineForConfirmation, formatEnableToolConfirmationMessage, groupAvailableToolEntries, groupToolMapEntries, inactivePluginIntentSchema, isPluginBackedToolCategory, isPromptFeatureEffectivelyEnabled, listAvailableToolsSchema, listInactivePluginsSchema, loadToolSchemasSchema, parseToolMapCursor, pluginPromptFeatureSchema, selectSuggestedPromptFeatures, summarizeToolCategoriesForModel, toolCategorySchema, toolMapCategorySchema, viewToolMapSchema } from './Categories'
import type { AvailableToolEntry, DisableToolCategoriesInput, EnableToolCategoriesInput, InactivePluginIntent, ListAvailableToolsInput, ListInactivePluginsInput, LoadToolSchemasInput, ViewToolMapEntry, ViewToolMapInput } from './Categories'

const viewToolMap: VelaTool<ViewToolMapInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '分页查看非插件按需工具索引。',
    suitable: ['需要查找可申请的按需分类或已启用分类里的工具名。'],
    forbidden: ['不要用它推断工具参数结构。'],
    usage: ['可传 categoryIds、toolNamePrefix、limit、cursor。'],
    examples: ['查看工作区工具名：view_tool_map({ categoryIds: ["workspace-inspect"], limit: 40 })。'],
    notes: ['只返回 categoryId、toolNames 和 requestableCategoryIds，不含参数。'],
  }),
  schema: viewToolMapSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async ({ categoryIds = [], toolNamePrefix, limit = 80, cursor }, ctx) => {
    const allCategories = ctx.listToolCategories('all')
    const categoryFilter = categoryIds.isEmpty ? null : new Set<ToolCategoryId>(categoryIds)
    const normalizedPrefix = toolNamePrefix?.trim()
    // 全局分类始终在 schema 中；插件分类只能由用户手动开启，也不列入 enable_tool_categories 索引。
    const requestableNonPluginCategories = allCategories.filter(
      (entry) =>
        entry.category.requiresExplicitEnable &&
        !isPluginBackedToolCategory(entry.category.id) &&
        (!categoryFilter || categoryFilter.has(entry.category.id))
    )

    const enabledCategories = requestableNonPluginCategories.filter((entry) => entry.enabled)
    const filteredEnabledEntries = enabledCategories.flatMap((entry) =>
      entry.tools
        .map((tool) => ({ categoryId: entry.category.id, toolName: tool.name }))
        .filter((entry) => !normalizedPrefix || entry.toolName.startsWith(normalizedPrefix))
    )
    const offset = parseToolMapCursor(cursor)
    const pageEntries = filteredEnabledEntries.slice(offset, offset + limit)
    const nextOffset = offset + pageEntries.length
    const requestableCategories = requestableNonPluginCategories.filter(
      (entry) =>
        !entry.enabled &&
        entry.tools.some((tool) => !normalizedPrefix || tool.name.startsWith(normalizedPrefix))
    )

    return {
      viewMapHint:
        '本结果不含分类或工具的说明与参数结构；缺分类用 enable_tool_categories，已知工具名但 schema 未暴露用 load_tool_schemas。插件缺失时用 list_inactive_plugins 查询。hasMore=true 时用 nextCursor 继续翻页。',
      filters: {
        categoryIds,
        toolNamePrefix: normalizedPrefix ?? null,
        limit,
        cursor: cursor ?? null,
      },
      page: {
        returnedToolCount: pageEntries.length,
        totalToolCount: filteredEnabledEntries.length,
        hasMore: nextOffset < filteredEnabledEntries.length,
        nextCursor: nextOffset < filteredEnabledEntries.length ? String(nextOffset) : null,
      },
      enabled: groupToolMapEntries(pageEntries),
      requestableCategoryIds: requestableCategories.map((entry) => entry.category.id),
    }
  },
}

const listAvailableTools: VelaTool<ListAvailableToolsInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '分页列出当前上下文真实可用的工具清单，可按分类、工具名前缀过滤，并可省略说明以节省上下文。' +
      '用户询问“你能用哪些工具/工具列表/有哪些能力”时必须先调用本工具；只能根据返回值回答，不要编造未返回的工具名。',
    suitable: [
      '回答用户询问当前可用工具、核对某类工具是否已暴露、或在调用前确认工具名。',
      '当前可见工具很多时，用 categoryIds/toolNamePrefix/limit/cursor 分页缩小返回。',
    ],
    forbidden: [
      '不要把未返回的工具说成可用；不要用本工具推断参数结构，参数只看本轮 schema 或 load_tool_schemas 后的 schema。',
    ],
    usage: [
      '无参数调用会返回第一页当前可见工具；hasMore=true 时用 nextCursor 继续翻页。',
      '只需要工具名时传 includeDescriptions=false；需要尚未启用的按需分类索引用 view_tool_map。',
    ],
    examples: [
      '查看所有可见工具第一页：{}',
      '查看工作区读取相关工具：{ "categoryIds": ["workspace-inspect"], "toolNamePrefix": "velaros_workspace_read", "limit": 20 }',
    ],
    notes: ['只能根据返回值回答当前可用工具。'],
  }),
  schema: listAvailableToolsSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    { categoryIds = [], toolNamePrefix, limit = 80, cursor, includeDescriptions = true },
    ctx
  ) => {
    const visibleToolNames = ctx.getCurrentVisibleToolNames?.()
    const visibleToolSet =
      visibleToolNames && !visibleToolNames.isEmpty ? new Set(visibleToolNames) : null
    const categoryFilter = categoryIds.isEmpty ? null : new Set<ToolCategoryId>(categoryIds)
    const normalizedPrefix = toolNamePrefix?.trim()
    const availableToolEntries = ctx
      .listToolCategories('enabled')
      .filter((entry) => !categoryFilter || categoryFilter.has(entry.category.id))
      .flatMap((entry) =>
        entry.tools
          .filter((tool) => !visibleToolSet || visibleToolSet.has(tool.name))
          .filter((tool) => !normalizedPrefix || tool.name.startsWith(normalizedPrefix))
          .map((tool) => ({
            categoryId: entry.category.id,
            label: entry.category.label,
            name: tool.name,
            description: tool.description.replace(/\s+/g, ' ').trim(),
          }))
      )
    const offset = parseToolMapCursor(cursor)
    const pageEntries = availableToolEntries.slice(offset, offset + limit)
    const nextOffset = offset + pageEntries.length

    return {
      filters: {
        categoryIds,
        toolNamePrefix: normalizedPrefix ?? null,
        limit,
        cursor: cursor ?? null,
        includeDescriptions,
      },
      page: {
        returnedToolCount: pageEntries.length,
        totalToolCount: availableToolEntries.length,
        hasMore: nextOffset < availableToolEntries.length,
        nextCursor: nextOffset < availableToolEntries.length ? String(nextOffset) : null,
      },
      categories: groupAvailableToolEntries(pageEntries, { includeDescriptions }),
      toolCount: pageEntries.length,
      message:
        '这是当前上下文真实可见工具的分页清单；若工具不在已读取页面中，不要声称可用，hasMore=true 时用 nextCursor 继续翻页。工具参数请读取本轮工具 schema；已知工具名但 schema 未暴露时用 load_tool_schemas。',
    }
  },
}

const loadToolSchemas: VelaTool<LoadToolSchemasInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '按工具名请求后续轮次注入具体工具 schema，并把这些工具加入运行模式预算保护。' +
      '适合已经通过 view_tool_map 定位到工具名，但当前 run profile/schema 预算没有暴露对应工具参数时使用。' +
      '本工具只做加载请求和轻量 manifest 返回，不返回完整参数 schema；调用后下一轮再按新的本轮工具 schema 使用目标工具。',
    suitable: ['compact/tiny 或工具很多时，先看 manifest，再只加载少量真正需要调用的工具 schema。'],
    forbidden: [
      '不要用来开启插件；不要猜工具名；不要一次加载整类工具。缺分类时用 enable_tool_categories，缺插件时用 list_inactive_plugins。',
    ],
    usage: [
      '从 view_tool_map.enabled[].toolNames 或 list_available_tools 返回里挑 1-8 个工具名，传 toolNames 和 reason；下一轮根据实际暴露的 schema 调用。',
    ],
    examples: [
      '需要 evidence pack 细节时：toolNames=["velaros_workspace_build_evidence"]。',
      '需要补丁事务时：toolNames=["velaros_workspace_prepare_edit","velaros_workspace_commit_edit"]。',
    ],
    notes: ['本工具只记录加载请求，下一轮再按实际暴露 schema 调用目标工具。'],
  }),
  schema: loadToolSchemasSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ toolNames, reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    const requestedToolNames = [...new Set(toolNames.map((name) => name.trim()).filter(Boolean))]
    const visibleToolNames = new Set(ctx.getCurrentVisibleToolNames?.() ?? [])
    const toolCategoryByName = new Map<string, ToolCategoryId>()
    for (const entry of ctx.listToolCategories('all')) {
      for (const tool of entry.tools) {
        toolCategoryByName.set(tool.name, entry.category.id)
      }
    }

    const knownToolNames = requestedToolNames.filter((name) => toolCategoryByName.has(name))
    const pluginToolNames = knownToolNames.filter((name) => {
      const categoryId = toolCategoryByName.get(name)
      return isPresent(categoryId) && isPluginBackedToolCategory(categoryId)
    })
    const loadableToolNames = knownToolNames.filter((name) => !pluginToolNames.includes(name))
    const alreadyVisibleToolNames = loadableToolNames.filter((name) => visibleToolNames.has(name))
    const loadedToolNames = loadableToolNames.filter((name) => !visibleToolNames.has(name))
    const missingToolNames = requestedToolNames.filter((name) => !toolCategoryByName.has(name))
    const activatedCategoryIds = [
      ...new Set(loadableToolNames.map((name) => toolCategoryByName.get(name)).filter(isPresent)),
    ]

    if (!activatedCategoryIds.isEmpty) {
      ctx.codingSession.enableToolCategories(activatedCategoryIds, reason)
    }
    if (!loadedToolNames.isEmpty) {
      ctx.codingSession.enableToolNames?.(loadedToolNames, reason)
    }

    return {
      requestedToolNames,
      loadedToolNames,
      alreadyVisibleToolNames,
      pluginToolNames,
      missingToolNames,
      activatedCategoryIds,
      nextTurnHint:
        loadedToolNames.isEmpty && !pluginToolNames.isEmpty
          ? '插件工具不能由模型自动加载；请先用 list_inactive_plugins 查询，再用 show_user_action_cards 请求用户手动开启插件。'
          : !pluginToolNames.isEmpty
            ? '已请求在下一轮注入非插件工具 schema；插件工具需先用 list_inactive_plugins 查询并请求用户手动开启。'
            : loadedToolNames.isEmpty && alreadyVisibleToolNames.length === loadableToolNames.length
              ? '这些工具已经在当前轮次可见；请直接按本轮 schema 调用。'
              : '已请求在下一轮注入这些工具 schema；下一轮只按实际暴露的工具 schema 调用。',
      message:
        missingToolNames.isEmpty && pluginToolNames.isEmpty
          ? '工具 schema 加载请求已记录。'
          : '部分工具名无法自动加载；请根据 missingToolNames/pluginToolNames 重新选择或请求用户开启插件。',
    }
  },
}

/** 查询当前未开启插件；展示卡片由 show_user_action_cards 负责。 */
const listInactivePlugins: VelaTool<ListInactivePluginsInput> = {
  description: toolDescription({
    categoryId: 'general',
    description:
      '分页查询当前对话尚未手动开启的插件 manifest，可按意图、插件 id、前缀过滤，并可省略说明以节省上下文。此工具只读，不会开启插件，也不会触发自动批准。' +
      '只有任务确实需要缺失插件时再用；例如网页/URL 操作用 browser，Office 产物用 office/document/spreadsheet/presentation/pdf，Widget 可有可无时不要主动推。' +
      '若需要让用户点击开启，请再调用 show_user_action_cards，并由模型自行决定 blocking=true/false 以及卡片文案、图标和动作参数；当前任务必须依赖插件时显式传 blocking=true。',
    suitable: [
      '需要确认 Browser Use、Office 或 Widget 插件是否已经开启，或需要给用户构造开启插件卡片前查询准确 prompt feature。',
      '插件清单很多或只需 id 时，用 pluginIds/pluginIdPrefix/limit/cursor/includeDescriptions 缩小返回。',
    ],
    forbidden: [
      '不要用它开启插件；不要在插件不属于当前任务硬依赖时主动推销；不要把未读取页面里的插件说成已确认可用。',
    ],
    usage: [
      '先按 intent 查询；hasMore=true 时用 nextCursor 继续翻页。只需要 prompt feature 时传 includeDescriptions=false。',
      '必须依赖缺失插件时，再用 show_user_action_cards 构造 blocking=true 的插件开启卡；可选插件用 blocking=false。',
    ],
    examples: [
      '网页任务：{ "intent": "browser", "limit": 5 }',
      '查看 Office 子插件 id：{ "intent": "all", "pluginIdPrefix": "office-", "includeDescriptions": false, "limit": 10 }',
    ],
    notes: ['本工具只读，不会开启插件。'],
  }),
  schema: listInactivePluginsSchema,
  permissions: [],
  isConcurrencySafe: () => true,
  execute: async (
    {
      intent = 'all',
      pluginIds = [],
      pluginIdPrefix,
      includeEnabled = false,
      includeDescriptions = true,
      limit = 20,
      cursor,
    },
    ctx
  ) => {
    const enabledFeatures = new Set(ctx.codingSession.getEnabledPromptFeatures?.() ?? [])
    const requestedPluginIds = normalizePromptFeatures(pluginIds)
    const normalizedPrefix = pluginIdPrefix?.trim()
    const features = requestedPluginIds.isEmpty ? PluginIntentFeatureMap[intent] : requestedPluginIds
    const plugins = buildPluginEntries(features, enabledFeatures, includeEnabled).filter(
      (plugin) => !normalizedPrefix || plugin.id.startsWith(normalizedPrefix)
    )
    const offset = parseToolMapCursor(cursor)
    const pagePlugins = plugins.slice(offset, offset + limit)
    const nextOffset = offset + pagePlugins.length
    const inactiveFeatures = pagePlugins.filter((plugin) => !plugin.enabled).map((plugin) => plugin.id)
    const totalInactivePluginCount = plugins.filter((plugin) => !plugin.enabled).length
    const suggestedPromptFeatures =
      normalizedPrefix || !requestedPluginIds.isEmpty
        ? inactiveFeatures
        : selectSuggestedPromptFeatures(intent, inactiveFeatures)

    return {
      filters: {
        intent,
        pluginIds: requestedPluginIds,
        pluginIdPrefix: normalizedPrefix ?? null,
        includeEnabled,
        includeDescriptions,
        limit,
        cursor: cursor ?? null,
      },
      intent,
      plugins: pagePlugins.map((plugin) => ({
        id: plugin.id,
        label: plugin.label,
        description: toOptional(includeDescriptions ? plugin.description : undefined),
        toolCategoryIds: plugin.toolCategoryIds,
        enabled: plugin.enabled,
      })),
      page: {
        returnedPluginCount: pagePlugins.length,
        totalPluginCount: plugins.length,
        totalInactivePluginCount,
        hasMore: nextOffset < plugins.length,
        nextCursor: nextOffset < plugins.length ? String(nextOffset) : null,
      },
      inactivePluginIds: inactiveFeatures,
      suggestedPromptFeatures,
      message: totalInactivePluginCount === 0
        ? '当前筛选范围内的插件都已经开启；请直接使用本轮已暴露的具体工具。'
        : '这些插件尚未开启。若当前任务必须依赖它们，请调用 show_user_action_cards 构造用户动作卡片，并显式传 blocking=true；不要尝试自动开启。hasMore=true 时用 nextCursor 继续翻页。',
    }
  },
}

/** 申请启用按需非插件工具类别。 */
const enableToolCategories: VelaTool<EnableToolCategoriesInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '申请加载非插件按需工具分类。',
    suitable: ['当前任务需要尚未启用的非插件工具分类。'],
    forbidden: ['不要用它开启 Office、Browser Use 或 Widget 插件。'],
    protocol: ['先用 view_tool_map 确认分类；再申请 categories；获批后按本轮 schema 使用具体工具。'],
    usage: ['传 categories 和 reason。'],
    examples: ['申请工作区工具：enable_tool_categories({ categories: ["workspace"], reason: "需要读取并修改项目文件" })。'],
    notes: ['项目 workspace 工具在进入项目工作区后通常会自动启用。'],
  }),
  schema: enableToolCategoriesSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ categories = [], reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()
    const skippedPluginCategories = categories.filter(isPluginBackedToolCategory)
    const rawToolCategoryRequest = [
      ...new Set(categories.filter((categoryId) => !isPluginBackedToolCategory(categoryId))),
    ]
    const requestedCategories = expandWorkspaceBundleInCategoryList(rawToolCategoryRequest)
    const enabledCategoriesBefore = ctx.codingSession.getEnabledToolCategories()
    const enabledPromptFeaturesBefore = ctx.codingSession.getEnabledPromptFeatures?.() ?? []

    if (requestedCategories.isEmpty) {
      return {
        enabled: false,
        approved: false,
        autoApproved: false,
        pluginActivationRequired: !skippedPluginCategories.isEmpty,
        reason,
        skippedCategories: [],
        skippedPluginCategories,
        enabledCategories: enabledCategoriesBefore,
        enabledPromptFeatures: enabledPromptFeaturesBefore,
        categories: summarizeToolCategoriesForModel(ctx),
        toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
        message: !skippedPluginCategories.isEmpty
          ? '插件能力不能由模型自动开启。请先用 list_inactive_plugins 查询，再用 show_user_action_cards 构造用户动作卡片。'
          : '没有可加载的非插件工具分类。',
      }
    }

    // 若类别和 feature 都已启用，直接返回，避免重复弹确认。
    const alreadyEnabled =
      !!requestedCategories.length &&
      requestedCategories.every((categoryId) => enabledCategoriesBefore.includes(categoryId))

    if (alreadyEnabled) {
      return {
        enabled: false,
        approved: true,
        reason,
        skippedCategories: [],
        enabledCategories: enabledCategoriesBefore,
        enabledPromptFeatures: enabledPromptFeaturesBefore,
        categories: summarizeToolCategoriesForModel(ctx),
        toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
        message: '请求的工具分类已为当前对话启用，无需重复加载；请直接调用对应具体工具继续执行。',
      }
    }

    let autoApproved = false
    let capabilityAutoApprovalNotice: Nullable<CapabilityAutoApprovalNotice> = null

    // 有 execution 时走统一确认流程，让用户决定是否加载能力。
    if (ctx.execution) {
      const decision = await ctx.execution.awaitConfirmationDecision(
        formatEnableToolConfirmationMessage({
          rawCategoryRequest: rawToolCategoryRequest,
          reason,
        }),
        ctx.abortSignal,
        { approvalRisk: 'low' }
      )
      autoApproved = isTrue(decision.autoApproved)
      capabilityAutoApprovalNotice = autoApproved
        ? buildCapabilityAutoApprovalNotice({
            categories: requestedCategories,
            promptFeatures: [],
            reason,
          })
        : null

      if (!decision.approved) {
        return {
          enabled: false,
          approved: false,
          autoApproved,
          reason,
          skippedCategories: requestedCategories,
          enabledCategories: ctx.codingSession.getEnabledToolCategories(),
          enabledPromptFeatures: ctx.codingSession.getEnabledPromptFeatures?.() ?? [],
          categories: summarizeToolCategoriesForModel(ctx),
          toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
          message: decision.message || '用户拒绝了工具分类加载请求。',
        }
      }
    }

    // 再按运行时状态过滤：browser 隔离、缺失工作区、target 锁定等都在这里生效。
    const decisions = requestedCategories.map((categoryId) => ({
      categoryId,
      decision: decideToolCategoryAccess(categoryId, {
        roleId: ctx.role.id,
        browserModeActive: ctx.isBrowserModeActive(),
        hasWorkspaceRoot: ctx.hasWorkspaceRoot(),
      }),
    }))
    const enabledNow = decisions
      .filter((entry) => entry.decision.allowed)
      .map((entry) => entry.categoryId)
    const skippedCategories = requestedCategories.filter(
      (categoryId) => !enabledNow.includes(categoryId)
    )
    // skippedReasons 用于生成更具体的用户可读信息。
    const skippedReasons = new Set(
      decisions
        .map((entry) => entry.decision.reason)
        .filter((value): value is NonNullable<typeof value> => !!value)
    )
    // 只把 runtime 决策允许的类别写入 session。
    const enabledCategories = ctx.codingSession.enableToolCategories(enabledNow, reason)
    const enabledPromptFeatures = ctx.codingSession.getEnabledPromptFeatures?.() ?? []
    // Office 总类或细分能力成功后记录 session 级批准，后续不再反复申请。
    if (enabledNow.includes('office')) {
      ctx.codingSession.grantSessionToolCategoryApproval?.('office', reason)
    }

    return {
      enabled: !enabledNow.isEmpty,
      approved: true,
      autoApproved,
      capabilityAutoApprovalNotice,
      reason,
      skippedCategories,
      enabledCategories,
      enabledPromptFeatures,
      categories: summarizeToolCategoriesForModel(ctx),
      toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
      message: !skippedCategories.isEmpty
        ? skippedReasons.has('browser-mode-isolation')
          ? '部分分类未启用：当前角色处于 browser mode，系统控制与普通工作区分类已隔离。'
          : '部分分类未启用：当前还没有激活工作区，请先添加或切换工作区。'
        : '请求的非插件工具分类已为当前对话启用。',
    }
  },
}

/** 卸载已加载的按需工具分类或插件 promptFeatures（默认类别会被跳过并在 skippedProtectedCategories 中列出）。 */
const disableToolCategories: VelaTool<DisableToolCategoriesInput> = {
  description: toolDescription({
    categoryId: 'general',
    description: '卸载本会话已加载的按需能力。',
    suitable: ['不再需要某些按需工具分类或插件 prompt feature。'],
    forbidden: ['不要尝试卸载 general 等默认保护类别。'],
    usage: ['传 categories、promptFeatures 中至少一类，并说明 reason。'],
    examples: ['卸载工作区工具：disable_tool_categories({ categories: ["workspace"], reason: "任务已结束" })。'],
    notes: ['卸载后对应工具会从后续工具列表移除。'],
  }),
  schema: disableToolCategoriesSchema,
  permissions: [],
  isConcurrencySafe: () => false,
  execute: async ({ categories = [], promptFeatures = [], reason }, ctx) => {
    ctx.abortSignal.throwIfAborted()

    const requestedPromptFeatures = normalizePromptFeatures(promptFeatures)
    const expandedCategories = expandWorkspaceBundleInCategoryList([...categories])
    const protectedSet = new Set(DefaultEnabledToolCategories)
    const skippedProtectedCategories = [
      ...new Set(expandedCategories.filter((id) => protectedSet.has(id))),
    ]
    const categoriesToDisable = expandedCategories.filter((id) => !protectedSet.has(id))

    const enabledCategoriesBefore = new Set(ctx.codingSession.getEnabledToolCategories())
    const enabledPromptFeaturesBefore = new Set(
      ctx.codingSession.getEnabledPromptFeatures?.() ?? []
    )

    const categoriesRemoved = categoriesToDisable.filter((id) => enabledCategoriesBefore.has(id))
    const featuresRemoved = requestedPromptFeatures.filter((f) =>
      enabledPromptFeaturesBefore.has(f)
    )
    const skippedCategoriesNotEnabled = categoriesToDisable.filter(
      (id) => !enabledCategoriesBefore.has(id)
    )
    const skippedPromptFeaturesNotEnabled = requestedPromptFeatures.filter(
      (f) => !enabledPromptFeaturesBefore.has(f)
    )

    if (!categoriesRemoved.isEmpty) {
      ctx.codingSession.disableToolCategories(categoriesRemoved, reason)
    }
    const enabledPromptFeaturesAfter =
      requestedPromptFeatures.length && ctx.codingSession.disablePromptFeatures
        ? ctx.codingSession.disablePromptFeatures(requestedPromptFeatures, reason)
        : (ctx.codingSession.getEnabledPromptFeatures?.() ?? [])

    const disabledSomething = !categoriesRemoved.isEmpty || !featuresRemoved.isEmpty

    return {
      disabled: disabledSomething,
      reason,
      skippedProtectedCategories,
      skippedCategoriesNotEnabled,
      skippedPromptFeaturesNotEnabled,
      enabledCategories: ctx.codingSession.getEnabledToolCategories(),
      enabledPromptFeatures: enabledPromptFeaturesAfter,
      categories: summarizeToolCategoriesForModel(ctx),
      toolMapHint: ENABLE_TOOL_CATEGORIES_SCHEMA_HINT,
      message: disabledSomething
        ? '已按请求卸载对应按需工具分类或插件标记（受保护或未启用的项见 skipped 字段）。'
        : skippedProtectedCategories.length === expandedCategories.length &&
            !requestedPromptFeatures.length
          ? '请求的分类均为默认受保护类别，未卸载任何工具分类；若还需收回插件能力请填写 promptFeatures。'
          : categoriesToDisable.isEmpty && !requestedPromptFeatures.length
            ? '没有可卸载的分类或插件项。'
            : '请求的类别或插件当前本就未启用，无需卸载。',
    }
  },
}
const categoriesTools = {
  list_available_tools: listAvailableTools,
  view_tool_map: viewToolMap,
  load_tool_schemas: loadToolSchemas,
  list_inactive_plugins: listInactivePlugins,
  enable_tool_categories: enableToolCategories,
  disable_tool_categories: disableToolCategories,
}

export { categoriesTools }
