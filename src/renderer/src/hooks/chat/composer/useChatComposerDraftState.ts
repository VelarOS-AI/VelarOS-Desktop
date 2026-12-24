import { useCallback, useMemo, useSyncExternalStore } from 'react'
import type { FeatureSelection } from '@velaros/ipc'
import type { ReasoningLevel } from '@velaros/ipc/protocol'

import type { BrowserElementSelection } from '@velaros-ai/capabilities/browser/contracts'
import type {
  ChatInputSelectionRange,
  ChatVirtualPasteReference,
} from '@velaros-ai/ui/conversation/composer'
import { isBlank, isEmpty, isFunction, isNull, isTrue } from '@velaros-ai/velaros/core'

import { restoreFeatureSelections } from '@/features/features/featureSelectionSnapshot.pure'
import { clampChatComposerInput } from '@/utils/chat/chatComposerLimits'

import { cleanComposerFeatures } from './composerFeatureSelections'
import {
  notifyComposerPersistence,
  prepareComposerFiles,
  restoreComposerFiles,
  serializeComposerFiles,
} from './composerPersistence'

interface ComposerDraftState {
  features: readonly FeatureSelection[]
  files: File[]
  browserElementSelections: BrowserElementSelection[]
  input: string
  thinkingDepth: ReasoningLevel
  /** 纯渲染偏好：不进入发送 payload，也不改变 thinkingDepth。 */
  showThinkingProcess: boolean
  /** 执行模式轴：目标 / 计划各一格。 */
  goalMode: boolean
  planMode: boolean
  selection: Nullable<ChatInputSelectionRange>
  virtualPasteReferences: ChatVirtualPasteReference[]
}

interface ComposerQueuedDraftLike {
  features?: readonly FeatureSelection[]
  files: readonly File[]
  browserElementSelections?: readonly BrowserElementSelection[]
  thinkingDepth: ReasoningLevel
  goalMode: boolean
  planMode?: boolean
  virtualPasteReferences?: readonly ChatVirtualPasteReference[]
  value: string
}

interface UseChatComposerDraftStateOptions {
  defaultGoalMode: boolean
  scopeId: string
}

interface UseChatComposerDraftStateReturn {
  scopeId: string
  addBrowserElementSelection: (selection: BrowserElementSelection) => void
  clearMessageDraft: () => void
  clearBrowserElementSelections: () => void
  draft: ComposerDraftState
  removeBrowserElementSelection: (id: string) => void
  replaceWithPrompt: (prompt: string) => void
  restoreMessageDraftIfEmpty: (item: ComposerQueuedDraftLike) => boolean
  setFeatures: (features: readonly FeatureSelection[]) => void
  setFiles: (files: File[]) => void
  setInput: (input: string) => void
  setThinkingDepth: (depth: ReasoningLevel) => void
  setShowThinkingProcess: (visible: boolean) => void
  setGoalMode: (enabled: boolean) => void
  setPlanMode: (enabled: boolean) => void
  setSelection: (selection: ChatInputSelectionRange) => void
  setVirtualPasteReferences: (references: ChatVirtualPasteReference[]) => void
}

const composerHotData = import.meta.hot?.data as
  | { composerDraftsByScope?: Record<string, ComposerDraftState> }
  | undefined
let composerDraftsByScopeCache: Record<string, ComposerDraftState> =
  composerHotData?.composerDraftsByScope ?? {}
// 与会话 store 一样保留热更新状态，避免默认中档覆盖已选偏好并再次落盘。
if (import.meta.hot) {
  import.meta.hot.dispose((data) => {
    data.composerDraftsByScope = composerDraftsByScopeCache
  })
}
const composerDraftListeners = new Set<() => void>()
const BrowserElementSelectionLimit = 6

