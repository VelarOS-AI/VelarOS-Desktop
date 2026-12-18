import type { OperationSchema, OperationSurface } from '@velaros-ai/velaros/kernel'

/** Cua 的桌面工具子集。目标、读写权限和允许的字段在进入驱动前受宿主约束。 */
const number: OperationSchema = { type: 'integer', minimum: 0 }
const text: OperationSchema = { type: 'string', minLength: 1, maxLength: 10000 }
const identity = { pid: { type: 'integer', minimum: 1 }, window_id: number } as const
const windowTarget = {
  type: 'object',
  properties: { kind: { const: 'window' }, ...identity },
  required: ['kind', 'pid', 'window_id'],
  additionalProperties: false,
} as const
const desktopTarget = {
  type: 'object',
  properties: { kind: { const: 'desktop' }, display_id: { const: 'primary' } },
  required: ['kind', 'display_id'],
  additionalProperties: false,
} as const
const target = { anyOf: [windowTarget, desktopTarget] }
const position = { x: number, y: number }
const element = { element_token: text }
const address = { target, ...element, ...position }
const dimension = { max_image_dimension: { type: 'integer', minimum: 320, maximum: 2560 } } as const

function tool(
  summary: string,
  properties: Record<string, OperationSchema>,
  required: string[],
  write = false
): OperationSurface['operations'][string] {
  const hasInput = Object.keys(properties).length > 0
  return {
    summary,
    hasInput,
    input: hasInput
      ? { type: 'object', properties, required, additionalProperties: false }
      : { type: 'null' },
    output: { type: 'object', additionalProperties: true },
    effects: write ? 'write' : 'none',
    ...(write ? { allowedModes: ['execute'] as const } : {}),
  }
}
const operations = {
  check_permissions: tool('检查系统辅助功能和屏幕录制权限。', {}, []),
  list_windows: tool('查找目标应用及其 pid、window_id。', { pid: identity.pid, app: text }, []),
  get_window_state: tool(
    '读取指定窗口的控件及截图。每次读取会更新该窗口的令牌。',
    {
      ...identity,
      ...dimension,
      query: text,
      max_depth: { type: 'integer', minimum: 1, maximum: 12 },
      max_elements: { type: 'integer', minimum: 1, maximum: 500 },
      include_screenshot: { type: 'boolean' },
    },
    ['pid', 'window_id']
  ),
  get_desktop_state: tool('仅在需要真实键鼠时观察主屏。', dimension, []),
  click: tool(
    '优先用 element_token，像素点击用 target 和最新截图上的 x、y。',
    {
      ...address,
      button: { enum: ['left', 'right', 'middle'] },
      count: { type: 'integer', minimum: 1, maximum: 3 },
    },
    [],
    true
  ),
  set_value: tool(
    '按令牌为控件赋值，重新读取窗口核实。',
    { ...element, value: { type: 'string', maxLength: 10000 } },
    ['element_token', 'value'],
    true
  ),
  type_text: tool(
    '向控件或明确目标输入文字。只在重新观察确认后提交。',
    { ...address, text, delay_ms: { type: 'integer', minimum: 0, maximum: 200 } },
    ['text'],
    true
  ),
  press_key: tool('向控件或明确目标发送单键。', { ...address, key: text }, ['key'], true),
  hotkey: tool(
    '向控件或明确目标发送组合键。',
    { ...address, keys: { type: 'array', items: text, minItems: 2, maxItems: 8 } },
    ['keys'],
    true
  ),
  move_cursor: tool('在截图内移动指针。', { target, ...position }, ['target', 'x', 'y'], true),
  scroll: tool(
    '在指定目标滚动，方向为 up、down、left 或 right。',
    {
      ...address,
      direction: { enum: ['up', 'down', 'left', 'right'] },
      amount: { type: 'integer', minimum: 1, maximum: 50 },
    },
    ['direction'],
    true
  ),
  drag: tool(
    '在同一截图内拖拽。',
    {
      target,
      from_x: number,
      from_y: number,
      to_x: number,
      to_y: number,
      duration_ms: { type: 'integer', minimum: 100, maximum: 3000 },
    },
    ['target', 'from_x', 'from_y', 'to_x', 'to_y'],
    true
  ),
}

export const CuaCapability = {
  specifier: 'velaros:cua',
  namespace: 'cua',
  revision: '1',
  methods: Object.keys(operations),
  operations,
  declarations: `/** 直接操作 Cua Driver。先 list_windows 和 get_window_state，优先使用当前窗口的 element_token，其次按窗口截图像素操作。每次输入后重新观察，禁止自动切到真实桌面。 */
declare module 'velaros:cua' {
  type Window = {pid:number;window_id:number}
  type Target = ({kind:'window'} & Window) | {kind:'desktop';display_id:'primary'}
  type Pixel = {target:Target;x:number;y:number}
  type Element = {element_token:string}
  type Input = Element | Pixel | {target:Target}
  type Result = {effect?:string;[key:string]:unknown}
  /** 检查操作系统权限。 */
  export function check_permissions():Promise<Result>
  /** 传 {} 列出当前桌面可见窗口。 */
  export function list_windows(input:{pid?:number;app?:string}):Promise<{windows:(Window & {app_name:string;title:string})[]}>
  /** 最新截图随结果交付。新状态替换本窗口上次观察。 */
  export function get_window_state(input:Window & {max_image_dimension?:number;max_elements?:number;max_depth?:number;query?:string;include_screenshot?:boolean}):Promise<Result & {elements?:{role:string;label?:string;element_token?:string;enabled?:boolean}[]}>
  /** 仅在要使用真实鼠标或键盘时调用。 */
  export function get_desktop_state(input:{max_image_dimension?:number}):Promise<Result>
  export function click(input:(Element | Pixel) & {button?:'left'|'right'|'middle';count?:number}):Promise<Result>
  export function set_value(input:Element & {value:string}):Promise<Result>
  export function type_text(input:Input & {text:string;delay_ms?:number}):Promise<Result>
  export function press_key(input:Input & {key:string}):Promise<Result>
  export function hotkey(input:Input & {keys:string[]}):Promise<Result>
  export function move_cursor(input:Pixel):Promise<Result>
  export function scroll(input:Input & {direction:'up'|'down'|'left'|'right';amount?:number}):Promise<Result>
  export function drag(input:{target:Target;from_x:number;from_y:number;to_x:number;to_y:number;duration_ms?:number}):Promise<Result>
}`,
  template: `import {list_windows,get_window_state,click,type_text,hotkey} from 'velaros:cua'
const {windows}=await list_windows({})
console.log(windows)
// 选定唯一窗口，检查控件。坐标使用该窗口的截图像素。
async function inspect(pid,window_id){return get_window_state({pid,window_id})}
async function activate(element_token){return click({element_token})}
async function fill(element_token,text){return type_text({element_token,text})}
async function shortcut(pid,window_id,keys){return hotkey({target:{kind:'window',pid,window_id},keys})}`,
} satisfies OperationSurface
