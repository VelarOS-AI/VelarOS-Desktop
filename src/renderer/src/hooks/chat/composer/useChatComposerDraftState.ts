import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ChatPromptFeatureId, RunProfileSelectionId } from '@velaros-ai/agent/protocol'
import type { ReasoningLevel } from '@velaros-ai/agent/protocol'
import type { BrowserElementSelection } from '@velaros-ai/browser/core/contracts'
import { isBlank, isEmpty, isFunction, isTrue } from '@velaros-ai/core'
import type { ChatInputSelectionRange } from '@velaros-ai/ui/conversation/composer'

import { clampChatComposerInput } from '@utils/chat/chatComposerLimits'
import type { ChatVirtualPasteReference } from '@utils/chat/chatVirtualPasteReferences'

import { normalizeChatComposerThinkingPreference } from './chatComposerThinkingPreference.pure'

/**
 * 外部引擎会话的输入区选择（模型 / 推理档 / 语气 / 审批档）。
 *
 * 与 `runProfile` / `thinkingDepth` **刻意分开一格**：那两格是 Velar 执行链的参数，外部引擎一个
 * 都不读。共用会让 engine 会话看起来配好了档、实际全丢（真机截图就是这个形态）。
 * 值是引擎自报的原样字符串，renderer 不做闭集校验——校验在方言层（它才知道自己那格是不是闭集）。
 *
 * **这里存的是「用户挑了什么」，不是「本轮真跑什么」**：换模型只写 model 那一格，旧模型的推理档
 * 会留在这里。生效值由 `resolveEngineComposerSelection` 按所选模型的取值域钳制后算出，渲染与发送
 * 共用那一份——所以切回旧模型时旧选择还在（粘滞），而界面显示的档永远等于真跑的档。
 */
export interface ComposerEngineOverridesState {
  model: Nullable<string>
  reasoningEffort: Nullable<string>
  personality: Nullable<string>
  approvalProfile: Nullable<string>
}

interface ComposerDraftState {
  files: File[]
  browserElementSelections: BrowserElementSelection[]
  /** 用户点掉的环境上下文 delta id；发送冻结时排除并随 receipt 推进 cursor。 */
  dismissedTurnContextDeltaIds: string[]
  input: string
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  /** 纯渲染偏好：不进入发送 payload，也不改变 thinkingDepth。 */
  showThinkingProcess: boolean
  promptFeatures: ChatPromptFeatureId[]
  /** 执行模式轴（与 promptFeatures 正交）：目标 / 计划各一格。 */
  goalMode: boolean
  planMode: boolean
  /** 仅对外部引擎会话有意义；Velar 执行链完全不读它。 */
  engineOverrides: ComposerEngineOverridesState
  selection: Nullable<ChatInputSelectionRange>
  selectedSkillIds: string[]
  virtualPasteReferences: ChatVirtualPasteReference[]
}

interface ComposerQueuedDraftLike {
  files: File[]
  browserElementSelections?: BrowserElementSelection[]
  runProfile: RunProfileSelectionId
  thinkingDepth: ReasoningLevel
  promptFeatures: ChatPromptFeatureId[]
  goalMode: boolean
  planMode: boolean
  selectedSkillIds: string[]
  virtualPasteReferences?: ChatVirtualPasteReference[]
  value: string
}

interface UseChatComposerDraftStateOptions {
  defaultGoalMode: boolean
  enabledSkillIds: string[]
  isAwaitingInput: boolean
  scopeId: string
}

interface UseChatComposerDraftStateReturn {
  addBrowserElementSelection: (selection: BrowserElementSelection) => void
  appendPrompt: (prompt: string) => void
  clearMessageDraft: () => void
  clearBrowserElementSelections: () => void
  dismissTurnContextDelta: (id: string) => void
  draft: ComposerDraftState
  enablePromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  mergeQueuedDraftToInput: (item: ComposerQueuedDraftLike) => void
  removeBrowserElementSelection: (id: string) => void
  replaceWithPrompt: (prompt: string) => void
  setFiles: (files: File[]) => void
  setInput: (input: string) => void
  setRunProfile: (profile: RunProfileSelectionId) => void
  setThinkingDepth: (depth: ReasoningLevel) => void
  setShowThinkingProcess: (visible: boolean) => void
  setPromptFeatures: (promptFeatures: ChatPromptFeatureId[]) => void
  setGoalMode: (enabled: boolean) => void
  setPlanMode: (enabled: boolean) => void
  setEngineOverride: (id: keyof ComposerEngineOverridesState, value: Nullable<string>) => void
  setSelection: (selection: ChatInputSelectionRange) => void
  setSelectedSkillIds: (selectedSkillIds: string[]) => void
  setVirtualPasteReferences: (references: ChatVirtualPasteReference[]) => void
}

