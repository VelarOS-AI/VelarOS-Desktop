import { type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useRef } from 'react'

import { VelarSailMark } from '@components/brand'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

interface FlowParticle {
  x: number
  y: number
  life: number
  maxLife: number
  warm: boolean
}

/**
 * 无任何会话时右侧的占位页：一个交互式流场（风/洋流）粒子动画作为背景，
 * 叠加放大的帆船品牌标识。鼠标移动会在附近形成漩涡，把洋流卷向光标。
 * 不渲染聊天框、不放按钮——纯品牌氛围页（新建走侧边栏「+」）。
 */
export function ChatEmptyPlaceholder(): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pointerRef = useRef({ x: -9999, y: -9999, active: false })

  useEffect(() => {
    const container = containerRef.current
    const canvas = canvasRef.current
    if (!container || !canvas) return
    const ctx = canvas.getContext('2d', { alpha: true })
    if (!ctx) return

    const prefersReduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches

    const rootStyle = getComputedStyle(document.documentElement)
    const colorVar = (name: string, fallback: string): string =>
      rootStyle.getPropertyValue(name).trim() || fallback
    const coolColor = colorVar('--primary', '#5b8cff')
    const warmColor = colorVar('--memory-accent', colorVar('--status-amber', '#ff9f6b'))

    let width = 1
    let height = 1
    let particles: FlowParticle[] = []

    const spawn = (p: FlowParticle): void => {
      p.x = Math.random() * width
      p.y = Math.random() * height
      p.maxLife = 140 + Math.random() * 220
      p.life = Math.random() * p.maxLife
      p.warm = Math.random() < 0.42
    }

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
      const target = prefersReduce ? 0 : Math.round(Math.min((width * height) / 6500, 280))
      particles = Array.from({ length: target }, () => {
        const p: FlowParticle = { x: 0, y: 0, life: 0, maxLife: 1, warm: false }
        spawn(p)
        return p
      })
    }

    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    // 流场角度：多频正弦叠加，缓慢随时间演化，形成飘动的洋流。
    const flowAngle = (x: number, y: number, t: number): number =>
      (Math.sin(x * 0.0016 + t) +
        Math.cos(y * 0.0019 - t * 1.25) +
        Math.sin((x + y) * 0.0011 + t * 0.6)) *
      (Math.PI * 0.75)

    let raf = 0
    const start = performance.now()

    const render = (now: number): void => {
      const t = (now - start) * 0.00018
      const pointer = pointerRef.current

      // 让既有轨迹逐帧淡出到透明（destination-out 与背景色无关）。
      ctx.globalCompositeOperation = 'destination-out'
      ctx.fillStyle = 'rgba(0,0,0,0.055)'
      ctx.fillRect(0, 0, width, height)
      ctx.globalCompositeOperation = 'source-over'

      ctx.lineWidth = 1.25
      ctx.lineCap = 'round'

      for (const p of particles) {
        const angle = flowAngle(p.x, p.y, t)
        let vx = Math.cos(angle)
        let vy = Math.sin(angle)

        if (pointer.active) {
          const dx = pointer.x - p.x
          const dy = pointer.y - p.y
          const d2 = dx * dx + dy * dy
          const radius = 210
          if (d2 < radius * radius) {
            const d = Math.sqrt(d2) || 1
            const f = 1 - d / radius
            // 切向漩涡 + 轻微吸引：把洋流卷向光标。
            vx += (-dy / d) * f * 2.8 + (dx / d) * f * 0.7
            vy += (dx / d) * f * 2.8 + (dy / d) * f * 0.7
          }
        }

        const speed = 1.5
        const nx = p.x + vx * speed
        const ny = p.y + vy * speed
        const alpha = Math.sin((p.life / p.maxLife) * Math.PI) * 0.52

        ctx.globalAlpha = Math.max(0, alpha)
        ctx.strokeStyle = p.warm ? warmColor : coolColor
        ctx.beginPath()
        ctx.moveTo(p.x, p.y)
        ctx.lineTo(nx, ny)
        ctx.stroke()

        p.x = nx
        p.y = ny
        p.life += 1
        if (p.life >= p.maxLife || nx < -24 || nx > width + 24 || ny < -24 || ny > height + 24) {
          spawn(p)
        }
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
    pointerRef.current = {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
      active: true,
    }
  }

  const handlePointerLeave = (): void => {
    pointerRef.current = { x: -9999, y: -9999, active: false }
  }

  return (
    <div
      ref={containerRef}
      className={styles.root}
      onPointerMove={handlePointerMove}
      onPointerLeave={handlePointerLeave}
    >
      <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
      <div className={styles.center}>
        <div className={styles.sail}>
          <VelarSailMark size="splash" motion="still" />
        </div>
        <span className={styles.tagline}>VelarOS</span>
      </div>
    </div>
  )
}
