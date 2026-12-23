// 用 Playwright 打开本地 harness（完全自包含：主题 CSS 与 React 已随仓库放在 test/ui/vendor/），验证：
// 1) 胶囊文案「MCP」与徽标；
// 2) 400px 宽菜单卡片：位置贴住胶囊、圆角 16、标题「MCP x/y」、列表行（下钻箭头在行首、状态点、状态标签、计数、右侧胶囊开关）；
// 3) 服务器开关、底部「恢复全部开启 / 全部关闭」；
// 4) 行内下钻到方法页：同一张卡片、返回箭头、服务器名与计数、搜索框、「全部方法」总开关、逐方法开关、底部动作只作用于筛选结果；
// 5) 服务器关闭时的提示条与「开启服务器」；Esc 先返回列表再关闭卡片；点外部关闭；
// 6) 高度：卡片不超过视口；列表/方法内容区 max-height: min(52vh, 440px) 且内部滚动；>13 台服务器时出现列表搜索框；
// 7) 浅色/深色主题截图与 token；静默刷新；跨会话缓存不串状态；无控制台错误。
//
// 运行：
//   npm run test:ui          （或 node test/ui/run.cjs）
// 依赖：Playwright（含 Chromium）。脚本会依次尝试本地 require("playwright")、
//       环境变量 PLAYWRIGHT_MODULE、全局 npm 目录里的 @playwright/cli 内置版本。
//       截图输出到 test/ui/shots/（已在 .gitignore 中忽略）。
const path = require("node:path");
const fs = require("node:fs");

