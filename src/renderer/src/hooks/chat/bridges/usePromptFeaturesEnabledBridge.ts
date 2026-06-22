import { normalizePromptFeatures } from '@velaros/core/constants/promptFeatures'
import type { ChatPromptFeatureId } from '@velaros/core/types'

import { useEventListener, useLatest, useMemoizedFn } from '@hooks/generic'

const PromptFeaturesEnabledEventName = 'velaros:prompt-features-enabled'

interface UsePromptFeaturesEnabledBridgeOptions {
  onPromptFeaturesEnabled: (promptFeatures: ChatPromptFeatureId[]) => void | Promise<void>
  sessionId: string
  workspaceContextId?: LooseOptional<string>
}

type PromptFeaturesEnabledSettlement = (result: { ok: boolean }) => void

export function isPromptFeaturesEnabledEventInWorkspaceContext(
  eventWorkspaceContextId: unknown,
  activeWorkspaceContextId: LooseOptional<string>
): boolean {
  if (!isString(eventWorkspaceContextId) || eventWorkspaceContextId.isBlank) return true

  const normalizedActiveWorkspaceContextId = activeWorkspaceContextId?.trim()
  if (!normalizedActiveWorkspaceContextId) return true

  return eventWorkspaceContextId.trim() === normalizedActiveWorkspaceContextId
}

export function usePromptFeaturesEnabledBridge({
  onPromptFeaturesEnabled,
  sessionId,
  workspaceContextId,
}: UsePromptFeaturesEnabledBridgeOptions): void {
  const sessionIdLatest = useLatest(sessionId)
  const workspaceContextIdLatest = useLatest(workspaceContextId)
  const onPromptFeaturesEnabledLatest = useLatest(onPromptFeaturesEnabled)

  const handlePromptFeaturesEnabled = useMemoizedFn((event: Event): void => {
    if (!(event instanceof CustomEvent)) return

    const settle = isFunction(event.detail?.settle)
      ? (event.detail.settle as PromptFeaturesEnabledSettlement)
      : null

    if (event.detail?.sessionId !== sessionIdLatest.current) return
    if (
      !isPromptFeaturesEnabledEventInWorkspaceContext(
        event.detail?.workspaceContextId,
        workspaceContextIdLatest.current
      )
    )
      return

    const promptFeatures = normalizePromptFeatures(
      isArray(event.detail?.promptFeatures)
        ? event.detail.promptFeatures.filter(
            (feature: any): feature is ChatPromptFeatureId => isString(feature)
          )
        : []
    )

    if (promptFeatures.isEmpty) {
      settle?.({ ok: false })
      return
    }

    void Promise.resolve(
      onPromptFeaturesEnabledLatest.current(promptFeatures)
    ).then(
      () => settle?.({ ok: true }),
      () => settle?.({ ok: false })
    )
  })

  useEventListener(PromptFeaturesEnabledEventName, handlePromptFeaturesEnabled)
}
