import { type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useRef } from 'react'

import { VelarSailMark } from '@components/brand'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

interface WindStreak {
  x: number
  y: number
  len: number
  speed: number
  alpha: number
}

/**
 * 无任何会话时右侧的占位页：正中放一艘放大的帆船品牌标识，背景是随主题着色、自右向左
 * 轻掠的风线。鼠标移动会鼓起一阵风（风线加速），随后自然衰减。
 */
export function ChatEmptyPlaceholder(): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pointerRef = useRef({ lastX: 0, gust: 0 })

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    const prefersReduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const windColor = getComputedStyle(document.documentElement).getPropertyValue('--primary').trim() || '#3f7bff'

    let width = 1
    let height = 1
    let streaks: WindStreak[] = []

    const resize = (): void => {
      const rect = container.getBoundingClientRect()
      width = Math.max(1, rect.width)
      height = Math.max(1, rect.height)
      const dpr = Math.min(window.devicePixelRatio || 1, 2)
      canvas.width = Math.round(width * dpr)
      canvas.height = Math.round(height * dpr)
      canvas.style.width = `${width}px`
      canvas.style.height = `${height}px`
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0)
      const count = prefersReduce ? 0 : Math.round(Math.min(width / 22, 60))
      streaks = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        len: 50 + Math.random() * 170,
        speed: 1.2 + Math.random() * 2.6,
        alpha: 0.035 + Math.random() * 0.085,
      }))
    }

    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    let raf = 0
    let prev = performance.now()

    const render = (now: number): void => {
      const dt = Math.min(48, now - prev)
      prev = now
      const pointer = pointerRef.current
      pointer.gust *= 0.94
      const gust = pointer.gust

      ctx.clearRect(0, 0, width, height)
      ctx.lineWidth = 1
      ctx.lineCap = 'round'
      ctx.strokeStyle = windColor

      for (const s of streaks) {
        s.x -= (s.speed + gust * 6) * (dt / 16)
        if (s.x + s.len < 0) {
          s.x = width + Math.random() * 120
          s.y = Math.random() * height
        }
        ctx.globalAlpha = s.alpha
        ctx.beginPath()
        ctx.moveTo(s.x, s.y)
        ctx.lineTo(s.x + s.len, s.y - s.len * 0.05)
        ctx.stroke()
      }

      ctx.globalAlpha = 1
      raf = requestAnimationFrame(render)
    }

    raf = requestAnimationFrame(render)

    return (): void => {
      cancelAnimationFrame(raf)
      resizeObserver.disconnect()
    }
  }, [])

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>): void => {
    const rect = containerRef.current?.getBoundingClientRect()
    if (!rect) return
    const x = event.clientX - rect.left
    const pointer = pointerRef.current
    pointer.gust = Math.min(pointer.gust + Math.abs(x - pointer.lastX) * 0.01, 2.6)
    pointer.lastX = x
  }

  return (
    <div ref={containerRef} className={styles.root} onPointerMove={handlePointerMove}>
      <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      <div className={styles.sail}>
        <VelarSailMark size="splash" motion="steady" />
      </div>
    </div>
  )
}
