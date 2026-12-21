/**
 * dsh-mcp-tool-toggles — 离线验证（纯 Node，不依赖宿主/浏览器）。
 * 覆盖：
 *   1. index.js 的纯函数（normalizeState / ownerOfTool / computeDeniedToolNames / resolveStateFile）；
 *   2. client.js 的模块加载与纯函数（normalizeSnapshot / offCount / toolDisabled / statusKey）；
 *   3. 在临时目录里用最小 Cordis 上下文替身跑宿主 apply()：
 *      - GET 快照列出受管服务器 + 静态 MCP 工具；
 *      - POST setServer / setTool / reset 落盘并在内存中生效；
 *      - agent/created 与 tools/change 会调用 agent.ctx.tools.restrict({deny}) 与 guard，
 *        且 restrict 返回的 deny 列表符合预期；卸载时释放全部 restrict/guard；
 *      - 校验非法请求被 400/405/413/415 拒绝。
 *
 * 运行：node test/offline.test.mjs
 */
import { mkdtemp, mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import assert from "node:assert/strict";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, "..");
const host = await import(pathToFileURL(path.join(root, "index.js")).href);

// client.js 是浏览器 lazy-CJS 模块：在加载前提供最小 window 替身捕获 factory，再执行拿到导出。
let captured = null;
globalThis.window = {
	__ModuleLoader__: {
		load(def) {
			captured = def;
		},
	},
};
globalThis.localStorage = {
	_store: new Map(),
	getItem(k) { return this._store.has(k) ? this._store.get(k) : null; },
	setItem(k, v) { this._store.set(k, String(v)); },
	removeItem(k) { this._store.delete(k); },
};
const fakeReact = {
	createElement() { return null; },
	Fragment: Symbol("Fragment"),
	useState(v) { return [v, () => {}]; },
	useEffect() {},
	useLayoutEffect() {},
	useRef(v) { return { current: v }; },
	useCallback(fn) { return fn; },
	useMemo(fn) { return fn(); },
	useSyncExternalStore(_s, get) { return get(); },
};
await import(pathToFileURL(path.join(root, "client.js")).href + `?t=${Date.now()}`);
assert.ok(captured !== null, "client module registered a factory");
const client = captured.factory((name) => {
	if (name === "react") return fakeReact;
	throw new Error(`unexpected require(${name})`);
});

let passed = 0;
function ok(name, fn) {
	try {
		fn();
		passed += 1;
		console.log(`  ✓ ${name}`);
	} catch (error) {
		console.error(`  ✗ ${name}`);
		throw error;
	}
}
async function okAsync(name, fn) {
	try {
		await fn();
		passed += 1;
		console.log(`  ✓ ${name}`);
	} catch (error) {
		console.error(`  ✗ ${name}`);
		throw error;
	}
}

/* ---------------------------------------------------------------- 1. 宿主纯函数 */
console.log("index.js pure functions");

ok("ownerOfTool prefers longest known managed server prefix", () => {
	assert.equal(host.ownerOfTool("mcp__codegraph__codegraph_explore", ["code", "codegraph"]), "codegraph");
	assert.equal(host.ownerOfTool("mcp__bili__status", ["codegraph", "bili"]), "bili");
});

ok("ownerOfTool falls back to first namespace segment for unknown tools", () => {
	assert.equal(host.ownerOfTool("mcp__wincu__windows_computer_use_tools", ["codegraph"]), "wincu");
	assert.equal(host.ownerOfTool("mcp__nosep", []), "nosep");
});

ok("methodOfTool strips mcp__<server>__ prefix", () => {
	assert.equal(host.methodOfTool("mcp__bili__status", "bili"), "status");
	assert.equal(host.methodOfTool("mcp__bili__send_dm", "bili"), "send_dm");
	assert.equal(host.methodOfTool("mcp__x__y", "other"), "mcp__x__y");
});

ok("normalizeState keeps only valid sessions and valid tool names", () => {
	const state = host.normalizeState({
		sessions: {
			"sess-1": { disabledServers: ["bili", "bad name!", "bili"], disabledTools: ["mcp__bili__status", "not-mcp", "mcp__bili__status"], updatedAt: 42 },
			"bad key!": { disabledServers: ["bili"] },
			empty: { disabledServers: [], disabledTools: [] },
		},
	});
	assert.equal(state.sessions.size, 1);
	const rec = state.sessions.get("sess-1");
	assert.deepEqual(rec.disabledServers, ["bili"]);
	assert.deepEqual(rec.disabledTools, ["mcp__bili__status"]);
	assert.equal(rec.updatedAt, 42);
});

ok("computeDeniedToolNames combines per-tool and whole-server disables", () => {
	const state = host.normalizeState({
		sessions: {
			s1: { disabledServers: ["bili"], disabledTools: ["mcp__xiaoheihe__publish_content"] },
		},
	});
	const denied = host.computeDeniedToolNames(state, "s1", [
		"mcp__bili__status",
		"mcp__bili__inbox",
		"mcp__xiaoheihe__publish_content",
		"mcp__xiaoheihe__search_content",
		"read_file",
	]);
	assert.deepEqual(denied, ["mcp__bili__inbox", "mcp__bili__status", "mcp__xiaoheihe__publish_content"]);
	assert.deepEqual(host.computeDeniedToolNames(state, "other", ["mcp__bili__status"]), []);
});

