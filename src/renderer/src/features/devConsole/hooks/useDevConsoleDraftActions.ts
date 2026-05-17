import type {
  SelfIterationTargetDiagnostic,
  SelfIterationTargetRuntimeSnapshot,
} from '@shared/types'
import { useMemoizedFn } from '@hooks/generic'
import type { useStableGlobalMessageTranslate } from '@hooks/useStableMessaging'
import type { useDevConsoleLocalState } from '@/features/devConsole/hooks/useDevConsoleLocalState'
import {
  draftFullLabContext,
  draftResumeBrief,
  draftRuntimeSnapshot,
  draftTargetDiagnostic,
} from '@/features/devConsole/models/devConsolePageComposerDrafts'

type MergeDevConsole = ReturnType<typeof useDevConsoleLocalState>[1]
type Translate = ReturnType<typeof useStableGlobalMessageTranslate>['t']

export interface UseDevConsoleDraftActionsInput {
  mergeDevConsole: MergeDevConsole
  locale: string
  t: Translate
  resumeBrief: LooseOptional<string>
  targetDiagnostic: Nullable<SelfIterationTargetDiagnostic>
  targetRuntimeSnapshot: Nullable<SelfIterationTargetRuntimeSnapshot>
}

export interface UseDevConsoleDraftActionsResult {
  handleResumeFromBrief: () => void
  handlePrepareVerificationCommand: () => void
  handleUseTargetDiagnostic: () => void
  handleUseFullSelfIterationContext: () => void
  handleUseTargetRuntimeSnapshot: () => void
}

export function useDevConsoleDraftActions(
  input: UseDevConsoleDraftActionsInput,
): UseDevConsoleDraftActionsResult {
  const { mergeDevConsole, locale, t, resumeBrief, targetDiagnostic, targetRuntimeSnapshot } = input

  const handleResumeFromBrief = useMemoizedFn(() => {
    if (!resumeBrief) {
      return
    }

    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: draftResumeBrief(resumeBrief),
      },
    }))
  })

  const handlePrepareVerificationCommand = useMemoizedFn(() => {
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: t('devConsole.verifyCommandTemplate'),
      },
    }))
  })

  const handleUseTargetDiagnostic = useMemoizedFn(() => {
    if (!targetDiagnostic) {
      return
    }

    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: draftTargetDiagnostic(targetDiagnostic.resumePrompt),
      },
    }))
  })

  const handleUseFullSelfIterationContext = useMemoizedFn(() => {
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: draftFullLabContext({
          locale,
          resumeBrief,
          diagnostic: targetDiagnostic,
          targetRuntimeSnapshot,
        }),
      },
    }))
  })

  const handleUseTargetRuntimeSnapshot = useMemoizedFn(() => {
    if (!targetRuntimeSnapshot) {
      return
    }

    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: draftRuntimeSnapshot({
          locale,
          targetRuntimeSnapshot,
        }),
      },
      activeTab: 'self-lab',
    }))
  })

  return {
    handleResumeFromBrief,
    handlePrepareVerificationCommand,
    handleUseTargetDiagnostic,
    handleUseFullSelfIterationContext,
    handleUseTargetRuntimeSnapshot,
  }
}
