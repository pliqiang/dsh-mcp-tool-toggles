# MCP tool toggles — details

Adds an **MCP** pill to the DeepSeek Harness (DSH) composer toolbar. Opening it shows one 400px-wide menu card that lists every MCP server with its server switch; clicking the chevron at the start of a row drills into that server's methods inside the **same card**, where you can toggle each method individually or flip **all methods** at once. Toggles apply **per session** and persist on the Host; new sessions can inherit the last configuration. The panel design and interaction are modeled after [watertao/dsh-capability-scope](https://github.com/watertao/dsh-capability-scope).

## Screenshots

![The MCP pill opens a single menu card on the servers pane: header "MCP 6/6", state dots, status tags, counts, right-aligned capsule switches and footer text actions](preview.svg)

![Servers pane in the light theme: a 400px card anchored above the composer pill](images/preview-panel-light.png)

![Methods pane: back arrow with server name and count, search box, all-methods master switch, per-method switches and footer actions](images/preview-methods-light.png)

![Methods pane while the server is off: a banner with a one-click turn-server-on action and disabled switches](images/preview-methods-server-off.png)

![With many methods the content area is capped at min(52vh, 440px) and scrolls inside the card while the whole card stays inside the viewport](images/preview-dialog-scroll.png)

![Turning the all-methods master switch off shows every method as off and the master switch unchecked](images/preview-dialog-all-off.png)

![Methods pane in the dark theme](images/preview-dialog-dark.png)

> Screenshots come from the self-contained harness in `test/ui/` (mock data, no real session content).

## 1. The switches

### Composer pill

- Lives in `conversation.input.left` (right of the "+" button); its label is always "MCP". 28px tall, 24px radius, 13px/500 with a hover fill, plus a small chevron that rotates 180° while open.
- When something is turned off a count follows the label (the same deduplicated "servers + uncovered methods" count used by the header); it disappears when everything is on. Opening/refreshing never flashes a loading state (silent refresh).

### Menu card (servers pane)

- One card: 400px wide, 16px radius, menu translucent surface with backdrop blur and prominent elevation, title followed by a divider. It anchors **above** the pill when there is room, otherwise below, clamped horizontally inside the viewport; clicking outside closes it.
- Header: `MCP on/total` in the caption tone with tabular numerals, plus a quiet refresh icon at the right.
- One row per server (min height 36px, hover highlight, 8px radius):
  - drill-down chevron `›` at the row start (22×22; a placeholder keeps alignment when the server has no methods);
  - state dot from `mcpManager` (green connected, amber connecting/reconnecting/waiting for credentials or authorization, red failed, idle otherwise);
  - server name (dimmed when off) and, for managed servers, a status tag pill (neutral fill; error/warn tints for failed/pending states);
  - `(on/total)` method count in the caption tone with tabular numerals;
  - capsule switch (36×20) at the row end: controls the whole server; when off, every method of that server is hidden and denied for this session and the per-method switches are disabled.
- Footer text actions: **All on / restore all** (clears every off item for this session) and **All off** (turns off each currently-on server one after another; server processes keep running).
- With more than 13 servers a filter box with a search icon appears under the header divider (matches server names); short lists have no filter box.

### Methods pane (drilled into the same card)

- Clicking a row's `›` swaps the card's content to that server's methods; the card keeps its 400px width and left edge. It is not a separate popup and has no mask.
- Header: back arrow `‹` (returns to the servers list) + server name + `(on/total)` method count + status tag for managed servers.
- While the server is off a banner reads "Server is off" with a one-click "Turn server on" action; every method switch, the master switch and footer actions are disabled and shown off.
- Search box with an icon filters by method name or description; no match shows "No matching methods.".
- The **"All methods" master switch row** stays pinned above the method list (it does not scroll): one request sets every method of the server uniformly on or off. It reads checked only when the server is not off and no method is individually off; in a partial state it reads unchecked and one click turns everything on.
- Method rows: name (500) and description on separate truncating lines, capsule switch on the right; when a method is off or blocked by the server the name dims to weight 400 and the description uses the lighter caption tone. With no methods registered an explanatory note is shown.
- Footer text actions **All on / All off** act only on the methods currently matching the search filter (all methods when no filter is active).
- Esc: on the methods pane it returns to the servers list first; on the list Esc closes the card and returns focus to the pill. Focus moves into the card when it opens or changes pane.