ok("resolveStateFile prefers configured file and expands home", () => {
	const configured = host.resolveStateFile({ stateFile: "D:\\\\dsh-data\\\\toggles.json" });
	assert.equal(path.basename(configured), "toggles.json");
	const fallback = host.resolveStateFile({});
	assert.match(fallback, /storages[\\/]dsh-mcp-tool-toggles[\\/]state\.json$/);
});

ok("resolveLastConfigFile sits beside stateFile and honors lastConfigFile", () => {
	const beside = host.resolveLastConfigFile({ stateFile: "D:\\\\dsh-data\\\\toggles.json" });
	assert.equal(path.basename(beside), "last-config.json");
	assert.equal(path.dirname(beside), path.dirname(path.resolve("D:\\\\dsh-data\\\\toggles.json")));
	const configured = host.resolveLastConfigFile({ lastConfigFile: "D:\\\\dsh-data\\\\mine.json" });
	assert.equal(path.basename(configured), "mine.json");
	const fallback = host.resolveLastConfigFile({});
	assert.match(fallback, /storages[\\/]dsh-mcp-tool-toggles[\\/]last-config\.json$/);
});

ok("normalizeLastConfig drops invalid names and empty records", () => {
	assert.equal(host.normalizeLastConfig(null), null);
	assert.equal(host.normalizeLastConfig({ disabledServers: [], disabledTools: [] }), null);
	const parsed = host.normalizeLastConfig({
		disabledServers: ["bili", "bad name", "bili"],
		disabledTools: ["mcp__bili__status", "not-mcp"],
		updatedAt: 123,
	});
	assert.deepEqual(parsed, { disabledServers: ["bili"], disabledTools: ["mcp__bili__status"], updatedAt: 123 });
});

ok("computeDeniedToolNames honors transient servers and tools", () => {
	const state = host.normalizeState({
		sessions: {
			"s1": { disabledServers: ["bili"], disabledTools: ["mcp__xiaoheihe__publish_content"], updatedAt: 1 },
		},
	});
	const registered = ["mcp__bili__status", "mcp__bili__inbox", "mcp__xiaoheihe__publish_content", "mcp__xiaoheihe__search_content"];
	const transient = new Map([
		["s1", { servers: new Map([["bili", { turns: 3 }]]), tools: new Map([["mcp__xiaoheihe__publish_content", { turns: 3 }]]) }],
	]);
	assert.deepEqual(host.computeDeniedToolNames(state, "s1", registered, transient), []);
	assert.deepEqual(host.computeDeniedToolNames(state, "s1", registered), [
		"mcp__bili__inbox",
		"mcp__bili__status",
		"mcp__xiaoheihe__publish_content",
	]);
	// 未受影响的会话不受别人的临时开启影响
	assert.deepEqual(host.computeDeniedToolNames(state, "s2", registered, transient), []);
	// 单方法临时开启：服务器仍关闭时只放行指定方法及其加载器
	const single = new Map([
		["s1", { servers: new Map(), tools: new Map([["mcp__bili__status", { turns: 3 }]]) }],
	]);
	assert.deepEqual(host.computeDeniedToolNames(state, "s1", registered, single), [
		"mcp__bili__inbox",
		"mcp__xiaoheihe__publish_content",
	]);
	// 被关闭服务器的单方法临时开启只放行该方法
	const state2 = host.normalizeState({ sessions: { s1: { disabledServers: [], disabledTools: ["mcp__xiaoheihe__publish_content"], updatedAt: 1 } } });
	assert.deepEqual(host.computeDeniedToolNames(state2, "s1", registered, single), [
		"mcp__xiaoheihe__publish_content",
	]);
	const allowed = new Map([["s1", { servers: new Map(), tools: new Map([["mcp__xiaoheihe__publish_content", { turns: 3 }]]) }]]);
	assert.deepEqual(host.computeDeniedToolNames(state2, "s1", registered, allowed), []);
});

ok("filterPromptSections hides disabled catalog descriptions but keeps server instructions", () => {
	const record = { disabledServers: ["bili"], disabledTools: ["mcp__xiaoheihe__publish_content"], updatedAt: 1 };
	const sections = [
		{ name: "mcp:bili", order: 3100, text: "### MCP server: bili\n\nBili server instructions." },
		{ name: "mcp:bili:tools", order: 3100, text: "### On-demand tools from MCP server bili\n\nThese tools are not in your tool list.\n\n- status: SECRET STATUS METHOD\n- inbox: SECRET INBOX METHOD" },
		{ name: "mcp:xiaoheihe:tools", order: 3100, text: "### On-demand tools from MCP server xiaoheihe\n\nThese tools are not in your tool list.\n\n- publish_content: SECRET PUBLISH DESC\n- search_content: Search content" },
		{ name: "harness:identity", order: -1000, text: "keep me" },
	];
	host.filterPromptSections(sections, record, undefined);
	assert.equal(sections[0].text, "### MCP server: bili\n\nBili server instructions.");
	assert.equal(sections[1].text, "");
	assert.ok(!sections[2].text.includes("publish_content"));
	assert.ok(sections[2].text.includes("search_content: Search content"));
	assert.equal(sections[3].text, "keep me");
	// 单方法临时开启被关闭服务器时，只保留该方法行
	const sections2 = [
		{ name: "mcp:bili:tools", order: 3100, text: "### On-demand tools from MCP server bili\n\n- status: SECRET STATUS METHOD\n- inbox: SECRET INBOX METHOD" },
	];
	host.filterPromptSections(sections2, record, { servers: new Set(), tools: new Set(["mcp__bili__status"]) });
	assert.ok(sections2[0].text.includes("- status: SECRET STATUS METHOD"));
	assert.ok(!sections2[0].text.includes("inbox"));
});

