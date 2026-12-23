/**
 * dsh-mcp-tool-toggles — 浏览器半边。
 *
 * 槽位：
 *   - `conversation.input.left`：输入框左下工具行的 MCP 胶囊（文案「MCP」；有被关闭项时显示数量）。
 *   - `shell.overlay`：菜单卡片（贴住胶囊上下方）。视觉与交互参考 DSH 原生能力选择面板：
 *       · 卡片宽 400px、圆角 16px、菜单 surface + 背景模糊 + prominent 阴影；
 *       · 卡片内分两页：服务器列表页 ↔ 某台服务器的方法页（点行首箭头下钻，返回箭头或 Esc 返回）；
 *       · 列表页：标题「MCP x/y」、分隔线、超长列表搜索框、行（状态点 + 名字 + 状态标签 + 方法计数 + 胶囊开关）、
 *         底部文字按钮「恢复全部开启 / 全部关闭」；
 *       · 方法页：返回、服务器名与计数；搜索框；「全部方法」总开关；逐方法开关（名称 + 描述 + 胶囊开关）；
 *         服务器关闭时显示提示条与「开启服务器」；底部文字按钮「全部开启 / 全部关闭」作用于当前筛选出的方法；
 *       · 列表内容区 max-height: min(52vh, 440px) 内部滚动，整卡不超过视口。
 *   - 开关：官方 Switch 规格（36×20 胶囊轨道 + 16px 圆形滑块，aria-checked 驱动）。
 *   - 所有颜色走主题 token，浅色/深色自动切换。
 *
 * 状态归属：宿主半边（GET|POST /plugins/dsh-mcp-tool-toggles/state）是唯一权威，
 * 按会话（sessionId）分别记录 disabledServers / disabledTools；浏览器只缓存最近一次
 * 快照做首帧显示，每次变更先乐观更新、再 POST 宿主，失败回滚并提示。
 *
 * 纯手写 lazy-CJS bundle 协议（window.__ModuleLoader__.load），零构建、零运行时依赖。
 *
 * @module dsh-mcp-tool-toggles
 */

