# Task context controls

The composer context-chip remove action means **ignore this occurrence**. Its delta is acknowledged with the accepted message, and a new event from that source may be attached later. The Context sources menu exposes a separate **pause for this task** action. Pauses are persisted by session, apply to both send-time and running-task context, and follow approved handoffs. Resuming starts from the current source state rather than replaying events produced while paused. Earlier conversation content remains in history.

Session memory settings independently control using existing memories and saving this conversation. Existing capture-only settings migrate without changing recall defaults. The controls are available before the first message. Automatic recall and memory tools check the session preference at entry and after asynchronous retrieval; stopping also suppresses late tool reads. Tool capture checks the same save preference before starting a write. An already-issued backend write completes under the backend's existing transaction semantics; the switch does not undo persisted memory. Forgetting and correcting existing memory remain available while use and capture are paused. Source pause and the memory-use switch share one effective preference. Only short labels from accepted context are shown in the source menu; memory bodies remain in the model context and the memory authority store.

Approved handoffs transfer the current active goal, its current constraints and steps, active directives and decisions, and task context preferences. A structured active goal determines the continuation prompt. Tasks without one retain a sourced summary constrained by the current state and latest user revisions; a final “continue” message does not replace the ongoing objective. Historical evidence is copied into the destination session with a full evidence index. The destination reads its own payload copies; a reference does not grant access to an arbitrary source session. Incremental transcript saves retain these copies; explicit clearing removes them. Repeating a handoff reconciles formerly imported constraints against the source's current active state. The continuation seed remains pending until submission is accepted or the prompt is placed in the draft; a task that already has messages does not submit the seed again after restart.

Governance and send-time text estimates use the same normalized representation of attachments. Raw attachment sizes remain available as original-payload metadata and never become base64 text-token costs. Local estimates mark multimedia token coverage as **unknown** because the current message contract does not supply a provider-specific visual/page token calculation. The UI therefore shows text estimates and unknown media usage rather than an exact percentage for such requests. Existing output reserve and context safety margins remain in force; they are not a claim that provider image or document costs have been measured.

## 删除与交接中的并发操作

`ActiveContextStore` 使用现有 `SnapshotWriteQueue`，目标、约束和治理的读取修改写入均遵守同一提交世代；只有提交后的变化才能通知运行器。删除任务先关闭写口，同步保存也参与换代，迟到写入不能重建已删除文件。

交接开始时记录目标任务偏好的修改世代，证据复制完成后逐字段合并。复制期间用户调整记忆使用、保存、来源暂停或恢复默认，均保留目标任务的新选择。跨文件交接仍依照各存储自己的提交回执，不承诺断电时多个文件整体原子提交。

## 自动容量治理

运行时先计算完整请求的输入量，再与扣除本次输出预留和安全余量的可用容量比较。可容纳时保留历史投影，超出时自动回收并复核；提供商实际超限进入有界恢复。界面展示估算和治理回执，模型继续通过目标、约束与证据召回工具工作。完整规则见 [上下文治理设计](../context-governance-v2-design.md)。

保留区的目标、证据和资源状态使用同一份消息参与预算和发送。证据保留来源、全文引用、路径、修订和过时标记；动态贡献者按本轮事实重新装配，撤回后立即体现在下一次模型请求。
