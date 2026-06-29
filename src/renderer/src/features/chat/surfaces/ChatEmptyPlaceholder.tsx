import { type PointerEvent as ReactPointerEvent, type ReactElement, useEffect, useRef } from 'react'

import styles from '@/styles/features/chat/ChatEmptyPlaceholder.module.css'

type Rgb = [number, number, number]

interface WaveLayer {
  baseFrac: number
  amp: number
  freq: number
  speed: number
  aTop: number
  aBot: number
  phase: number
  foam: boolean
}

interface WindStreak {
  x: number
  y: number
  len: number
  speed: number
  alpha: number
}

/** 把任意 CSS 颜色（含 oklch/hex/var）经浏览器解析成 rgb 三元组，便于做明暗混合与透明度。 */
function resolveRgb(input: string, fallback: Rgb): Rgb {
  const probe = document.createElement('span')
  probe.style.color = input
  probe.style.display = 'none'
  document.body.appendChild(probe)
  const resolved = getComputedStyle(probe).color
  probe.remove()
  const nums = resolved.match(/[\d.]+/g)
  if (!nums || nums.length < 3) return fallback
  return [Number(nums[0]), Number(nums[1]), Number(nums[2])]
}

const mix = (c: Rgb, target: Rgb, t: number): Rgb => [
  Math.round(c[0] + (target[0] - c[0]) * t),
  Math.round(c[1] + (target[1] - c[1]) * t),
  Math.round(c[2] + (target[2] - c[2]) * t),
]
const rgba = (c: Rgb, a: number): string => `rgba(${c[0]}, ${c[1]}, ${c[2]}, ${a})`

/**
 * 无任何会话时右侧的占位页：随主题着色的「乘风破浪」海面 —— 多层视差海浪起伏推进，
 * 纵深用明暗渐变表现（浪面亮、深处暗），浪尖一抹柔光泡沫，上方风线轻掠。
 * 鼠标移动会鼓起一阵风（浪更高更急、风线更快），随后自然衰减。
 * 不渲染聊天框、不放图标——纯氛围页（新建走侧边栏「+」）。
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
    const rootStyle = getComputedStyle(document.documentElement)
    const seaRaw = rootStyle.getPropertyValue('--primary').trim() || '#3f7bff'
    const base = resolveRgb(seaRaw, [63, 123, 255])
    const light = mix(base, [255, 255, 255], 0.45)
    const deep = mix(base, [8, 18, 42], 0.55)
    const foam = mix(base, [255, 255, 255], 0.82)

    let width = 1
    let height = 1

    const layers: WaveLayer[] = [
      { baseFrac: 0.54, amp: 13, freq: 0.0082, speed: 0.005, aTop: 0.05, aBot: 0.16, phase: 0, foam: false },
      { baseFrac: 0.66, amp: 19, freq: 0.0064, speed: 0.008, aTop: 0.07, aBot: 0.22, phase: 1.9, foam: false },
      { baseFrac: 0.79, amp: 27, freq: 0.005, speed: 0.012, aTop: 0.09, aBot: 0.3, phase: 3.4, foam: true },
      { baseFrac: 0.93, amp: 37, freq: 0.0041, speed: 0.017, aTop: 0.11, aBot: 0.42, phase: 5.0, foam: true },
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
      const count = prefersReduce ? 0 : Math.round(Math.min(width / 34, 34))
      streaks = Array.from({ length: count }, () => ({
        x: Math.random() * width,
        y: Math.random() * height * 0.42,
        len: 50 + Math.random() * 150,
        speed: 1.2 + Math.random() * 2.2,
        alpha: 0.03 + Math.random() * 0.06,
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
        amp * 0.32 * Math.sin(x * layer.freq * 2.1 - p * 1.4 + 1.1) -
        amp * 0.12 * Math.sin(x * layer.freq * 3.7 + p * 0.6)
      )
    }

    let raf = 0
    let prev = performance.now()

    const render = (now: number): void => {
      const dt = Math.min(48, now - prev)
      prev = now
      const pointer = pointerRef.current
      pointer.gust *= 0.94
      const gust = pointer.gust
      const ampScale = 1 + Math.min(gust * 0.45, 0.85)

      ctx.clearRect(0, 0, width, height)
      ctx.lineJoin = 'round'

      const step = Math.max(3, Math.round(width / 260))
      for (const layer of layers) {
        layer.phase += layer.speed * dt * (1 + Math.min(gust, 2.2))

        const crestTop = height * layer.baseFrac - layer.amp * ampScale * 1.7
        const grad = ctx.createLinearGradient(0, crestTop, 0, height)
        grad.addColorStop(0, rgba(light, layer.aTop))
        grad.addColorStop(1, rgba(deep, layer.aBot))

        ctx.beginPath()
        ctx.moveTo(0, height)
        ctx.lineTo(0, waveY(0, layer, ampScale))
        for (let x = step; x <= width; x += step) ctx.lineTo(x, waveY(x, layer, ampScale))
        ctx.lineTo(width, height)
        ctx.closePath()
        ctx.globalAlpha = 1
        ctx.fillStyle = grad
        ctx.fill()

        if (layer.foam) {
          ctx.globalAlpha = 0.16
          ctx.lineWidth = 1.4
          ctx.strokeStyle = rgba(foam, 1)
          ctx.beginPath()
          ctx.moveTo(0, waveY(0, layer, ampScale))
          for (let x = step; x <= width; x += step) ctx.lineTo(x, waveY(x, layer, ampScale))
          ctx.stroke()
        }
      }

      // 风线：自右向左轻掠，鼓风时加速；越界从右侧重生。
      ctx.lineWidth = 1
      ctx.strokeStyle = rgba(foam, 1)
      for (const s of streaks) {
        s.x -= (s.speed + gust * 5) * (dt / 16)
        if (s.x + s.len < 0) {
          s.x = width + Math.random() * 80
          s.y = Math.random() * height * 0.42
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
    </div>
  )
}
