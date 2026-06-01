import { type MouseEvent, type PointerEvent, type ReactElement, useEffect, useRef, useState } from 'react'
import { StyleUtils } from '@utils'

import styles from '@/styles/components/tree/StructureTreeView.module.css'

import type { StructureTreeLayout, StructureTreeLayoutNode } from './structureTreeLayout.pure'

const cx = StyleUtils.bindCx(styles)

export interface StructureTreeHoverState {
  id: string
  label: string
  clientX: number
  clientY: number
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
  panHint?: string
}

interface PanSession {
  pointerId: number
  startX: number
  startY: number
  originX: number
  originY: number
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
  onHoverMove,
  onHoverEnd,
}: {
  nodes: StructureTreeLayoutNode<unknown>[]
  activeNodeId: string
  selectedNodeId: string
  getNodeLabel: (nodeId: string) => string
  onSelectNode: (nodeId: string) => void
  onContextMenuNode: (nodeId: string, event: MouseEvent<SVGGElement>) => void
  onHover: (state: StructureTreeHoverState) => void
  onHoverMove: (clientX: number, clientY: number) => void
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
        onMouseEnter={(event) =>
          onHover({
            id: node.id,
            label: getNodeLabel(node.id),
            clientX: event.clientX,
            clientY: event.clientY,
          })
        }
        onMouseMove={(event) => onHoverMove(event.clientX, event.clientY)}
        onMouseLeave={onHoverEnd}
      >
        {isSelected ? <circle className={styles.nodeHalo} cx={node.x} cy={node.y} r={10} /> : null}
        <circle className={styles.nodeHitTarget} cx={node.x} cy={node.y} r={11} />
        <circle className={styles.node} cx={node.x} cy={node.y} r={6} />
        {isActive ? <circle className={styles.nodeCore} cx={node.x} cy={node.y} r={3} /> : null}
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
  panHint,
}: StructureTreeViewProps): ReactElement {
  const viewportRef = useRef<HTMLDivElement>(null)
  const panSessionRef = useRef<Nullable<PanSession>>(null)
  const [pan, setPan] = useState({ x: 12, y: 12 })
  const [isPanning, setIsPanning] = useState(false)
  const [hover, setHover] = useState<Nullable<StructureTreeHoverState>>(null)

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    setPan({
      x: Math.max(8, (viewport.clientWidth - layout.width) / 2),
      y: Math.max(8, (viewport.clientHeight - layout.height) / 2),
    })
  }, [layout.width, layout.height])

  const endPan = (event: PointerEvent<HTMLDivElement>): void => {
    if (panSessionRef.current?.pointerId === event.pointerId) {
      panSessionRef.current = null
      setIsPanning(false)
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <>
      <div
        ref={viewportRef}
        className={cx('viewport', isPanning && 'viewportPanning', className)}
        onContextMenu={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.button !== 1) {
            return
          }
          event.preventDefault()
          panSessionRef.current = {
            pointerId: event.pointerId,
            startX: event.clientX,
            startY: event.clientY,
            originX: pan.x,
            originY: pan.y,
          }
          setIsPanning(true)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const session = panSessionRef.current
          if (!session || session.pointerId !== event.pointerId) {
            return
          }
          setPan({
            x: session.originX + (event.clientX - session.startX),
            y: session.originY + (event.clientY - session.startY),
          })
        }}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div
          className={styles.stage}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px)` }}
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
              onHoverMove: (clientX, clientY) => {
                setHover((current) => (current ? { ...current, clientX, clientY } : null))
              },
              onHoverEnd: () => setHover(null),
            })}
          </svg>
        </div>
        {panHint ? (
          <div className={styles.canvasHint} aria-hidden="true">
            {panHint}
          </div>
        ) : null}
      </div>
      {hover ? (
        <div
          className={styles.hoverLabel}
          style={{ left: hover.clientX, top: hover.clientY - 24 }}
          aria-hidden="true"
        >
          {hover.label}
        </div>
      ) : null}
    </>
  )
}
