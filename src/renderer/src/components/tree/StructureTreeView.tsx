import { type MouseEvent, type ReactElement, useMemo, useState } from 'react'
import { StyleUtils } from '@utils'

import styles from '@/styles/components/tree/StructureTreeView.module.css'

import type { StructureTreeLayout, StructureTreeLayoutNode } from './structureTreeLayout.pure'

const cx = StyleUtils.bindCx(styles)

export interface StructureTreeHoverState {
  id: string
  label: string
  x: number
  y: number
}

export interface StructureTreeViewProps {
  layout: StructureTreeLayout<unknown>
  activeNodeId: string
  selectedNodeId: string
  getNodeLabel: (nodeId: string) => string
  onSelectNode: (nodeId: string) => void
  onContextMenuNode: (nodeId: string, event: MouseEvent<SVGGElement>) => void
  className?: string
  ariaLabel?: string
}

function openNodeContextMenu(
  nodeId: string,
  event: MouseEvent<SVGGElement>,
  onContextMenuNode: (nodeId: string, event: MouseEvent<SVGGElement>) => void
): void {
  event.preventDefault()
  event.stopPropagation()
  onContextMenuNode(nodeId, event)
}

function renderEdges(layout: StructureTreeLayout<unknown>): ReactElement[] {
  return layout.edges.map((edge, index) => (
    <line
      key={`edge-${index}`}
      className={styles.edge}
      x1={edge.fromX}
      y1={edge.fromY}
      x2={edge.toX}
      y2={edge.toY}
    />
  ))
}

function renderNodeCircles({
  nodes,
  activeNodeId,
  selectedNodeId,
  getNodeLabel,
  onSelectNode,
  onContextMenuNode,
  onHover,
  onHoverEnd,
}: {
  nodes: StructureTreeLayoutNode<unknown>[]
  activeNodeId: string
  selectedNodeId: string
  getNodeLabel: (nodeId: string) => string
  onSelectNode: (nodeId: string) => void
  onContextMenuNode: (nodeId: string, event: MouseEvent<SVGGElement>) => void
  onHover: (state: StructureTreeHoverState) => void
  onHoverEnd: () => void
}): ReactElement[] {
  return nodes.map((node) => {
    const isActive = node.id === activeNodeId
    const isSelected = node.id === selectedNodeId
    return (
      <g
        key={node.id}
        className={cx('nodeGroup', isActive && 'nodeGroupActive', isSelected && 'nodeGroupSelected')}
        onClick={(event) => {
          if (event.button !== 0) {
            return
          }
          event.stopPropagation()
          onSelectNode(node.id)
        }}
        onContextMenu={(event) => openNodeContextMenu(node.id, event, onContextMenuNode)}
        onPointerDown={(event) => {
          if (event.button !== 2) {
            return
          }
          openNodeContextMenu(node.id, event, onContextMenuNode)
        }}
        onMouseEnter={() =>
          onHover({ id: node.id, label: getNodeLabel(node.id), x: node.x, y: node.y })
        }
        onMouseLeave={onHoverEnd}
      >
        {isSelected ? <circle className={styles.nodeHalo} cx={node.x} cy={node.y} r={11} /> : null}
        <circle className={styles.nodeHitTarget} cx={node.x} cy={node.y} r={12} />
        <circle className={styles.node} cx={node.x} cy={node.y} r={7} />
        {isActive ? <circle className={styles.nodeCore} cx={node.x} cy={node.y} r={3.5} /> : null}
      </g>
    )
  })
}

export function StructureTreeView({
  layout,
  activeNodeId,
  selectedNodeId,
  getNodeLabel,
  onSelectNode,
  onContextMenuNode,
  className,
  ariaLabel,
}: StructureTreeViewProps): ReactElement {
  const [hover, setHover] = useState<Nullable<StructureTreeHoverState>>(null)

  const tooltipStyle = useMemo(() => {
    if (!hover) {
      return undefined
    }
    return {
      left: `${hover.x}px`,
      top: `${hover.y - 28}px`,
    }
  }, [hover])

  return (
    <div
      className={cx('root', className)}
      onContextMenu={(event) => event.preventDefault()}
    >
      <svg
        className={styles.canvas}
        width={layout.width}
        height={layout.height}
        role="tree"
        aria-label={ariaLabel}
      >
        {renderEdges(layout)}
        {renderNodeCircles({
          nodes: layout.nodes,
          activeNodeId,
          selectedNodeId,
          getNodeLabel,
          onSelectNode,
          onContextMenuNode,
          onHover: setHover,
          onHoverEnd: () => setHover(null),
        })}
      </svg>
      {hover ? (
        <div className={styles.hoverLabel} style={tooltipStyle} aria-hidden="true">
          {hover.label}
        </div>
      ) : null}
    </div>
  )
}