### Height and scrolling

- The content area (server list or method list) is `max-height: min(52vh, 440px)` with `overflow-y: auto`, so long lists scroll inside the card.
- The whole card's `max-height` is clamped to the available viewport space by script (ceiling 620px, floor 160px) and the footer actions stay visible; in shorter windows the 52vh cap takes over.
- Theme: every color, accent, label, border, surface and shadow comes from DSH theme tokens and switches automatically between light and dark. The theme CSS used by the harness is vendored under `test/ui/vendor/theme/` (MIT).

## 2. State and persistence

| Item | Location / rule |
|---|---|
| State file | `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json` (override with `config.stateFile`); stores `disabledServers` and `disabledTools` per `sessionId`. |
| Last configuration | `last-config.json` next to the state file (override with `config.lastConfigFile`); written on every toggle change. |
| Inheritance | Only **new** sessions (`agent/created` with `source === 'startup'`) inherit the last configuration. Existing or resumed sessions (`source === 'resume'`) do not, and changes in other sessions never affect them. |
| Session isolation | The browser cache is validated against `sessionId`; switching sessions clears the previous off list before fetching the new session's snapshot. |
| HTTP route | Same-origin `GET|POST /plugins/dsh-mcp-tool-toggles/state`. |

### How it takes effect

- The Host uses `agent.ctx.tools.restrict({ deny })` to hide turned-off MCP tools from that session's model tool list and `agent.ctx.tools.guard()` to reject calls on the execution path; it reconciles on `tools/change`, so newly registered methods are covered by a whole-server off state too.
- Without a session (home screen) the popover can list servers but cannot change switches.
- MCP servers themselves are never stopped or restarted; connection state stays owned by the official `mcpManager`.

## 3. Model tools: inspect and request temporary access

While something is off, the model cannot see the descriptions of the turned-off methods, but it does know which servers/methods are off and their server-level instructions. It can ask to enable them temporarily.

| Model tool | Purpose | Parameters |
|---|---|---|
| `mcp_list_disabled` | Lists the turned-off MCP servers and method names for this session, plus each server's server-level instructions. **Never includes the description of a turned-off method.** | none (empty object) |
| `mcp_request_enable` | Requests temporary access to a turned-off server (whole server) or specific methods. | `{ "server": "bili" }` or `{ "tools": ["mcp__bili__status"] }`; both may be combined |

### What the model sees while something is off

1. Turned-off servers/methods are absent from the request's tool list (a whole-server off hides every `mcp__<server>__*`); the execution path denies them as well.
2. A dynamic prompt section `mcp-tool-toggles:disabled` (order 3101, right after MCP server instructions) lists the session's turned-off servers with server-level instructions and method names; individually disabled methods are listed by name only. With nothing off the section is empty.
3. A prompt filter runs on every `system-prompt/assemble` using the session's state (and transient view) to filter `mcp:<server>:tools` catalogs: lines of turned-off methods are removed, a whole-server off empties the catalog (keeping only lines of methods temporarily enabled one by one); the `mcp:<server>` server-instructions section is always kept. On-demand (`toolLoading: on-demand`) servers therefore never leak disabled method descriptions through the system prompt either.
4. When everything is on, behavior is unchanged: the model knows all methods and descriptions as before.

### Temporary enable rules