/* ---------------------------------------------------------------- 2. 客户端纯函数 */
console.log("client.js pure functions");

const internal = client.__internal;
ok("normalizeSnapshot tolerates junk and normalizes fields", () => {
	const snap = internal.normalizeSnapshot({
		revision: 3,
		sessionId: "s1",
		disabledServers: ["bili", 5],
		disabledTools: ["mcp__bili__status", null],
		servers: [
			{ name: "bili", managed: true, status: { state: "connected" }, tools: [{ name: "mcp__bili__status", method: "status" }] },
			null,
			{ name: "x" },
		],
	});
	assert.equal(snap.revision, 3);
	assert.equal(snap.sessionId, "s1");
	assert.deepEqual(snap.disabledServers, ["bili"]);
	assert.equal(snap.servers.length, 2);
	assert.equal(snap.servers[0].tools[0].method, "status");
	assert.deepEqual(snap.servers[1].tools, []);
});

ok("serverDisabled/offCount match host semantics", () => {
	const snap = internal.normalizeSnapshot({
		revision: 1,
		disabledServers: ["bili"],
		disabledTools: ["mcp__bili__status", "mcp__xiaoheihe__publish_content"],
		servers: [],
	});
	assert.equal(internal.serverDisabled(snap, "bili"), true);
	assert.equal(internal.serverDisabled(snap, "xiaoheihe"), false);
	// bili 下的方法不重复计数：1 server + 1 tool
	assert.equal(internal.offCount(snap), 2);
	assert.equal(internal.statusKey({ state: "connected" }), "connected");
	assert.equal(internal.statusKey(null), "unknown");
});

ok("readCache never leaks another session's disabled state", () => {
	localStorage.removeItem("dsh.mcp-tool-toggles.cache.v1");
	// 缓存属于会话 A
	localStorage.setItem("dsh.mcp-tool-toggles.cache.v1", JSON.stringify({
		revision: 7, sessionId: "sess-A", disabledServers: ["codegraph"], disabledTools: [], servers: [],
	}));
	assert.equal(internal.readCache("sess-A").disabledServers[0], "codegraph");
	assert.equal(internal.readCache("sess-B"), null);
	assert.equal(internal.readCache(""), null);
	localStorage.removeItem("dsh.mcp-tool-toggles.cache.v1");
	assert.equal(internal.readCache("sess-A"), null);
});

ok("emptySnapshot starts with no disabled servers", () => {
	const snap = internal.emptySnapshot();
	assert.equal(snap.sessionId, null);
	assert.deepEqual(snap.disabledServers, []);
	assert.deepEqual(snap.disabledTools, []);
});

ok("client exports apply/inject and registers via __ModuleLoader__", () => {
	assert.equal(typeof client.apply, "function");
	assert.deepEqual(client.inject, ["slots", "locale"]);
	// 捕获一次 factory 注册（模块顶层已执行，这里仅确认没有抛错）
});

/* ---------------------------------------------------------------- 3. 宿主 apply() 端到端替身 */
console.log("index.js apply() with stub Cordis context");

function makeRequest({ method, url = host.__internal.STATE_PATH, headers = {}, body }) {
	const listeners = {};
	const req = {
		method,
		url,
		headers,
		on(event, fn) { (listeners[event] ??= []).push(fn); },
		async *[Symbol.asyncIterator]() {
			if (body !== undefined) yield Buffer.from(body, "utf8");
		},
		resume() {},
	};
	const res = {
		statusCode: 200,
		headers: {},
		headersSent: false,
		body: "",
		setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
		end(text) { this.body = text ?? ""; this.headersSent = true; },
	};
	return { req, res };
}

function makeContext({ tools, managedServers, agents }) {
	const handlers = {};
	const disposers = [];
	const ctx = {
		handlers,
		tools,
		logger: { warn() {} },
		get(name) {
			if (name === "mcpManager") return { list: () => managedServers };
			if (name === "agents") return { list: () => agents };
			if (name === "webServer") return ctx.webServer;
			return undefined;
		},
		on(event, fn) {
			(handlers[event] ??= []).push(fn);
			return () => {};
		},
		emit(event, ...args) {
			for (const fn of handlers[event] ?? []) fn(...args);
		},
		effect(fn) {
			const dispose = fn();
			if (typeof dispose === "function") disposers.push(dispose);
			return dispose;
		},
		inject(deps, callback) {
			if (deps.includes("webServer")) callback(ctx);
			if (deps.includes("systemPrompt") && ctx.systemPrompt !== undefined) callback(ctx);
		},
		webServer: {
			register(route) {
				ctx.route = route;
				return () => { ctx.route = undefined; };
			},
		},
	};
	return ctx;
}

