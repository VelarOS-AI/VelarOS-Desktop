import { type MouseEvent, type PointerEvent, type ReactElement, useCallback, useEffect, useRef, useState } from 'react'
import { MinusIcon, PlusIcon } from '@phosphor-icons/react'
import { StyleUtils } from '@utils/style/style.utils'

import type { StructureTreeLayout, StructureTreeLayoutNode } from './structureTreeLayout.pure'

import styles from '@/styles/components/tree/StructureTreeView.module.css'

const cx = StyleUtils.bindCx(styles)

const MIN_SCALE = 0.55
const MAX_SCALE = 2.5
const ZOOM_BUTTON_STEP = 0.2

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value))
}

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
  zoomInLabel?: string
  zoomOutLabel?: string
  resetZoomLabel?: string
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

function renderEdges(layout: StructureTreeLayout<unknown>, nodeRadius = 5): ReactElement[] {
  return layout.edges.map((edge, index) => {
    const startY = edge.fromY + nodeRadius
    const endY = edge.toY - nodeRadius
    const midY = startY + (endY - startY) / 2
    const path = `M ${edge.fromX} ${startY} V ${midY} H ${edge.toX} V ${endY}`
    return <path key={`edge-${index}`} className={styles.edge} d={path} fill="none" />
  })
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
  nodes: Array<StructureTreeLayoutNode<unknown>>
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
        {isSelected ? <circle className={styles.nodeHalo} cx={node.x} cy={node.y} r={8.5} /> : null}
        <circle className={styles.nodeHitTarget} cx={node.x} cy={node.y} r={10} />
        <circle className={styles.node} cx={node.x} cy={node.y} r={5} />
        {isActive ? <circle className={styles.nodeCore} cx={node.x} cy={node.y} r={2.5} /> : null}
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
  zoomInLabel = 'Zoom in',
  zoomOutLabel = 'Zoom out',
  resetZoomLabel = 'Reset zoom',
}: StructureTreeViewProps): ReactElement {
  const viewportRef = useRef<HTMLDivElement>(null)
  const panSessionRef = useRef<Nullable<PanSession>>(null)
  const panRef = useRef({ x: 12, y: 12 })
  const scaleRef = useRef(1)
  const [pan, setPan] = useState({ x: 12, y: 12 })
  const [scale, setScale] = useState(1)
  const [isPanning, setIsPanning] = useState(false)
  const [hover, setHover] = useState<Nullable<StructureTreeHoverState>>(null)

  panRef.current = pan
  scaleRef.current = scale

  const centerLayout = useCallback((): void => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    const nextPan = {
      x: Math.max(8, (viewport.clientWidth - layout.width) / 2),
      y: Math.max(8, (viewport.clientHeight - layout.height) / 2),
    }
    panRef.current = nextPan
    setPan(nextPan)
  }, [layout.width, layout.height])

  const zoomAt = useCallback((clientX: number, clientY: number, nextScale: number): void => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    const clamped = clampScale(nextScale)
    const currentScale = scaleRef.current
    if (clamped === currentScale) {
      return
    }
    const rect = viewport.getBoundingClientRect()
    const localX = clientX - rect.left
    const localY = clientY - rect.top
    const ratio = clamped / currentScale
    const currentPan = panRef.current
    const nextPan = {
      x: localX - (localX - currentPan.x) * ratio,
      y: localY - (localY - currentPan.y) * ratio,
    }
    panRef.current = nextPan
    scaleRef.current = clamped
    setPan(nextPan)
    setScale(clamped)
  }, [])

  const zoomByStep = useCallback(
    (delta: number): void => {
      const viewport = viewportRef.current
      if (!viewport) {
        return
      }
      const rect = viewport.getBoundingClientRect()
      zoomAt(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
        scaleRef.current + delta
      )
    },
    [zoomAt]
  )

  const resetZoom = useCallback((): void => {
    scaleRef.current = 1
    setScale(1)
    centerLayout()
  }, [centerLayout])

  useEffect(() => {
    scaleRef.current = 1
    setScale(1)
    centerLayout()
  }, [centerLayout])

  useEffect(() => {
    const viewport = viewportRef.current
    if (!viewport) {
      return
    }
    const handleWheel = (event: WheelEvent): void => {
      event.preventDefault()
      const zoomFactor = Math.exp(-event.deltaY * 0.002)
      zoomAt(event.clientX, event.clientY, scaleRef.current * zoomFactor)
    }
    viewport.addEventListener('wheel', handleWheel, { passive: false })
    return () => viewport.removeEventListener('wheel', handleWheel)
  }, [zoomAt])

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
            originX: panRef.current.x,
            originY: panRef.current.y,
          }
          setIsPanning(true)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const session = panSessionRef.current
          if (!session || session.pointerId !== event.pointerId) {
            return
          }
          const nextPan = {
            x: session.originX + (event.clientX - session.startX),
            y: session.originY + (event.clientY - session.startY),
          }
          panRef.current = nextPan
          setPan(nextPan)
        }}
        onPointerUp={endPan}
        onPointerCancel={endPan}
      >
        <div className={styles.zoomControls}>
          <button
            type="button"
            className={styles.zoomButton}
            aria-label={zoomOutLabel}
            title={zoomOutLabel}
            disabled={scale <= MIN_SCALE}
            onClick={() => zoomByStep(-ZOOM_BUTTON_STEP)}
          >
            <MinusIcon size={9} weight="bold" />
          </button>
          <button
            type="button"
            className={styles.zoomButton}
            aria-label={resetZoomLabel}
            title={resetZoomLabel}
            disabled={scale === 1}
            onClick={resetZoom}
          >
            {Math.round(scale * 100)}%
          </button>
          <button
            type="button"
            className={styles.zoomButton}
            aria-label={zoomInLabel}
            title={zoomInLabel}
            disabled={scale >= MAX_SCALE}
            onClick={() => zoomByStep(ZOOM_BUTTON_STEP)}
          >
            <PlusIcon size={9} weight="bold" />
          </button>
        </div>
        <div
          className={styles.stage}
          style={{ transform: `translate(${pan.x}px, ${pan.y}px) scale(${scale})` }}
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
