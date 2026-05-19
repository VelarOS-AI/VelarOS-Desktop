import { memo, type ReactElement } from 'react'

import { NumberInput } from '@velaros/ui-foundation'
import { SettingsCard, SettingsRow } from '@velaros/ui-velar'

export interface TeamExecutionBudgetCardCopy {
  title: string
  hint: string
  soloStepsLabel: string
  soloStepsHint: string
  workerStepsLabel: string
  workerStepsHint: string
  totalStepsLabel: string
  totalStepsHint: string
}

export interface TeamExecutionBudgetNumberControl {
  value: number
  min: number
  max: number
  onChange: (value: number) => void
}

export interface TeamExecutionBudgetCardProps {
  className?: string
  copy: TeamExecutionBudgetCardCopy
  soloSteps: TeamExecutionBudgetNumberControl
  workerSteps: TeamExecutionBudgetNumberControl
  totalSteps: TeamExecutionBudgetNumberControl
}

function TeamExecutionBudgetCardImpl({
  className,
  copy,
  soloSteps,
  workerSteps,
  totalSteps,
}: TeamExecutionBudgetCardProps): ReactElement {
  return (
    <SettingsCard data-business-team-execution-budget-card className={className}>
      <SettingsRow title={copy.soloStepsLabel} description={copy.soloStepsHint}>
        <NumberInput
          size="sm"
          min={soloSteps.min}
          max={soloSteps.max}
          value={soloSteps.value}
          onChange={soloSteps.onChange}
        />
      </SettingsRow>

      <SettingsRow title={copy.workerStepsLabel} description={copy.workerStepsHint}>
        <NumberInput
          size="sm"
          min={workerSteps.min}
          max={workerSteps.max}
          value={workerSteps.value}
          onChange={workerSteps.onChange}
        />
      </SettingsRow>

      <SettingsRow title={copy.totalStepsLabel} description={copy.totalStepsHint}>
        <NumberInput
          size="sm"
          min={totalSteps.min}
          max={totalSteps.max}
          value={totalSteps.value}
          onChange={totalSteps.onChange}
        />
      </SettingsRow>
    </SettingsCard>
  )
}

export const TeamExecutionBudgetCard = memo(TeamExecutionBudgetCardImpl)
TeamExecutionBudgetCard.displayName = 'TeamExecutionBudgetCard'
