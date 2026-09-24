# Task context controls

The composer context-chip remove action acknowledges one occurrence. The Context sources menu can pause a source for the current task; resuming reads its current state. Session memory settings separately control recall and capture.

The current conversation runtime owns goals and plans. Goal instructions enter the model context when the goal starts, and a paused goal stays paused until the user explicitly resumes it. Plan mode presents a plan and then continues execution. Session archive is managed by the chat history service.

Context capacity is checked against the complete request, output reserve and safety margin before a model call. The UI shows estimates and runtime receipts. The model reads task materials through the current Platform memory operations; Desktop history and payloads remain independently readable.
