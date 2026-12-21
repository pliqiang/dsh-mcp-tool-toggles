# MCP 工具开关 · 详细说明

在 DeepSeek Harness（DSH）输入框工具行增加一个「MCP」胶囊入口：点开后是全部 MCP 服务器清单，每台服务器右侧有服务器开关与展开按钮；点开后在旁边弹出二级弹框，逐个开关（或一次性全部开关）该服务器下的 MCP 方法。开关**按会话生效**并持久化到宿主状态文件，新建会话可继承「上次配置」。

## 界面预览

![MCP 胶囊打开列有服务器开关的一级浮层，右侧展开按钮弹出贴在一级浮层旁的二级方法弹框](preview.svg)

![DSH 浅色主题下的一级浮层与贴边的二级方法弹框](images/preview-panel-light.png)

![DSH 深色主题下的二级方法弹框](images/preview-dialog-dark.png)

![方法较多时二级弹框限高并在内部滚动](images/preview-dialog-scroll.png)

![二级弹框顶部的「全部方法」总开关可一次把全部方法设为开或关](images/preview-dialog-all-off.png)

> 截图来自 `test/ui/` 的自包含 harness（模拟数据，不包含任何真实会话内容）。

## 一、开关界面

### 一级浮层（服务器列表）

- 输入框工具行（`conversation.input.left`，「+」按钮右侧）的「MCP」胶囊；有被关闭项时显示数量徽标。
- 每台服务器一行：连接状态点（来自 `mcpManager`）、服务器名、方法数 / 已关闭数；右侧是方形开关与展开箭头，**开关在箭头左侧**。
- 服务器开关控制整台服务器：关闭后该服务器全部方法在当前会话隐藏且禁止调用；方法开关逐个控制单个方法。
- 顶部有刷新按钮与「恢复全部开启」。悬停其他服务器行会自动切换二级弹框到该服务器；鼠标移出一级列表（且未进入二级弹框）约 220ms 后二级弹框自动关闭，一级浮层保持打开。
- 打开浮层时静默刷新，不闪「刷新中」加载态。

### 二级弹框（方法列表）

- 贴在旁边：优先右侧、空间不足翻到左侧，顶边与一级对齐；无全屏遮罩；限宽约 260px、限高 300px，方法多时内部滚动。
- 顶部是**「全部方法」总开关**：一次请求把该服务器下所有方法统一设为开或关，不受下面单个开关当前分布影响。
- 下方是方法列表（原始方法名 + 描述 + 独立方形开关）。
- 服务器总开关关闭时显示「服务器已关闭」提示条与一键「开启服务器」，此时方法开关显示为关并禁用。
- Esc / 点外部收起，焦点在弹框内循环。

### 主题

- 所有颜色走 DSH 主题 token，浅色 / 深色自动切换；harness 中使用的主题 CSS 已随仓库放在 `test/ui/vendor/theme/`（MIT）。

## 二、状态与持久化

| 项目 | 位置 / 规则 |
|---|---|
| 状态文件 | `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json`（可用 `config.stateFile` 覆盖），按 `sessionId` 记录 `disabledServers` 与 `disabledTools`。 |
| 「上次配置」 | 与状态文件同目录的 `last-config.json`（可用 `config.lastConfigFile` 覆盖）；每次修改开关同步写入。 |
| 继承规则 | 仅新建会话（`agent/created` 且 `source === 'startup'`）继承「上次配置」作为初始状态；已有会话、恢复的会话（`source === 'resume'`）不继承，也不受其他会话修改影响。 |
| 会话隔离 | 浏览器缓存带 `sessionId` 校验；切换会话先清空上一会话关闭列表再按新会话拉取，不串徽标与开关。 |
| HTTP 路由 | 同源 `GET|POST /plugins/dsh-mcp-tool-toggles/state`。 |

### 生效方式

- 宿主通过 `agent.ctx.tools.restrict({ deny })` 把关闭的 MCP 方法从该会话的模型工具表中隐藏，并用 `agent.ctx.tools.guard()` 在执行路径上兜底拒绝；`tools/change` 时自动重新收敛（服务器新注册的方法也会被整台关闭覆盖）。
- 没有会话（首页）时可以查看服务器清单，但不能修改开关。
- 不会停止或重启 MCP 服务器进程本身；连接状态仍由官方 `mcpManager` 管理。

## 三、模型工具：按需查询与临时开启

关闭期间模型看不到被关闭方法的说明，但知道有哪些被关闭的服务器/方法以及服务器级说明；模型需要时可以申请临时开启。

| 模型工具 | 作用 | 参数 |
|---|---|---|
| `mcp_list_disabled` | 列出当前会话被关闭的 MCP 服务器与方法名，以及服务器级说明（MCP server instructions）。**不包含任何被关闭方法的 description**。 | 无参数（空对象） |
| `mcp_request_enable` | 申请临时开启某台被关闭的服务器（整台）或某个具体方法。 | `{ "server": "bili" }` 或 `{ "tools": ["mcp__bili__status"] }`，二者可同时给出 |

### 关闭时模型能看到什么