let composerDraftsByScopeCache: Record<string, ComposerDraftState> = {}
const BrowserElementSelectionLimit = 6

function uniqueValues<T>(values: T[]): T[] {
  return [...new Set(values)]
}

function browserElementSelectionKey(selection: BrowserElementSelection): string {
  return [
    selection.url,
    selection.selector ?? '',
    selection.tagName,
    selection.text,
    selection.rect.x,
    selection.rect.y,
  ].join('|')
}

function normalizeBrowserElementSelections(
  selections: readonly BrowserElementSelection[] | undefined
): BrowserElementSelection[] {
  const latestByKey = new Map<string, BrowserElementSelection>()

  for (const selection of selections ?? []) {
    const key = browserElementSelectionKey(selection)
    latestByKey.delete(key)
    latestByKey.set(key, selection)
  }

  return [...latestByKey.values()].slice(-BrowserElementSelectionLimit)
}

function createEmptyComposerEngineOverrides(): ComposerEngineOverridesState {
  return { model: null, reasoningEffort: null, personality: null, approvalProfile: null }
}

function createEmptyComposerDraftState(
  input: {
    goalMode?: boolean
  } = {}
): ComposerDraftState {
  return {
    input: '',
    files: [],
    browserElementSelections: [],
    dismissedTurnContextDeltaIds: [],
    runProfile: 'balanced',
    thinkingDepth: 'medium',
    showThinkingProcess: true,
    promptFeatures: [],
    goalMode: isTrue(input.goalMode),
    planMode: false,
    engineOverrides: createEmptyComposerEngineOverrides(),
    selection: null,
    selectedSkillIds: [],
    virtualPasteReferences: [],
  }
}

/** 在目标工作区首次挂载 composer 前预置 Skill 选择；个人页等壳页面无需先渲染 ChatPage。 */
export function preloadChatComposerSkillSelection(
  scopeId: string,
  skillIds: readonly string[]
): void {
  const normalizedScopeId = scopeId.trim()
  const normalizedSkillIds = skillIds.map((id) => id.trim()).filter((id) => !!id)
  if (!normalizedScopeId || normalizedSkillIds.length === 0) return

  const previous = normalizeComposerDraftState(
    composerDraftsByScopeCache[normalizedScopeId] ?? createEmptyComposerDraftState()
  )
  composerDraftsByScopeCache = {
    ...composerDraftsByScopeCache,
    [normalizedScopeId]: {
      ...previous,
      selectedSkillIds: uniqueValues([...previous.selectedSkillIds, ...normalizedSkillIds]),
    },
  }
}

function normalizeComposerDraftSelection(
  selection: Nullable<ChatInputSelectionRange>,
  inputLength: number
): Nullable<ChatInputSelectionRange> {
  if (!selection) return null

  return {
    start: Math.min(Math.max(selection.start, 0), inputLength),
    end: Math.min(Math.max(selection.end, 0), inputLength),
  }
}

function normalizeComposerDraftState(draft: ComposerDraftState): ComposerDraftState {
  const input = clampChatComposerInput(draft.input).value
  const thinkingPreference = normalizeChatComposerThinkingPreference(draft)

  return {
    ...draft,
    input,
    ...thinkingPreference,
    browserElementSelections: normalizeBrowserElementSelections(draft.browserElementSelections),
    dismissedTurnContextDeltaIds: draft.dismissedTurnContextDeltaIds ?? [],
    // 老草稿缓存里没有这一格、或只有旧版本的部分键（模块级缓存跨 HMR 存活），因此按空壳
    // **逐键**补齐——否则读它的地方会拿到 undefined 并在展开时把整格删掉。
    engineOverrides: { ...createEmptyComposerEngineOverrides(), ...draft.engineOverrides },
    // 同上：`planMode` 是 2026-08-06 新增的格，跨 HMR 存活的老草稿缓存里没有它。
    planMode: isTrue(draft.planMode),
    virtualPasteReferences: draft.virtualPasteReferences ?? [],
    selection: normalizeComposerDraftSelection(draft.selection, input.length),
  }
}

