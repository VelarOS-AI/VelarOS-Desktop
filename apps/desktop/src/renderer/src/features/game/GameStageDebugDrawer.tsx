/**
 * 调试抽屉 —— 产品定调里「人只留 debug 可视化」的那一半，上一版完全缺失。
 *
 * ## 唯一的硬规矩：拿不到就整格不渲染
 * 每一格的数据都来自**正在跑的那个页面**（`window.__velarosGame.query`），没有一个是壳算出来的。
 * 运行时答不上来（还没就绪、被 reload 打断、这一档压根没采）→ 该格直接不出现。
 * **不许用 0 或「--」冒充「未知」**：一个占位的 0 帧率会让人以为游戏卡死了，而真相是没读到。
 * 这条判据本仓打过七轮，是本文件存在的第一约束。
 */
import { isEmpty, isNotNull } from '@velaros-ai/core'
import { Text } from '@velaros-ai/ui/primitives/display/Text'
import { Switch } from '@velaros-ai/ui/primitives/forms/Switch'
import type { ReactElement } from 'react'

import type { GameStageDebugSnapshot } from '@velaros/ipc'

import { useI18n } from '@/i18n'

import styles from '@/styles/features/game/GameWorkspaceStage.module.css'

interface GameStageDebugDrawerProps {
  snapshot: Nullable<GameStageDebugSnapshot>
  overlayVisible: boolean
  onOverlayVisibleChange: (visible: boolean) => void
}

export function GameStageDebugDrawer({
  snapshot,
  overlayVisible,
  onOverlayVisibleChange,
}: GameStageDebugDrawerProps): ReactElement {
  const { t } = useI18n()

  return (
    <aside className={styles.debugDrawer} aria-label={t('workspace.gameStageDebugToggle')}>
      <div className={styles.debugHeader}>
        <Text className={styles.debugHeaderTitle}>{t('workspace.gameStageDebugToggle')}</Text>
        <label className={styles.overlayToggle}>
          <Text>{t('workspace.gameStageDebugOverlay')}</Text>
          <Switch checked={overlayVisible} onCheckedChange={onOverlayVisibleChange} />
        </label>
      </div>

      {/* 一份读数都没有（页面刚起来 / 上一次读失败）时抽屉是空的——不摆占位骨架，也不留旧数。 */}
      {isNotNull(snapshot) && <GameStageDebugBody snapshot={snapshot} />}
    </aside>
  )
}