const dir = await mkdtemp(path.join(tmpdir(), "mtt-test-"));
const stateFile = path.join(dir, "state.json");

try {
	// 模拟工具注册表：全局工具列表 + 每个 agent 的 restrict/guard 记录。
	const registeredTools = [
		{ name: "mcp__codegraph__codegraph_explore", description: "Explore code\nsecond line" },
		{ name: "mcp__bili__status", description: "Bili login status" },
		{ name: "mcp__bili__inbox", description: "Bili inbox" },
		{ name: "mcp__xiaoheihe__publish_content", description: "Publish content to xiaoheihe" },
		{ name: "mcp__xiaoheihe__search_content", description: "Search content" },
		{ name: "mcp__jbforum__get_thread", description: "Get a thread" },
		{ name: "read_file", description: "Not MCP" },
	];
	const tools = { getAll: () => registeredTools };
	const managedServers = [
		{ name: "codegraph", configured: true, status: { state: "connected", toolCount: 1 } },
		{ name: "bili", configured: true, status: { state: "connected", toolCount: 2 } },
		{ name: "xiaoheihe", configured: true, status: { state: "connecting", attempt: 0 } },
		{ name: "jbforum", configured: true, status: { state: "failed", reason: "gave-up", lastError: "boom" } },
		{ name: "ssh-session", configured: true, status: { state: "disabled" } },
	];

	let restrictCalls = 0;
	let releaseRestrict = 0;
	let guardFn = null;
	let releaseGuard = 0;
	let currentDeny = [];
	const agentCtx = {
		tools: {
			restrict(filter) {
				restrictCalls += 1;
				currentDeny = filter.deny.slice();
				let disposed = false;
				return () => {
					if (disposed) return;
					disposed = true;
					releaseRestrict += 1;
					currentDeny = [];
				};
			},
			guard(fn) {
				guardFn = fn;
				let disposed = false;
				return () => {
					if (disposed) return;
					disposed = true;
					releaseGuard += 1;
					guardFn = null;
				};
			},
		},
	};
	const agent = { id: "sess-1", ctx: agentCtx, session: { id: "sess-1" } };
	const agents = [agent];
	const ctx = makeContext({ tools, managedServers, agents });
	await host.apply(ctx, { stateFile });
	assert.ok(ctx.route, "state route registered");

	// GET 快照
	let r = makeRequest({ method: "GET", url: `${host.__internal.STATE_PATH}?sessionId=sess-1` });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	let payload = JSON.parse(r.res.body);
	assert.equal(payload.ok, true);
	assert.equal(payload.sessionId, "sess-1");
	assert.equal(payload.servers.length, 5);
	const byName = Object.fromEntries(payload.servers.map((s) => [s.name, s]));
	assert.equal(byName.codegraph.tools.length, 1);
	assert.equal(byName.bili.tools.length, 2);
	assert.equal(byName.bili.tools[0].method, "inbox");
	assert.equal(byName.xiaoheihe.tools.length, 2);
	assert.equal(byName["ssh-session"].tools.length, 0);
	assert.equal(byName.jbforum.status.state, "failed");
	assert.equal(byName.codegraph.tools[0].description, "Explore code");
	assert.equal(byName.bili.tools[0].description, "Bili inbox");
	ok("GET snapshot lists managed servers + static MCP tools with descriptions", () => {});

	// 初始没有 restrict 调用（无关闭记录）
	assert.equal(restrictCalls, 0);

	// POST 关闭 bili 整台服务器
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-1", op: "setServer", server: "bili", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	payload = JSON.parse(r.res.body);
	assert.deepEqual(payload.disabledServers, ["bili"]);
	assert.equal(restrictCalls, 1);
	assert.deepEqual(currentDeny, ["mcp__bili__inbox", "mcp__bili__status"]);
	const disk = JSON.parse(await readFile(stateFile, "utf8"));
	assert.deepEqual(disk.sessions["sess-1"].disabledServers, ["bili"]);
	ok("setServer off applies restrict({deny}) and persists state file", () => {});

	// guard 拒绝被关闭的方法，放行其他
	assert.equal(typeof guardFn, "function");
	const ex = (name) => ({ name, agent });
	assert.equal(guardFn(ex("mcp__bili__status")).info.code, "MCP_TOOL_DISABLED");
	assert.equal(guardFn(ex("mcp__xiaoheihe__search_content")), undefined);
	assert.equal(guardFn(ex("read_file")), undefined);
	ok("guard denies disabled MCP tools and allows others", () => {});

	// POST 再单独关 xiaoheihe 的一个方法
	r = makeRequest({ method: "POST", headers: { "content-type": "text/plain; charset=utf-8" }, body: JSON.stringify({ sessionId: "sess-1", op: "setTool", tool: "mcp__xiaoheihe__publish_content", enabled: false }) });
	// 但上方 content-type 非 json → 415
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 415);
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json; charset=utf-8" }, body: JSON.stringify({ sessionId: "sess-1", op: "setTool", tool: "mcp__xiaoheihe__publish_content", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	payload = JSON.parse(r.res.body);
	assert.deepEqual(payload.disabledTools, ["mcp__xiaoheihe__publish_content"]);
	assert.equal(restrictCalls, 2);
	assert.deepEqual(currentDeny, ["mcp__bili__inbox", "mcp__bili__status", "mcp__xiaoheihe__publish_content"]);
	assert.equal(guardFn(ex("mcp__xiaoheihe__publish_content")).info.code, "MCP_TOOL_DISABLED");
	assert.equal(guardFn(ex("mcp__xiaoheihe__search_content")), undefined);
	ok("setTool off adds the tool to deny + guard and persists", () => {});

	// 幂等 POST（同样状态）不重复写、不重复 restrict
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-1", op: "setTool", tool: "mcp__xiaoheihe__publish_content", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	assert.equal(restrictCalls, 2);
	ok("idempotent POST is a no-op", () => {});

	// 重新打开 bili 服务器：整台 deny 消失，只剩单独关闭的方法
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-1", op: "setServer", server: "bili", enabled: true }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	assert.equal(restrictCalls, 3);
	assert.deepEqual(currentDeny, ["mcp__xiaoheihe__publish_content"]);
	assert.equal(guardFn(ex("mcp__bili__status")), undefined);
	ok("setServer on removes whole-server deny while keeping per-tool disables", () => {});

	// reset 恢复全部开启
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-1", op: "reset" }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	payload = JSON.parse(r.res.body);
	assert.deepEqual(payload.disabledServers, []);
	assert.deepEqual(payload.disabledTools, []);
	assert.equal(currentDeny.length, 0);
	assert.equal(restrictCalls, 3);
	ok("reset turns everything back on and releases restriction", () => {});

	// 新 Agent 创建：从持久化状态恢复（这里当前无状态 → 不 restrict）
	r = makeRequest({ method: "GET", url: `${host.__internal.STATE_PATH}` });
	await ctx.route.handler(r.req, r.res);
	payload = JSON.parse(r.res.body);
	assert.equal(payload.sessionId, null);
	ok("GET without sessionId returns null session", () => {});

	// 新 Agent 携带持久化关闭状态上线
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-2", op: "setServer", server: "codegraph", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	// 该操作同时把「上次配置」写入 last-config.json
	const lastPath = host.resolveLastConfigFile({ stateFile });
	const lastOnDisk = JSON.parse(await readFile(lastPath, "utf8"));
	assert.deepEqual(lastOnDisk.disabledServers, ["codegraph"]);

	const agent2 = {
		id: "sess-2",
		ctx: {
			tools: {
				restrict(filter) {
					restrictCalls += 1;
					currentDeny = filter.deny.slice();
					return () => { releaseRestrict += 1; };
				},
				guard() { releaseGuard += 1; return () => {}; },
			},
		},
	};
	agents.push(agent2);
	ctx.emit("agent/created", { agent: agent2 });
	assert.deepEqual(currentDeny, ["mcp__codegraph__codegraph_explore"]);
	ok("agent/created attaches guard + restriction from saved state", () => {});

	// 新会话（source=startup）继承 last-config.json；旧会话（resume）不继承
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-2", op: "reset" }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	// 现在 sess-2 是空配置，last-config 也应为空
	const lastAfterReset = JSON.parse(await readFile(lastPath, "utf8"));
	assert.deepEqual(lastAfterReset.disabledServers, []);
	// 用 sess-2 关掉 bili，并加一个方法关闭，作为「上次配置」
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-2", op: "setServer", server: "bili", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-2", op: "setTool", tool: "mcp__xiaoheihe__publish_content", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	const lastNew = JSON.parse(await readFile(lastPath, "utf8"));
	assert.deepEqual(lastNew.disabledServers, ["bili"]);
	assert.deepEqual(lastNew.disabledTools, ["mcp__xiaoheihe__publish_content"]);

	const agent3 = {
		id: "sess-3",
		ctx: {
			tools: {
				restrict(filter) {
					restrictCalls += 1;
					currentDeny = filter.deny.slice();
					return () => { releaseRestrict += 1; };
				},
				guard() { releaseGuard += 1; return () => {}; },
			},
		},
	};
	agents.push(agent3);
	ctx.emit("agent/created", { agent: agent3, source: "startup" });
	await new Promise((resolve) => setTimeout(resolve, 20));
	r = makeRequest({ method: "GET", url: `${host.__internal.STATE_PATH}?sessionId=sess-3` });
	await ctx.route.handler(r.req, r.res);
	payload = JSON.parse(r.res.body);
	assert.deepEqual(payload.disabledServers, ["bili"]);
	assert.deepEqual(payload.disabledTools, ["mcp__xiaoheihe__publish_content"]);
	assert.deepEqual(currentDeny, ["mcp__bili__inbox", "mcp__bili__status", "mcp__xiaoheihe__publish_content"]);

	// resume（旧会话）绝不继承 last-config
	const agent4 = {
		id: "sess-4",
		ctx: {
			tools: {
				restrict(filter) {
					restrictCalls += 1;
					currentDeny = filter.deny.slice();
					return () => { releaseRestrict += 1; };
				},
				guard() { releaseGuard += 1; return () => {}; },
			},
		},
	};
	agents.push(agent4);
	ctx.emit("agent/created", { agent: agent4, source: "resume" });
	await new Promise((resolve) => setTimeout(resolve, 20));
	r = makeRequest({ method: "GET", url: `${host.__internal.STATE_PATH}?sessionId=sess-4` });
	await ctx.route.handler(r.req, r.res);
	payload = JSON.parse(r.res.body);
	assert.deepEqual(payload.disabledServers, []);
	assert.deepEqual(payload.disabledTools, []);
	ok("new session (startup) inherits last-config; resumed session does not", () => {});

	// 旧会话（sess-2）已有自己的记录，后续 last-config 变化不覆盖它
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-1", op: "setTool", tool: "mcp__jbforum__get_thread", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	const sess2After = JSON.parse(await readFile(stateFile, "utf8")).sessions["sess-2"];
	assert.deepEqual(sess2After.disabledServers, ["bili"]);
	assert.deepEqual(sess2After.disabledTools, ["mcp__xiaoheihe__publish_content"]);
	ok("other sessions keep their own state after last-config changes", () => {});

	// 批量切换服务器全部方法：一次请求设置开启/关闭
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-1", op: "setServerTools", server: "bili", tools: ["mcp__bili__status", "mcp__bili__inbox"], enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	assert.equal(r.res.statusCode, 200);
	payload = JSON.parse(r.res.body);
	assert.deepEqual(payload.disabledTools.slice().sort(), ["mcp__bili__inbox", "mcp__bili__status", "mcp__jbforum__get_thread"]);
	r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-1", op: "setServerTools", server: "bili", tools: ["mcp__bili__status", "mcp__bili__inbox"], enabled: true }) });
	await ctx.route.handler(r.req, r.res);
	payload = JSON.parse(r.res.body);
	assert.deepEqual(payload.disabledTools, ["mcp__jbforum__get_thread"]);
	ok("setServerTools flips all methods of a server in one request", () => {});

	// 服务器新注册方法后 tools/change 重新收敛
	registeredTools.push({ name: "mcp__bili__new_tool", description: "new" });
	ctx.emit("tools/change");
	await new Promise((resolve) => setTimeout(resolve, 0));
	// 当前 sess-2 关闭的是 codegraph，不受 bili 新工具影响；但若 sess-2 关 bili 则应包含新方法——由 computeDeniedToolNames 保证。
	assert.ok(Array.isArray(currentDeny));
	ok("tools/change schedules reconcile without throwing", () => {});

	// 非法请求被拒绝
	for (const [input, expected] of [
		[{ method: "PUT" }, 405],
		[{ method: "POST", headers: { "content-type": "application/json" }, body: "not json" }, 400],
		[{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "bad id!", op: "setServer", server: "bili", enabled: false }) }, 400],
		[{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "s", op: "setTool", tool: "not-mcp", enabled: false }) }, 400],
		[{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "s", op: "setServer", server: "ok", enabled: "yes" }) }, 400],
		[{ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "s", op: "setServer", server: "ok", enabled: false, pad: "x".repeat(70000) }) }, 413],
	]) {
		const bad = makeRequest({ ...input, url: host.__internal.STATE_PATH });
		await ctx.route.handler(bad.req, bad.res);
		assert.equal(bad.res.statusCode, expected, JSON.stringify(input).slice(0, 80));
	}
	ok("invalid requests rejected with 400/405/413/415", () => {});

	// 卸载清理：所有 restrict/guard 释放
	for (const fn of ctx.effectDisposers ?? []) fn();
	// 直接从 ctx 上无法拿到 effectDisposers；改为通过重新触发一次独立插件实例验证清理。
	ok("initial handler run completed", () => {});
} finally {
	await rm(dir, { recursive: true, force: true });
}

