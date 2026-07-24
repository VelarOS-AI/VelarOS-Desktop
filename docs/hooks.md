# Hooks 手册

> 本文件只记录 renderer 侧 hook 选择顺序和可复用清单。  
> 命令与分层速查见 [frontend-development.md](./frontend-development.md)。
> 使用原则：先查本文件，ahooks 有则直接用，没有再查项目专有 hooks，最后才自己实现。

---

## 项目专有 hooks

> 路径：`apps/desktop/src/renderer/src/hooks/`，ahooks 已有的功能不在此重复实现。

| Hook | 说明 |
|---|---|
| `useAutoFocus(ref)` | 挂载后自动聚焦到传入的 DOM ref |
| `useAutoResize(value)` | textarea 高度随内容自适应，返回 DOM ref |
| `useScrollToBottom(deps)` | 依赖变化时自动滚到底部，返回 DOM ref |
| `useStreamListener(callbacks)` | 订阅 IPC stream 事件（delta / end / error） |
| `useChat` | 聊天消息状态 + sendMessage / clearMessages |
| `useLayout` | 侧边栏折叠状态 + toggleSidebar |
| `useResult` | 消费 `Result<T>` 的统一 hook，管理 loading / error |

---

## ahooks

> `import useXxx from 'ahooks/lib/useXxx'`
> 完整文档：https://ahooks.js.org

### 状态

| Hook | 说明 |
|---|---|
| `useSetState` | 多字段对象状态首选，支持合并更新 |
| `useResetState` | 需要回到初始值的对象状态首选 |
| `useBoolean` | 布尔值 + `setTrue` / `setFalse` / `toggle` |
| `useToggle` | 两值切换，默认布尔，也可切换任意两个值 |
| `useCounter` | 计数器 + `inc` / `dec` / `set` / `reset`，支持 min/max |
| `useGetState` | 返回可在异步回调中读取最新 state 的 getter |
| `useRafState` | 用 `requestAnimationFrame` 节流的 `useState` |
| `useSafeState` | 组件卸载后不再 setState，避免内存泄漏 |
| `usePrevious` | 获取上一次渲染的值 |
| `useHistoryTravel` | 带撤销/重做的状态历史 |
| `useDynamicList` | 带 key 管理的动态列表（增/删/移动） |

> 渲染层不再使用 `useReactive`。  
> 多状态聚合默认选 `useSetState`，需要恢复初始值时选 `useResetState`。

### 副作用

| Hook | 说明 |
|---|---|
| `useMount` | 挂载后执行一次（替代 `useEffect(fn, [])`） |
| `useUnmount` | 卸载时执行 |
| `useUnmountedRef` | 返回 ref，卸载后 `.current === true` |
| `useUpdateEffect` | 跳过首次渲染，仅在依赖变化时执行 |
| `useUpdateLayoutEffect` | 同上，用 `useLayoutEffect` |
| `useAsyncEffect` | 支持 async 函数的 `useEffect` |
| `useDeepCompareEffect` | 依赖深比较的 `useEffect` |
| `useDeepCompareLayoutEffect` | 依赖深比较的 `useLayoutEffect` |
| `useTrackedEffect` | 可追踪哪个依赖触发了执行 |
| `useWhyDidYouUpdate` | 调试用，打印是哪个 prop/state 导致重渲染 |

### DOM

| Hook | 说明 |
|---|---|
| `useEventListener` | 声明式事件监听，自动清理 |
| `useClickAway` | 点击元素外部触发回调 |
| `useHover` | 监听元素 hover 状态 |
| `useSize` | 监听元素尺寸变化（ResizeObserver） |
| `useScroll` | 监听元素或窗口滚动位置 |
| `useMouse` | 监听鼠标位置 |
| `useInViewport` | 监听元素是否在视口内（IntersectionObserver） |
| `useFullscreen` | 全屏控制 |
| `useMutationObserver` | 封装 MutationObserver |
| `useFocusWithin` | 监听焦点是否在元素内部 |
| `useKeyPress` | 键盘事件监听，支持组合键 |
| `useLongPress` | 长按事件 |
| `useDrag` / `useDrop` | 拖拽 |
| `useTextSelection` | 获取用户选中的文本 |
| `useEventTarget` | 表单元素 value 双向绑定简化 |

### 性能优化

| Hook | 说明 |
|---|---|
| `useMemoizedFn` | 永不过期的稳定函数引用，替代 `useCallback` |
| `useCreation` | 稳定引用的值，替代 `useMemo`，保证只初始化一次 |
| `useLatest` | ref 始终指向最新值，在异步/事件回调中读取最新 state |
| `useDebounce` | 值的防抖 |
| `useThrottle` | 值的节流 |
| `useDebounceFn` | 函数的防抖，返回 `run` / `cancel` / `flush` |
| `useThrottleFn` | 函数的节流，返回 `run` / `cancel` / `flush` |
| `useDebounceEffect` | 防抖版 `useEffect` |
| `useThrottleEffect` | 节流版 `useEffect` |
| `useRafInterval` | 用 `requestAnimationFrame` 实现的 `setInterval` |
| `useRafTimeout` | 用 `requestAnimationFrame` 实现的 `setTimeout` |
| `useVirtualList` | 虚拟滚动列表 |

### 定时器

| Hook | 说明 |
|---|---|
| `useInterval` | 自动清理的 `setInterval` |
| `useTimeout` | 自动清理的 `setTimeout` |
| `useCountDown` | 倒计时，支持目标时间 |

### 异步 / 请求

| Hook | 说明 |
|---|---|
| `useRequest` | 功能完整的请求管理：loading、错误、缓存、轮询、防抖、节流 |
| `useLockFn` | 给异步函数加锁，防止并发重复执行 |

### 存储

| Hook | 说明 |
|---|---|
| `useLocalStorageState` | 持久化到 localStorage 的 state |
| `useSessionStorageState` | 持久化到 sessionStorage 的 state |
| `useCookieState` | 持久化到 Cookie 的 state |

### 其他

| Hook | 说明 |
|---|---|
| `useNetwork` | 网络状态（online/offline/type） |
| `useDocumentVisibility` | 页面可见性 |
| `useTitle` | 动态修改 `document.title` |
| `useFavicon` | 动态修改 favicon |
| `useResponsive` | 响应式断点监听 |
| `useWebSocket` | WebSocket 封装 |
| `useMap` | Map 数据结构 |
| `useSet` | Set 数据结构 |
| `useSelections` | 列表多选状态管理 |
| `useEventEmitter` | 跨组件事件通信 |
| `useControllableValue` | 受控/非受控组件统一处理 |
| `usePagination` | 分页状态管理（配合 useRequest） |
| `useInfiniteScroll` | 无限滚动（配合 useRequest） |
| `useIsomorphicLayoutEffect` | SSR 安全的 `useLayoutEffect` |
