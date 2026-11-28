/** 仅在确实需要 Widget 内的 Mermaid 渲染时使用。普通流程图用正文的 mermaid 围栏，数据图用 echarts 围栏。此操作需要网络，source 最多 20000 字符，title 最多 200 字符。
 * @OperationEffect write
 * @OperationModes execute
 */
export function showMermaid(input: { title: string; source: string }): Promise<null>
