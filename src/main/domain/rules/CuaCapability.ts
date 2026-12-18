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
  list_windows: tool('{} 返回 windows，核对应用和标题。', { pid: identity.pid, app: text }, []),
  get_window_state: tool(
    '{pid,window_id} 返回控件和截图。',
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
  get_desktop_state: tool('{} 观察主屏，仅用于真实键鼠。', dimension, []),
  click: tool(
    '优先用 {element_token} 点击控件。',
    {
      ...address,
      button: { enum: ['left', 'right', 'middle'] },
      count: { type: 'integer', minimum: 1, maximum: 3 },
    },
    [],
    true
  ),
  set_value: tool(
    '{element_token,value} 赋值。',
    { ...element, value: { type: 'string', maxLength: 10000 } },
    ['element_token', 'value'],
    true
  ),
  type_text: tool(
    '{element_token,text} 读回核实。',
    { ...address, text, delay_ms: { type: 'integer', minimum: 0, maximum: 200 } },
    ['text'],
    true
  ),
  press_key: tool('{target,key} 确认焦点后按键。', { ...address, key: text }, ['key'], true),
  hotkey: tool(
    '{target,keys} 传按键数组。',
    { ...address, keys: { type: 'array', items: text, minItems: 2, maxItems: 8 } },
    ['keys'],
    true
  ),
  move_cursor: tool(
    '{target,x,y} 使用截图像素。',
    { target, ...position },
    ['target', 'x', 'y'],
    true
  ),
  scroll: tool(
    '{target,x,y,direction}',
    {
      ...address,
      direction: { enum: ['up', 'down', 'left', 'right'] },
      amount: { type: 'integer', minimum: 1, maximum: 50 },
    },
    ['direction'],
    true
  ),
  drag: tool(
    '同一截图内从起点拖拽到终点。',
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
  declarations: `/** Cua 桌面操作，指定窗口仅后台执行。先 list_windows({}) 和 get_window_state({pid,window_id})。每次操作后重新观察。 */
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
  /** 只传 pid 和 window_id 等查询字段。新观察取代任何窗口或桌面的旧状态。 */
  export function get_window_state(input:Window & {max_image_dimension?:number;max_elements?:number;max_depth?:number;query?:string;include_screenshot?:boolean}):Promise<Result & {elements?:{role:string;label?:string;element_token?:string;value?:unknown;enabled?:boolean}[]}>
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
  template: `import * as cua from 'velaros:cua'
const {windows} = await cua.list_windows({})
console.log(windows.map(({app_name,title,pid,window_id}) => ({app_name,title,pid,window_id})))
// 核对应用和标题后，用选定窗口的两个 ID 观察，再根据返回的控件和截图选一个动作。
// const {elements} = await cua.get_window_state({pid,window_id})
// console.log(elements)
// 优先 await cua.click({element_token}) 或 await cua.type_text({element_token,text})
// 没有控件令牌时，使用窗口截图像素 await cua.click({target:{kind:'window',pid,window_id},x,y})
// 每次动作后再次 await cua.get_window_state({pid,window_id})，确认实际效果再继续。`,
} satisfies OperationSurface
