import { memo, type ReactElement } from 'react'
import { StyleUtils } from '@utils'

import {
  NumberInput,
  SegmentedControl,
  Select,
  type SelectOption,
  Text,
  Textarea,
} from '@velaros/ui-foundation'
import { SettingsCard } from '@velaros/ui-velar'

import type { TeamModelProviderTarget, ThinkingDepth } from '@shared/types'

import styles from '@/styles/components/business/model/TeamModelMatrixCard.module.css'

const cx = StyleUtils.bindCx(styles)

export type TeamModelMatrixStrategyOption = {
  value: ThinkingDepth
  label: string
}

export type TeamModelMatrixProviderOption = SelectOption<TeamModelProviderTarget>
export type TeamModelMatrixModelOption = SelectOption<string>

export interface TeamModelMatrixCopy {
  title: string
  hint: string
  workerColumnLabel: string
  providerColumnLabel: string
  modelColumnLabel: string
  maxStepsColumnLabel: string
}

export type TeamModelMatrixModelControl =
  | {
      kind: 'allowed-list'
      value: string
      placeholder: string
      rows?: number
      onChange: (value: string) => void
    }
  | {
      kind: 'single-select'
      value?: string
      options: TeamModelMatrixModelOption[]
      placeholder: string
      onChange: (value: string) => void
    }

export interface TeamModelMatrixRowViewModel {
  id: string
  workerLabel: string
  workerDescription: string
  provider: {
    value: TeamModelProviderTarget
    options: TeamModelMatrixProviderOption[]
    onChange: (provider: TeamModelProviderTarget) => void
  }
  model: TeamModelMatrixModelControl
  maxSteps: {
    value: number
    min: number
    max: number
    onChange: (value: number) => void
  }
}

export interface TeamModelMatrixCardProps {
  className?: string
  copy: TeamModelMatrixCopy
  strategy: ThinkingDepth
  strategyOptions: TeamModelMatrixStrategyOption[]
  rows: TeamModelMatrixRowViewModel[]
  onStrategyChange: (strategy: ThinkingDepth) => void
}

function TeamModelMatrixCardImpl({
  className,
  copy,
  strategy,
  strategyOptions,
  rows,
  onStrategyChange,
}: TeamModelMatrixCardProps): ReactElement {
  return (
    <SettingsCard
      data-business-team-model-matrix-card
      className={StyleUtils.cn(cx("root"), className)}
    >
      <div className={styles.header}>
        <div className={styles.copy}>
          <p className={styles.title}>{copy.title}</p>
          <p className={styles.hint}>{copy.hint}</p>
        </div>
        <div className={styles.strategyPicker}>
          <SegmentedControl
            value={strategy}
            options={strategyOptions}
            onChange={onStrategyChange}
          />
        </div>
      </div>

      <div className={styles.table}>
        <div className={styles.tableHeader}>
          <Text tone="secondary">{copy.workerColumnLabel}</Text>
          <Text tone="secondary">{copy.providerColumnLabel}</Text>
          <Text tone="secondary">{copy.modelColumnLabel}</Text>
          <Text tone="secondary">{copy.maxStepsColumnLabel}</Text>
        </div>

        {rows.map((row) => (
          <div key={`${strategy}:${row.id}`} className={styles.row}>
            <div className={styles.workerCopy}>
              <Text className={styles.workerLabel} truncate>
                {row.workerLabel}
              </Text>
              <Text className={styles.workerDescription}>{row.workerDescription}</Text>
            </div>

            <Select
              className={styles.selectControl}
              size="sm"
              value={row.provider.value}
              options={row.provider.options}
              onChange={row.provider.onChange}
            />

            {row.model.kind === 'allowed-list' ? (
              <Textarea
                className={styles.modelList}
                size="sm"
                value={row.model.value}
                placeholder={row.model.placeholder}
                rows={row.model.rows ?? 3}
                onChange={(event) => {
                  row.model.onChange(event.target.value)
                }}
              />
            ) : (
              <Select
                className={styles.selectControl}
                size="sm"
                value={row.model.value}
                options={row.model.options}
                placeholder={row.model.placeholder}
                onChange={row.model.onChange}
              />
            )}

            <NumberInput
              className={styles.inputControl}
              size="sm"
              min={row.maxSteps.min}
              max={row.maxSteps.max}
              value={row.maxSteps.value}
              onChange={row.maxSteps.onChange}
            />
          </div>
        ))}
      </div>
    </SettingsCard>
  )
}

export const TeamModelMatrixCard = memo(TeamModelMatrixCardImpl)
TeamModelMatrixCard.displayName = 'TeamModelMatrixCard'
