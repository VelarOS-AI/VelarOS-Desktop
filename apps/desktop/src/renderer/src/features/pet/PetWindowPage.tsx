/**
 * 桌面宠物「哈基米」：住在桌面上的经典像素猫（独立透明置顶小窗）。
 *
 * 美术资产 = 开源 oneko 原版雪碧图（256×128，8×4 帧，32px/帧；经用户批准从
 * adryd325/oneko.js 引入，不做染色——用户裁决用原版配色）。
 * 动画 = 帧引擎按状态机切帧（idle/瞌睡/挠痒/受惊），200ms 一拍。
 *
 * 它操控 VelarOS 走 hooks 控制面（renderer invokeVelarHookCommand 直达命令网关）：
 * 点探索芯片 → navigate_page + guide_op show 在主窗拉聚光讲解；输入想做的事 →
 * send_task 自动建会话开跑，随后 wait_for_idle 盯到干完回报「搞定」。
 * 与外部 agent 同一条控制面；按住本体才拖动，点击本体开合语泡。
 */
import {
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactElement,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react'
import { MicrophoneIcon } from '@phosphor-icons/react'
import { Log, toNullable } from '@velaros-ai/core'

import { useMemoizedFn, useTimerScope } from '@hooks/generic'
import { useI18n } from '@/i18n'
import { rendererIpc } from '@/ipc'

import { type ExplorationEntry, pickExplorationEntries } from '../onboarding/tours/explorationPool'

import onekoSheetUrl from './assets/oneko.gif'
import { buildPetDebugSimulatedUserPrompt, usePetRealtimeVoice } from './usePetRealtimeVoice'

import styles from '@/styles/features/pet/PetWindow.module.css'

const log = Log.tag('pet-window')

const MoodPollMs = 2500
const ActiveMoodHoldMs = 6000
const StatusHoldMs = 2800
/** 闲置多久开始打瞌睡。 */
const SleepAfterIdleMs = 75_000
const SleepCheckMs = 5000
/** 闲时小动作（挠痒）的节奏与时长。 */
const QuirkEveryMs = 13_000
const QuirkDurationMs = 2400
/** 帧引擎节拍。 */
const FrameTickMs = 200
/** 回复气泡停留时长（点猫/点泡或超时收起）。 */
const ReplyHoldMs = 60_000
/** 思考态兜底超时：主进程 180s 执行超时 + 余量；事件丢失也不能让猫卡在思考动画里。 */
const ThinkingGuardMs = 200_000
const DragThresholdPx = 4
const DragHoldMs = 180
const PostDragClickSuppressMs = 250

const GreetingKeys = [
  'tour.petGreeting1',
  'tour.petGreeting2',
  'tour.petGreeting3',
  'tour.petGreeting4',
] as const

/** oneko 雪碧图姿势表：坐标 × 帧格 = background-position。 */
const OnekoFramePx = 32
/** 像素画只能整数倍放大，否则边缘采样出毛边（底盘变糊变宽的元凶）。 */
const OnekoScale = 3
const OnekoSheet = { width: 256, height: 128 }
const OnekoPoses = {
  idle: [[-3, -3]],
  alert: [[-7, -3]],
  tired: [[-3, -2]],
  /** 思考：安静坐定为主，间歇抬爪挠头两轮（挠痒帧不张嘴；哈欠帧会显得一直张嘴，别用）。 */
  thinking: [
    [-3, -3],
    [-3, -3],
    [-3, -3],
    [-3, -3],
    [-3, -3],
    [-3, -3],
    [-5, 0],
    [-6, 0],
    [-7, 0],
    [-5, 0],
    [-6, 0],
    [-7, 0],
  ],
  sleeping: [
    [-2, 0],
    [-2, -1],
  ],
  scratchSelf: [
    [-5, 0],
    [-6, 0],
    [-7, 0],
  ],
  scratchWallN: [
    [0, 0],
    [0, -1],
  ],
  scratchWallS: [
    [-7, -1],
    [-6, -2],
  ],
  scratchWallE: [
    [-2, -2],
    [-2, -3],
  ],
  scratchWallW: [
    [-4, 0],
    [-4, -1],
  ],
  runN: [
    [-1, -2],
    [-1, -3],
  ],
  runNE: [
    [0, -2],
    [0, -3],
  ],
  runE: [
    [-3, 0],
    [-3, -1],
  ],
  runSE: [
    [-5, -1],
    [-5, -2],
  ],
  runS: [
    [-6, -3],
    [-7, -2],
  ],
  runSW: [
    [-5, -3],
    [-6, -1],
  ],
  runW: [
    [-4, -2],
    [-4, -3],
  ],
  runNW: [
    [-1, 0],
    [-1, -1],
  ],
} as const

type OnekoPoseName = keyof typeof OnekoPoses
type OnekoFrame = readonly [number, number]

interface OnekoAlphaMask {
  width: number
  height: number
  data: Uint8ClampedArray
}

interface PetDragState {
  pointerId: number
  startScreenX: number
  startScreenY: number
  startWindowX: number
  startWindowY: number
  armed: boolean
  moved: boolean
}

type PetMood = 'idle' | 'active'
type PetReplyAction = 'open-microphone-settings'

interface PetWindowPageProps {
  initialGreeting: Nullable<{ text: string; autoDismissMs?: number; speak?: boolean }>
  initialRealtimeOnboarding: boolean
  initialModIntroduction: boolean
}

export function PetWindowPage({
  initialGreeting,
  initialRealtimeOnboarding,
  initialModIntroduction,
}: PetWindowPageProps): ReactElement {
  const { locale, t } = useI18n()
  const timers = useTimerScope('PetWindowPage')
  const realtimeVoice = usePetRealtimeVoice()
  const resolvedInitialGreeting =
    initialGreeting ??
    (initialModIntroduction ? { text: t('tour.petTourGreeting'), autoDismissMs: 16_000 } : null)
  const [mood, setMood] = useState<PetMood>(resolvedInitialGreeting ? 'active' : 'idle')
  const [sleeping, setSleeping] = useState(false)
  const [menuEntries, setMenuEntries] = useState<Nullable<ExplorationEntry[]>>(null)
  const [greetingKey, setGreetingKey] = useState<(typeof GreetingKeys)[number]>(GreetingKeys[0])
  const [statusText, setStatusText] = useState<Nullable<string>>(null)
  const [inputText, setInputText] = useState('')
  /** 管家在想：等待 Pet_ChatReply 期间的思考态（动画 + 「…」泡）。 */
  const [thinking, setThinking] = useState(false)
  /** 管家最近一条回复或可见错误；统一显示在猫头顶气泡里，点猫或超时收起。 */
  const [replyText, setReplyText] = useState<Nullable<string>>(
    toNullable(resolvedInitialGreeting?.text)
  )
  const [replyAction, setReplyAction] = useState<Nullable<PetReplyAction>>(null)
  const expanded = !!(menuEntries || thinking || replyText || statusText || realtimeVoice.active)
  const [panelReady, setPanelReady] = useState(false)
  const [grabbed, setGrabbed] = useState(false)
  const [framePosition, setFramePosition] = useState<OnekoFrame>(OnekoPoses.idle[0])
  const lastPointerPositionRef = useRef<Nullable<{ x: number; y: number }>>(null)
  const mousePassthroughRef = useRef<Nullable<boolean>>(null)
  const spriteAlphaMaskRef = useRef<Nullable<OnekoAlphaMask>>(null)
  const dragStateRef = useRef<Nullable<PetDragState>>(null)
  const suppressClickUntilRef = useRef(0)
  const resizeSequenceRef = useRef(0)
  const eventSequenceRef = useRef(0)
  const lastInteractionRef = useRef(Date.now())
  const quirkUntilRef = useRef(0)
  const quirkPoseRef = useRef<OnekoPoseName>('scratchSelf')
  const sleepStartedAtRef = useRef(0)
  const frameTickRef = useRef(0)
  const moodResetLeaseRef = useRef<Nullable<{ dispose: () => void }>>(null)
  const replyHoldLeaseRef = useRef<Nullable<{ dispose: () => void }>>(null)
  const thinkingGuardLeaseRef = useRef<Nullable<{ dispose: () => void }>>(null)
  const dragHoldLeaseRef = useRef<Nullable<{ dispose: () => void }>>(null)
  const initialRealtimeStartedRef = useRef(false)

  const speakPetText = useMemoizedFn((text: string): void => {
    if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return
    const utterance = new SpeechSynthesisUtterance(text)
    utterance.lang = locale === 'zh-CN' ? 'zh-CN' : 'en-US'
    utterance.rate = 1.04
    utterance.pitch = 1.08
    const matchingVoice = window.speechSynthesis
      .getVoices()
      .find((voice) => voice.lang.toLowerCase().startsWith(locale === 'zh-CN' ? 'zh' : 'en'))
    if (matchingVoice) utterance.voice = matchingVoice
    window.speechSynthesis.cancel()
    window.speechSynthesis.speak(utterance)
  })

  // 新建宠物窗时把问候作为首帧状态传入，不再依赖窗口加载后的易丢 IPC 时序。
  useEffect(() => {
    if (!resolvedInitialGreeting) return
    if (resolvedInitialGreeting.speak) speakPetText(resolvedInitialGreeting.text)
    const lease = timers.after(
      resolvedInitialGreeting.autoDismissMs ?? ReplyHoldMs,
      () => {
        setReplyText(null)
        setReplyAction(null)
      },
      { label: 'pet.initialGreetingHold' }
    )
    replyHoldLeaseRef.current = lease
    return () => {
      if (replyHoldLeaseRef.current === lease) replyHoldLeaseRef.current = null
      lease.dispose()
    }
  }, [
    resolvedInitialGreeting?.autoDismissMs,
    resolvedInitialGreeting?.speak,
    resolvedInitialGreeting?.text,
    speakPetText,
    timers,
  ])

  // 独立宠物窗不经过主窗口的登录门控；设备被官网下线时也必须立即断开语音和麦克风。
  useEffect(
    () =>
      rendererIpc.app.account.onCloudAccountSessionInvalidated(() => {
        realtimeVoice.stop()
        setThinking(false)
        setReplyText(null)
        setReplyAction(null)
        setStatusText(null)
      }),
    [realtimeVoice.stop]
  )

  // 独立透明窗：整页背景必须透出桌面。
  useEffect(() => {
    document.documentElement.classList.add('petWindowRoot')
    document.body.classList.add('petWindowRoot')
    return () => {
      document.documentElement.classList.remove('petWindowRoot')
      document.body.classList.remove('petWindowRoot')
    }
  }, [])

  const setMousePassthrough = useMemoizedFn((passthrough: boolean): void => {
    if (mousePassthroughRef.current === passthrough) return
    mousePassthroughRef.current = passthrough
    rendererIpc.app.petSetMousePassthrough(passthrough)
  })

  const syncMousePassthrough = useMemoizedFn((position?: { x: number; y: number }): void => {
    if (position) lastPointerPositionRef.current = position
    if (dragStateRef.current) {
      setMousePassthrough(false)
      return
    }
    const pointer = lastPointerPositionRef.current
    const target = pointer ? document.elementFromPoint(pointer.x, pointer.y) : null
    const visiblePanel = !!target?.closest('[data-pet-mouse-target]')
    const sprite = target?.closest<HTMLElement>('[data-pet-sprite]')
    let visibleSpritePixel = false

    if (pointer && sprite) {
      const bounds = sprite.getBoundingClientRect()
      const frameX = Math.floor((pointer.x - bounds.left) / OnekoScale)
      const frameY = Math.floor((pointer.y - bounds.top) / OnekoScale)
      const sourceX = -framePosition[0] * OnekoFramePx + frameX
      const sourceY = -framePosition[1] * OnekoFramePx + frameY
      const mask = spriteAlphaMaskRef.current
      visibleSpritePixel =
        !mask ||
        (sourceX >= 0 &&
          sourceY >= 0 &&
          sourceX < mask.width &&
          sourceY < mask.height &&
          mask.data[(sourceY * mask.width + sourceX) * 4 + 3] > 0)
    }

    setMousePassthrough(!visiblePanel && !visibleSpritePixel)
  })

  // GIF 是一张带透明通道的雪碧表；缓存 alpha 后，猫周围透明像素也能穿透点击。
  useEffect(() => {
    const image = new Image()
    const handleLoad = (): void => {
      const canvas = document.createElement('canvas')
      canvas.width = image.naturalWidth
      canvas.height = image.naturalHeight
      const context = canvas.getContext('2d')
      if (!context) return
      context.drawImage(image, 0, 0)
      spriteAlphaMaskRef.current = {
        width: canvas.width,
        height: canvas.height,
        data: context.getImageData(0, 0, canvas.width, canvas.height).data,
      }
      syncMousePassthrough()
    }
    image.addEventListener('load', handleLoad)
    image.src = onekoSheetUrl
    return () => image.removeEventListener('load', handleLoad)
  }, [syncMousePassthrough])

  // 穿透模式仍会收到 Electron forward 的 mousemove；移动到猫/可见语泡时恢复窗口命中。
  useEffect(() => {
    const handleMouseMove = (event: MouseEvent): void => {
      syncMousePassthrough({ x: event.clientX, y: event.clientY })
    }
    const handleMouseLeave = (): void => {
      lastPointerPositionRef.current = null
      setMousePassthrough(true)
    }
    window.addEventListener('mousemove', handleMouseMove, true)
    document.documentElement.addEventListener('mouseleave', handleMouseLeave)
    syncMousePassthrough()
    return () => {
      window.removeEventListener('mousemove', handleMouseMove, true)
      document.documentElement.removeEventListener('mouseleave', handleMouseLeave)
    }
  }, [setMousePassthrough, syncMousePassthrough])

  // 窗口收放后校准同一屏幕光标的新 client 坐标，再按真实可见像素更新穿透。
  useLayoutEffect(() => {
    const sequence = ++resizeSequenceRef.current
    if (!expanded) setPanelReady(false)
    void rendererIpc.app.petSetExpanded(expanded).then(({ deltaX, deltaY }) => {
      const pointer = lastPointerPositionRef.current
      if (pointer) {
        pointer.x -= deltaX
        pointer.y -= deltaY
      }
      if (resizeSequenceRef.current === sequence) setPanelReady(expanded)
      syncMousePassthrough()
    })
  }, [expanded, syncMousePassthrough])

  // 面板变化后重新命中；动画切帧不反复切换穿透，避免按下前一瞬间闪断。
  useLayoutEffect(() => {
    syncMousePassthrough()
  }, [
    menuEntries,
    panelReady,
    realtimeVoice.active,
    realtimeVoice.transcript,
    replyText,
    statusText,
    thinking,
    syncMousePassthrough,
  ])

  const finishDrag = useMemoizedFn((event: ReactPointerEvent<HTMLDivElement>): void => {
    const drag = dragStateRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    dragHoldLeaseRef.current?.dispose()
    dragHoldLeaseRef.current = null
    if (drag.armed || drag.moved) {
      suppressClickUntilRef.current = Date.now() + PostDragClickSuppressMs
    }
    dragStateRef.current = null
    setGrabbed(false)
    lastPointerPositionRef.current = { x: event.clientX, y: event.clientY }
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    syncMousePassthrough()
  })

  const handleCreaturePointerDown = useMemoizedFn(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      if (!event.isPrimary || event.button !== 0) return
      event.preventDefault()
      const drag: PetDragState = {
        pointerId: event.pointerId,
        startScreenX: event.screenX,
        startScreenY: event.screenY,
        startWindowX: window.screenX,
        startWindowY: window.screenY,
        armed: false,
        moved: false,
      }
      dragStateRef.current = drag
      event.currentTarget.setPointerCapture(event.pointerId)
      setMousePassthrough(false)
      dragHoldLeaseRef.current?.dispose()
      dragHoldLeaseRef.current = timers.after(
        DragHoldMs,
        () => {
          if (dragStateRef.current !== drag) return
          drag.armed = true
          setGrabbed(true)
        },
        { label: 'pet.dragHold' }
      )
    }
  )

  const handleCreaturePointerMove = useMemoizedFn(
    (event: ReactPointerEvent<HTMLDivElement>): void => {
      const drag = dragStateRef.current
      if (!drag || drag.pointerId !== event.pointerId) return
      if ((event.buttons & 1) === 0) {
        finishDrag(event)
        return
      }
      event.preventDefault()
      lastPointerPositionRef.current = { x: event.clientX, y: event.clientY }
      if (!drag.armed) return
      drag.moved ||=
        Math.hypot(event.screenX - drag.startScreenX, event.screenY - drag.startScreenY) >=
        DragThresholdPx
      if (!drag.moved) return
      rendererIpc.app.petMove({
        x: drag.startWindowX + event.screenX - drag.startScreenX,
        y: drag.startWindowY + event.screenY - drag.startScreenY,
      })
    }
  )

  const handleCreatureClick = useMemoizedFn((): void => {
    if (Date.now() <= suppressClickUntilRef.current) {
      suppressClickUntilRef.current = 0
      return
    }
    toggleMenu()
  })

  const handleCreatureContextMenu = useMemoizedFn(
    (event: ReactMouseEvent<HTMLDivElement>): void => {
      event.preventDefault()
      markInteraction()
      void rendererIpc.app.petOpenContextMenu({ dismissLabel: t('tour.petClose') })
    }
  )

  /** 收起回复气泡。 */
  const dismissReply = useMemoizedFn((): void => {
    replyHoldLeaseRef.current?.dispose()
    replyHoldLeaseRef.current = null
    setReplyText(null)
    setReplyAction(null)
  })

  /** 管家回复和错误都弹在头顶；停留超时自动收起，避免短状态条裁断长文案。 */
  const showReply = useMemoizedFn(
    (text: string, autoDismissMs = ReplyHoldMs, action: Nullable<PetReplyAction> = null): void => {
      replyHoldLeaseRef.current?.dispose()
      replyHoldLeaseRef.current = timers.after(autoDismissMs, dismissReply, {
        label: 'pet.replyHold',
      })
      setStatusText(null)
      setReplyText(text)
      setReplyAction(action)
    }
  )

  const markInteraction = useMemoizedFn((): void => {
    lastInteractionRef.current = Date.now()
    if (sleeping) setSleeping(false)
  })

  // 生命体征：轮询 hooks 事件流，主 app 有执行动静就兴奋。
  useEffect(() => {
    const lease = timers.every(
      MoodPollMs,
      () => {
        void rendererIpc.hooks
          .listVelarHookEvents({ afterSequence: eventSequenceRef.current, limit: 50 })
          .then((result) => {
            if (!result.ok) return
            eventSequenceRef.current = result.data.nextSequence
            const excited = result.data.events.some((event) => event.kind.startsWith('execution'))
            if (!excited) return

            setMood('active')
            moodResetLeaseRef.current?.dispose()
            moodResetLeaseRef.current = timers.after(ActiveMoodHoldMs, () => setMood('idle'), {
              label: 'pet.moodReset',
            })
          })
      },
      { label: 'pet.moodPoll' }
    )
    return () => lease.dispose()
  }, [timers])

  // 打瞌睡：闲置超时入睡；任何互动即醒。思考中/回复挂着时不睡。
  useEffect(() => {
    const lease = timers.every(
      SleepCheckMs,
      () => {
        if (menuEntries || sleeping || thinking || replyText || realtimeVoice.active) return
        if (Date.now() - lastInteractionRef.current >= SleepAfterIdleMs) {
          sleepStartedAtRef.current = Date.now()
          setSleeping(true)
        }
      },
      { label: 'pet.sleepCheck' }
    )
    return () => lease.dispose()
  }, [timers, menuEntries, sleeping, thinking, replyText, realtimeVoice.active])

  // 闲时小动作：醒着且没在说话时，随机来一段（挠痒/打哈欠/刨地），让 idle 活起来。
  useEffect(() => {
    const quirkPool: OnekoPoseName[] = ['scratchSelf', 'tired']
    const lease = timers.every(
      QuirkEveryMs,
      () => {
        if (sleeping || menuEntries || thinking || realtimeVoice.active) return
        quirkPoseRef.current = quirkPool[Math.floor(Math.random() * quirkPool.length)]
        quirkUntilRef.current = Date.now() + QuirkDurationMs
      },
      { label: 'pet.quirk' }
    )
    return () => lease.dispose()
  }, [timers, sleeping, menuEntries, thinking, realtimeVoice.active])

  /** 帧引擎：按状态机选姿势，节拍推帧。 */
  useEffect(() => {
    const resolvePose = (): OnekoPoseName => {
      if (thinking || realtimeVoice.state === 'connecting' || realtimeVoice.state === 'acting')
        return 'thinking'
      if (realtimeVoice.state === 'speaking') return 'scratchSelf'
      if (sleeping) {
        // 入睡先打个哈欠（tired），一秒后进入睡眠循环帧。
        return Date.now() - sleepStartedAtRef.current < 1200 ? 'tired' : 'sleeping'
      }
      if (Date.now() < quirkUntilRef.current) return quirkPoseRef.current
      if (mood === 'active') return 'scratchSelf'
      return 'idle'
    }

    const lease = timers.every(
      FrameTickMs,
      () => {
        frameTickRef.current += 1
        const frames = OnekoPoses[resolvePose()]
        const frame = frames[frameTickRef.current % frames.length]
        setFramePosition(frame)
      },
      { label: 'pet.frameTick' }
    )
    return () => lease.dispose()
  }, [timers, sleeping, mood, thinking, realtimeVoice.state])

  const showStatus = useMemoizedFn((text: string): void => {
    setStatusText(text)
    timers.after(StatusHoldMs, () => setStatusText(null), { label: 'pet.statusHold' })
  })

  // 连接或麦克风失败时，语音面板收起并在猫上方给出可见反馈。
  useEffect(() => {
    if (realtimeVoice.state !== 'error') return
    if (realtimeVoice.errorCode === 'microphone-permission-denied') {
      showReply(
        t('tour.petRealtimeMicrophonePermissionDenied'),
        ReplyHoldMs,
        'open-microphone-settings'
      )
      return
    }
    showReply(realtimeVoice.errorMessage ?? t('tour.petRealtimeFailed'))
  }, [realtimeVoice.errorCode, realtimeVoice.errorMessage, realtimeVoice.state, showReply, t])

  const openMicrophoneSettings = useMemoizedFn(async (): Promise<void> => {
    try {
      const result = await rendererIpc.settings.openMicrophoneSettings()
      if (!result.ok) showReply(t('tour.petRealtimeOpenMicrophoneSettingsFailed'))
    } catch (error) {
      log.warn('哈基米打开麦克风设置失败', error)
      showReply(t('tour.petRealtimeOpenMicrophoneSettingsFailed'))
    }
  })

  /** 庆祝一下：挠痒两秒。 */
  const celebrate = useMemoizedFn((): void => {
    quirkUntilRef.current = Date.now() + QuirkDurationMs
  })

  const startRealtimeVoice = useMemoizedFn(
    async (
      mode: 'default' | 'onboarding' = 'default',
      debugTurn?: { message: string; repeat: boolean }
    ): Promise<void> => {
      setMenuEntries(null)
      setThinking(false)
      dismissReply()
      markInteraction()
      await realtimeVoice.start({
        openingLine: t(
          mode === 'onboarding'
            ? 'tour.petRealtimeOnboardingOpeningLine'
            : 'tour.petRealtimeOpeningLine'
        ),
        continuationPrompt: debugTurn
          ? buildPetDebugSimulatedUserPrompt(debugTurn.message, debugTurn.repeat)
          : t(
              mode === 'onboarding'
                ? 'tour.petRealtimeOnboardingContinuationPrompt'
                : 'tour.petRealtimeContinuationPrompt'
            ),
      })
    }
  )

  // 欢迎页的一次点击直接交接到语音，不要求用户再到宠物菜单里点一次麦克风。
  useEffect(() => {
    if (!initialRealtimeOnboarding || initialRealtimeStartedRef.current) return
    initialRealtimeStartedRef.current = true
    void startRealtimeVoice('onboarding')
  }, [initialRealtimeOnboarding, startRealtimeVoice])

  // 管家回复推送：收到即退出思考态；回复和错误都进头顶气泡，避免长错误被窗口裁断。
  useEffect(
    () =>
      rendererIpc.app.onPetChatReply((event) => {
        markInteraction()
        if (event.kind === 'wake') {
          setMood('active')
          return
        }
        if (event.kind === 'start-realtime-onboarding') {
          void startRealtimeVoice('onboarding')
          return
        }
        if (event.kind === 'debug-realtime-input') {
          if (!realtimeVoice.injectDebugTurn(event.text, event.repeat)) {
            void startRealtimeVoice('onboarding', {
              message: event.text,
              repeat: event.repeat,
            })
          }
          return
        }
        thinkingGuardLeaseRef.current?.dispose()
        thinkingGuardLeaseRef.current = null
        setThinking(false)
        if (event.kind === 'reply') {
          showReply(event.text, event.autoDismissMs)
          if (event.speak) speakPetText(event.text)
          celebrate()
          return
        }
        showReply(
          t(event.code === 'model-missing' ? 'tour.petStatusModelMissing' : 'tour.petStatusFailed')
        )
      }),
    [
      celebrate,
      markInteraction,
      realtimeVoice.injectDebugTurn,
      showReply,
      speakPetText,
      startRealtimeVoice,
      t,
    ]
  )

  const toggleMenu = useMemoizedFn((): void => {
    markInteraction()
    if (realtimeVoice.active) {
      realtimeVoice.stop()
      return
    }
    // 思考中点猫不打断；先收回复气泡，再点才开菜单。
    if (thinking) return
    if (replyText) {
      dismissReply()
      return
    }
    if (menuEntries) {
      setMenuEntries(null)
      return
    }
    setGreetingKey(GreetingKeys[Math.floor(Math.random() * GreetingKeys.length)])
    setMenuEntries(pickExplorationEntries(3))
  })

  const realtimeStatusText =
    realtimeVoice.state === 'connecting'
      ? t('tour.petRealtimeConnecting')
      : realtimeVoice.state === 'speaking'
        ? t('tour.petRealtimeSpeaking')
        : realtimeVoice.state === 'acting'
          ? t('tour.petRealtimeActing')
          : t('tour.petRealtimeListening')

  /** 探索芯片：经 hooks 控制面在主窗口拉起「导航 + 聚光讲解」。 */
  const exploreEntry = useMemoizedFn(async (entry: ExplorationEntry): Promise<void> => {
    setMenuEntries(null)
    const location = entry.step.location
    if (location) {
      await rendererIpc.hooks.invokeVelarHookCommand({
        kind: 'navigate_page',
        source: 'pet',
        page: location.page,
        settingsTab: location.settingsTab,
        settingsFocus: location.settingsFocus,
      })
    }
    const shown = await rendererIpc.hooks.invokeVelarHookCommand({
      kind: 'guide_op',
      source: 'pet',
      op: 'show',
      bubble: {
        anchorId: entry.step.anchorId,
        title: t(entry.step.titleKey),
        body: t(entry.step.bodyKey),
        showNext: true,
        placement: entry.step.placement,
      },
    })
    if (shown.ok && shown.data.ok !== false) showStatus(t('tour.petStatusGuided'))
    else showReply(t('tour.petStatusBlocked'))
  })

  /**
   * 自由输入：交给管家本尊（主进程 headless agent，不建正式会话）。
   * 发送 → 猫站定进思考态 → Pet_ChatReply 推回 → 回复气泡弹在头顶。
   */
  const submitTask = useMemoizedFn(async (): Promise<void> => {
    const message = inputText.trim()
    if (!message || thinking) return

    setInputText('')
    setMenuEntries(null)
    markInteraction()
    replyHoldLeaseRef.current?.dispose()
    replyHoldLeaseRef.current = null
    setReplyText(null)
    setReplyAction(null)
    setThinking(true)
    // 兜底护栏：事件丢失也不能让猫永远卡在思考动画里。
    thinkingGuardLeaseRef.current?.dispose()
    thinkingGuardLeaseRef.current = timers.after(
      ThinkingGuardMs,
      () => {
        setThinking(false)
        showReply(t('tour.petStatusFailed'))
      },
      { label: 'pet.thinkingGuard' }
    )

    const failSend = (reason: LooseOptional<'busy' | 'unavailable'>): void => {
      thinkingGuardLeaseRef.current?.dispose()
      thinkingGuardLeaseRef.current = null
      setThinking(false)
      showReply(t(reason === 'busy' ? 'tour.petStatusBusy' : 'tour.petStatusFailed'))
    }
    try {
      const sent = await rendererIpc.app.petChat({ message })
      if (!sent.accepted) failSend(sent.reason)
    } catch (error) {
      log.warn('哈基米文字任务发送失败', error)
      failSend(null)
    }
  })

  return (
    <div className={styles.stage} onMouseMove={markInteraction}>
      {panelReady && !!statusText && (
        <div className={styles.status} data-pet-mouse-target>
          {statusText}
        </div>
      )}

      {panelReady && realtimeVoice.active && (
        <div className={styles.speech} data-pet-mouse-target>
          <div className={styles.realtimeHeader}>
            <span className={styles.realtimeStatus} data-state={realtimeVoice.state}>
              {realtimeStatusText}
            </span>
            <button type="button" className={styles.realtimeStop} onClick={realtimeVoice.stop}>
              {t('tour.petRealtimeStop')}
            </button>
          </div>
          <div className={styles.speechReply} aria-live="polite">
            {realtimeVoice.transcript || realtimeStatusText}
          </div>
          <span className={styles.speechTail} aria-hidden />
        </div>
      )}

      {panelReady && thinking && !realtimeVoice.active && (
        <div className={styles.speech} data-pet-mouse-target>
          <div className={styles.thinkingDots} aria-label="thinking">
            <span />
            <span />
            <span />
          </div>
          <span className={styles.speechTail} aria-hidden />
        </div>
      )}

      {panelReady && !!replyText && !thinking && !realtimeVoice.active && (
        <div
          className={styles.speech}
          data-pet-mouse-target
          role={replyAction ? undefined : 'button'}
          tabIndex={replyAction ? undefined : 0}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={dismissReply}
          onKeyDown={(event) => {
            if (!replyAction && (event.key === 'Enter' || event.key === 'Escape')) dismissReply()
          }}
        >
          <div className={styles.speechReplyRow}>
            <div className={styles.speechReply}>{replyText}</div>
            {replyAction === 'open-microphone-settings' && (
              <button
                type="button"
                className={styles.speechReplyAction}
                onClick={(event) => {
                  event.stopPropagation()
                  void openMicrophoneSettings()
                }}
              >
                {t('tour.petRealtimeOpenMicrophoneSettings')}
              </button>
            )}
          </div>
          <span className={styles.speechTail} aria-hidden />
        </div>
      )}

      {panelReady && !!menuEntries && !realtimeVoice.active && (
        <div className={styles.speech} data-pet-mouse-target>
          <div className={styles.speechTitle}>{t(greetingKey)}</div>
          <div className={styles.speechChips}>
            {menuEntries.map((entry) => (
              <button
                key={entry.step.id}
                type="button"
                className={styles.chip}
                onClick={() => void exploreEntry(entry)}
              >
                {t(entry.labelKey)}
              </button>
            ))}
          </div>
          <div className={styles.speechInputRow}>
            <input
              className={styles.speechInput}
              value={inputText}
              placeholder={t('tour.petInputPlaceholder')}
              onChange={(event) => setInputText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' && !event.nativeEvent.isComposing) void submitTask()
              }}
            />
            <button
              type="button"
              className={styles.realtimeStart}
              title={t('tour.petRealtimeStart')}
              aria-label={t('tour.petRealtimeStart')}
              onClick={() => void startRealtimeVoice()}
            >
              <MicrophoneIcon size={16} weight="bold" aria-hidden />
            </button>
            <button type="button" className={styles.speechSend} onClick={() => void submitTask()}>
              {t('tour.guideInputSend')}
            </button>
          </div>
          <span className={styles.speechTail} aria-hidden />
        </div>
      )}

      <div
        className={styles.creature}
        data-grabbed={grabbed}
        onClick={handleCreatureClick}
        onContextMenu={handleCreatureContextMenu}
        onLostPointerCapture={finishDrag}
        onPointerCancel={finishDrag}
        onPointerDown={handleCreaturePointerDown}
        onPointerMove={handleCreaturePointerMove}
        onPointerUp={finishDrag}
      >
        {/* 雪碧图帧渲染：几何全由帧引擎掌管（32px 帧格 × 缩放） */}
        <div
          className={styles.sprite}
          data-pet-sprite
          style={{
            width: OnekoFramePx * OnekoScale,
            height: OnekoFramePx * OnekoScale,
            backgroundImage: `url(${onekoSheetUrl})`,
            backgroundSize: `${OnekoSheet.width * OnekoScale}px ${OnekoSheet.height * OnekoScale}px`,
            backgroundPosition: `${framePosition[0] * OnekoFramePx * OnekoScale}px ${framePosition[1] * OnekoFramePx * OnekoScale}px`,
          }}
        />
      </div>
    </div>
  )
}
