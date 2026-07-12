import { type KeyboardEvent, type ReactElement, useMemo } from 'react'

import { catColor, catLabel, GRAPH_CATEGORY_ORDER } from './constants'
import type { GraphEdge, GraphNode } from './types'

import styles from '@/styles/features/memory/MemoryGraph.module.css'

interface MemoryGraphTimelineProps {
  nodes: GraphNode[]
  edges: GraphEdge[]
  frames: string[]
  hidden: ReadonlySet<string>
  frameLimit: number
  nodeDensity: number
  labelDensity: number
  selectedId: Nullable<string>
  onSelect: (nodeId: string) => void
}

interface TimelineNodePosition {
  node: GraphNode
  x: number
  y: number
  showLabel: boolean
}

const TIMELINE_WIDTH = 1000
const TIMELINE_HEIGHT = 600
const TIMELINE_LEFT = 116
const TIMELINE_RIGHT = 944
const LANE_TOP = 110
const LANE_GAP = 170

function frameLabel(frame: string): string {
  const [, month = frame] = frame.split('-')
  return `${+month}月`
}

export function MemoryGraphTimeline({
  nodes,
  edges,
  frames,
  hidden,
  frameLimit,
  nodeDensity,
  labelDensity,
  selectedId,
  onSelect,
}: MemoryGraphTimelineProps): ReactElement {
  const positions = useMemo(() => {
    const candidates = nodes
      .filter((node) => node.alive && node.birth <= frameLimit && !hidden.has(node.cat))
      .sort((left, right) => right.importance - left.importance)
    const visibleLimit = Math.max(8, Math.round(candidates.length * nodeDensity))
    const visibleNodes = candidates.slice(0, visibleLimit)
    const bucketCounts = new Map<string, number>()

    return visibleNodes.map<TimelineNodePosition>((node) => {
      const categoryIndex = Math.max(
        0,
        GRAPH_CATEGORY_ORDER.findIndex((category) => category === node.cat)
      )
      const bucketKey = `${node.cat}:${node.birth}`
      const bucketIndex = bucketCounts.get(bucketKey) ?? 0
      bucketCounts.set(bucketKey, bucketIndex + 1)
      const frameProgress = frames.length <= 1 ? 0.5 : node.birth / (frames.length - 1)
      const baseX = TIMELINE_LEFT + frameProgress * (TIMELINE_RIGHT - TIMELINE_LEFT)
      const bucketColumn = Math.floor(bucketIndex / 4)
      const bucketRow = bucketIndex % 4
      const columnDirection = frameProgress >= 0.66 ? -1 : frameProgress <= 0.34 ? 1 : bucketColumn % 2 ? -1 : 1
      const x = Math.max(
        TIMELINE_LEFT,
        Math.min(TIMELINE_RIGHT - 48, baseX + columnDirection * bucketColumn * 138)
      )
      const y = LANE_TOP - 10 + categoryIndex * LANE_GAP + bucketRow * 27

      return {
        node,
        x,
        y,
        showLabel: (bucketIndex === 0 && labelDensity > 0.08) || node.id === selectedId,
      }
    })
  }, [frameLimit, frames.length, hidden, labelDensity, nodeDensity, nodes, selectedId])

  const positionById = useMemo(
    () => new Map(positions.map((position) => [position.node.id, position])),
    [positions]
  )
  const selectedEdges = useMemo(
    () =>
      selectedId
        ? edges
            .filter((edge) => edge.sourceId === selectedId || edge.targetId === selectedId)
            .sort((left, right) => right.weight - left.weight)
            .slice(0, 6)
        : [],
    [edges, selectedId]
  )

  const handleNodeKeyDown = (event: KeyboardEvent<SVGGElement>, nodeId: string): void => {
    if (event.key !== 'Enter' && event.key !== ' ') return
    event.preventDefault()
    onSelect(nodeId)
  }

  return (
    <div className={styles.timelineView}>
      <svg
        className={styles.timelineSvg}
        viewBox={`0 0 ${TIMELINE_WIDTH} ${TIMELINE_HEIGHT}`}
        role="img"
        aria-label="Memory timeline"
      >
        {GRAPH_CATEGORY_ORDER.map((category, index) => {
          const y = LANE_TOP - 44 + index * LANE_GAP
          return (
            <g key={category}>
              <rect
                x={TIMELINE_LEFT - 26}
                y={y}
                width={TIMELINE_RIGHT - TIMELINE_LEFT + 52}
                height={124}
                rx={62}
                fill={catColor(category)}
                opacity={0.055}
              />
              <text
                x={28}
                y={y + 34}
                className={styles.timelineLaneLabel}
                fill={catColor(category)}
              >
                {catLabel(category)}
              </text>
            </g>
          )
        })}

        {frames.map((frame, index) => {
          const progress = frames.length <= 1 ? 0.5 : index / (frames.length - 1)
          const x = TIMELINE_LEFT + progress * (TIMELINE_RIGHT - TIMELINE_LEFT)
          return (
            <g key={frame}>
              <line
                x1={x}
                x2={x}
                y1={52}
                y2={545}
                className={styles.timelineGuide}
              />
              <text x={x} y={34} textAnchor="middle" className={styles.timelineMonthLabel}>
                {frameLabel(frame)}
              </text>
            </g>
          )
        })}

        {selectedEdges.map((edge) => {
          const source = positionById.get(edge.sourceId)
          const target = positionById.get(edge.targetId)
          if (!source || !target) return null
          const middleX = (source.x + target.x) / 2
          const curveY = Math.min(source.y, target.y) - 70
          return (
            <path
              key={edge.id}
              d={`M ${source.x} ${source.y} Q ${middleX} ${curveY} ${target.x} ${target.y}`}
              className={styles.timelineLink}
              stroke={catColor(source.node.cat)}
              strokeWidth={Math.max(1, edge.weight * 2.4)}
              opacity={Math.max(0.28, edge.weight * 0.78)}
            />
          )
        })}

        {positions.map(({ node, x, y, showLabel }) => {
          const selected = node.id === selectedId
          return (
            <g
              key={node.id}
              className={`${styles.timelineNode} ${selected ? styles.timelineNodeSelected : ''}`}
              transform={`translate(${x} ${y})`}
              role="button"
              tabIndex={0}
              aria-label={node.name}
              onClick={() => onSelect(node.id)}
              onKeyDown={(event) => handleNodeKeyDown(event, node.id)}
            >
              {selected && (
                <circle
                  r={16}
                  fill={catColor(node.cat)}
                  opacity={0.09}
                  className={styles.timelineNodeGlow}
                />
              )}
              <circle r={selected ? 6 : 4} fill={catColor(node.cat)} />
              {showLabel && (
                <text
                  x={x > TIMELINE_WIDTH * 0.72 ? -11 : 11}
                  y={4}
                  textAnchor={x > TIMELINE_WIDTH * 0.72 ? 'end' : 'start'}
                  className={styles.timelineNodeLabel}
                >
                  {node.name.truncate(14)}
                </text>
              )}
            </g>
          )
        })}
      </svg>
    </div>
  )
}
