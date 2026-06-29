import { type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useRef } from 'react'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

interface WaveLayer {
  baseFrac: number
  amp: number
  freq: number
  speed: number
  alpha: number
  phase: number
  warm: boolean
}

interface WindStreak {
  x: number
  y: number
  len: number
  speed: number
  alpha: number
}

/**
 * 无任何会话时右侧的占位页：一片随主题着色的「乘风破浪」海面 —— 多层视差波浪起伏推进、
 * 浪尖泛光、上方风线疾掠。鼠标移动会鼓起一阵风（浪更急、风线更快、浪更高）。
 * 不渲染聊天框、不放图标按钮——纯氛围页（新建走侧边栏「+」）。
 */
export function ChatEmptyPlaceholder(): ReactElement {
  const containerRef = useRef<HTMLDivElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const pointerRef = useRef({ x: 0, lastX: 0, gust: 0, active: false })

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
    const seaColor = colorVar('--primary', '#3f7bff')
    const crestColor = colorVar('--memory-accent', colorVar('--status-amber', '#7fd1ff'))

    let width = 1
    let height = 1

    // 由远及近：越近的浪越靠下、振幅越大、滚动越快、越不透明（视差纵深）。
    const layers: WaveLayer[] = [
      { baseFrac: 0.58, amp: 16, freq: 0.0115, speed: 0.006, alpha: 0.1, phase: 0, warm: true },
      { baseFrac: 0.68, amp: 22, freq: 0.009, speed: 0.0095, alpha: 0.14, phase: 1.7, warm: false },
      { baseFrac: 0.79, amp: 30, freq: 0.0072, speed: 0.014, alpha: 0.2, phase: 3.1, warm: false },
      { baseFrac: 0.92, amp: 40, freq: 0.006, speed: 0.02, alpha: 0.3, phase: 4.6, warm: false },
    ]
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
      const streakCount = prefersReduce ? 0 : Math.round(Math.min(width / 26, 46))
      streaks = Array.from({ length: streakCount }, () => ({
        x: Math.random() * width,
        y: Math.random() * height * 0.5,
        len: 40 + Math.random() * 140,
        speed: 1.4 + Math.random() * 2.6,
        alpha: 0.04 + Math.random() * 0.1,
      }))
    }

    resize()
    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(container)

    const waveY = (x: number, layer: WaveLayer, ampScale: number): number => {
      const p = layer.phase
      const amp = layer.amp * ampScale
      return (
        height * layer.baseFrac -
        amp * Math.sin(x * layer.freq + p) -
        amp * 0.45 * Math.sin(x * layer.freq * 2.2 - p * 1.5 + 1.3) -
        amp * 0.2 * Math.sin(x * layer.freq * 4.1 + p * 0.7)
      )
    }

    let raf = 0
    let prev = performance.now()

    const render = (now: number): void => {
      const dt = Math.min(48, now - prev)
      prev = now
      const pointer = pointerRef.current
      pointer.gust *= 0.94 // 阵风逐帧衰减
      const gust = pointer.gust
      const ampScale = 1 + Math.min(gust * 0.5, 0.9)

      ctx.clearRect(0, 0, width, height)

      const step = Math.max(4, Math.round(width / 220))
      for (const layer of layers) {
        layer.phase += layer.speed * dt * (1 + Math.min(gust, 2.4))

        ctx.beginPath()
        ctx.moveTo(0, height)
        ctx.lineTo(0, waveY(0, layer, ampScale))
        for (let x = step; x <= width; x += step) ctx.lineTo(x, waveY(x, layer, ampScale))
        ctx.lineTo(width, height)
        ctx.closePath()
        ctx.globalAlpha = layer.alpha
        ctx.fillStyle = layer.warm ? crestColor : seaColor
        ctx.fill()

        // 浪尖泛光线
        ctx.globalAlpha = Math.min(0.5, layer.alpha + 0.12)
        ctx.lineWidth = 1.4
        ctx.strokeStyle = crestColor
        ctx.beginPath()
        ctx.moveTo(0, waveY(0, layer, ampScale))
        for (let x = step; x <= width; x += step) ctx.lineTo(x, waveY(x, layer, ampScale))
        ctx.stroke()
      }

      // 风线：自右向左疾掠（含阵风加速），越界后从右侧重生。
      ctx.lineWidth = 1
      ctx.strokeStyle = seaColor
      for (const s of streaks) {
        s.x -= (s.speed + gust * 6) * (dt / 16)
        if (s.x + s.len < 0) {
          s.x = width + Math.random() * 80
          s.y = Math.random() * height * 0.5
        }
        ctx.globalAlpha = s.alpha
        ctx.beginPath()
        ctx.moveTo(s.x, s.y)
        ctx.lineTo(s.x + s.len, s.y - s.len * 0.06)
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
    const delta = Math.abs(x - pointer.lastX)
    pointer.lastX = x
    pointer.x = x
    pointer.active = true
    // 鼠标越快，鼓起的风越大（封顶避免过冲）。
    pointer.gust = Math.min(pointer.gust + delta * 0.012, 3)
  }

  return (
    <div
      ref={containerRef}
      className={styles.root}
      onPointerMove={handlePointerMove}
      onPointerLeave={() => {
        pointerRef.current.active = false
      }}
    >
      <canvas ref={canvasRef} className={styles.canvas} aria-hidden="true" />
    </div>
  )
}