function loadPlaywright() {
	const candidates = [];
	if (process.env.PLAYWRIGHT_MODULE) candidates.push(process.env.PLAYWRIGHT_MODULE);
	candidates.push("playwright");
	try {
		const globalRoot = require("node:child_process").execSync("npm root -g", { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
		if (globalRoot) {
			candidates.push(path.join(globalRoot, "@playwright", "cli", "node_modules", "playwright"));
			candidates.push(path.join(globalRoot, "playwright"));
		}
	} catch { /* npm 不在 PATH 时忽略 */ }
	for (const candidate of candidates) {
		try { return require(candidate); } catch { /* 试下一个 */ }
	}
	throw new Error("未找到 Playwright。请先执行 `npm i -D playwright && npx playwright install chromium`，或设置 PLAYWRIGHT_MODULE 指向 playwright 包目录。");
}
const { chromium } = loadPlaywright();

const HERE = __dirname;
const SHOT_DIR = path.join(HERE, "shots");
const HARNESS = "file:///" + path.join(HERE, "harness.html").replace(/\\/g, "/");

/**
 * 启动 Chromium：
 * 1) 显式设置 CHROMIUM_PATH 时用它；
 * 2) 否则先用 Playwright 默认解析到的浏览器；
 * 3) 若默认解析到的版本未安装（本机只装了别的 revision），在 Playwright 浏览器缓存目录里
 *    找已安装的完整 Chromium（chromium-<rev>/chrome-<platform>/chrome.exe 或 headless shell）兜底。
 * 这样换机器只需 `npm i -D playwright && npx playwright install chromium` 即可直接运行。
 */
async function launchBrowser() {
	const explicit = process.env.CHROMIUM_PATH;
	if (explicit) return chromium.launch({ headless: true, executablePath: explicit });
	try {
		return await chromium.launch({ headless: true });
	} catch (defaultError) {
		const fs = require("node:fs");
		const os = require("node:os");
		const roots = [
			process.env.PLAYWRIGHT_BROWSERS_PATH,
			path.join(os.homedir(), "AppData", "Local", "ms-playwright"),
			path.join(os.homedir(), "Library", "Caches", "ms-playwright"),
			path.join(os.homedir(), ".cache", "ms-playwright"),
		].filter(Boolean);
		const candidates = [];
		for (const root of roots) {
			let entries = [];
			try { entries = fs.readdirSync(root, { withFileTypes: true }); } catch { continue; }
			for (const entry of entries) {
				if (!entry.isDirectory() || !/^chromium-\d+$/.test(entry.name)) continue;
				const base = path.join(root, entry.name);
				for (const sub of fs.readdirSync(base, { withFileTypes: true })) {
					if (!sub.isDirectory()) continue;
					for (const name of ["chrome.exe", "chrome", "headless_shell.exe", "headless_shell"]) {
						const exe = path.join(base, sub.name, name);
						if (fs.existsSync(exe)) { candidates.push({ root, exe, revision: Number(entry.name.split("-")[1]) }); break; }
					}
				}
			}
		}
		for (const { root, exe } of candidates.sort((a, b) => b.revision - a.revision)) {
			try {
				process.env.PLAYWRIGHT_BROWSERS_PATH = root;
				return await chromium.launch({ headless: true, executablePath: exe });
			} catch { /* 试下一个已安装的 revision */ }
		}
		throw defaultError;
	}
}

(async () => {
	const browser = await launchBrowser();
	const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
	const errors = [];
	page.on("console", (msg) => { if (msg.type() === "error") errors.push(msg.text()); });
	page.on("pageerror", (err) => errors.push(String(err)));

	await page.goto(HARNESS);
	await page.waitForSelector(".mtt-pill");
	fs.mkdirSync(SHOT_DIR, { recursive: true });
	// 清掉旧版截图，避免残留与新布局混淆
	for (const old of fs.readdirSync(SHOT_DIR)) { if (old.endsWith(".png")) fs.unlinkSync(path.join(SHOT_DIR, old)); }

	const results = [];
	const check = (name, cond, extra) => {
		results.push({ name, ok: !!cond, extra: extra || "" });
		console.log((cond ? "PASS" : "FAIL") + " — " + name + (extra ? " | " + extra : ""));
	};
	const shot = (name) => page.screenshot({ path: path.join(SHOT_DIR, name) });
	const panel = () => page.locator(".mtt-panel");
	const rowsOf = () => page.locator('.mtt-row[data-server]');

	// ------------------------------------------------------------------ 1) 胶囊
	await page.waitForTimeout(120);
	const pill = page.locator(".mtt-pill");
	const pillText = (await pill.innerText()).replace(/\s+/g, " ").trim();
	check("pill label is 'MCP' (no '工具')", pillText.startsWith("MCP") && !pillText.includes("MCP 工具"), JSON.stringify(pillText));
	check("pill shows no badge when all on", (await page.locator(".mtt-badge").count()) === 0);
	check("pill has a chevron indicator", (await pill.locator(".mtt-pill-chevron svg").count()) === 1);
	check("pill is a 28px capsule", Math.round((await pill.boundingBox()).height) === 28, JSON.stringify(await pill.boundingBox()));
	await shot("01-light-pill.png");

	// ------------------------------------------------------------------ 2) 打开卡片（服务器列表页）
	await pill.click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(120);
	check("one menu card opens (no separate dialog)", (await page.locator(".mtt-panel").count()) === 1 && (await page.locator(".mtt-dialog, .mtt-modal-mask").count()) === 0);
	check("opens on the servers pane", (await panel().getAttribute("data-pane")) === "servers");
	check("panel lists all 6 servers", (await rowsOf().count()) === 6, `rows=${await rowsOf().count()}`);
	const panelBox = await panel().boundingBox();
	const pillBox = await pill.boundingBox();
	check("panel width is 400px (reference card width)", panelBox && Math.round(panelBox.width) === 400, JSON.stringify(panelBox));
	const radius = await panel().evaluate((el) => getComputedStyle(el).borderRadius);
	check("panel radius is 16px", radius === "16px", radius);
	const gapToPill = pillBox.y - (panelBox.y + panelBox.height);
	check("panel opens above the pill (composer sits at the bottom) with a small gap", gapToPill >= 0 && gapToPill <= 10, `gap=${gapToPill}`);
	check("panel is horizontally aligned with the pill (clamped)", Math.abs(panelBox.x - pillBox.x) <= 1, `panelX=${panelBox.x} pillX=${pillBox.x}`);
	check("panel uses the prominent elevation", (await panel().evaluate((el) => getComputedStyle(el).boxShadow)) !== "none");
	check("panel has the menu backdrop blur", (await panel().evaluate((el) => getComputedStyle(el).backdropFilter)).includes("blur"));
	const headerText = (await panel().locator(".mtt-head").innerText()).replace(/\s+/g, " ");
	check("header reads 'MCP 6/6'", headerText.includes("MCP") && headerText.includes("6/6"), JSON.stringify(headerText));
	check("header shows a title divider", (await panel().locator(".mtt-divider").count()) === 1);
	await shot("02-light-panel.png");

	// ------------------------------------------------------------------ 3) 列表行与控件规格
	const jbRow = page.locator('.mtt-row[data-server="jbforum"]');
	const firstRow = rowsOf().first();
	const rowBox = await firstRow.boundingBox();
	check("server row height is comfortable (>=36px, <=44px)", rowBox && rowBox.height >= 36 && rowBox.height <= 44, JSON.stringify(rowBox));
	const expanderBox = await jbRow.locator(".mtt-expander").boundingBox();
	const nameBox = await jbRow.locator(".mtt-name").boundingBox();
	const swBox = await jbRow.locator(".mtt-switch").boundingBox();
	check("drill-down chevron sits at the row start, left of the name", expanderBox.x < nameBox.x && expanderBox.x - rowBox.x <= 12, `exp=${expanderBox.x} name=${nameBox.x} row=${rowBox.x}`);
	check("server switch is a right-aligned 36x20 capsule", Math.round(swBox.width) === 36 && Math.round(swBox.height) === 20, JSON.stringify(swBox));
	check("server switch sits at the row's right edge", Math.abs((swBox.x + swBox.width) - (rowBox.x + rowBox.width)) <= 14, `gap=${rowBox.x + rowBox.width - (swBox.x + swBox.width)}`);
	const trackRadius = await jbRow.locator(".mtt-switch").evaluate((el) => getComputedStyle(el).borderRadius);
	const thumbBox = await jbRow.locator(".mtt-switch-thumb").boundingBox();
	const thumbRadius = await jbRow.locator(".mtt-switch-thumb").evaluate((el) => getComputedStyle(el).borderRadius);
	check("switch track is a capsule and thumb is a 16px circle", trackRadius === "999px" && Math.round(thumbBox.width) === 16 && thumbRadius === "50%", `${trackRadius}/${Math.round(thumbBox.width)}/${thumbRadius}`);
	const jbRowText = (await jbRow.innerText()).replace(/\s+/g, " ");
	check("server row shows name, status tag and kept/total count", jbRowText.includes("jbforum") && jbRowText.includes("已连接") && jbRowText.includes("(2/2)"), JSON.stringify(jbRowText));
	check("server row shows a state dot", (await jbRow.locator(".mtt-dot").count()) === 1);
	check("managed server row shows a tag pill", (await jbRow.locator(".mtt-tag").count()) === 1);
	check("unmanaged server row (wincu) has no status tag", (await page.locator('.mtt-row[data-server="wincu"] .mtt-tag').count()) === 0);
	check("row switch tracks checked state via aria-checked", (await jbRow.locator(".mtt-switch").getAttribute("aria-checked")) === "true");
	check("footer has text actions '恢复全部开启' and '全部关闭'", (await panel().locator(".mtt-foot .mtt-text-btn").allInnerTexts()).join("|").includes("恢复全部开启") && (await panel().locator(".mtt-foot .mtt-text-btn").allInnerTexts()).join("|").includes("全部关闭"));
	check("short server list (<13 rows) has no filter box", (await panel().locator(".mtt-search").count()) === 0);

	// ------------------------------------------------------------------ 4) 服务器开关与底部批量动作
	await jbRow.locator(".mtt-switch").click();
	await page.waitForTimeout(150);
	check("server switch off marks the row off", (await jbRow.getAttribute("data-state")) === "off");
	check("off server name is dimmed", (await jbRow.locator(".mtt-name").evaluate((el) => getComputedStyle(el).color)) !== (await page.locator('.mtt-row[data-server="codegraph"] .mtt-name').evaluate((el) => getComputedStyle(el).color)));
	check("header count follows the off server (5/6)", (await panel().locator(".mtt-head-count").innerText()) === "5/6", await panel().locator(".mtt-head-count").innerText());
	check("pill badge shows 1 while panel is open", (await page.locator(".mtt-badge").innerText()) === "1");
	await shot("03-light-panel-off.png");

	const footBtn = (label) => panel().locator(".mtt-foot .mtt-text-btn", { hasText: label });
	await footBtn("全部关闭").click();
	await page.waitForTimeout(600);
	check("footer '全部关闭' turns every server off", (await page.locator('.mtt-row[data-state="off"]').count()) === 6, `off=${await page.locator('.mtt-row[data-state="off"]').count()}`);
	check("header count reads 0/6 after all off", (await panel().locator(".mtt-head-count").innerText()) === "0/6");
	check("pill badge shows 6 after all off", (await page.locator(".mtt-badge").innerText()) === "6");
	check("'全部关闭' is disabled when everything is off", await footBtn("全部关闭").isDisabled());
	await footBtn("恢复全部开启").click();
	await page.waitForTimeout(200);
	check("footer '恢复全部开启' turns every server back on", (await page.locator('.mtt-row[data-state="off"]').count()) === 0);
	check("badge disappears after restoring all", (await page.locator(".mtt-badge").count()) === 0);
	check("header count back to 6/6", (await panel().locator(".mtt-head-count").innerText()) === "6/6");

	// ------------------------------------------------------------------ 5) 行内下钻到方法页
	const panelBefore = await panel().boundingBox();
	await jbRow.locator(".mtt-expander").click();
	await page.waitForSelector('.mtt-panel[data-pane="methods"]');
	await page.waitForTimeout(120);
	check("drilling in stays inside the same single card", (await page.locator(".mtt-panel").count()) === 1 && (await panel().getAttribute("data-pane")) === "methods");
	const panelMethods = await panel().boundingBox();
	check("methods pane keeps the 400px card width and left edge", Math.round(panelMethods.width) === 400 && Math.abs(panelMethods.x - panelBefore.x) <= 1, `w=${panelMethods.width} x=${panelMethods.x}`);
	const mHead = (await panel().locator(".mtt-head").innerText()).replace(/\s+/g, " ");
	check("methods header shows back arrow, server name, (2/2) and status tag", (await panel().locator(".mtt-back").count()) === 1 && mHead.includes("jbforum") && mHead.includes("(2/2)") && mHead.includes("已连接"), JSON.stringify(mHead));
	const allRow = page.locator('.mtt-panel [data-all-methods="true"]');
	const toolRows = page.locator('.mtt-panel .mtt-tool-row:not([data-all-methods])');
	check("methods pane lists the server's 2 methods", (await toolRows.count()) === 2, `tools=${await toolRows.count()}`);
	check("methods pane has an all-methods master switch row", (await allRow.count()) === 1);
	const allRowText = (await allRow.innerText()).replace(/\s+/g, " ");
	check("master row reads '全部方法 2 个方法'", allRowText.includes("全部方法") && allRowText.includes("2 个方法"), JSON.stringify(allRowText));
	const firstToolText = (await toolRows.first().innerText()).replace(/\s+/g, " ");
	check("method rows show method name and description", firstToolText.includes("list_boards") && firstToolText.includes("List visible forum boards"), JSON.stringify(firstToolText));
	const methodRowBox = await toolRows.first().boundingBox();
	check("method row is a comfortable two-line row (>=44px)", methodRowBox && methodRowBox.height >= 44, JSON.stringify(methodRowBox));
	const methodSwBox = await toolRows.first().locator(".mtt-switch").boundingBox();
	check("method switch is the same 36x20 capsule", Math.round(methodSwBox.width) === 36 && Math.round(methodSwBox.height) === 20);
	check("methods pane has a search box", (await panel().locator(".mtt-search-input").count()) === 1);
	check("method page footer has '全部开启' and '全部关闭'", (await panel().locator(".mtt-foot .mtt-text-btn").allInnerTexts()).join("|").includes("全部开启") && (await panel().locator(".mtt-foot .mtt-text-btn").allInnerTexts()).join("|").includes("全部关闭"));
	check("master switch is checked while every method is on", (await allRow.locator(".mtt-switch").getAttribute("aria-checked")) === "true");
	await shot("04-light-methods.png");

	// ------------------------------------------------------------------ 6) 逐方法与全部方法开关
	const firstTool = toolRows.first();
	await firstTool.locator(".mtt-switch").click();
	await page.waitForTimeout(150);
	check("turning one method off marks the row and dims it", (await firstTool.getAttribute("data-off")) === "true" && (await firstTool.locator(".mtt-tool-name").evaluate((el) => getComputedStyle(el).color)) !== (await toolRows.nth(1).locator(".mtt-tool-name").evaluate((el) => getComputedStyle(el).color)));
	check("header count drops to (1/2) after one method off", (await panel().locator(".mtt-head-count").innerText()) === "(1/2)", await panel().locator(".mtt-head-count").innerText());
	check("master switch reflects the partial state as off", (await allRow.locator(".mtt-switch").getAttribute("aria-checked")) === "false" && (await allRow.getAttribute("data-off")) === "true");
	check("master row stays visible above the method list", (await allRow.isVisible()));
	check("pill badge shows 1 for one disabled method", (await page.locator(".mtt-badge").innerText()) === "1");
	await shot("05-light-method-off.png");
	// master on -> everything on
	await allRow.locator(".mtt-switch").click();
	await page.waitForTimeout(200);
	check("master switch on re-enables every method", (await page.locator('.mtt-panel .mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 0 && (await allRow.locator(".mtt-switch").getAttribute("aria-checked")) === "true");
	// master off -> everything off
	await allRow.locator(".mtt-switch").click();
	await page.waitForTimeout(200);
	check("master switch off disables every method", (await page.locator('.mtt-panel .mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 2 && (await panel().locator(".mtt-head-count").innerText()) === "(0/2)");
	check("master switch reads unchecked after all methods off", (await allRow.locator(".mtt-switch").getAttribute("aria-checked")) === "false");
	await shot("06-light-all-methods-off.png");
	// footer All on -> everything on again
	await panel().locator(".mtt-foot .mtt-text-btn", { hasText: "全部开启" }).click();
	await page.waitForTimeout(200);
	check("footer '全部开启' on the method page re-enables every method", (await page.locator('.mtt-panel .mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 0);
	check("badge clears after methods restored", (await page.locator(".mtt-badge").count()) === 0);

	// ------------------------------------------------------------------ 7) 方法搜索 + 底部动作只作用于筛选结果
	const searchInput = panel().locator(".mtt-search-input");
	await searchInput.fill("get_thread");
	await page.waitForTimeout(120);
	check("method search narrows the list to matching methods", (await toolRows.count()) === 1 && (await toolRows.first().getAttribute("data-tool")) === "mcp__jbforum__get_thread", `count=${await toolRows.count()}`);
	check("method search keeps the master switch row", (await allRow.count()) === 1 && (await allRow.isVisible()));
	await searchInput.fill("no-such-method");
	await page.waitForTimeout(120);
	check("method search shows a no-match note", (await panel().locator(".mtt-panel-body .mtt-empty").innerText()).includes("没有匹配的方法"), await panel().locator(".mtt-panel-body .mtt-empty").innerText());
	check("method footer actions are disabled when nothing matches", await panel().locator(".mtt-foot .mtt-text-btn", { hasText: "全部关闭" }).isDisabled());
	await searchInput.fill("list_boards");
	await page.waitForTimeout(120);
	check("method search matches again (list_boards)", (await toolRows.count()) === 1 && (await toolRows.first().getAttribute("data-tool")) === "mcp__jbforum__list_boards");
	await panel().locator(".mtt-foot .mtt-text-btn", { hasText: "全部关闭" }).click();
	await page.waitForTimeout(200);
	await searchInput.fill("");
	await page.waitForTimeout(150);
	check("footer '全部关闭' on a filtered view only disables the visible match", (await page.locator('.mtt-panel .mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 1 && (await page.locator('.mtt-panel .mtt-tool-row[data-tool="mcp__jbforum__list_boards"]').getAttribute("data-off")) === "true", `off=${await page.locator('.mtt-panel .mtt-tool-row[data-off="true"]:not([data-all-methods])').count()}`);
	await panel().locator(".mtt-foot .mtt-text-btn", { hasText: "全部开启" }).click();
	await page.waitForTimeout(200);
	check("footer '全部开启' restores all methods", (await page.locator('.mtt-panel .mtt-tool-row[data-off="true"]:not([data-all-methods])').count()) === 0);

	// ------------------------------------------------------------------ 8) 服务器关闭时的提示条与方法页
	await panel().locator(".mtt-back").click();
	await page.waitForSelector('.mtt-panel[data-pane="servers"]');
	await page.waitForTimeout(100);
	check("back arrow returns to the servers pane in the same card", (await rowsOf().count()) === 6 && (await page.locator(".mtt-panel").count()) === 1);
	await jbRow.locator(".mtt-switch").click();
	await page.waitForTimeout(150);
	await jbRow.locator(".mtt-expander").click();
	await page.waitForSelector('.mtt-panel[data-pane="methods"]');
	await page.waitForTimeout(120);
	check("off server's methods pane shows the banner", (await panel().locator(".mtt-banner").count()) === 1 && (await panel().locator(".mtt-banner").innerText()).includes("服务器已关闭"));
	check("method switches are disabled while the server is off", await toolRows.first().locator(".mtt-switch").isDisabled() && (await allRow.locator(".mtt-switch").isDisabled()));
	check("master switch reads off and blocked while the server is off", (await allRow.getAttribute("data-off")) === "true" && (await allRow.getAttribute("data-blocked")) === "true");
	check("method footer actions are disabled while the server is off", await panel().locator(".mtt-foot .mtt-text-btn", { hasText: "全部开启" }).isDisabled());
	await shot("07-light-methods-server-off.png");
	await panel().locator(".mtt-banner .mtt-text-btn").click();
	await page.waitForTimeout(200);
	check("banner's '开启服务器' re-enables the server", (await panel().locator(".mtt-banner").count()) === 0);
	check("method switches become enabled after turning the server on", !(await toolRows.first().locator(".mtt-switch").isDisabled()));
	check("methods are all on after turning the server on from the banner", (await allRow.locator(".mtt-switch").getAttribute("aria-checked")) === "true");

	// ------------------------------------------------------------------ 9) Esc 逐级返回、焦点归还、点外部关闭
	await page.keyboard.press("Escape");
	await page.waitForTimeout(120);
	check("Esc on the methods pane returns to the servers pane", (await panel().getAttribute("data-pane")) === "servers" && (await page.locator(".mtt-panel").count()) === 1);
	await page.keyboard.press("Escape");
	await page.waitForTimeout(120);
	check("Esc on the servers pane closes the card", (await page.locator(".mtt-panel").count()) === 0);
	check("Esc returns focus to the pill", await page.evaluate(() => document.activeElement && document.activeElement.classList.contains("mtt-pill")));
	await pill.click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(100);
	await jbRow.locator(".mtt-expander").click();
	await page.waitForSelector('.mtt-panel[data-pane="methods"]');
	await page.mouse.click(40, 40);
	await page.waitForTimeout(100);
	check("outside click closes the card from the methods pane", (await page.locator(".mtt-panel").count()) === 0);

	// ------------------------------------------------------------------ 10) 很多方法：方法列表内部滚动、卡片高度受限
	await pill.click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(100);
	await page.evaluate(() => {
		const s = window.__harness.servers.find((x) => x.name === "bili");
		for (let i = 0; i < 40; i++) {
			s.tools.push({ name: `mcp__bili__extra_${i}`, method: `extra_${i}`, description: `Extra Bilibili method ${i} for scroll testing` });
		}
	});
	await panel().locator(".mtt-head-actions .mtt-icon-btn").click();
	await page.waitForTimeout(250);
	await page.locator('.mtt-row[data-server="bili"] .mtt-expander').click();
	await page.waitForSelector('.mtt-panel[data-pane="methods"]');
	await page.waitForTimeout(150);
	const scrollInfo = await panel().evaluate((el) => {
		const body = el.querySelector(".mtt-panel-body");
		const cs = getComputedStyle(body);
		const r = el.getBoundingClientRect();
		return { overflowY: cs.overflowY, maxHeight: cs.maxHeight, scrollable: body.scrollHeight > body.clientHeight, clientH: body.clientHeight, scrollH: body.scrollHeight, panelH: Math.round(r.height), panelTop: Math.round(r.top), panelBottom: Math.round(r.bottom), viewportH: window.innerHeight };
	});
	check("methods body has overflow-y auto", scrollInfo.overflowY === "auto", JSON.stringify(scrollInfo));
	check("methods body is scrollable with 44 methods", scrollInfo.scrollable === true, JSON.stringify(scrollInfo));
	check("methods body max-height resolves to min(52vh, 440px)", scrollInfo.maxHeight === Math.min(0.52 * scrollInfo.viewportH, 440) + "px", scrollInfo.maxHeight);
	check("methods body height is capped at 440px", scrollInfo.clientH <= 440, `clientH=${scrollInfo.clientH}`);
	check("whole card fits inside the viewport", scrollInfo.panelH <= 620 && scrollInfo.panelTop >= 0 && scrollInfo.panelBottom <= scrollInfo.viewportH, `h=${scrollInfo.panelH} top=${scrollInfo.panelTop} bottom=${scrollInfo.panelBottom}`);
	await shot("08-light-dialog-scroll.png");
	await page.keyboard.press("Escape");
	await page.waitForTimeout(100);

	// ------------------------------------------------------------------ 11) 很多服务器：列表内部滚动 + 列表搜索框
	const many = await browser.newPage({ viewport: { width: 1280, height: 860 } });
	const manyErrors = [];
	many.on("console", (msg) => { if (msg.type() === "error") manyErrors.push(msg.text()); });
	many.on("pageerror", (err) => manyErrors.push(String(err)));
	await many.goto(HARNESS + "?extra=12");
	await many.waitForSelector(".mtt-pill");
	await many.locator(".mtt-pill").click();
	await many.waitForSelector(".mtt-panel");
	await many.waitForTimeout(150);
	const mPanel = many.locator(".mtt-panel");
	check("long server list (18 servers) shows a filter box", (await mPanel.locator(".mtt-search-input").count()) === 1);
	check("long server list renders all 18 rows", (await many.locator(".mtt-row[data-server]").count()) === 18, `rows=${await many.locator(".mtt-row[data-server]").count()}`);
	const listScroll = await mPanel.evaluate((el) => {
		const body = el.querySelector(".mtt-panel-body");
		const cs = getComputedStyle(body);
		const r = el.getBoundingClientRect();
		return { overflowY: cs.overflowY, maxHeight: cs.maxHeight, scrollable: body.scrollHeight > body.clientHeight, clientH: body.clientHeight, scrollH: body.scrollHeight, panelH: Math.round(r.height) };
	});
	check("long server list scrolls inside the card", listScroll.overflowY === "auto" && listScroll.scrollable === true, JSON.stringify(listScroll));
	check("long server list body is capped at min(52vh, 440px)", listScroll.maxHeight === "440px" && listScroll.clientH <= 440, JSON.stringify(listScroll));
	// 较矮的窗口里 52vh 生效（比 440px 更小），卡片高度也应随视口收缩而不是溢出。
	await many.setViewportSize({ width: 1280, height: 600 });
	await many.waitForTimeout(200);
	const shortScroll = await mPanel.evaluate((el) => {
		const body = el.querySelector(".mtt-panel-body");
		const r = el.getBoundingClientRect();
		return { maxHeight: getComputedStyle(body).maxHeight, clientH: body.clientHeight, panelH: Math.round(r.height), panelTop: Math.round(r.top), panelBottom: Math.round(r.bottom), viewportH: window.innerHeight };
	});
	check("in a 600px-high window the 52vh cap wins (312px) and the card still fits", shortScroll.maxHeight === "312px" && shortScroll.panelH <= 584 && shortScroll.panelTop >= 0 && shortScroll.panelBottom <= 600, JSON.stringify(shortScroll));
	await many.setViewportSize({ width: 1280, height: 860 });
	await many.waitForTimeout(150);
	await mPanel.locator(".mtt-search-input").fill("jbforum");
	await many.waitForTimeout(120);
	check("server filter narrows to matching servers", (await many.locator(".mtt-row[data-server]").count()) === 1 && (await many.locator(".mtt-row[data-server]").first().getAttribute("data-server")) === "jbforum");
	await mPanel.locator(".mtt-search-input").fill("zzz-no-such-server");
	await many.waitForTimeout(120);
	check("server filter shows a no-match note", (await mPanel.locator(".mtt-panel-body .mtt-empty").innerText()).includes("没有匹配的条目"), await mPanel.locator(".mtt-panel-body .mtt-empty").innerText());
	await mPanel.locator(".mtt-search-input").fill("");
	await many.waitForTimeout(120);
	check("clearing the server filter restores every row", (await many.locator(".mtt-row[data-server]").count()) === 18);
	check("many-servers page has no console/page errors", manyErrors.length === 0, manyErrors.join(" | "));
	await many.close();
	await page.keyboard.press("Escape");
	await page.waitForTimeout(80);

	// ------------------------------------------------------------------ 12) 深色主题
	await page.evaluate(() => document.body.setAttribute("data-ds-dark-theme", ""));
	await pill.click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(180);
	await shot("09-dark-panel.png");
	const darkPanelBg = await panel().evaluate((el) => getComputedStyle(el).backgroundColor);
	check("panel uses the dark menu surface", darkPanelBg.includes("rgba(48, 49, 54"), darkPanelBg);
	await page.locator('.mtt-row[data-server="codegraph"] .mtt-expander').click();
	await page.waitForSelector('.mtt-panel[data-pane="methods"]');
	await page.waitForTimeout(180);
	await shot("10-dark-methods.png");
	const darkText = await page.locator('.mtt-panel .mtt-tool-name').first().evaluate((el) => getComputedStyle(el).color);
	check("dark theme text is light on the dark surface", darkText === "rgb(248, 249, 250)" || darkText.startsWith("rgb(24"), darkText);
	await page.keyboard.press("Escape");
	await page.waitForTimeout(80);

	// ------------------------------------------------------------------ 13) 浅色主题 token 检查 + 静默刷新
	await page.evaluate(() => document.body.removeAttribute("data-ds-dark-theme"));
	await page.reload();
	await page.waitForSelector(".mtt-pill");
	await page.waitForTimeout(220);
	const openWatch = await page.evaluate(() => {
		const pill = document.querySelector(".mtt-pill");
		pill.click();
		const status = document.querySelector(".mtt-status-text");
		const empty = document.querySelector(".mtt-empty");
		return (status ? status.textContent : "") + "|" + (empty ? empty.textContent : "");
	});
	check("opening panel does not flash a loading state", !openWatch.includes("刷新中") && !openWatch.includes("正在读取"), JSON.stringify(openWatch));
	await page.waitForTimeout(220);
	check("panel opened and rows rendered", (await page.locator(".mtt-row[data-server]").count()) === 6);
	const lightPanelBg = await panel().evaluate((el) => getComputedStyle(el).backgroundColor);
	check("panel uses the light menu surface", lightPanelBg.includes("rgba(252, 253, 254"), lightPanelBg);
	await shot("11-light-panel-final.png");

	// ------------------------------------------------------------------ 14) 会话隔离：别的会话缓存不得带过来
	await page.evaluate(() => localStorage.setItem("dsh.mcp-tool-toggles.cache.v1", JSON.stringify({
		revision: 9, sessionId: "session-A", disabledServers: ["codegraph", "ssh-session"], disabledTools: [], servers: []
	})));
	await page.reload();
	await page.waitForSelector(".mtt-pill");
	await page.waitForTimeout(220);
	check("stale cache from another session does not show badge", (await page.locator(".mtt-badge").count()) === 0);
	await pill.click();
	await page.waitForSelector(".mtt-panel");
	await page.waitForTimeout(150);
	const anyOffAfterReload = await page.locator('.mtt-row[data-state="off"]').count();
	check("stale cache from another session does not mark servers off", anyOffAfterReload === 0, `off=${anyOffAfterReload}`);

	check("no console/page errors", errors.length === 0, errors.join(" | "));

	await browser.close();
	const failed = results.filter((r) => !r.ok);
	console.log(`\n${results.length} checks — ` + (failed.length === 0 ? "ALL PASS" : failed.length + " FAILED"));
	process.exitCode = failed.length === 0 ? 0 : 1;
})().catch((error) => { console.error(error); process.exit(1); });