function GameStageDebugBody({ snapshot }: { snapshot: GameStageDebugSnapshot }): ReactElement {
  const { t } = useI18n()
  const perfTiles = resolvePerfTiles(snapshot)
  const entities = snapshot.entities

  return (
    <div className={styles.debugBody}>
      {(isNotNull(snapshot.sceneId) || !isEmpty(entities)) && (
        <section className={styles.debugSection}>
          <Text className={styles.debugSectionTitle}>{t('workspace.gameStageDebugStructure')}</Text>
          {isNotNull(snapshot.sceneId) && (
            <Text className={styles.debugMeta}>
              {`${t('workspace.gameStageDebugCurrentScene')} · ${snapshot.sceneId}`}
            </Text>
          )}
          {isNotNull(snapshot.elapsedMs) && (
            <Text className={styles.debugMeta}>
              {`${t('workspace.gameStageDebugElapsed')} · ${t('workspace.gameStageUnitSeconds', {
                value: (snapshot.elapsedMs / 1000).toFixed(1),
              })}`}
            </Text>
          )}
          <ul className={styles.entityList}>
            {entities.map((entity) => (
              <li key={entity.id} className={styles.entityRow}>
                <Text className={styles.entityId}>{entity.id}</Text>
                {isNotNull(entity.from) && (
                  <Text className={styles.entityMeta}>
                    {t('workspace.gameStageDebugFrom', { prefab: entity.from })}
                  </Text>
                )}
                {!isEmpty(entity.componentNames) && (
                  <Text className={styles.entityMeta}>{entity.componentNames.join(' · ')}</Text>
                )}
              </li>
            ))}
          </ul>
          {snapshot.entityTotal > entities.length && (
            <Text className={styles.debugMeta}>
              {t('workspace.gameStageDebugEntityTotal', {
                total: String(snapshot.entityTotal),
                shown: String(entities.length),
              })}
            </Text>
          )}
        </section>
      )}

      {!isEmpty(snapshot.errors) && (
        <section className={styles.debugSection} data-tone="error">
          <Text className={styles.debugSectionTitle}>{t('workspace.gameStageDebugErrors')}</Text>
          <ul className={styles.errorList}>
            {snapshot.errors.map((error) => (
              <li key={error.signature} className={styles.errorRow}>
                <Text className={styles.errorMessage}>{error.message}</Text>
                <Text className={styles.errorMeta}>
                  {[
                    error.source,
                    isNotNull(error.file) && isNotNull(error.line)
                      ? t('workspace.gameStageDebugErrorAt', {
                          file: error.file,
                          line: String(error.line),
                        })
                      : error.file,
                    error.count > 1
                      ? t('workspace.gameStageDebugErrorOccurrences', {
                          count: String(error.count),
                        })
                      : null,
                  ]
                    .filter(isNotNull)
                    .join(' · ')}
                </Text>
              </li>
            ))}
          </ul>
          {/* 与实体一节同一套诚实标准：越界就说清越了多少，绝不静默截断。 */}
          {snapshot.errorTotal > snapshot.errors.length && (
            <Text className={styles.debugMeta}>
              {t('workspace.gameStageDebugErrorTotal', {
                total: String(snapshot.errorTotal),
                shown: String(snapshot.errors.length),
              })}
            </Text>
          )}
        </section>
      )}

      {!isEmpty(perfTiles) && (
        <section className={styles.debugSection}>
          <Text className={styles.debugSectionTitle}>{t('workspace.gameStageDebugPerf')}</Text>
          <div className={styles.perfGrid}>
            {perfTiles.map((tile) => (
              <div key={tile.id} className={styles.perfTile}>
                <Text className={styles.perfLabel}>{t(tile.labelKey)}</Text>
                <Text className={styles.perfValue}>
                  {tile.unitKey ? t(tile.unitKey, { value: tile.value }) : tile.value}
                </Text>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

interface PerfTile {
  readonly id: string
  readonly labelKey:
    | 'workspace.gameStagePerfFpsAverage'
    | 'workspace.gameStagePerfFpsMinimum'
    | 'workspace.gameStagePerfFrameP50'
    | 'workspace.gameStagePerfFrameP95'
    | 'workspace.gameStagePerfEntities'
  readonly unitKey: Nullable<'workspace.gameStageUnitFps' | 'workspace.gameStageUnitMs'>
  readonly value: string
}

/** 逐格过滤 null：只有真的采到数的指标才会出现在网格里。 */
function resolvePerfTiles(snapshot: GameStageDebugSnapshot): readonly PerfTile[] {
  const perf = snapshot.perf
  if (!isNotNull(perf)) return []
  const tiles: PerfTile[] = []
  if (isNotNull(perf.fpsAverage)) {
    tiles.push({
      id: 'fps-average',
      labelKey: 'workspace.gameStagePerfFpsAverage',
      unitKey: 'workspace.gameStageUnitFps',
      value: perf.fpsAverage.toFixed(0),
    })
  }
  if (isNotNull(perf.fpsMinimum)) {
    tiles.push({
      id: 'fps-minimum',
      labelKey: 'workspace.gameStagePerfFpsMinimum',
      unitKey: 'workspace.gameStageUnitFps',
      value: perf.fpsMinimum.toFixed(0),
    })
  }
  if (isNotNull(perf.frameMsP50)) {
    tiles.push({
      id: 'frame-p50',
      labelKey: 'workspace.gameStagePerfFrameP50',
      unitKey: 'workspace.gameStageUnitMs',
      value: perf.frameMsP50.toFixed(1),
    })
  }
  if (isNotNull(perf.frameMsP95)) {
    tiles.push({
      id: 'frame-p95',
      labelKey: 'workspace.gameStagePerfFrameP95',
      unitKey: 'workspace.gameStageUnitMs',
      value: perf.frameMsP95.toFixed(1),
    })
  }
  tiles.push({
    id: 'entities',
    labelKey: 'workspace.gameStagePerfEntities',
    unitKey: null,
    value: String(perf.entityCount),
  })
  return tiles
}