window.__ModuleLoader__.load({
	id: "dsh-mcp-tool-toggles",
	factory: (require) => {
		var module = { exports: {} };
		var exports = module.exports;
		var React = require("react");
		var h = React.createElement;
		var Fragment = React.Fragment;
		var useState = React.useState;
		var useEffect = React.useEffect;
		var useLayoutEffect = React.useLayoutEffect;
		var useRef = React.useRef;
		var useCallback = React.useCallback;
		var useSyncExternalStore = React.useSyncExternalStore;

		var NS = "mcp-tool-toggles";
		var PLUGIN_ID = "dsh-mcp-tool-toggles";
		var STATE_PATH = "/plugins/dsh-mcp-tool-toggles/state";
		var STYLE_ID = PLUGIN_ID + "/styles";
		var SLOT_ENTRY_ID = "mcp-tool-toggles-pill";
		var OVERLAY_ENTRY_ID = "mcp-tool-toggles-overlay";
		var CACHE_KEY = "dsh.mcp-tool-toggles.cache.v1";
		var PANEL_WIDTH = 400;
		var VIEWPORT_MARGIN = 8;
		var PANEL_GAP = 6;
		var PANEL_MAX_HEIGHT = 620;
		// 服务器列表超过这个行数才在标题分隔线下显示搜索框（与参考面板一致）。
		var LIST_FILTER_AT = 13;

		/* ------------------------------------------------------------ 文案 */

		var zh = {
			"pill.label": "MCP",
			"pill.title": "MCP 工具开关",
			"pill.on": "全部开启",
			"pill.offCount": "{n} 项已关闭",
			"panel.title": "MCP 工具开关",
			"panel.heading": "MCP",
			"panel.count": "{on}/{total}",
			"panel.countTitle": "已开启 {on} / 共 {total} 台服务器",
			"panel.refresh": "刷新",
			"panel.reset": "恢复全部开启",
			"panel.resetTitle": "把本会话所有 MCP 服务器与方法恢复为开启",
			"panel.allOff": "全部关闭",
			"panel.allOffTitle": "关闭本会话全部 MCP 服务器（服务器进程不会被停止）",
			"panel.loading": "正在读取 MCP 服务器…",
			"panel.loadFailed": "读取 MCP 状态失败：{reason}",
			"panel.retry": "重试",
			"panel.empty": "当前没有发现 MCP 服务器。",
			"panel.emptyHint": "在 设置 → 连接器 或 profile 补丁里添加 MCP 服务器后会出现在这里。",
			"panel.sessionMissing": "未找到会话：开关只对已打开的会话生效。",
			"list.filter": "过滤 MCP 服务器",
			"list.noMatches": "没有匹配的条目。",
			"server.switch": "开关 MCP 服务器 {name}",
			"server.expand": "查看 {name} 的 MCP 方法",
			"server.tools": "{n} 个方法",
			"server.disabledCount": "{n} 个已关闭",
			"server.allDisabled": "整台服务器已关闭",
			"server.countTitle": "已开启 {on} / 共 {total} 个方法",
			"dialog.title": "MCP 方法 · {name}",
			"dialog.back": "返回服务器列表",
			"methods.search": "搜索方法",
			"methods.noMatches": "没有匹配的方法。",
			"methods.allMethods": "全部方法",
			"methods.allMethodsSub": "{n} 个方法",
			"methods.noTools": "该服务器尚未注册工具（可能未连接或正在启动）。",
			"methods.serverOff": "服务器已关闭",
			"methods.enableServer": "开启服务器",
			"methods.count": "({on}/{total})",
			"tool.switch": "开关 MCP 方法 {name}",
			"tool.blockedByServer": "服务器已关闭，打开服务器总开关后才会生效",
			"footer.allOn": "全部开启",
			"footer.allOff": "全部关闭",
			"status.connected": "已连接",
			"status.connecting": "连接中",
			"status.reconnecting": "重连中",
			"status.failed": "连接失败",
			"status.disabled": "已停用",
			"status.closed": "已断开",
			"status.waiting-credentials": "等待凭据",
			"status.waiting-authorization": "等待授权",
			"status.unknown": "状态未知",
			"error.saveFailed": "保存失败：{reason}",
			"error.badResponse": "宿主返回异常",
			"saved": "已保存"
		};

		var en = {
			"pill.label": "MCP",
			"pill.title": "MCP tool toggles",
			"pill.on": "All on",
			"pill.offCount": "{n} off",
			"panel.title": "MCP tool toggles",
			"panel.heading": "MCP",
			"panel.count": "{on}/{total}",
			"panel.countTitle": "{on} of {total} servers on",
			"panel.refresh": "Refresh",
			"panel.reset": "All on",
			"panel.resetTitle": "Turn every MCP server and method back on for this session",
			"panel.allOff": "All off",
			"panel.allOffTitle": "Turn off every MCP server for this session (server processes keep running)",
			"panel.loading": "Reading MCP servers…",
			"panel.loadFailed": "Could not read MCP state: {reason}",
			"panel.retry": "Retry",
			"panel.empty": "No MCP servers found.",
			"panel.emptyHint": "Add MCP servers in Settings → Connectors or the profile patch and they will appear here.",
			"panel.sessionMissing": "No session found: toggles only apply to an open session.",
			"list.filter": "Filter MCP servers",
			"list.noMatches": "No matches.",
			"server.switch": "Toggle MCP server {name}",
			"server.expand": "Show the MCP methods of {name}",
			"server.tools": "{n} methods",
			"server.disabledCount": "{n} off",
			"server.allDisabled": "Whole server off",
			"server.countTitle": "{on} of {total} methods on",
			"dialog.title": "MCP methods · {name}",
			"dialog.back": "Back to servers",
			"methods.search": "Search methods",
			"methods.noMatches": "No matching methods.",
			"methods.allMethods": "All methods",
			"methods.allMethodsSub": "{n} methods",
			"methods.noTools": "This server has not registered any tools yet (it may be disconnected or starting).",
			"methods.serverOff": "Server is off",
			"methods.enableServer": "Turn server on",
			"methods.count": "({on}/{total})",
			"tool.switch": "Toggle MCP method {name}",
			"tool.blockedByServer": "The server is off; turn the server switch on first",
			"footer.allOn": "All on",
			"footer.allOff": "All off",
			"status.connected": "Connected",
			"status.connecting": "Connecting",
			"status.reconnecting": "Reconnecting",
			"status.failed": "Failed",
			"status.disabled": "Disabled",
			"status.closed": "Closed",
			"status.waiting-credentials": "Waiting for credentials",
			"status.waiting-authorization": "Waiting for authorization",
			"status.unknown": "Unknown",
			"error.saveFailed": "Save failed: {reason}",
			"error.badResponse": "unexpected host response",
			"saved": "Saved"
		};

		/* ------------------------------------------------------------ 样式 */

		var CSS = [
			/* 胶囊触发器：对齐参考面板 / 官方权限控件的 28px 胶囊（13px / 500，hover 填充） */
			".mtt-pill {",
			"  display: inline-flex; align-items: center; gap: 4px; min-width: 0; max-width: 260px;",
			"  height: 28px; padding: 0 4px 0 8px; border: none; border-radius: 24px; outline: none;",
			"  background: transparent; color: var(--dsw-alias-label-secondary);",
			"  font-family: inherit; font-size: 13px; line-height: 20px; font-weight: 500;",
			"  white-space: nowrap; cursor: pointer; flex: 0 0 auto;",
			"  transition: background-color 120ms ease, color 120ms ease;",
			"}",
			".mtt-pill:hover, .mtt-pill[data-open='true'] { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-pill:focus-visible { box-shadow: 0 0 0 2px var(--dsw-alias-border-l3); }",
			".mtt-pill > svg { width: 15px; height: 15px; flex: 0 0 auto; display: block; }",
			".mtt-badge {",
			"  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;",
			"  color: var(--dsw-alias-label-caption); font-size: 12px; line-height: 20px; font-weight: 500;",
			"  font-variant-numeric: tabular-nums;",
			"}",
			".mtt-badge[data-tone='warn'] { color: var(--dsw-alias-state-warn-primary); }",
			".mtt-pill-chevron { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; color: var(--dsw-alias-label-caption); transition: transform 120ms ease; }",
			".mtt-pill-chevron svg { width: 14px; height: 14px; display: block; }",
			".mtt-pill-chevron[data-open='true'] { transform: rotate(180deg); }",

			/* 菜单卡片：参考宽度 400px、圆角 16px、菜单 surface + 背景模糊 + prominent 阴影 */
			".mtt-panel {",
			"  position: fixed; z-index: 1110; box-sizing: border-box; width: " + PANEL_WIDTH + "px;",
			"  max-width: calc(100vw - 16px); display: flex; flex-direction: column; padding: 6px;",
			"  border: 0; border-radius: 16px; outline: none; overflow: hidden;",
			"  background: var(--dsw-specific-menu, var(--dsw-menu-surface-fill, var(--dsw-alias-bg-layer-2)));",
			"  -webkit-backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));",
			"  backdrop-filter: var(--dsw-menu-backdrop-filter, blur(40px) saturate(150%));",
			"  --dsw-elevation-stroke-color: var(--dsw-alias-border-l1);",
			"  box-shadow: var(--dsw-elevation-prominent);",
			"  color: var(--dsw-alias-label-primary); font-family: var(--dsw-font-family, inherit);",
			"  font-size: 13px; line-height: 20px;",
			"  --dsh-scrollbar-thumb: var(--dsw-alias-scrollbar-bg-l2);",
			"  --dsh-scrollbar-thumb-hover: var(--dsw-alias-scrollbar-hover-l2);",
			"}",

			/* 标题行：基准线对齐，标题 + 计数，右侧可放一个低调的刷新图标 */
			".mtt-head { display: flex; align-items: center; gap: 6px; min-width: 0; padding: 4px 8px 2px; font-weight: 500; }",
			".mtt-head-title { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); }",
			".mtt-head-count { flex: 0 0 auto; color: var(--dsw-alias-label-caption); font-size: 12px; line-height: 18px; font-weight: 500; font-variant-numeric: tabular-nums; white-space: nowrap; }",
			".mtt-head-actions { margin-left: auto; display: inline-flex; align-items: center; gap: 0; flex: 0 0 auto; }",
			".mtt-divider { flex: none; height: 0; margin: 4px 0; border-top: 1px solid var(--dsw-alias-border-l1); }",
			".mtt-icon-btn {",
			"  display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; flex: 0 0 auto;",
			"  padding: 0; border: none; border-radius: 6px; background: transparent;",
			"  color: var(--dsw-alias-label-caption); cursor: pointer; outline: none;",
			"}",
			".mtt-icon-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }",
			".mtt-icon-btn:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-icon-btn:disabled { opacity: 0.4; cursor: default; }",
			".mtt-icon-btn svg { width: 14px; height: 14px; display: block; }",
			".mtt-back {",
			"  display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto;",
			"  width: 22px; height: 22px; margin-left: -4px; padding: 0; border: none; border-radius: 6px;",
			"  background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; outline: none;",
			"}",
			".mtt-back:hover { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-back:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-back svg { width: 15px; height: 15px; display: block; }",

			/* 搜索框：官方 Input 规格（32px 高、圆角 12px、细描边、聚焦变主题色） */
			".mtt-search {",
			"  flex: none; display: flex; align-items: center; gap: 6px; height: 32px; box-sizing: border-box;",
			"  margin: 2px 4px 4px; padding: 0 8px; border: 0.5px solid var(--dsw-alias-border-l4, var(--dsw-alias-border-l3));",
			"  border-radius: var(--dsw-radius-md); background: var(--dsw-alias-bg-layer-1);",
			"}",
			".mtt-search:focus-within { border-color: var(--dsw-alias-state-business-primary); }",
			".mtt-search-icon { display: inline-flex; align-items: center; justify-content: center; width: 16px; height: 16px; flex: 0 0 auto; color: var(--dsw-alias-label-tertiary); }",
			".mtt-search-icon svg { width: 15px; height: 15px; display: block; }",
			".mtt-search-input {",
			"  flex: 1 1 auto; min-width: 0; padding: 0; border: none; outline: none; background: transparent;",
			"  font-family: inherit; font-size: 13px; line-height: 20px; color: var(--dsw-alias-label-primary);",
			"}",
			".mtt-search-input::placeholder { color: var(--dsw-alias-label-tertiary); }",

			/* 滚动内容区：参考面板的高度语义（最多 52vh 或 440px），超出内部滚动 */
			".mtt-panel-body { flex: 1 1 auto; min-height: 0; max-height: min(52vh, 440px); overflow-y: auto; padding: 0 2px; }",

			/* 服务器行：行首下钻箭头 + 状态点 + 名字 + 状态标签 + 计数 + 胶囊开关 */
			".mtt-row { display: flex; align-items: center; gap: 8px; min-height: 36px; box-sizing: border-box; padding: 6px 8px; border-radius: 8px; transition: background-color 100ms ease; }",
			".mtt-row:hover { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-row-main { display: flex; flex-direction: column; flex: 1 1 auto; min-width: 0; }",
			".mtt-row-title { display: flex; align-items: center; gap: 6px; min-width: 0; }",
			".mtt-name { font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			".mtt-name-off { color: var(--dsw-alias-label-tertiary); }",
			".mtt-sub { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			".mtt-count { flex: 0 0 auto; font-size: 12px; line-height: 18px; font-weight: 400; color: var(--dsw-alias-label-caption); font-variant-numeric: tabular-nums; white-space: nowrap; }",
			".mtt-dot { display: inline-block; width: 8px; height: 8px; flex: 0 0 auto; border-radius: 50%; corner-shape: round; background: var(--dsw-alias-state-idle-primary); }",
			".mtt-dot[data-state='connected'] { background: var(--dsw-alias-state-success-primary); }",
			".mtt-dot[data-state='connecting'], .mtt-dot[data-state='reconnecting'], .mtt-dot[data-state='waiting-credentials'], .mtt-dot[data-state='waiting-authorization'] { background: var(--dsw-alias-state-warn-primary); }",
			".mtt-dot[data-state='failed'] { background: var(--dsw-alias-state-error-primary); }",
			".mtt-tag { display: inline-flex; align-items: center; flex: 0 0 auto; max-width: 110px; overflow: hidden; text-overflow: ellipsis; border-radius: 999px; corner-shape: round; padding: 1px 8px; background: var(--dsw-alias-bg-module-platform, var(--dsw-alias-interactive-bg-hover)); color: var(--dsw-alias-label-secondary); font-size: 11px; line-height: 17px; font-weight: 500; white-space: nowrap; }",
			".mtt-tag[data-tone='warn'] { color: var(--dsw-alias-state-warn-primary); background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); }",
			".mtt-tag[data-tone='error'] { color: var(--dsw-alias-state-error-primary); background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, transparent); }",
			".mtt-expander { display: inline-flex; align-items: center; justify-content: center; flex: 0 0 auto; width: 22px; height: 22px; padding: 0; border: none; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-caption); cursor: pointer; outline: none; }",
			".mtt-expander:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-secondary); }",
			".mtt-expander:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-expander svg { width: 14px; height: 14px; display: block; }",
			".mtt-expander-placeholder { display: inline-block; flex: 0 0 auto; width: 22px; height: 22px; }",

			/* 方法行：名称 + 描述两行（参考面板的三行式列表语言），右侧胶囊开关 */
			".mtt-tool-row { display: flex; align-items: center; gap: 8px; min-height: 44px; box-sizing: border-box; padding: 6px 8px; border-radius: 8px; }",
			".mtt-tool-row:hover { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-tool-text { flex: 1 1 auto; min-width: 0; display: flex; flex-direction: column; }",
			".mtt-tool-name { font-size: 13px; line-height: 20px; font-weight: 500; color: var(--dsw-alias-label-primary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			".mtt-tool-desc { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }",
			".mtt-tool-row[data-off='true']:not([data-all-methods]) .mtt-tool-name, .mtt-tool-row[data-blocked='true']:not([data-all-methods]) .mtt-tool-name { font-weight: 400; color: var(--dsw-alias-label-tertiary); }",
			".mtt-tool-row[data-off='true']:not([data-all-methods]) .mtt-tool-desc, .mtt-tool-row[data-blocked='true']:not([data-all-methods]) .mtt-tool-desc { color: var(--dsw-alias-label-caption); }",
			/* 「全部方法」总开关行：固定在方法列表上方（不随列表滚动） */
			".mtt-all-row { flex: none; margin: 0 4px 2px; min-height: 42px; }",
			".mtt-all-row .mtt-tool-name { color: var(--dsw-alias-label-primary); }",
			".mtt-all-row[data-off='true'] .mtt-tool-name { color: var(--dsw-alias-label-secondary); }",
			".mtt-all-row + .mtt-panel-body { border-top: 1px solid var(--dsw-alias-border-l1); padding-top: 2px; }",

			/* 服务器关闭提示条 */
			".mtt-banner { flex: none; display: flex; align-items: center; justify-content: space-between; gap: 8px; margin: 2px 4px 4px; padding: 5px 6px 5px 8px; border-radius: 8px; background: color-mix(in srgb, var(--dsw-alias-state-warn-primary) 12%, transparent); color: var(--dsw-alias-state-warn-primary); font-size: 12px; line-height: 18px; }",
			".mtt-banner > span { flex: 1 1 auto; min-width: 0; }",
			".mtt-banner .mtt-text-btn { flex: 0 0 auto; height: 22px; padding: 0 6px; color: inherit; font-size: 12px; }",

			/* 底部动作区：文字按钮（参考面板的 All on / All off 风格） */
			".mtt-foot { flex: none; display: flex; flex-direction: column; gap: 4px; margin-top: 4px; padding: 8px 8px 4px; border-top: 1px solid var(--dsw-alias-border-l1); }",
			".mtt-foot-actions { display: flex; gap: 4px; flex-wrap: wrap; align-items: center; margin-left: -8px; }",
			".mtt-text-btn {",
			"  display: inline-flex; align-items: center; justify-content: center; height: 26px; padding: 0 8px;",
			"  border: none; border-radius: 8px; background: transparent; color: var(--dsw-alias-label-primary);",
			"  font-family: inherit; font-size: 13px; line-height: 20px; font-weight: 400; cursor: pointer; outline: none; white-space: nowrap;",
			"  transition: background-color 100ms ease;",
			"}",
			".mtt-text-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }",
			".mtt-text-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active); }",
			".mtt-text-btn:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-text-btn:disabled { opacity: 0.4; cursor: default; }",
			".mtt-status-text { font-size: 11px; line-height: 16px; color: var(--dsw-alias-label-caption); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }",
			".mtt-status-text[data-error='true'] { color: var(--dsw-alias-state-error-primary); }",
			".mtt-note { font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }",
			".mtt-empty { padding: 10px 8px; font-size: 12px; line-height: 18px; color: var(--dsw-alias-label-tertiary); }",

			/* 开关：官方 Switch 同款（36×20 胶囊轨道 + 16px 圆形滑块） */
			".mtt-switch {",
			"  box-sizing: border-box; position: relative; flex: 0 0 auto; width: 36px; height: 20px; padding: 2px;",
			"  border: 0; border-radius: 999px; corner-shape: round;",
			"  background: var(--dsw-alias-border-l3); cursor: pointer; outline: none;",
			"}",
			".mtt-switch[aria-checked='true'] { background: var(--dsw-alias-brand-primary, var(--dsw-alias-state-business-primary)); }",
			".mtt-switch:disabled { cursor: default; opacity: 0.5; }",
			".mtt-switch:focus-visible { outline: var(--dsw-focus-ring-width) solid var(--dsw-focus-ring-color, var(--dsw-alias-state-business-primary)); outline-offset: 2px; }",
			".mtt-switch-thumb { display: block; width: 16px; height: 16px; border-radius: 50%; corner-shape: round; background: var(--dsw-alias-label-primary-foreground); transition: transform 120ms ease; }",
			".mtt-switch[aria-checked='false'] .mtt-switch-thumb { background: var(--dsw-alias-switch-thumb); }",
			".mtt-switch[aria-checked='true'] .mtt-switch-thumb { transform: translateX(16px); }",
			"@media (prefers-reduced-motion: reduce) { .mtt-switch-thumb, .mtt-pill-chevron { transition: none; } }"
		].join("\n");

		/* ------------------------------------------------------------ 纯函数 */

		function interpolate(text, params) {
			if (params === undefined || params === null) return text;
			return String(text).replace(/\{(\w+)\}/g, function (match, key) {
				return params[key] !== undefined ? String(params[key]) : match;
			});
		}

		function prefersChinese(locale) {
			try {
				if (locale === undefined) return true;
				var snap = typeof locale.getSnapshot === "function" ? locale.getSnapshot() : undefined;
				var id = snap && snap.active ? String(snap.active) : "";
				return id.toLowerCase().indexOf("zh") === 0;
			} catch (e) {
				return true;
			}
		}

		function createTranslator(ctx) {
			var locale = typeof ctx.get === "function" ? ctx.get("locale") : undefined;
			var bound = null;
			if (locale !== undefined && typeof locale.bind === "function") {
				try {
					bound = locale.bind(NS);
				} catch (e) {
					bound = null;
				}
			}
			return function t(key, params) {
				if (typeof bound === "function") {
					try {
						var value = bound(key, params);
						if (typeof value === "string" && value !== "" && value !== key) return value;
					} catch (e) {
						// 落到自带字典
					}
				}
				var zhLike = prefersChinese(locale);
				var primary = zhLike ? zh : en;
				var secondary = zhLike ? en : zh;
				var text = primary[key] !== undefined ? primary[key] : secondary[key];
				if (text === undefined) return key;
				return interpolate(text, params);
			};
		}

		var localeIsChinese = function () {
			return true;
		};

		var tGlobal = function (key, params) {
			var dict = localeIsChinese() ? zh : en;
			var text = dict[key] !== undefined ? dict[key] : (en[key] !== undefined ? en[key] : key);
			return interpolate(text, params);
		};

		function emptySnapshot() {
			return { revision: 0, sessionId: null, disabledServers: [], disabledTools: [], servers: [] };
		}

		function normalizeSnapshot(value) {
			var base = emptySnapshot();
			if (value === null || typeof value !== "object" || Array.isArray(value)) return base;
			base.revision = Number.isFinite(value.revision) ? value.revision : 0;
			base.sessionId = typeof value.sessionId === "string" ? value.sessionId : null;
			base.disabledServers = Array.isArray(value.disabledServers) ? value.disabledServers.filter(function (x) { return typeof x === "string"; }) : [];
			base.disabledTools = Array.isArray(value.disabledTools) ? value.disabledTools.filter(function (x) { return typeof x === "string"; }) : [];
			base.servers = Array.isArray(value.servers)
				? value.servers.filter(function (s) { return s !== null && typeof s === "object" && typeof s.name === "string"; }).map(function (s) {
					var tools = Array.isArray(s.tools)
						? s.tools.filter(function (t) { return t !== null && typeof t === "object" && typeof t.name === "string"; }).map(function (t) {
							return {
								name: t.name,
								method: typeof t.method === "string" ? t.method : t.name,
								description: typeof t.description === "string" ? t.description : ""
							};
						})
						: [];
					return {
						name: s.name,
						managed: s.managed === true,
						status: s.status !== null && typeof s.status === "object" ? s.status : null,
						tools: tools
					};
				})
				: [];
			return base;
		}

		function serverDisabled(snapshot, name) {
			return snapshot.disabledServers.indexOf(name) !== -1;
		}

		/** 某台服务器下单独被关闭的方法数。 */
		function localOffCount(snapshot, serverName) {
			var prefix = "mcp__" + serverName + "__";
			var count = 0;
			for (var i = 0; i < snapshot.disabledTools.length; i++) {
				if (snapshot.disabledTools[i].indexOf(prefix) === 0) count += 1;
			}
			return count;
		}

		/** 某会话被关闭的条目总数（服务器 + 方法，服务器下的方法不重复计）。 */
		function offCount(snapshot) {
			var total = snapshot.disabledServers.length;
			for (var i = 0; i < snapshot.disabledTools.length; i++) {
				var toolName = snapshot.disabledTools[i];
				var covered = false;
				for (var j = 0; j < snapshot.disabledServers.length; j++) {
					if (toolName.indexOf("mcp__" + snapshot.disabledServers[j] + "__") === 0) {
						covered = true;
						break;
					}
				}
				if (!covered) total += 1;
			}
			return total;
		}

		function statusKey(status) {
			if (status === null || status === undefined || typeof status !== "object") return "unknown";
			return typeof status.state === "string" ? status.state : "unknown";
		}

		/** 状态标签的色调（与参考面板的 Tag tone 语言一致）。 */
		function tagTone(stateKey) {
			if (stateKey === "connected") return "";
			if (stateKey === "failed") return "error";
			if (stateKey === "connecting" || stateKey === "reconnecting" || stateKey === "waiting-credentials" || stateKey === "waiting-authorization") return "warn";
			return "";
		}

		/** 方法筛选：名称或描述包含关键字（不区分大小写）。 */
		function filterMethods(tools, query) {
			var needle = typeof query === "string" ? query.trim().toLowerCase() : "";
			if (needle === "") return tools;
			return tools.filter(function (tool) {
				return tool.method.toLowerCase().indexOf(needle) !== -1 || tool.description.toLowerCase().indexOf(needle) !== -1;
			});
		}

		/* ------------------------------------------------------------ 存储 */

		function readCache(sessionId) {
			try {
				var raw = localStorage.getItem(CACHE_KEY);
				if (raw === null) return null;
				var parsed = normalizeSnapshot(JSON.parse(raw));
				// 缓存只对写入它的那个会话有效，绝不把别的会话的关闭状态带过来。
				if (typeof sessionId !== "string" || sessionId === "" || parsed.sessionId !== sessionId) return null;
				return parsed;
			} catch (e) {
				return null;
			}
		}

		function writeCache(snapshot) {
			try {
				localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
			} catch (e) {
				// localStorage 不可用时忽略
			}
		}

		/**
		 * 全局 store：快照 + 卡片开关状态 + 下钻到的服务器 + 搜索词，供 pill 与 overlay 两个槽位共享。
		 */
		function createStore() {
			var state = {
				snapshot: emptySnapshot(),
				open: false,
				anchor: null,
				sessionId: null,
				loading: false,
				error: null,
				pending: {},
				notice: null,
				expandedServer: null,
				query: ""
			};
			var listeners = new Set();
			var requestSeq = 0;

			function emit() {
				listeners.forEach(function (fn) {
					try {
						fn();
					} catch (e) {
						// 忽略订阅者异常
					}
				});
			}

			function setState(patch) {
				state = Object.assign({}, state, patch);
				emit();
			}

			function subscribe(fn) {
				listeners.add(fn);
				return function () {
					listeners.delete(fn);
				};
			}

			function getSnapshot() {
				return state;
			}

			function load(sessionId, options) {
				var sid = typeof sessionId === "string" && sessionId !== "" ? sessionId : null;
				var seq = ++requestSeq;
				// 静默刷新（同一会话已有数据时）：保留当前快照，不闪「刷新中」，也不清空关闭状态。
				// 只有真正切换会话（或还没有任何数据）时才清空上一会话的关闭列表。
				var silent = options !== undefined && options !== null && options.silent === true && state.sessionId === sid && state.snapshot.sessionId === sid && state.snapshot.servers.length > 0;
				if (silent) {
					setState({ error: null, loading: false });
				} else {
					setState({
						loading: true,
						error: null,
						sessionId: sid,
						snapshot: Object.assign({}, state.snapshot, {
							revision: 0,
							sessionId: sid,
							disabledServers: [],
							disabledTools: []
						})
					});
				}
				var url = STATE_PATH + (sid === null ? "" : "?sessionId=" + encodeURIComponent(sid));
				return fetch(url, { method: "GET", credentials: "same-origin", cache: "no-store" })
					.then(function (response) {
						if (!response.ok) throw new Error("HTTP " + response.status);
						return response.json();
					})
					.then(function (payload) {
						if (seq !== requestSeq) return;
						if (payload === null || payload.ok !== true) throw new Error(tGlobal("error.badResponse"));
						var snap = normalizeSnapshot(payload);
						writeCache(snap);
						setState({ snapshot: snap, loading: false, error: null });
					})
					.catch(function (error) {
						if (seq !== requestSeq) return;
						setState({ loading: false, error: error && error.message ? error.message : String(error) });
					});
			}

			var noticeTimer = null;
			function flashNotice(kind, text) {
				if (noticeTimer !== null) clearTimeout(noticeTimer);
				setState({ notice: { kind: kind, text: text } });
				noticeTimer = setTimeout(function () {
					noticeTimer = null;
					if (state.notice !== null) setState({ notice: null });
				}, kind === "error" ? 4000 : 1600);
			}

			/** 乐观更新 + POST 宿主；失败回滚。 */
			function mutate(body, optimistic) {
				var sid = body.sessionId;
				if (typeof sid !== "string" || sid === "") return Promise.resolve(false);
				var prev = state.snapshot;
				var next = optimistic(prev);
				writeCache(next);
				setState({ snapshot: next, pending: Object.assign({}, state.pending, { [keyOf(body)]: true }) });
				return fetch(STATE_PATH, {
					method: "POST",
					credentials: "same-origin",
					cache: "no-store",
					headers: { "content-type": "application/json" },
					body: JSON.stringify(body)
				})
					.then(function (response) {
						return response.json().catch(function () { return null; }).then(function (payload) {
							if (!response.ok || payload === null || payload.ok !== true) {
								var reason = payload && payload.error && payload.error.message ? payload.error.message : "HTTP " + response.status;
								throw new Error(reason);
							}
							return payload;
						});
					})
					.then(function (payload) {
						var snap = normalizeSnapshot(payload);
						writeCache(snap);
						var pending = Object.assign({}, state.pending);
						delete pending[keyOf(body)];
						setState({ snapshot: snap, pending: pending, error: null });
						flashNotice("ok", tGlobal("saved"));
						return true;
					})
					.catch(function (error) {
						var pending = Object.assign({}, state.pending);
						delete pending[keyOf(body)];
						setState({ snapshot: prev, pending: pending });
						writeCache(prev);
						flashNotice("error", tGlobal("error.saveFailed", { reason: error && error.message ? error.message : String(error) }));
						return false;
					});
			}

			function keyOf(body) {
				if (body.op === "setServer") return "server:" + body.server;
				if (body.op === "setServerTools") return "server-tools:" + body.server;
				if (body.op === "setTool") return "tool:" + body.tool;
				return "reset";
			}

			function setServer(sessionId, server, enabled) {
				return mutate({ op: "setServer", sessionId: sessionId, server: server, enabled: enabled }, function (prev) {
					var list = prev.disabledServers.slice();
					var index = list.indexOf(server);
					if (enabled) {
						if (index !== -1) list.splice(index, 1);
					} else if (index === -1) {
						list.push(server);
					}
					return Object.assign({}, prev, { disabledServers: list });
				});
			}

			/** 依次把多台服务器设为开/关（底部「全部关闭」等批量动作）。 */
			function setServers(sessionId, names, enabled) {
				if (!Array.isArray(names) || names.length === 0) return Promise.resolve(true);
				var chain = Promise.resolve(true);
				names.forEach(function (name) {
					chain = chain.then(function () { return setServer(sessionId, name, enabled); });
				});
				return chain;
			}

			function setTool(sessionId, tool, enabled) {
				return mutate({ op: "setTool", sessionId: sessionId, tool: tool, enabled: enabled }, function (prev) {
					var list = prev.disabledTools.slice();
					var index = list.indexOf(tool);
					if (enabled) {
						if (index !== -1) list.splice(index, 1);
					} else if (index === -1) {
						list.push(tool);
					}
					return Object.assign({}, prev, { disabledTools: list });
				});
			}

			/** 指定的一组方法一次性设为开/关（「全部方法」总开关与底部动作共用）。 */
			function setServerTools(sessionId, server, tools, enabled) {
				if (!Array.isArray(tools)) return Promise.resolve(false);
				return mutate({ op: "setServerTools", sessionId: sessionId, server: server, tools: tools.slice(), enabled: enabled }, function (prev) {
					var prefix = "mcp__" + server + "__";
					var list = prev.disabledTools.filter(function (name) { return name.indexOf(prefix) !== 0; });
					if (!enabled) {
						for (var i = 0; i < tools.length; i++) {
							if (typeof tools[i] === "string" && tools[i].indexOf(prefix) === 0 && list.indexOf(tools[i]) === -1) list.push(tools[i]);
						}
					}
					return Object.assign({}, prev, { disabledTools: list });
				});
			}

			function reset(sessionId) {
				return mutate({ op: "reset", sessionId: sessionId }, function (prev) {
					return Object.assign({}, prev, { disabledServers: [], disabledTools: [] });
				});
			}

			function open(anchor, sessionId) {
				setState({ open: true, anchor: anchor || null, sessionId: sessionId || state.sessionId, expandedServer: null, query: "" });
				// 打开面板时静默刷新：保留已有快照，不闪「刷新中…」。
				void load(sessionId || state.sessionId, { silent: true });
			}

			function close() {
				if (!state.open) return;
				setState({ open: false, anchor: null, expandedServer: null, query: "" });
			}

			function toggle(anchor, sessionId) {
				if (state.open) close();
				else open(anchor, sessionId);
			}

			function openMethods(serverName) {
				if (!state.open || typeof serverName !== "string") return;
				setState({ expandedServer: serverName, query: "" });
			}

			function closeMethods() {
				if (state.expandedServer === null && state.query === "") return;
				setState({ expandedServer: null, query: "" });
			}

			function setQuery(text) {
				setState({ query: typeof text === "string" ? text : "" });
			}

			/**
			 * 记录/清除当前会话（由 pill 组件上报）；会话切换时关闭面板，
			 * 丢弃上一个会话的关闭状态并用本会话缓存/宿主数据重建快照。
			 */
			function setCurrentSession(sessionId) {
				var sid = typeof sessionId === "string" && sessionId !== "" ? sessionId : null;
				if (state.sessionId === sid) return;
				if (sid === null) {
					setState({ sessionId: null, open: false, anchor: null, expandedServer: null, query: "", snapshot: emptySnapshot() });
					return;
				}
				// 先用本会话自己的缓存兜底（缓存带 sessionId 校验），没有则空快照，随后拉宿主。
				var cached = readCache(sid);
				setState({
					sessionId: sid,
					open: false,
					anchor: null,
					expandedServer: null,
					query: "",
					snapshot: cached !== null ? cached : Object.assign(emptySnapshot(), { sessionId: sid })
				});
				// 有本会话缓存时静默刷新，避免每次切换会话/挂载都闪一下「读取中」。
				void load(sid, { silent: cached !== null });
			}

			return {
				subscribe: subscribe,
				getSnapshot: getSnapshot,
				load: load,
				open: open,
				close: close,
				toggle: toggle,
				openMethods: openMethods,
				closeMethods: closeMethods,
				setQuery: setQuery,
				setServer: setServer,
				setServers: setServers,
				setServerTools: setServerTools,
				setTool: setTool,
				reset: reset,
				setCurrentSession: setCurrentSession
			};
		}

		/* ------------------------------------------------------------ 图标 */

		function IconMcp() {
			return h("svg", {
				viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false"
			},
				h("rect", {
					x: 2, y: 2.5, width: 12, height: 11, rx: 2.5,
					fill: "none", stroke: "currentColor", strokeWidth: 1.4
				}),
				h("path", {
					d: "M5 5.5h2.4M5 8h2.4M5 10.5h2.4",
					fill: "none", stroke: "currentColor", strokeWidth: 1.5, strokeLinecap: "round"
				}),
				h("circle", { cx: 11, cy: 6.2, r: 1.15, fill: "currentColor" }),
				h("circle", { cx: 11, cy: 9.8, r: 1.15, fill: "currentColor" })
			);
		}

		function IconRefresh() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("path", {
					d: "M13 8a5 5 0 1 1-1.46-3.54M13 2.8v2.4h-2.4",
					fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round", strokeLinejoin: "round"
				})
			);
		}

		function IconChevronDown() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("path", { d: "M4 6.2l4 4 4-4", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}

		function IconChevronRight() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("path", { d: "M6 3.5l4.5 4.5L6 12.5", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}

		function IconChevronLeft() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("path", { d: "M10 3.5L5.5 8 10 12.5", fill: "none", stroke: "currentColor", strokeWidth: 1.6, strokeLinecap: "round", strokeLinejoin: "round" })
			);
		}

		function IconSearch() {
			return h("svg", { viewBox: "0 0 16 16", "aria-hidden": "true", focusable: "false" },
				h("circle", { cx: 7, cy: 7, r: 4.2, fill: "none", stroke: "currentColor", strokeWidth: 1.4 }),
				h("path", { d: "M10.2 10.2l3.3 3.3", fill: "none", stroke: "currentColor", strokeWidth: 1.4, strokeLinecap: "round" })
			);
		}

		/* ------------------------------------------------------------ 控件 */

		/**
		 * 官方 Switch 同款：role="switch" + aria-checked，36×20 胶囊轨道 + 16px 圆形滑块。
		 */
		function Switch(props) {
			return h("button", {
				type: "button",
				role: "switch",
				"aria-checked": props.checked ? "true" : "false",
				"aria-label": props.label,
				title: props.title,
				disabled: props.disabled === true,
				className: "mtt-switch",
				onClick: function (event) {
					event.stopPropagation();
					if (typeof props.onChange === "function") props.onChange(!props.checked);
				}
			}, h("span", { className: "mtt-switch-thumb" }));
		}

		/** 搜索框（官方 Input 视觉）：图标 + 输入框。 */
		function SearchBox(props) {
			return h("div", { className: "mtt-search" },
				h("span", { className: "mtt-search-icon", "aria-hidden": "true" }, h(IconSearch, null)),
				h("input", {
					className: "mtt-search-input",
					type: "text",
					placeholder: props.placeholder,
					"aria-label": props.placeholder,
					value: props.value,
					onChange: function (event) { props.onChange(event.target.value); },
					onKeyDown: function (event) {
						if (event.key === "Escape" && props.onEscape !== undefined) {
							event.stopPropagation();
							props.onEscape();
						}
					}
				})
			);
		}

		/**
		 * 输入框工具行入口胶囊：文案「MCP」；有被关闭项时显示数量（caption 色调）。
		 */
		function McpPill(props) {
			var open = props.open;
			var snapshot = props.snapshot;
			var sessionId = props.sessionId;
			var t = props.t;
			var buttonRef = useRef(null);
			var count = offCount(snapshot);
			var aligned = sessionId === undefined || sessionId === null || snapshot.sessionId === sessionId;

			useEffect(function () {
				props.store.setCurrentSession(sessionId);
			}, [props.store, sessionId]);

			var onClick = useCallback(function () {
				props.store.toggle(buttonRef.current, sessionId);
			}, [props.store, sessionId]);

			var title = t("pill.title") + (count > 0 ? " · " + t("pill.offCount", { n: count }) : " · " + t("pill.on"));
			return h("button", {
				ref: buttonRef,
				type: "button",
				className: "mtt-pill",
				"aria-label": title,
				"aria-haspopup": "dialog",
				"aria-expanded": open ? "true" : "false",
				title: title,
				"data-open": open ? "true" : "false",
				onClick: onClick
			},
				h(IconMcp, null),
				h("span", null, t("pill.label")),
				aligned && count > 0 ? h("span", { className: "mtt-badge", "data-tone": "warn", "aria-hidden": "true" }, String(count)) : null,
				h("span", { className: "mtt-pill-chevron", "data-open": open ? "true" : "false", "aria-hidden": "true" }, h(IconChevronDown, null))
			);
		}

		/**
		 * 方法页（卡片内下钻的第二页）：返回按钮 + 服务器名 + 计数；搜索；服务器关闭提示；
		 * 「全部方法」总开关；逐方法开关；底部对当前筛选结果的全开/全关。
		 */
		function MethodsPane(props) {
			var snapshot = props.snapshot;
			var server = props.server;
			var sessionId = props.sessionId;
			var query = props.query;
			var pending = props.pending;
			var notice = props.notice;
			var t = props.t;
			var store = props.store;

			var hasSession = typeof sessionId === "string" && sessionId !== "";
			var off = serverDisabled(snapshot, server.name);
			var stateKey = statusKey(server.status);
			var statusText = t("status." + stateKey) !== "status." + stateKey ? t("status." + stateKey) : t("status.unknown");
			var total = server.tools.length;
			var onCount = total - localOffCount(snapshot, server.name);
			var shown = filterMethods(server.tools, query);
			var allMethodsOn = !off && total > 0 && server.tools.every(function (tool) {
				return snapshot.disabledTools.indexOf(tool.name) === -1;
			});
			var busyKey = function (key) { return pending[key] === true; };
			var allBusy = busyKey("server-tools:" + server.name);
			var allNames = server.tools.map(function (tool) { return tool.name; });
			var shownNames = shown.map(function (tool) { return tool.name; });

			var rows;
			if (total === 0) {
				rows = h("div", { className: "mtt-empty" }, t("methods.noTools"));
			} else if (shown.length === 0) {
				rows = h("div", { className: "mtt-empty" }, t("methods.noMatches"));
			} else {
				rows = shown.map(function (tool) {
					var toolOff = snapshot.disabledTools.indexOf(tool.name) !== -1;
					var checked = !off && !toolOff;
					return h("div", {
						key: tool.name,
						className: "mtt-tool-row",
						"data-tool": tool.name,
						"data-off": toolOff ? "true" : "false",
						"data-blocked": off ? "true" : "false"
					},
						h("div", { className: "mtt-tool-text" },
							h("div", { className: "mtt-tool-name", title: tool.method }, tool.method),
							tool.description !== "" ? h("div", { className: "mtt-tool-desc", title: tool.description }, tool.description) : null
						),
						h(Switch, {
							checked: checked,
							label: t("tool.switch", { name: tool.method }),
							title: off ? t("tool.blockedByServer") : t("tool.switch", { name: tool.method }),
							disabled: off || !hasSession || busyKey("tool:" + tool.name),
							onChange: function (next) {
								if (!hasSession || off) return;
								void store.setTool(sessionId, tool.name, next);
							}
						})
					);
				});
			}

			var masterRow = total === 0 ? null : h("div", {
				className: "mtt-tool-row mtt-all-row",
				"data-all-methods": "true",
				"data-off": allMethodsOn ? "false" : "true",
				"data-blocked": off ? "true" : "false"
			},
				h("div", { className: "mtt-tool-text" },
					h("div", { className: "mtt-tool-name" }, t("methods.allMethods")),
					h("div", { className: "mtt-tool-desc" }, t("methods.allMethodsSub", { n: total }))
				),
				h(Switch, {
					checked: allMethodsOn,
					label: t("methods.allMethods"),
					title: off ? t("tool.blockedByServer") : t("methods.allMethods"),
					disabled: off || !hasSession || allBusy,
					onChange: function (next) {
						if (!hasSession || off) return;
						void store.setServerTools(sessionId, server.name, allNames, next);
					}
				})
			);

			return h(Fragment, null,
				h("div", { className: "mtt-head" },
					h("button", {
						type: "button",
						className: "mtt-back",
						title: t("dialog.back"),
						"aria-label": t("dialog.back"),
						onClick: function () { store.closeMethods(); }
					}, h(IconChevronLeft, null)),
					h("span", { className: "mtt-head-title", title: server.name }, server.name),
					h("span", {
						className: "mtt-head-count",
						title: t("server.countTitle", { on: onCount, total: total })
					}, "(" + onCount + "/" + total + ")"),
					server.managed ? h("span", { className: "mtt-tag", "data-tone": tagTone(stateKey) }, statusText) : null
				),
				h("div", { className: "mtt-divider" }),
				off ? h("div", { className: "mtt-banner", role: "status" },
					h("span", null, t("methods.serverOff")),
					h("button", {
						type: "button",
						className: "mtt-text-btn",
						disabled: !hasSession || busyKey("server:" + server.name),
						onClick: function () {
							if (!hasSession) return;
							void store.setServer(sessionId, server.name, true);
						}
					}, t("methods.enableServer"))
				) : null,
				total > 0 ? h(SearchBox, {
					placeholder: t("methods.search"),
					value: query,
					onChange: function (text) { store.setQuery(text); }
				}) : null,
				masterRow,
				h("div", { className: "mtt-panel-body", role: "group", "aria-label": t("dialog.title", { name: server.name }) }, rows),
				total === 0 ? null : h("div", { className: "mtt-foot" },
					h("div", { className: "mtt-foot-actions" },
						h("button", {
							type: "button",
							className: "mtt-text-btn",
							disabled: off || !hasSession || allBusy || shown.length === 0,
							onClick: function () {
								if (!hasSession || off) return;
								void store.setServerTools(sessionId, server.name, shownNames, true);
							}
						}, t("footer.allOn")),
						h("button", {
							type: "button",
							className: "mtt-text-btn",
							disabled: off || !hasSession || allBusy || shown.length === 0,
							onClick: function () {
								if (!hasSession || off) return;
								void store.setServerTools(sessionId, server.name, shownNames, false);
							}
						}, t("footer.allOff"))
					),
					notice !== null && notice !== undefined
						? h("span", {
							className: "mtt-status-text",
							"data-error": notice.kind === "error" ? "true" : "false",
							role: "status",
							"aria-live": "polite"
						}, notice.text)
						: null
				)
			);
		}

		/**
		 * 菜单卡片：根据 store.expandedServer 显示服务器列表页或方法页。
		 */
		function McpPanel(props) {
			var snapshot = props.snapshot;
			var sessionId = props.sessionId;
			var loading = props.loading;
			var error = props.error;
			var notice = props.notice;
			var pending = props.pending;
			var query = typeof props.query === "string" ? props.query : "";
			var expandedServer = props.expandedServer;
			var t = props.t;
			var store = props.store;
			var anchor = props.anchor;
			var panelRef = props.panelRef;

			var posState = useState({ top: 0, left: 0, maxHeight: PANEL_MAX_HEIGHT, placement: "top" });
			var pos = posState[0];
			var setPos = posState[1];

			var reposition = useCallback(function () {
				var el = panelRef.current;
				var a = anchor;
				if (el === null || a === undefined || a === null) return;
				var vw = window.innerWidth;
				var vh = window.innerHeight;
				var rect = typeof a.getBoundingClientRect === "function" ? a.getBoundingClientRect() : null;
				if (rect === null) return;
				var width = Math.min(PANEL_WIDTH, vw - 2 * VIEWPORT_MARGIN);
				var left = Math.min(Math.max(VIEWPORT_MARGIN, rect.left), Math.max(VIEWPORT_MARGIN, vw - width - VIEWPORT_MARGIN));
				var height = el.offsetHeight || 360;
				var desiredMax = Math.min(PANEL_MAX_HEIGHT, Math.max(160, vh - 2 * VIEWPORT_MARGIN));
				var spaceAbove = rect.top - VIEWPORT_MARGIN - PANEL_GAP;
				var spaceBelow = vh - rect.bottom - VIEWPORT_MARGIN - PANEL_GAP;
				var target = Math.min(height, desiredMax);
				var placement;
				if (spaceAbove >= target) placement = "top";
				else if (spaceBelow >= target) placement = "bottom";
				else placement = spaceAbove >= spaceBelow ? "top" : "bottom";
				var maxHeight = Math.max(120, Math.min(desiredMax, placement === "top" ? spaceAbove : spaceBelow));
				var usableHeight = Math.min(height, maxHeight);
				var top = placement === "top"
					? Math.max(VIEWPORT_MARGIN, rect.top - PANEL_GAP - usableHeight)
					: Math.min(rect.bottom + PANEL_GAP, vh - VIEWPORT_MARGIN - usableHeight);
				setPos({ top: Math.round(top), left: Math.round(left), maxHeight: Math.round(maxHeight), placement: placement });
			}, [anchor, panelRef]);

			useLayoutEffect(function () {
				if (!props.open) return undefined;
				reposition();
				var el = panelRef.current;
				var ro = null;
				if (typeof ResizeObserver !== "undefined" && el !== null) {
					ro = new ResizeObserver(function () { reposition(); });
					ro.observe(el);
				}
				var onScroll = function (event) {
					if (panelRef.current !== null && event && event.target instanceof Node && panelRef.current.contains(event.target)) return;
					reposition();
				};
				window.addEventListener("resize", onScroll);
				document.addEventListener("scroll", onScroll, true);
				return function () {
					if (ro !== null) ro.disconnect();
					window.removeEventListener("resize", onScroll);
					document.removeEventListener("scroll", onScroll, true);
				};
			}, [props.open, reposition, expandedServer, query]);

			// 点击外部关闭（面板、触发器之外）。
			useEffect(function () {
				if (!props.open) return undefined;
				var onPointerDown = function (event) {
					var target = event.target;
					if (!(target instanceof Node)) return;
					if (panelRef.current !== null && panelRef.current.contains(target)) return;
					var a = anchor;
					if (a instanceof Node && a.contains(target)) return;
					store.close();
				};
				document.addEventListener("pointerdown", onPointerDown, true);
				return function () {
					document.removeEventListener("pointerdown", onPointerDown, true);
				};
			}, [props.open, anchor, store, panelRef]);

			// Esc：方法页先返回服务器列表，列表页再关闭卡片并把焦点还给触发器。
			useEffect(function () {
				if (!props.open) return undefined;
				var onKeyDown = function (event) {
					if (event.key !== "Escape") return;
					event.preventDefault();
					event.stopPropagation();
					if (expandedServer !== null && expandedServer !== undefined) {
						store.closeMethods();
					} else {
						store.close();
						try {
							if (anchor !== null && anchor !== undefined && typeof anchor.focus === "function") anchor.focus();
						} catch (e) {
							// 忽略失焦
						}
					}
				};
				document.addEventListener("keydown", onKeyDown, true);
				return function () {
					document.removeEventListener("keydown", onKeyDown, true);
				};
			}, [props.open, expandedServer, anchor, store]);

			// 打开或切换页面后把焦点移入卡片，避免影响输入框。
			useEffect(function () {
				if (!props.open) return;
				var el = panelRef.current;
				if (el !== null && typeof el.focus === "function") {
					try { el.focus({ preventScroll: true }); } catch (e) { /* 忽略 */ }
				}
			}, [props.open, expandedServer]);

			if (!props.open) return null;

			var hasSession = typeof sessionId === "string" && sessionId !== "";
			var totalServers = snapshot.servers.length;
			var anyOff = offCount(snapshot) > 0;
			var busyKey = function (key) { return pending[key] === true; };
			var server = null;
			if (expandedServer !== null && expandedServer !== undefined) {
				for (var i = 0; i < totalServers; i++) {
					if (snapshot.servers[i].name === expandedServer) {
						server = snapshot.servers[i];
						break;
					}
				}
			}

			var panelStyle = {
				top: pos.top + "px",
				left: pos.left + "px",
				maxHeight: pos.maxHeight + "px"
			};

			if (server !== null) {
				return h("div", {
					ref: panelRef,
					className: "mtt-panel",
					role: "dialog",
					"aria-modal": "false",
					"aria-label": t("dialog.title", { name: server.name }),
					"data-mtt-panel": "",
					"data-pane": "methods",
					"data-placement": pos.placement,
					tabIndex: -1,
					style: panelStyle
				}, h(MethodsPane, {
					snapshot: snapshot,
					server: server,
					sessionId: sessionId,
					query: query,
					pending: pending,
					notice: notice,
					t: t,
					store: store
				}));
			}

			var filterable = totalServers > LIST_FILTER_AT;
			var needle = filterable ? query.trim().toLowerCase() : "";
			var shownServers = needle === ""
				? snapshot.servers
				: snapshot.servers.filter(function (item) { return item.name.toLowerCase().indexOf(needle) !== -1; });
			var onServers = snapshot.servers.filter(function (item) { return !serverDisabled(snapshot, item.name); }).length;
			var onServerNames = snapshot.servers.filter(function (item) { return !serverDisabled(snapshot, item.name); }).map(function (item) { return item.name; });

			var body;
			if (error !== null && totalServers === 0) {
				body = h("div", { className: "mtt-empty", role: "alert" },
					h("div", null, t("panel.loadFailed", { reason: error })),
					h("div", { className: "mtt-empty-hint" },
						h("button", { type: "button", className: "mtt-text-btn", onClick: function () { void store.load(sessionId); } }, t("panel.retry"))
					)
				);
			} else if (loading && totalServers === 0) {
				body = h("div", { className: "mtt-empty", role: "status" }, t("panel.loading"));
			} else if (totalServers === 0) {
				body = h("div", { className: "mtt-empty" },
					h("div", null, t("panel.empty")),
					h("div", { className: "mtt-empty-hint" }, t("panel.emptyHint"))
				);
			} else if (shownServers.length === 0) {
				body = h("div", { className: "mtt-empty" }, t("list.noMatches"));
			} else {
				body = shownServers.map(function (item) {
					var off = serverDisabled(snapshot, item.name);
					var stateKey = statusKey(item.status);
					var statusText = t("status." + stateKey) !== "status." + stateKey ? t("status." + stateKey) : t("status.unknown");
					var totalTools = item.tools.length;
					var onTools = totalTools - localOffCount(snapshot, item.name);
					var canExpand = totalTools > 0;
					return h("div", {
						key: item.name,
						className: "mtt-row",
						"data-server": item.name,
						"data-state": off ? "off" : "on"
					},
						canExpand
							? h("button", {
								type: "button",
								className: "mtt-expander",
								"aria-haspopup": "dialog",
								"aria-expanded": "false",
								"aria-label": t("server.expand", { name: item.name }),
								title: t("server.expand", { name: item.name }),
								onClick: function () { store.openMethods(item.name); }
							}, h(IconChevronRight, null))
							: h("span", { className: "mtt-expander-placeholder", "aria-hidden": "true" }),
						h("div", { className: "mtt-row-main" },
							h("div", { className: "mtt-row-title" },
								h("span", { className: "mtt-dot", "data-state": stateKey, "aria-hidden": "true" }),
								h("span", { className: "mtt-name" + (off ? " mtt-name-off" : ""), title: item.name }, item.name),
								item.managed ? h("span", { className: "mtt-tag", "data-tone": tagTone(stateKey) }, statusText) : null,
								h("span", {
									className: "mtt-count",
									title: off ? t("server.allDisabled") : t("server.countTitle", { on: onTools, total: totalTools })
								}, "(" + onTools + "/" + totalTools + ")")
							)
						),
						h(Switch, {
							checked: !off,
							label: t("server.switch", { name: item.name }),
							title: off ? t("server.allDisabled") : t("server.switch", { name: item.name }),
							disabled: busyKey("server:" + item.name) || !hasSession,
							onChange: function (next) {
								if (!hasSession) return;
								void store.setServer(sessionId, item.name, next);
							}
						})
					);
				});
			}

			var searchEl = filterable ? h(SearchBox, {
				placeholder: t("list.filter"),
				value: query,
				onChange: function (text) { store.setQuery(text); }
			}) : null;

			var footerEl = h("div", { className: "mtt-foot" },
				h("div", { className: "mtt-foot-actions" },
					h("button", {
						type: "button",
						className: "mtt-text-btn",
						title: t("panel.resetTitle"),
						disabled: !anyOff || !hasSession,
						onClick: function () { if (hasSession) void store.reset(sessionId); }
					}, t("panel.reset")),
					h("button", {
						type: "button",
						className: "mtt-text-btn",
						title: t("panel.allOffTitle"),
						disabled: onServerNames.length === 0 || !hasSession,
						onClick: function () { if (hasSession) void store.setServers(sessionId, onServerNames, false); }
					}, t("panel.allOff"))
				),
				notice !== null && notice !== undefined
					? h("span", {
						className: "mtt-status-text",
						"data-error": notice.kind === "error" ? "true" : "false",
						role: "status",
						"aria-live": "polite"
					}, notice.text)
					: null
			);

			return h("div", {
				ref: panelRef,
				className: "mtt-panel",
				role: "dialog",
				"aria-modal": "false",
				"aria-label": t("panel.title"),
				"data-mtt-panel": "",
				"data-pane": "servers",
				"data-placement": pos.placement,
				tabIndex: -1,
				style: panelStyle
			},
				h("div", { className: "mtt-head" },
					h("span", { className: "mtt-head-title" }, t("panel.heading")),
					h("span", {
						className: "mtt-head-count",
						title: t("panel.countTitle", { on: onServers, total: totalServers })
					}, onServers + "/" + totalServers),
					h("div", { className: "mtt-head-actions" },
						h("button", {
							type: "button",
							className: "mtt-icon-btn",
							title: t("panel.refresh"),
							"aria-label": t("panel.refresh"),
							disabled: loading || !hasSession,
							onClick: function () { void store.load(sessionId, { silent: true }); }
						}, h(IconRefresh, null))
					)
				),
				h("div", { className: "mtt-divider" }),
				searchEl,
				!hasSession && totalServers > 0 ? h("div", { className: "mtt-note", style: { padding: "2px 8px 4px" } }, t("panel.sessionMissing")) : null,
				h("div", { className: "mtt-panel-body" }, body),
				footerEl
			);
		}

		/* ------------------------------------------------------------ 组件工厂 */

		function apply(ctx) {
			if (ctx === undefined || ctx.slots === undefined) return;

			var locale = typeof ctx.get === "function" ? ctx.get("locale") : undefined;
			var translate = createTranslator(ctx);
			var tRef = { current: translate };
			var syncLocale = function () {
				var zhNow = prefersChinese(locale);
				localeIsChinese = function () { return zhNow; };
				tRef.current = createTranslator(ctx);
			};
			syncLocale();
			tGlobal = function (key, params) { return tRef.current(key, params); };
			ctx.effect(function () {
				if (locale === undefined || typeof locale.subscribe !== "function") return function () {};
				return locale.subscribe(function () { syncLocale(); });
			}, "mcp-tool-toggles: locale binding");

			if (locale !== undefined && typeof locale.register === "function") {
				ctx.effect(function () {
					try {
						return locale.register(NS, { zh: zh, en: en });
					} catch (e) {
						try { console.warn("[mcp-tool-toggles] 注册字典失败，改用自带兜底：", e); } catch (e2) { /* 忽略 */ }
						return function () {};
					}
				}, "mcp-tool-toggles: dictionaries");
			}

			ctx.effect(function () {
				if (typeof document === "undefined") return function () {};
				var existing = document.querySelector("style[data-plugin-css=" + JSON.stringify(STYLE_ID) + "]");
				if (existing !== null) return function () {};
				var tag = document.createElement("style");
				tag.dataset.plugin = PLUGIN_ID;
				tag.dataset.pluginCss = STYLE_ID;
				tag.textContent = CSS;
				document.head.appendChild(tag);
				return function () { tag.remove(); };
			}, "mcp-tool-toggles: styles");

			var store = createStore();

			function useStore() {
				return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
			}

			function PillEntry(props) {
				var state = useStore();
				return h(McpPill, {
					store: store,
					snapshot: state.snapshot,
					open: state.open,
					sessionId: props.sessionId,
					t: tRef.current
				});
			}

			ctx.slots.inject("conversation.input.left", function () {
				return ctx.slots.register({
					name: "conversation.input.left",
					id: SLOT_ENTRY_ID,
					order: 55,
					label: function () { return tRef.current("pill.label"); },
					locale: NS
				}, PillEntry);
			});

			function OverlayEntry() {
				var state = useStore();
				var panelRef = useRef(null);
				return h(McpPanel, {
					store: store,
					open: state.open,
					anchor: state.anchor,
					panelRef: panelRef,
					snapshot: state.snapshot,
					sessionId: state.sessionId,
					loading: state.loading,
					error: state.error,
					pending: state.pending,
					notice: state.notice,
					expandedServer: state.expandedServer,
					query: state.query,
					t: tRef.current
				});
			}

			ctx.slots.inject("shell.overlay", function () {
				return ctx.slots.register({
					name: "shell.overlay",
					id: OVERLAY_ENTRY_ID,
					order: 60
				}, OverlayEntry);
			});

			ctx.on("connection/reset", function () {
				var snap = store.getSnapshot();
				if (snap.open && typeof snap.sessionId === "string") void store.load(snap.sessionId, { silent: true });
			});
		}

		exports.apply = apply;
		exports.inject = ["slots", "locale"];
		exports.__internal = {
			STATE_PATH: STATE_PATH,
			normalizeSnapshot: normalizeSnapshot,
			readCache: readCache,
			emptySnapshot: emptySnapshot,
			serverDisabled: serverDisabled,
			offCount: offCount,
			statusKey: statusKey,
			localOffCount: localOffCount,
			tagTone: tagTone,
			filterMethods: filterMethods
		};
		return module.exports;
	}
});