export function useChatComposerDraftState({
  defaultGoalMode,
  enabledSkillIds,
  isAwaitingInput,
  scopeId,
}: UseChatComposerDraftStateOptions): UseChatComposerDraftStateReturn {
  const [draftsByScope, setDraftsByScope] = useState<Record<string, ComposerDraftState>>(
    () => composerDraftsByScopeCache
  )
  const draft = useMemo(() => {
    const baseDraft =
      draftsByScope[scopeId] ??
      createEmptyComposerDraftState({
        goalMode: defaultGoalMode,
      })

    return normalizeComposerDraftState(baseDraft)
  }, [defaultGoalMode, draftsByScope, scopeId])

  const setDraft = useCallback(
    (
      updater:
        | Partial<ComposerDraftState>
        | ((previous: ComposerDraftState) => Partial<ComposerDraftState>)
    ): void => {
      setDraftsByScope(() => {
        const previousDraftBase =
          composerDraftsByScopeCache[scopeId] ??
          createEmptyComposerDraftState({
            goalMode: defaultGoalMode,
          })
        const previousDraft = normalizeComposerDraftState(previousDraftBase)
        const nextPatch = isFunction(updater) ? updater(previousDraft) : updater

        const nextDraft = normalizeComposerDraftState({
          ...previousDraft,
          ...nextPatch,
        })
        const nextDraftsByScope = {
          ...composerDraftsByScopeCache,
          [scopeId]: nextDraft,
        }

        composerDraftsByScopeCache = nextDraftsByScope
        return nextDraftsByScope
      })
    },
    [defaultGoalMode, scopeId]
  )

  const appendPrompt = useCallback(
    (prompt: string): void => {
      setDraft((previous) => {
        const input = clampChatComposerInput(
          isBlank(previous.input) ? prompt : `${previous.input.trimEnd()}\n\n${prompt}`
        ).value

        return {
          input,
          files: [],
          selection: {
            start: input.length,
            end: input.length,
          },
        }
      })
    },
    [setDraft]
  )
  const addBrowserElementSelection = useCallback(
    (selection: BrowserElementSelection): void => {
      setDraft((previous) => ({
        browserElementSelections: normalizeBrowserElementSelections([
          ...previous.browserElementSelections,
          selection,
        ]),
      }))
    },
    [setDraft]
  )
  const removeBrowserElementSelection = useCallback(
    (id: string): void => {
      setDraft((previous) => ({
        browserElementSelections: previous.browserElementSelections.filter(
          (item) => item.id !== id
        ),
      }))
    },
    [setDraft]
  )
  const clearBrowserElementSelections = useCallback((): void => {
    setDraft({ browserElementSelections: [] })
  }, [setDraft])
  const dismissTurnContextDelta = useCallback(
    (id: string): void => {
      setDraft((previous) => ({
        dismissedTurnContextDeltaIds: uniqueValues([...previous.dismissedTurnContextDeltaIds, id]),
      }))
    },
    [setDraft]
  )
  const replaceWithPrompt = useCallback(
    (prompt: string): void => {
      const input = clampChatComposerInput(prompt).value
      setDraft({
        input,
        files: [],
        browserElementSelections: [],
        virtualPasteReferences: [],
        selection: {
          start: input.length,
          end: input.length,
        },
      })
    },
    [setDraft]
  )
  const clearMessageDraft = useCallback((): void => {
    setDraft({
      input: '',
      files: [],
      browserElementSelections: [],
      // 发送后 cursor 已越过被删 delta，dismissed 清单一并归零。
      dismissedTurnContextDeltaIds: [],
      virtualPasteReferences: [],
      selection: null,
    })
  }, [setDraft])
  const enablePromptFeatures = useCallback(
    (promptFeatures: ChatPromptFeatureId[]): void => {
      setDraft((previous) => ({
        promptFeatures: uniqueValues([...previous.promptFeatures, ...promptFeatures]),
      }))
    },
    [setDraft]
  )
  const mergeQueuedDraftToInput = useCallback(
    (item: ComposerQueuedDraftLike): void => {
      setDraft((previous) => {
        const input = clampChatComposerInput(
          isBlank(previous.input)
            ? item.value
            : [previous.input.trimEnd(), item.value.trim()].filter((value) => !!value).join('\n\n')
        ).value

        return {
          input,
          files: [...previous.files, ...item.files],
          browserElementSelections: normalizeBrowserElementSelections([
            ...previous.browserElementSelections,
            ...(item.browserElementSelections ?? []),
          ]),
          virtualPasteReferences: [
            ...previous.virtualPasteReferences,
            ...(item.virtualPasteReferences ?? []),
          ],
          runProfile: item.runProfile,
          thinkingDepth: item.thinkingDepth,
          promptFeatures: uniqueValues([...previous.promptFeatures, ...item.promptFeatures]),
          goalMode: previous.goalMode || item.goalMode,
          planMode: previous.planMode || item.planMode,
          selection: {
            start: input.length,
            end: input.length,
          },
          selectedSkillIds: uniqueValues([...previous.selectedSkillIds, ...item.selectedSkillIds]),
        }
      })
    },
    [setDraft]
  )
  const setInput = useCallback(
    (input: string): void => {
      setDraft({ input: clampChatComposerInput(input).value })
    },
    [setDraft]
  )
  const setFiles = useCallback(
    (files: File[]): void => {
      setDraft({ files })
    },
    [setDraft]
  )
  const setRunProfile = useCallback(
    (runProfile: RunProfileSelectionId): void => {
      setDraft({ runProfile })
    },
    [setDraft]
  )
  const setThinkingDepth = useCallback(
    (thinkingDepth: ReasoningLevel): void => {
      setDraft({ thinkingDepth })
    },
    [setDraft]
  )
  const setShowThinkingProcess = useCallback(
    (showThinkingProcess: boolean): void => {
      setDraft({ showThinkingProcess })
    },
    [setDraft]
  )
  const setPromptFeatures = useCallback(
    (promptFeatures: ChatPromptFeatureId[]): void => {
      setDraft({ promptFeatures })
    },
    [setDraft]
  )
  const setGoalMode = useCallback(
    (goalMode: boolean): void => {
      setDraft({ goalMode })
    },
    [setDraft]
  )
  const setPlanMode = useCallback(
    (planMode: boolean): void => {
      setDraft({ planMode })
    },
    [setDraft]
  )
  const setEngineOverride = useCallback(
    (id: keyof ComposerEngineOverridesState, value: Nullable<string>): void => {
      setDraft((previous) => ({
        engineOverrides: { ...previous.engineOverrides, [id]: value },
      }))
    },
    [setDraft]
  )
  const setSelection = useCallback(
    (selection: ChatInputSelectionRange): void => {
      setDraft({ selection })
    },
    [setDraft]
  )
  const setSelectedSkillIds = useCallback(
    (selectedSkillIds: string[]): void => {
      setDraft({ selectedSkillIds })
    },
    [setDraft]
  )
  const setVirtualPasteReferences = useCallback(
    (virtualPasteReferences: ChatVirtualPasteReference[]): void => {
      setDraft({ virtualPasteReferences })
    },
    [setDraft]
  )
  useEffect(() => {
    const enabledIds = new Set(enabledSkillIds)
    const nextSelectedSkillIds = draft.selectedSkillIds.filter((id) => enabledIds.has(id))

    if (nextSelectedSkillIds.length !== draft.selectedSkillIds.length) {
      setDraft({ selectedSkillIds: nextSelectedSkillIds })
    }
  }, [draft.selectedSkillIds, enabledSkillIds, setDraft])

  useEffect(() => {
    if (!isAwaitingInput || isEmpty(draft.files)) return

    setDraft({ files: [] })
  }, [draft.files, isAwaitingInput, setDraft])

  return {
    addBrowserElementSelection,
    appendPrompt,
    clearMessageDraft,
    clearBrowserElementSelections,
    dismissTurnContextDelta,
    draft,
    enablePromptFeatures,
    mergeQueuedDraftToInput,
    replaceWithPrompt,
    removeBrowserElementSelection,
    setFiles,
    setInput,
    setRunProfile,
    setThinkingDepth,
    setShowThinkingProcess,
    setPromptFeatures,
    setGoalMode,
    setPlanMode,
    setEngineOverride,
    setSelection,
    setSelectedSkillIds,
    setVirtualPasteReferences,
  }
}
