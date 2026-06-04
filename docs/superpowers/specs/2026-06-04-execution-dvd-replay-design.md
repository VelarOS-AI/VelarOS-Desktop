# Execution DVD Replay Design

## Goal

Record each real model execution as a portable DVD file and let the developer workbench replay it as a visual simulation. Replay must reproduce the chat surface progressively from an empty state, including streamed text, tool cards, runtime notices, confirmation/input cards, and terminal status, without executing tools or sending model requests.

## Scope

- Record the canonical chat stream `delta/event` sequence emitted during a real execution.
- Store one DVD per user-triggered run and associate it with the user message that started that run.
- Show a DVD play action on the left side of user messages only inside the developer workbench.
- Let the user open, pause, continue, restart, export, and import DVD files.
- Keep replay isolated from real chat session state and real runtime side effects.
- Record user interaction decisions made during the run and auto-play those decisions during replay.
- While a DVD is playing in the developer workbench, temporarily repurpose the lower-right closed-loop control button as pause/play. Restore its normal send/stop behavior after playback finishes or closes.
- During DVD playback, show an additional exit button in the chat lower-right control area so the user can leave replay immediately.

## Non-Goals

- Do not rerun prompts, tools, browser actions, shell commands, or workspace mutations.
- Do not show the DVD action in the normal chat page.
- Do not store full UI frames; reconstruct the view by applying recorded stream entries.
- Do not merge imported DVDs into normal session history.

## Data Model

The DVD file is JSON with a stable schema:

- `schemaVersion`: starts at `1`.
- `id`: generated recording id.
- `sourceSessionId`: original chat session id.
- `triggerMessageId`: the user message id that started the run.
- `createdAt`, `startedAt`, `finishedAt`.
- `metadata`: provider/model/developer context labels when available.
- `entries`: ordered records with `sequence`, `timestamp`, and either `kind: "delta"` with text, `kind: "event"` with a `ChatStreamEvent`, or `kind: "interaction"` with the user's recorded decision.

The recorded stream entries are the same behavioral stream the renderer already consumes. Interaction entries are added only for user decisions that unblock execution, such as confirmation cards, blocking user action cards, and awaiting-input answers. This lets replay show the selected choice and continue without calling the live resolver.

## Architecture

### Recording

Recording lives beside `ChatStreamBridge`, because that is the point where `AgentEvent` has already been translated into canonical `ChatStreamEvent` and text deltas. The bridge starts a recording for the active run, appends every emitted delta/event, and finalizes the file at the terminal stream end event.

The recorder writes under the session workspace:

```text
.data/storage/sessions/<session-workspace>/dvds/<triggerMessageId>.velaros-dvd.json
```

DVD files are intentionally separate from `manifest-v3.json`; session restore should not depend on replay assets.

### Playback

Playback uses a dedicated replay state. It does not mutate the original `ChatSession`, does not call `sendMessage`, and does not invoke IPC channels that run execution. The player reconstructs a temporary conversation by applying recorded entries in order. Delta entries are flushed at a configurable cadence so text appears progressively; event entries materialize tool cards and state changes.

Interactive artifacts rendered during replay are read-only. Confirmation, input, branch, rewind, file review, browser, and tool controls are disabled or omitted in the replay surface. If a recorded interaction entry exists, the player automatically marks the original choice as selected/submitted and advances to the next recorded entry. No real handler is invoked.

### UI

`ChatTranscript` and `MessageBubble` receive an optional DVD action. `UserMessageBubble` renders the icon only when that action is provided. The normal chat page passes nothing. The developer workbench passes an action that opens the replay player for the selected user message.

The developer workbench also provides import/export entry points:

- Export: download the active replay recording as a `.velaros-dvd.json` file.
- Import: validate a `.velaros-dvd.json` file in the renderer and open it in replay mode.

During active playback, the developer workbench composer submit/stop slot is replaced by an identical closed-loop toolbar instance controlled by the DVD player. The button label and icon reflect pause/resume, and its click handler only toggles the replay timer. A separate exit button is shown next to the lower-right controls. The normal send/stop handler is restored when replay is closed.

## Failure Handling

- Missing DVD for a message disables or hides the action.
- Malformed imported DVD is rejected before playback.
- Unknown future schema versions are rejected with a clear error.
- Playback errors stop the player and keep the original session untouched.

## Testing

- Unit tests for DVD file validation and recorder append/finalize behavior.
- Stream bridge test that delta/event entries are recorded in the same order as IPC snapshots.
- Renderer tests for replay reducer behavior: isolated start, progressive delta application, interaction auto-application, and completion.
- Type and local ESLint checks for the developer-workbench-only action prop path.
