import { StyleUtils } from '@utils'
import { useEffect, useState, type ReactElement } from 'react'

import { type TimerLease, TimerScope } from '@velaros/core/utils/TimerScope'

import styles from '@/styles/components/brand/VelarSailMark.module.css'

const cx = StyleUtils.bindCx(styles)

const STEADY_PULSE_DURATION_MS = 3600
const STEADY_PULSE_INTERVAL_MS = 6200

type VelarSailMarkSize = 'tiny' | 'small' | 'large'
type VelarSailMarkMotion = 'intro' | 'steady' | 'still'

export type { VelarSailMarkMotion, VelarSailMarkSize }

interface VelarSailMarkProps {
  animated?: boolean
  className?: string
  decorative?: boolean
  motion?: VelarSailMarkMotion
  showWaves?: boolean
  showWindLines?: boolean
  size?: VelarSailMarkSize
}

function VelarSailMark({
  animated = true,
  className,
  decorative = true,
  motion = 'intro',
  showWaves,
  showWindLines = true,
  size = 'large',
}: VelarSailMarkProps): ReactElement {
  const resolvedMotion: VelarSailMarkMotion = animated ? motion : 'still'
  const shouldAnimate = resolvedMotion !== 'still'
  const shouldMorphWaves = resolvedMotion === 'intro'
  const shouldPulseSteady = resolvedMotion === 'steady'
  const shouldShowWaves = showWaves ?? true
  const [isSteadyPulseActive, setIsSteadyPulseActive] = useState(false)
  const rootProps = {
    'aria-hidden': optionalWhenLazy(decorative, () => true),
    'aria-label': optionalWhenLazy(!decorative, () => 'VelarOS'),
    role: optionalWhenLazy(!decorative, () => 'img'),
  } as const

  useEffect(() => {
    if (!shouldPulseSteady) {
      setIsSteadyPulseActive(false)
      return
    }

    const timers = new TimerScope({ name: 'VelarSailMark.steadyPulse' })
    let stopTimer: Nullable<TimerLease> = null
    let animationFrame: Nullable<TimerLease> = null

    const playPulse = (): void => {
      stopTimer?.cancel()
      animationFrame?.cancel()
      setIsSteadyPulseActive(false)
      animationFrame = timers.nextFrame(() => {
        setIsSteadyPulseActive(true)
        stopTimer = timers.after(STEADY_PULSE_DURATION_MS, () => {
          setIsSteadyPulseActive(false)
        })
      })
    }

    playPulse()
    timers.every(STEADY_PULSE_INTERVAL_MS, playPulse)

    return () => {
      timers.dispose()
    }
  }, [shouldPulseSteady])

  if (size === 'tiny') {
    return (
      <div
        {...rootProps}
        className={StyleUtils.cn(
          cx(
            'root',
            'tiny',
            resolvedMotion === 'intro' && 'intro',
            resolvedMotion === 'steady' && 'steady',
            shouldPulseSteady && isSteadyPulseActive && 'steadyActive',
            resolvedMotion === 'still' && 'still'
          ),
          className
        )}
      >
        <svg
          className={styles.tinySvg}
          focusable="false"
          viewBox={shouldShowWaves ? '0 0 48 36' : '12 4 31 28'}
        >
          <g className={styles.tinyBoat}>
            <path className={styles.tinyMast} d="M22 6 V25" />
            <path className={styles.tinySail} d="M24 7 C32 9 38 13 40 18 C34 20 29 23 24 28 Z" />
            <path className={styles.tinySailLine} d="M28 10 C27 15 27 20 25 26" />
            <path className={styles.tinyHull} d="M14 25 H36 L32 30 H18 Z" />
            <path className={styles.tinyHullLight} d="M18 27 H31" />
          </g>
          {shouldShowWaves ? (
            <g className={styles.tinySea}>
              <path
                className={cx("tinyWave", "tinyWaveBack")}
                d="M5 31 C13 27 20 34 28 30 C36 26 41 28 46 32"
              />
              <path
                className={cx("tinyWave", "tinyWaveFront")}
                d="M3 28 C11 33 17 24 26 28 C34 32 40 25 47 29"
              />
            </g>
          ) : null}
        </svg>
      </div>
    )
  }

  return (
    <div
      {...rootProps}
      className={StyleUtils.cn(
        cx(
          'root',
          size === 'small' && 'small',
          resolvedMotion === 'intro' && 'intro',
          resolvedMotion === 'steady' && 'steady',
          shouldPulseSteady && isSteadyPulseActive && 'steadyActive',
          resolvedMotion === 'still' && 'still'
        ),
        className
      )}
    >
      {showWindLines ? (
        <>
          <span className={cx("windLine", "windLineOne")} />
          <span className={cx("windLine", "windLineTwo")} />
          <span className={cx("windLine", "windLineThree")} />
        </>
      ) : null}
      <span className={styles.body}>
        <span className={styles.mast} />
        <span className={cx("sail", "mainSail")} />
        <span className={styles.hull} />
      </span>
      {shouldShowWaves ? (
        <span className={styles.sea} aria-hidden="true">
          <svg className={styles.waves} focusable="false" viewBox="0 0 136 28">
            <path
              className={cx("wavePath", "waveBack")}
              d="M3 20 C18 11 30 27 46 19 C62 10 73 9 89 18 C105 27 118 27 133 15"
            >
              {shouldMorphWaves ? (
                <animate
                  attributeName="d"
                  dur="4.6s"
                  repeatCount="indefinite"
                  values="
                    M3 20 C18 11 30 27 46 19 C62 10 73 9 89 18 C105 27 118 27 133 15;
                    M3 17 C19 27 32 10 48 20 C64 30 76 18 91 12 C106 6 120 14 133 22;
                    M3 20 C18 11 30 27 46 19 C62 10 73 9 89 18 C105 27 118 27 133 15
                  "
                />
              ) : null}
            </path>
            <path
              className={cx("wavePath", "waveFront")}
              d="M1 7 C16 17 29 -1 45 8 C62 18 73 19 90 6 C107 -6 120 4 135 14"
            >
              {shouldMorphWaves ? (
                <animate
                  attributeName="d"
                  dur="3.9s"
                  repeatCount="indefinite"
                  values="
                    M1 7 C16 17 29 -1 45 8 C62 18 73 19 90 6 C107 -6 120 4 135 14;
                    M1 11 C18 1 30 15 46 5 C62 -5 76 5 91 16 C107 25 121 9 135 5;
                    M1 7 C16 17 29 -1 45 8 C62 18 73 19 90 6 C107 -6 120 4 135 14
                  "
                />
              ) : null}
            </path>
          </svg>
        </span>
      ) : null}
    </div>
  )
}

export { VelarSailMark }