- Valid for **3 conversation turns**: every successful `mcp_request_enable` sets the entry to 3; each real host `turn/end` decrements it by 1 and at zero the entry is removed and the plugin reconciles again (hidden and denied once more, prompt restored). Several tool calls inside one turn belong to that turn and do not spend extra turns.
- Requesting again resets the counter to 3.
- Enabling a whole server temporarily restores all its methods; enabling a single method allows only that method (and keeps only its line in an on-demand catalog).
- Transient state lives only in Host memory (`Map<sessionId, ...>`), is **never written** to `state.json` / `last-config.json`, applies only to the requesting session, and is cleared on plugin reload or host restart.
- Manual changes to the corresponding switch, "restore all" or reset clear matching transient entries; `agent/disposed` clears the session's entries.
- For items that are not off, do not exist, or invalid arguments, `mcp_request_enable` returns `ok: false` with a message and changes nothing.

### Tool output shapes

- `mcp_list_disabled`: `{ disabledServers: string[], disabledTools: string[], servers: [{ server, instructions, tools: [{ name, method }] }], tools: [{ name, server, method }], text: string }`.
- `mcp_request_enable`: `{ ok: boolean, servers: string[], tools: string[], remainingTurns: integer, message: string }`.
- Both declare an object `output.schema` and `render` returns `[{ type: "text", text }]` so models without structured output support can read the text directly.

## 4. Configuration

| Field | Default | Description |
|---|---|---|
| `stateFile` | `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json` | Per-session off records; supports `~`/`~/` prefixes and the `DSH_HOME` environment variable. |
| `lastConfigFile` | `last-config.json` next to `stateFile` | Last toggle configuration; inherited only by new sessions. |

## 5. Development and verification

- `index.js`: host half (ESM, `apply` + `inject = ['tools']`), no runtime dependencies. The two model tools are registered as plain literal objects via `ctx.tools.register()`; no DSH internal package is imported.
- `client.js`: browser half (`window.__ModuleLoader__.load`, hand-written lazy-CJS, no build step).
- Offline tests: `npm test` → `node test/offline.test.mjs`, 33 checks. Covers pure functions (`computeDeniedToolNames`, `computeEffectiveDisabled`, `filterPromptSections`), the HTTP route, restrict/guard semantics, persistence, cache session isolation, last-config inheritance, `setServerTools` batch flipping, disposal cleanup, 3-turn expiry, re-request reset, prompt filtering and no disk writes.
- UI harness: `test/ui/` is self-contained (`vendor/theme/` = DSH theme CSS, `vendor/react/` = React 18 production UMD, both MIT with LICENSE files). `npm run test:ui` opens `harness.html` (`?extra=N` appends N mock servers) with Playwright and runs 101 assertions against `client.js`: MCP pill label/28px/chevron/badge, 400px card with 16px radius/elevation/blur/above-pill anchoring, header count and divider, row-start chevron left of the name, 36×20 capsule switch with 16px round thumb, state dot/tag/count, server switch and footer all-off/restore, in-card drilling and back, two-line method rows, method search and no-match note, all-methods master switch including partial state, footer actions scoped to filtered methods, server-off banner and turn-server-on, staged Esc and focus return, outside click, 44 methods scrolling inside a 437px body, 18 servers showing the filter box with 440px/312px caps, dark/light surfaces and text, silent refresh, cross-session cache isolation and no console errors. If Playwright is missing run `npm i -D playwright && npx playwright install chromium`; `PLAYWRIGHT_MODULE` and `CHROMIUM_PATH` can point at existing local installs. Screenshots go to `test/ui/shots/` (gitignored).

## 6. Known limits

- Only sessions that are open (have a `sessionId`) can change switches.
- MCP servers with `disabled: true` (profile row disabled) are never loaded by the Host and do not appear; `mcpManager` entries with `enabled: false` are listed without tools.
- For on-demand servers, tools already loaded into the Host table are not physically retracted mid-session; catalog descriptions are hidden by prompt filtering and calls are denied by the guard.
- Temporary model access is runtime-only and never alters on-disk manual records.
- The model tools require a DSH version that provides `ctx.tools.register()`; when a server has no registered methods the disabled listing shows a placeholder and never invents method descriptions.
