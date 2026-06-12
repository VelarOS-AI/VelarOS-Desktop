import { useCallback, useEffect, useMemo, useState } from 'react'

import { type SelectOption } from '@velaros/ui/primitives/forms/Select'

import { useLatest } from '@hooks/generic'
import { useI18n } from '@/i18n'

interface WorkbenchRunConfigurationLike {
  command: string
  label: string
}

interface WorkbenchCommandHistoryLike {
  command: string
}

interface UseWorkbenchTopRunControlOptions {
  commandHistory: WorkbenchCommandHistoryLike[]
  hasActiveRunCommand: boolean
  isRunningCommand: boolean
  runConfigurations: WorkbenchRunConfigurationLike[]
  onOpenRunTool: () => void
  onRunCommand: (command: string) => Promise<any>
}

export interface WorkbenchTopRunControl {
  activeCommand: string
  options: Array<SelectOption<string>>
  run: () => void
  setSelectedCommand: (command: string) => void
}

export function useWorkbenchTopRunControl({
  commandHistory,
  hasActiveRunCommand,
  isRunningCommand,
  runConfigurations,
  onOpenRunTool,
  onRunCommand,
}: UseWorkbenchTopRunControlOptions): WorkbenchTopRunControl {
  const { t } = useI18n()
  const [selectedCommand, setSelectedCommand] = useState('')
  const onOpenRunToolLatest = useLatest(onOpenRunTool)
  const onRunCommandLatest = useLatest(onRunCommand)

  const options = useMemo<Array<SelectOption<string>>>(() => {
    const nextOptions = new Map<string, SelectOption<string>>()
    runConfigurations.slice(0, 10).forEach((configuration) => {
      nextOptions.set(configuration.command, {
        value: configuration.command,
        label: configuration.label,
        description: configuration.command,
      })
    })
    commandHistory.slice(0, 4).forEach((item) => {
      if (!nextOptions.has(item.command)) {
        nextOptions.set(item.command, {
          value: item.command,
          label: item.command,
          description: t('workbench.recentCommands'),
        })
      }
    })
    return [...nextOptions.values()]
  }, [commandHistory, runConfigurations, t])

  const activeCommand =
    options.find((option) => option.value === selectedCommand)?.value ?? options[0]?.value ?? ''
  const optionValuesKey = useMemo(
    () => options.map((option) => option.value).join('\n'),
    [options]
  )

  useEffect(() => {
    if (!selectedCommand && options[0]) {
      setSelectedCommand(options[0].value)
      return
    }

    if (
      selectedCommand &&
      options.length &&
      !options.some((option) => option.value === selectedCommand)
    ) {
      setSelectedCommand(options[0]?.value ?? '')
    }
  }, [optionValuesKey, selectedCommand])

  const run = useCallback((): void => {
    if (!activeCommand || isRunningCommand || hasActiveRunCommand) return

    onOpenRunToolLatest.current()
    void onRunCommandLatest.current(activeCommand)
  }, [activeCommand, hasActiveRunCommand, isRunningCommand])

  return {
    activeCommand,
    options,
    run,
    setSelectedCommand,
  }
}