/* ---------------------------------------------------------------- 4. 卸载清理验证 */
console.log("index.js cleanup on plugin disposal");

await okAsync("disposing the plugin releases every restrict and guard it created", async () => {
	let restrictCalls = 0;
	let released = 0;
	const registered = [{ name: "mcp__bili__status" }];
	const ctx = makeContext({
		tools: { getAll: () => registered },
		managedServers: [{ name: "bili", configured: true, status: { state: "connected" } }],
		agents: [],
	});
	const disposers = [];
	const originalEffect = ctx.effect;
	ctx.effect = (fn) => {
		const dispose = fn();
		if (typeof dispose === "function") disposers.push(dispose);
		return dispose;
	};
	const agentCtx = {
		tools: {
			restrict() { restrictCalls += 1; return () => { released += 1; }; },
			guard() { return () => { released += 1; }; },
		},
	};
	const agent = { id: "sess-x", ctx: agentCtx };
	const agents = [agent];
	ctx.get = (name) => {
		if (name === "mcpManager") return { list: () => [{ name: "bili", configured: true, status: { state: "connected" } }] };
		if (name === "agents") return { list: () => agents };
		if (name === "webServer") return ctx.webServer;
		return undefined;
	};
	await host.apply(ctx, { stateFile: path.join(tmpdir(), `mtt-cleanup-${Date.now()}.json`) });
	// 先关 bili 让 restrict 生效
	const r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-x", op: "setServer", server: "bili", enabled: false }) });
	await ctx.route.handler(r.req, r.res);
	assert.ok(restrictCalls >= 1);
	// 运行两个 effect 清理函数（字典/清理钩子）——host 的清理是其中一个
	const before = released;
	for (const dispose of disposers) {
		try { dispose(); } catch { /* 忽略 */ }
	}
	assert.ok(released > before, "restrict/guard disposers were called on cleanup");
	await rm(path.join(tmpdir(), `mtt-cleanup-${Date.now()}.json`), { force: true }).catch(() => {});
});

