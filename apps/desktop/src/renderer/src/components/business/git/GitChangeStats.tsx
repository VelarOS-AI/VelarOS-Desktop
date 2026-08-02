import { useLayoutEffect, useRef, useState } from 'react'
import { StyleUtils } from '@velaros-ai/ui'
import type { CSSProperties, ReactElement } from 'react'

import type { DesktopProjectGitSummary } from '@velaros/ipc'

import styles from '@/styles/components/business/git/ProjectGitControl.module.css'

type GitLineStats = Pick<DesktopProjectGitSummary['lineStats'], 'additions' | 'deletions'>

interface GitChangeStatsProps {
  lineStats: GitLineStats
}

interface GitStatRollState {
  from: number
  to: number
  direction: 'up' | 'down'
  tick: number
}

interface GitChangeRollStates {
  additions: GitStatRollState
  deletions: GitStatRollState
}

const cx = StyleUtils.bindCx(styles)

function createGitStatRollState(value: number): GitStatRollState {
  return {
    from: value,
    to: value,
    direction: 'up',
    tick: 0,
  }
}

function updateGitStatRollState(
  current: GitStatRollState,
  previous: number,
  next: number
): GitStatRollState {
  if (previous === next) return current

  return {
    from: previous,
    to: next,
    direction: next >= previous ? 'up' : 'down',
    tick: current.tick + 1,
  }
}

function GitRollingStat({
  sign,
  value,
  rollState,
  toneClassName,
}: {
  sign: '+' | '-'
  value: number
  rollState: GitStatRollState
  toneClassName: string
}): ReactElement {
  const shouldRoll = rollState.tick > 0 && rollState.from !== rollState.to
  const fromText = `${sign}${rollState.from}`
  const toText = `${sign}${rollState.to}`
  const displayText = `${sign}${value}`
  const trackItems = rollState.direction === 'down' ? [toText, fromText] : [fromText, toText]
  const digitWidth = Math.max(fromText.length, toText.length, displayText.length)

  return (
    <span
      className={cx('gitStatsValue', toneClassName)}
      data-roll={shouldRoll}
      data-direction={rollState.direction}
      aria-label={displayText}
      style={{ '--git-stat-width': `${digitWidth}ch` } as CSSProperties}
    >
      <span className={styles.gitStatsRollViewport} aria-hidden="true">
        {shouldRoll ? (
          <span
            key={`${rollState.direction}-${rollState.tick}-${fromText}-${toText}`}
            className={styles.gitStatsRollTrack}
          >
            {trackItems.map((item) => (
              <span key={item} className={styles.gitStatsRollItem}>
                {item}
              </span>
            ))}
          </span>
        ) : (
          <span className={styles.gitStatsRollItem}>{displayText}</span>
        )}
      </span>
    </span>
  )
}

export function GitChangeStats({ lineStats }: GitChangeStatsProps): ReactElement {
  const previousLineStatsRef = useRef<GitLineStats>({
    additions: lineStats.additions,
    deletions: lineStats.deletions,
  })
  const [rollStates, setRollStates] = useState<GitChangeRollStates>({
    additions: createGitStatRollState(lineStats.additions),
    deletions: createGitStatRollState(lineStats.deletions),
  })

  useLayoutEffect(() => {
    const previous = previousLineStatsRef.current
    const additionsChanged = previous.additions !== lineStats.additions
    const deletionsChanged = previous.deletions !== lineStats.deletions

    if (additionsChanged || deletionsChanged) {
      setRollStates((current) => ({
        additions: updateGitStatRollState(
          current.additions,
          previous.additions,
          lineStats.additions
        ),
        deletions: updateGitStatRollState(
          current.deletions,
          previous.deletions,
          lineStats.deletions
        ),
      }))
    }

    previousLineStatsRef.current = {
      additions: lineStats.additions,
      deletions: lineStats.deletions,
    }
  }, [lineStats.additions, lineStats.deletions])

  return (
    <span className={styles.gitStats}>
      <GitRollingStat
        sign="+"
        value={lineStats.additions}
        rollState={rollStates.additions}
        toneClassName="gitStatsAdded"
      />
      <GitRollingStat
        sign="-"
        value={lineStats.deletions}
        rollState={rollStates.deletions}
        toneClassName="gitStatsRemoved"
      />
    </span>
  )
}