1. 被关闭的服务器或方法在请求的工具表里不存在（整台关闭时该服务器所有 `mcp__<server>__*` 均被隐藏）；执行路径同样拒绝。
2. 动态系统提示段 `mcp-tool-toggles:disabled`（order 3101，紧跟 MCP 服务器说明之后）列出当前会话被关闭的服务器：每台带服务器级说明（来自 `mcp:<server>` 段）和方法名；单独关闭的方法只列名字。没有任何关闭项时该段为空。
3. 系统提示过滤器在每次 `system-prompt/assemble` 时按当前会话状态（及临时开启视图）过滤 `mcp:<server>:tools` 目录：被关闭方法的目录行直接隐藏，整台关闭时清空（若临时只开启了某几个方法则只保留那几行）；**始终保留 `mcp:<server>` 服务器级说明段**。因此按需加载（`toolLoading: on-demand`）的服务器也不会通过系统提示泄露被关闭方法的说明。
4. 正常开启时行为不变：模型像以前一样知道该 MCP 下所有方法及说明。

### 临时开启规则

- 仅 **3 个对话轮次**有效：每次 `mcp_request_enable` 成功把对应条目设为 3；从申请所在轮起，每发生一次 `turn/end`（宿主真实的轮次结束事件）减 1，归零即自动删除并重新收敛（重新隐藏、重新拒绝、提示恢复）。同一轮内多次工具调用属于同一轮，不额外扣次数。
- 重复申请会重置为 3 轮。
- 整台服务器临时开启后，该服务器下全部方法恢复可见可调用；单独临时开启一个方法只放行该方法（on-demand 服务器的目录中仅保留该方法行）。
- 临时状态只存在宿主内存（`Map<sessionId, ...>`），**不写入** `state.json` / `last-config.json`；只对发起申请的会话生效；插件重载或宿主重启后清空。
- 用户手动操作对应开关、恢复全部开启或重置时，会清除对应服务器/方法的临时记录；会话销毁（`agent/disposed`）时清理。
- 对未关闭、不存在或参数不合法的条目，`mcp_request_enable` 返回 `ok: false` 与说明，不改变任何状态。

### 工具输出结构

- `mcp_list_disabled`：`{ disabledServers: string[], disabledTools: string[], servers: [{ server, instructions, tools: [{ name, method }] }], tools: [{ name, server, method }], text: string }`。
- `mcp_request_enable`：`{ ok: boolean, servers: string[], tools: string[], remainingTurns: integer, message: string }`。
- 两者的 `output.schema` 均为对象类型，`render` 返回 `[{ type: "text", text }]`，供不支持结构化输出的模型直接阅读。

## 四、配置

| 字段 | 默认 | 说明 |
|---|---|---|
| `stateFile` | `<DSH_HOME>/storages/dsh-mcp-tool-toggles/state.json` | 按会话关闭记录的持久化文件；支持 `~`/`~/` 前缀与环境变量 `DSH_HOME`。 |
| `lastConfigFile` | 与 `stateFile` 同目录的 `last-config.json` | 最后一次修改的 MCP 开关配置；仅新建会话继承，旧会话不受影响。 |

## 五、开发与验证

- `index.js`：宿主半边（ESM，`apply` + `inject = ['tools']`），约 1400 行，无外部运行时依赖；模型工具以普通字面量对象调用 `ctx.tools.register()` 注册，不 import DSH 内部包。
- `client.js`：浏览器半边（`window.__ModuleLoader__.load` 手写 lazy-CJS，无构建依赖）。
- 离线测试：`npm test` → `node test/offline.test.mjs`，33 项全过。覆盖纯函数（`computeDeniedToolNames`、`computeEffectiveDisabled`、`filterPromptSections`）、HTTP 路由、restrict/guard 语义、持久化、缓存会话隔离、「上次配置」继承、`setServerTools` 批量切换、卸载清理、临时开启 3 轮过期、重复申请重置、提示过滤与不落盘。
- 界面 harness：`test/ui/` 自包含（`vendor/theme/` 为 DSH 主题 CSS，`vendor/react/` 为 React 18 production UMD，均 MIT 并附 LICENSE）。`npm run test:ui` 用 Playwright 打开 `harness.html` 并对 `client.js` 做 48 项断言（胶囊文案、一级浮层紧凑尺寸、方形开关在箭头左侧、贴边二级弹框、悬停切换与移出自动关闭、「全部方法」总开关、限高内部滚动、Esc/点外部、静默刷新、浅/深色 token、跨会话缓存不串状态、无控制台错误）。依赖缺失时先 `npm i -D playwright && npx playwright install chromium`；也可用环境变量 `PLAYWRIGHT_MODULE`、`CHROMIUM_PATH` 指向本机已有安装。截图输出在 `test/ui/shots/`（已忽略）。

## 六、已知限制

- 仅对已打开的会话（有 `sessionId`）生效；首页无会话时浮层可看服务器清单但不能改开关。
- 处于 `disabled: true`（profile 行禁用）的 MCP 服务器在宿主根本未加载，不会出现在清单里；`mcpManager` 的 `enabled: false` 条目会列出但无工具。
- 按需加载的服务器，已加载进宿主工具表的工具在会话中途不会物理撤回；目录说明靠系统提示过滤隐藏，调用靠 guard 拒绝。
- 模型临时开启只影响运行时，不改变磁盘上的手动开关记录。
- 模型工具依赖 DSH 版本提供 `ctx.tools.register()`；服务器没有任何已注册方法时关闭列表里只有占位提示，不会补出方法说明。
