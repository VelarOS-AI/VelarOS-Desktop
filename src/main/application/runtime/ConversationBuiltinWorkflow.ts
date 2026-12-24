import type { WorkflowProvider } from '@velaros-ai/velaros'

import { CuaCapability } from '../../domain/rules/CuaCapability'

/**
 * 已经挂进会话、但之前没有在任务工作流里露面过的能力。
 *
 * 工作流是模型看到「什么时候该用哪个能力」的唯一入口：能力挂上了、没有 when，
 * 模型就基本不会想起来用它。这里按"想做的事"列时机，不按模块目录罗列。
 */
export function createConversationBuiltinWorkflow(): WorkflowProvider {
  return ({ audience, language }) => {
    const zh = language === 'zh'
    // 工具摘要可能按预算截断。完整参数放在对应操作的运行时指引里，已挂载 Cua 的子任务也需要。
    const module = CuaCapability.specifier
    const cua = [
      {
        id: 'desktop.cua/inspect',
        stage: 'execute',
        use: { module, operation: 'list_windows' },
        when: zh
          ? '查看或操作桌面应用，网页优先用浏览器。'
          : 'Desktop apps. Prefer browser tools for web pages.',
        guidance: zh
          ? 'list_windows({}) 核对应用和标题，再 get_window_state({pid,window_id})。一次观察只执行一个动作，操作后重新观察。拒绝授权、占用或 Esc 时停止，不用脚本绕过。'
          : 'list_windows({}) → match app and title → get_window_state({pid,window_id}). Observe again after every action. Stop on denial, lock or Esc. No script bypass.',
      },
      {
        id: 'desktop.cua/input',
        stage: 'execute',
        use: { module, operation: 'click' },
        when: zh
          ? '窗口内后台点击、输入，失败不切换真实键鼠。'
          : 'Background clicks and typing. Never fall back to real input.',
        guidance: zh
          ? "优先 click({element_token}) 或 type_text({element_token,text})。无令牌时按窗口截图像素 click({target,x,y})，target={kind:'window',pid,window_id}。unverifiable 时先核实，确认文字后再提交。"
          : "Prefer click({element_token}) or type_text({element_token,text}). Window pixels → click({target,x,y}), target={kind:'window',pid,window_id}. Verify text before sending.",
      },
      {
        id: 'desktop.cua/desktop',
        stage: 'execute',
        use: { module, operation: 'get_desktop_state' },
        when: zh ? '仅明确需要真实键鼠时。' : 'Only when real mouse or keyboard input is required.',
        guidance: "get_desktop_state({}) → target={kind:'desktop',display_id:'primary'}",
      },
    ] as const
    if (audience !== 'main') return [...cua]
    return [
      ...cua,
      {
        id: 'desktop.interaction/ask',
        stage: 'execute',
        when: zh
          ? '需要用户在几个方案里做选择，或缺少只有用户知道的信息'
          : 'The user must pick between options, or only they hold missing information',
        use: { module: 'velaros:interaction', operation: 'ask' },
        guidance: zh
          ? '把选项写成可点的条目；不要在正文里反问再等回复。'
          : 'Offer the choices as selectable items instead of asking in prose and waiting.',
      },
      {
        id: 'desktop.interaction/confirm',
        stage: 'execute',
        when: zh
          ? '即将做出难以回退的改动，需要用户明确同意'
          : 'A hard-to-undo change needs explicit consent',
        use: { module: 'velaros:interaction', operation: 'confirm' },
        guidance: zh
          ? '确认只问一件事，说清会改什么。'
          : 'Ask about one thing and state exactly what will change.',
      },
      {
        id: 'desktop.conversation/showImage',
        stage: 'execute',
        when: zh
          ? '用户需要直接看到一张已有图片（截图、生成好的图片文件）'
          : 'The user should see an existing image, such as a screenshot or a finished image file',
        use: { module: 'velaros:conversation', operation: 'showImage' },
        guidance: zh
          ? '传绝对路径；图片会直接显示在对话里，不要再用文字复述内容。'
          : 'Pass absolute paths; the image renders in the chat, so do not describe it again.',
      },
      {
        id: 'desktop.images/view',
        stage: 'execute',
        when: zh
          ? '需要自己看懂某张图片或截图的内容'
          : 'You need to read what an image or screenshot shows',
        use: { module: 'velaros:images', operation: 'view' },
        guidance: zh
          ? '附件用 attachmentId；本地文件先落成引用再看。'
          : 'Use attachmentId for attachments; reference local files first.',
      },
      {
        id: 'desktop.console/start',
        stage: 'execute',
        when: zh
          ? '需要长期跑着并持续读输出的进程（dev server、watch）'
          : 'A long-running process whose output must be read over time',
        use: { module: 'velaros:console', operation: 'start' },
        guidance: zh
          ? '一次性命令直接用子进程或自己的会话脚本执行，不要占一个终端。'
          : 'Run one-off commands directly with a subprocess or your own session script, not in a console.',
      },
      {
        id: 'desktop.project/commit',
        stage: 'execute',
        when: zh
          ? '要把多文件改动作为一个可回退的事务提交'
          : 'Several file changes should land as one revertable transaction',
        use: { module: 'velaros:project', operation: 'commit' },
        guidance: zh
          ? '定向替换传完整且唯一的原文；重复的编辑可封装进自己的会话脚本复用。'
          : 'Pass complete, unique source text for targeted replacements; wrap recurring edits in your own session script.',
      },
      {
        id: 'desktop.project/undo',
        stage: 'execute',
        when: zh
          ? '上一笔项目事务改错了，需要撤回'
          : 'A previous project transaction went wrong and must be rolled back',
        use: { module: 'velaros:project', operation: 'undo' },
        guidance: zh
          ? '按事务身份撤回，不要手工反向改文件。'
          : 'Undo by transaction identity instead of editing files back by hand.',
      },
      {
        id: 'desktop.sessions/handoff',
        stage: 'execute',
        when: zh
          ? '这项工作属于另一个已有会话，或在跑的任务需要追加指示'
          : 'The work belongs to another session, or a running task needs more guidance',
        use: { module: 'velaros:sessions', operation: 'ask' },
        guidance: zh
          ? 'ask 会等结果；只想补充说明用 tell。'
          : 'ask waits for a result; use tell to add guidance only.',
      },
      {
        id: 'desktop.store/share',
        stage: 'execute',
        when: zh
          ? '需要把状态或材料交给另一个会话'
          : 'State or materials must be shared with another session',
        use: { module: 'velaros:system', member: 'store', operation: 'share' },
        guidance: zh
          ? '写入时带上 revision；订阅消息处理后要 ack。'
          : 'Include the revision when writing, and ack subscription messages after handling them.',
      },
      {
        id: 'desktop.environment/apply',
        stage: 'execute',
        when: zh
          ? '任务缺少依赖包，需要装进 agent 自己的环境'
          : 'The task needs a package the agent environment does not have',
        use: { module: 'velaros:system', member: 'environment', operation: 'apply' },
        guidance: zh
          ? '用 list 的 revision 作为 baseRevision，下一次执行才生效。'
          : 'Pass the revision from list as baseRevision; it applies on the next execution.',
      },
      {
        id: 'desktop.programs/reuse',
        stage: 'execute',
        when: zh
          ? '同一个小工具要反复写，或想复用之前发布过的程序'
          : 'The same helper keeps getting rewritten, or a published program could be reused',
        use: { module: 'velaros:system', member: 'programs', operation: 'list' },
        guidance: zh
          ? '先 list 再 describe，能复用就不要重写。'
          : 'List and describe before rewriting a program that already exists.',
      },
      {
        id: 'desktop.markitdown/toMarkdown',
        stage: 'execute',
        when: zh
          ? '需要把 PDF、Office 或网页文件读成 Markdown'
          : 'A PDF, Office or web file must be read as Markdown',
        use: { module: 'velaros:markitdown', operation: 'toMarkdown' },
        guidance: zh
          ? '转换后再读，不要直接猜二进制内容。'
          : 'Convert first instead of guessing at binary content.',
      },
      {
        id: 'desktop.office/create',
        stage: 'execute',
        when: zh
          ? '需要产出 Word、Excel 或 PPT 文件'
          : 'A Word, Excel or PowerPoint deliverable is needed',
        use: { module: 'velaros:office', operation: 'createWord' },
        guidance: zh ? '产完用 preview 看一遍再交付。' : 'Preview the result before delivering it.',
      },
      // 外部浏览器已经打开之后才谈得上 CDP：这里只给下游分支，不单独占一个入口。
      {
        id: 'desktop.external-cdp/session',
        stage: 'execute',
        use: { module: 'velaros:external-cdp', operation: 'send' },
        when: zh
          ? '外部浏览器已经打开，需要用 CDP 直接收发协议消息'
          : 'The external browser is already open and raw CDP messages are needed',
        guidance: zh
          ? '先 open 外部浏览器，再用 send 发协议、events 读回来的事件；结束时 reset。'
          : 'Open the external browser first, then use send for protocol calls and events for replies; reset when finished.',
      },
      {
        id: 'desktop.devtools/inspect',
        stage: 'execute',
        when: zh
          ? '页面行为异常，需要看网络、DOM 或性能而不是靠猜'
          : 'A page misbehaves and network, DOM or performance evidence is needed',
        use: { module: 'velaros:external-devtools', operation: 'diagnostics' },
        guidance: zh
          ? '先 diagnostics 再 request，避免盲目调用。'
          : 'Run diagnostics before request.',
      },
      {
        id: 'desktop.feedback/report',
        stage: 'execute',
        when: zh
          ? '用户报告的是产品缺陷，且愿意提交反馈'
          : 'The user reports a product defect and agrees to send feedback',
        use: { module: 'velaros:feedback', operation: 'submit' },
        guidance: zh
          ? '先整理脱敏诊断，再提交。'
          : 'Collect sanitized diagnostics first, then submit.',
      },
    ]
  }
}
