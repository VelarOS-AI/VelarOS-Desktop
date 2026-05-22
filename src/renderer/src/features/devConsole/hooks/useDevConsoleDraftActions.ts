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

function createEndSelection(input: string): { start: number; end: number } {
  return {
    start: input.length,
    end: input.length,
  }
}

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
  input: UseDevConsoleDraftActionsInput
): UseDevConsoleDraftActionsResult {
  const { mergeDevConsole, locale, t, resumeBrief, targetDiagnostic, targetRuntimeSnapshot } = input

  const handleResumeFromBrief = useMemoizedFn(() => {
    if (!resumeBrief) {
      return
    }

    const nextInput = draftResumeBrief(resumeBrief)
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: nextInput,
        selection: createEndSelection(nextInput),
      },
    }))
  })

  const handlePrepareVerificationCommand = useMemoizedFn(() => {
    const nextInput = t('devConsole.verifyCommandTemplate')
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: nextInput,
        selection: createEndSelection(nextInput),
      },
    }))
  })

  const handleUseTargetDiagnostic = useMemoizedFn(() => {
    if (!targetDiagnostic) {
      return
    }

    const nextInput = draftTargetDiagnostic(targetDiagnostic.resumePrompt)
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: nextInput,
        selection: createEndSelection(nextInput),
      },
    }))
  })

  const handleUseFullSelfIterationContext = useMemoizedFn(() => {
    const nextInput = draftFullLabContext({
      locale,
      resumeBrief,
      diagnostic: targetDiagnostic,
      targetRuntimeSnapshot,
    })
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: nextInput,
        selection: createEndSelection(nextInput),
      },
    }))
  })

  const handleUseTargetRuntimeSnapshot = useMemoizedFn(() => {
    if (!targetRuntimeSnapshot) {
      return
    }

    const nextInput = draftRuntimeSnapshot({
      locale,
      targetRuntimeSnapshot,
    })
    mergeDevConsole((prev) => ({
      draft: {
        ...prev.draft,
        input: nextInput,
        selection: createEndSelection(nextInput),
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