function subscribeComposerDrafts(listener: () => void): () => void {
  composerDraftListeners.add(listener)
  return () => {
    composerDraftListeners.delete(listener)
  }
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
  selections?: readonly BrowserElementSelection[]
): BrowserElementSelection[] {
  const latestByKey = new Map<string, BrowserElementSelection>()

  for (const selection of selections ?? []) {
    const key = browserElementSelectionKey(selection)
    latestByKey.delete(key)
    latestByKey.set(key, selection)
  }

  return [...latestByKey.values()].slice(-BrowserElementSelectionLimit)
}

function createEmptyComposerDraftState(input: { goalMode?: boolean } = {}): ComposerDraftState {
  return {
    input: '',
    features: [],
    files: [],
    browserElementSelections: [],
    thinkingDepth: 'high',
    showThinkingProcess: false,
    goalMode: isTrue(input.goalMode),
    planMode: false,
    selection: null,
    virtualPasteReferences: [],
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

  return {
    ...cleanComposerFeatures(draft),
    input,
    planMode: isTrue(draft.planMode),
    browserElementSelections: normalizeBrowserElementSelections(draft.browserElementSelections),
    selection: normalizeComposerDraftSelection(draft.selection, input.length),
  }
}

/** 外部任务与输入框共享思考力度，后续手动继续不会悄悄回到默认档位。 */
export function preloadChatComposerReasoning(scopeId: string, thinkingDepth: ReasoningLevel): void {
  composerDraftsByScopeCache = {
    ...composerDraftsByScopeCache,
    [scopeId]: {
      ...(composerDraftsByScopeCache[scopeId] ?? createEmptyComposerDraftState()),
      thinkingDepth,
    },
  }
  prepareComposerFiles(scopeId, composerDraftsByScopeCache[scopeId]?.files ?? [])
  notifyComposerPersistence(scopeId)
  for (const listener of composerDraftListeners) listener()
}

export function useChatComposerDraftState({
  defaultGoalMode,
  scopeId,
}: UseChatComposerDraftStateOptions): UseChatComposerDraftStateReturn {
  const storedDraft = useSyncExternalStore(
    subscribeComposerDrafts,
    () => composerDraftsByScopeCache[scopeId]
  )
  const draft = useMemo(() => {
    const baseDraft =
      storedDraft ??
      createEmptyComposerDraftState({
        goalMode: defaultGoalMode,
      })

    return normalizeComposerDraftState(baseDraft)
  }, [defaultGoalMode, storedDraft])

  const setDraft = useCallback(
    (
      updater:
        | Partial<ComposerDraftState>
        | ((previous: ComposerDraftState) => Partial<ComposerDraftState>)
    ): void => {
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

      // 草稿归会话持有；输入框重挂载或切换后，原提交的失败回执仍更新原会话。
      composerDraftsByScopeCache = {
        ...composerDraftsByScopeCache,
        [scopeId]: nextDraft,
      }
      prepareComposerFiles(scopeId, composerDraftsByScopeCache[scopeId]?.files ?? [])
      notifyComposerPersistence(scopeId)
      for (const listener of composerDraftListeners) listener()
    },
    [defaultGoalMode, scopeId]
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
      virtualPasteReferences: [],
      selection: null,
    })
  }, [setDraft])
  const restoreMessageDraftIfEmpty = useCallback(
    (item: ComposerQueuedDraftLike): boolean => {
      const current = composerDraftsByScopeCache[scopeId]
      if (
        current &&
        (!isBlank(current.input) ||
          !isEmpty(current.files) ||
          !isEmpty(current.browserElementSelections) ||
          !isEmpty(current.virtualPasteReferences))
      )
        return false

      setDraft({
        input: item.value,
        features: item.features ?? [],
        files: [...item.files],
        browserElementSelections: [...(item.browserElementSelections ?? [])],
        virtualPasteReferences: [...(item.virtualPasteReferences ?? [])],
        thinkingDepth: item.thinkingDepth,
        goalMode: item.goalMode,
        planMode: isTrue(item.planMode),
        selection: { start: item.value.length, end: item.value.length },
      })
      return true
    },
    [scopeId, setDraft]
  )
  const setInput = useCallback(
    (input: string): void => {
      setDraft({ input: clampChatComposerInput(input).value })
    },
    [setDraft]
  )
  const setFeatures = useCallback(
    (features: readonly FeatureSelection[]): void => {
      setDraft({
        features: features.map((feature) => ({ ...feature })),
      })
    },
    [setDraft]
  )
  const setFiles = useCallback(
    (files: File[]): void => {
      setDraft({ files })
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
  const setSelection = useCallback(
    (selection: ChatInputSelectionRange): void => {
      setDraft({ selection })
    },
    [setDraft]
  )
  const setVirtualPasteReferences = useCallback(
    (virtualPasteReferences: ChatVirtualPasteReference[]): void => {
      setDraft({ virtualPasteReferences })
    },
    [setDraft]
  )

  return {
    scopeId,
    addBrowserElementSelection,
    clearMessageDraft,
    clearBrowserElementSelections,
    draft,
    replaceWithPrompt,
    restoreMessageDraftIfEmpty,
    removeBrowserElementSelection,
    setFeatures,
    setFiles,
    setInput,
    setThinkingDepth,
    setShowThinkingProcess,
    setGoalMode,
    setPlanMode,
    setSelection,
    setVirtualPasteReferences,
  }
}

export function selectedComposerFeatures(scopeId: string): readonly FeatureSelection[] {
  return composerDraftsByScopeCache[scopeId]?.features ?? []
}

export function clearRemovedDraftFeatures(): void {
  let changed = false
  for (const [scopeId, draft] of Object.entries(composerDraftsByScopeCache)) {
    const next = cleanComposerFeatures(draft)
    if (next === draft) continue
    composerDraftsByScopeCache[scopeId] = next
    notifyComposerPersistence(scopeId)
    changed = true
  }
  if (changed) for (const listener of composerDraftListeners) listener()
}

export function getComposerDraftFiles(scopeId: string): readonly File[] {
  return composerDraftsByScopeCache[scopeId]?.files ?? []
}

export function snapshotComposerDraft(scopeId: string) {
  const draft = composerDraftsByScopeCache[scopeId]
  return draft ? { ...draft, files: serializeComposerFiles(draft.files) } : null
}

/** 先完成恢复所需的全部解析；这里不发布任何会话草稿。 */
export function prepareComposerDraft(
  stored: ReturnType<typeof snapshotComposerDraft>
): Nullable<ComposerDraftState> {
  if (isNull(stored)) return null
  return normalizeComposerDraftState({
    ...createEmptyComposerDraftState(),
    ...stored,
    features: restoreFeatureSelections(stored),
    files: restoreComposerFiles(stored.files),
  })
}

/** 安装已准备的草稿，等待恢复期间的真实用户输入优先。 */
export function installComposerDraft(scopeId: string, draft: Nullable<ComposerDraftState>): void {
  if (!draft || composerDraftsByScopeCache[scopeId]) return
  composerDraftsByScopeCache[scopeId] = cleanComposerFeatures(draft)
  for (const listener of composerDraftListeners) listener()
}

/** 新会话沿用思考设置，入口可以为独立草稿提供初始输入。 */
export function inheritComposerConfiguration(
  fromScopeId: string,
  toScopeId: string,
  goalMode: boolean,

  initialInput = ''
): void {
  const source = composerDraftsByScopeCache[fromScopeId]
  if (!source && !goalMode && !initialInput) return

  const empty = createEmptyComposerDraftState({ goalMode })
  installComposerDraft(toScopeId, {
    ...empty,
    input: clampChatComposerInput(initialInput).value,

    thinkingDepth: source?.thinkingDepth ?? empty.thinkingDepth,
    showThinkingProcess: source?.showThinkingProcess ?? empty.showThinkingProcess,
  })
}

export function discardComposerDraft(scopeId: string): void {
  delete composerDraftsByScopeCache[scopeId]
  for (const listener of composerDraftListeners) listener()
}
