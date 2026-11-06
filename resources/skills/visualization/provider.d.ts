/** 显示 Mermaid 图示；source 最多 20000 字符，title 最多 200 字符。渲染器需要网络，回执只证明已交给界面。
 * @OperationEffect write
 * @OperationModes execute
 */
export function showMermaid(input: { title: string; source: string }): Promise<null>