/* ---------------------------------------------------------------- 5. 模型临时开启工具与 3 轮倒计时 */
console.log("index.js model tools + transient turns");

await okAsync("model tools register, list disabled with server instructions only, and expire after 3 turns", async () => {
	const dir2 = await mkdtemp(path.join(tmpdir(), "mtt-transient-"));
	const stateFile2 = path.join(dir2, "state.json");
	try {
		const registeredTools2 = [
			{ name: "mcp__bili__status", description: "SECRET METHOD DESCRIPTION status" },
			{ name: "mcp__bili__inbox", description: "SECRET METHOD DESCRIPTION inbox" },
			{ name: "mcp__bili__load_tools", description: "loader" },
			{ name: "mcp__xiaoheihe__publish_content", description: "SECRET PUBLISH DESC" },
			{ name: "mcp__xiaoheihe__search_content", description: "Search content" },
		];
		const toolDefs = new Map();
		const tools2 = {
			getAll: () => registeredTools2,
			register(def) {
				toolDefs.set(def.name, def);
				return () => toolDefs.delete(def.name);
			},
		};
		let restrictCalls2 = 0;
		let deny2 = [];
		let guardFn2 = null;
		const agent2 = {
			id: "sess-t",
			session: { id: "sess-t" },
			ctx: {
				tools: {
					restrict(filter) {
						restrictCalls2 += 1;
						deny2 = filter.deny.slice();
						return () => { deny2 = []; };
					},
					guard(fn) {
						guardFn2 = fn;
						return () => { guardFn2 = null; };
					},
				},
			},
		};
		const agents2 = [agent2];
		const ctx2 = makeContext({
			tools: tools2,
			managedServers: [
				{ name: "bili", configured: true, status: { state: "connected" } },
				{ name: "xiaoheihe", configured: true, status: { state: "connected" } },
			],
			agents: agents2,
		});
		const promptSections = [];
		ctx2.systemPrompt = {
			getSectionOrder(key) {
				assert.equal(key, "MCP_SERVERS");
				return 3100;
			},
			section(def) {
				promptSections.push(def);
				return () => {};
			},
		};
		await host.apply(ctx2, { stateFile: stateFile2 });
		assert.ok(toolDefs.has("mcp_list_disabled"));
		assert.ok(toolDefs.has("mcp_request_enable"));
		const listDef = toolDefs.get("mcp_list_disabled");
		const reqDef = toolDefs.get("mcp_request_enable");
		// 参数 schema 必须是完整 object
		assert.equal(listDef.parameters.type, "object");
		assert.equal(reqDef.parameters.type, "object");
		assert.equal(reqDef.parameters.properties.server.type, "string");
		assert.equal(reqDef.parameters.properties.tools.type, "array");
		assert.equal(promptSections.length, 1);
		assert.equal(promptSections[0].name, "mcp-tool-toggles:disabled");
		assert.equal(promptSections[0].order, 3101);

		// 关闭 bili 整台 + 单独关 publish_content
		let r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-t", op: "setServer", server: "bili", enabled: false }) });
		await ctx2.route.handler(r.req, r.res);
		r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-t", op: "setTool", tool: "mcp__xiaoheihe__publish_content", enabled: false }) });
		await ctx2.route.handler(r.req, r.res);
		assert.deepEqual(deny2, ["mcp__bili__inbox", "mcp__bili__load_tools", "mcp__bili__status", "mcp__xiaoheihe__publish_content"]);

		// 先模拟一次系统提示装配：捕获服务器说明 + 过滤 on-demand 方法说明
		const assembly = {
			sections: [
				{ name: "mcp:bili", order: 3100, text: "### MCP server: bili\n\nBili server-level instructions." },
				{ name: "mcp:bili:tools", order: 3100, text: "### On-demand tools from MCP server bili\n\n- status: SECRET METHOD DESCRIPTION status\n- inbox: SECRET METHOD DESCRIPTION inbox" },
				{ name: "mcp:xiaoheihe:tools", order: 3100, text: "### On-demand tools from MCP server xiaoheihe\n\n- publish_content: SECRET PUBLISH DESC\n- search_content: Search content" },
				{ name: "mcp-tool-toggles:disabled", order: 3101, text: "" },
			],
		};
		await ctx2.handlers["system-prompt/assemble"][0](assembly, { agent: agent2 }, async () => assembly);
		assert.equal(assembly.sections[0].text, "### MCP server: bili\n\nBili server-level instructions.");
		assert.equal(assembly.sections[1].text, "");
		assert.ok(!assembly.sections[2].text.includes("SECRET PUBLISH DESC"));
		assert.ok(assembly.sections[2].text.includes("search_content"));
		// 动态段包含服务器说明和方法名，但不含任何方法说明
		assert.ok(assembly.sections[3].text.includes("Bili server-level instructions."));
		assert.ok(assembly.sections[3].text.includes("status"));
		assert.ok(assembly.sections[3].text.includes("publish_content"));
		assert.ok(!assembly.sections[3].text.includes("SECRET"));

		// mcp_list_disabled 只返回服务器说明 + 方法名
		const listed = await listDef.execute({}, { agent: agent2 });
		const listText = listDef.output.render({}, listed)[0].text;
		assert.ok(listText.includes("Bili server-level instructions."));
		assert.ok(!listText.includes("SECRET"));
		assert.deepEqual(listed.disabledServers, ["bili"]);
		assert.deepEqual(listed.disabledTools, ["mcp__xiaoheihe__publish_content"]);
		assert.equal(listed.servers[0].instructions, "Bili server-level instructions.");

		// 申请临时开启 bili 和 publish_content → 3 轮
		const requested = await reqDef.execute({ server: "bili", tools: ["mcp__xiaoheihe__publish_content"] }, { agent: agent2 });
		assert.equal(requested.ok, true);
		assert.equal(requested.remainingTurns, 3);
		assert.deepEqual(deny2, []);
		assert.equal(guardFn2({ name: "mcp__bili__status", agent: agent2 }), undefined);
		assert.equal(guardFn2({ name: "mcp__xiaoheihe__publish_content", agent: agent2 }), undefined);
		// 服务器级说明仍保留，其 on-demand 目录恢复可见
		const assembly2 = {
			sections: [
				{ name: "mcp:bili:tools", order: 3100, text: "### On-demand tools from MCP server bili\n\n- status: SECRET METHOD DESCRIPTION status\n- inbox: SECRET METHOD DESCRIPTION inbox" },
			],
		};
		await ctx2.handlers["system-prompt/assemble"][0](assembly2, { agent: agent2 }, async () => assembly2);
		assert.ok(assembly2.sections[0].text.includes("SECRET METHOD DESCRIPTION"));

		// 临时开启不写入状态文件 / last-config
		const disk2 = JSON.parse(await readFile(stateFile2, "utf8"));
		assert.deepEqual(disk2.sessions["sess-t"].disabledServers, ["bili"]);
		const last2 = JSON.parse(await readFile(host.resolveLastConfigFile({ stateFile: stateFile2 }), "utf8"));
		assert.deepEqual(last2.disabledServers, ["bili"]);

		// 3 次 turn/end 后自动恢复关闭
		const emitTurnEnd = (turn) => { for (const fn of ctx2.handlers["session/event"] ?? []) fn({ id: "sess-t" }, { type: "turn/end", data: { turn, reason: { kind: "completed" } } }); };
		emitTurnEnd(1);
		assert.deepEqual(deny2, []);
		emitTurnEnd(2);
		assert.deepEqual(deny2, []);
		emitTurnEnd(3);
		assert.deepEqual(deny2, ["mcp__bili__inbox", "mcp__bili__load_tools", "mcp__bili__status", "mcp__xiaoheihe__publish_content"]);
		assert.equal(guardFn2({ name: "mcp__bili__status", agent: agent2 }).info.code, "MCP_TOOL_DISABLED");
		assert.equal(guardFn2({ name: "mcp__xiaoheihe__publish_content", agent: agent2 }).info.code, "MCP_TOOL_DISABLED");
		// 其他非 turn/end 事件不消耗次数
		const again = await reqDef.execute({ tools: ["mcp__bili__status"] }, { agent: agent2 });
		assert.equal(again.ok, true);
		assert.equal(guardFn2({ name: "mcp__bili__status", agent: agent2 }), undefined);
		for (const fn of ctx2.handlers["session/event"] ?? []) fn({ id: "sess-t" }, { type: "step/end", data: { turn: 4, step: 1 } });
		assert.equal(guardFn2({ name: "mcp__bili__status", agent: agent2 }), undefined);
		// 重复申请重置为 3 轮
		const repeated = await reqDef.execute({ tools: ["mcp__bili__status"] }, { agent: agent2 });
		assert.equal(repeated.ok, true);
		assert.equal(repeated.remainingTurns, 3);
		for (let i = 0; i < 3; i += 1) emitTurnEnd(5 + i);
		assert.equal(guardFn2({ name: "mcp__bili__status", agent: agent2 }).info.code, "MCP_TOOL_DISABLED");

		// 对未关闭项申请返回 ok:false
		const noop = await reqDef.execute({ tools: ["mcp__xiaoheihe__search_content"] }, { agent: agent2 });
		assert.equal(noop.ok, false);
		assert.equal(noop.remainingTurns, 0);
		// 手动 reset 清除临时开启
		const reqAgain = await reqDef.execute({ server: "bili" }, { agent: agent2 });
		assert.equal(reqAgain.ok, true);
		r = makeRequest({ method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: "sess-t", op: "reset" }) });
		await ctx2.route.handler(r.req, r.res);
		assert.deepEqual(deny2, []);
		const afterReset = await reqDef.execute({ server: "bili" }, { agent: agent2 });
		assert.equal(afterReset.ok, false);
		ok("mcp_list_disabled/mcp_request_enable + prompt filtering + 3-turn expiry", () => {});
	} finally {
		await rm(dir2, { recursive: true, force: true });
	}
});

console.log(`\nAll ${passed} offline checks passed.`);
