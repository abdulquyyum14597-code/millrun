// Records the acceptance walkthrough from the running demo, then edits it: chapters, captions, zooms, speed-ups.
// Browser scenes are captured from the live site. Terminal scenes are captured from a real shell, served by ttyd.
//
// Needs ffmpeg, ttyd and the Inter font, plus: npm i --prefix out playwright && npx --prefix out playwright install chromium
// Usage: node scripts/record_video.mjs [scene ...]   Records those scenes, or all, then joins out/video/walkthrough.mp4
// Order matters once: "tests" and "restore" need the demo as loaded, "delivery" adds a failed delivery to it.
import { execFile, execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = createRequire(`${ROOT}/out/`)("playwright");
const env = Object.fromEntries(
	readFileSync(`${ROOT}/docker/.env`, "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)),
);
const MAIN = `http://127.0.0.1:${env.HTTP_PORT || 8080}`;
const RESTORED = "http://127.0.0.1:8081";
const SHELL_PORT = 7681;
const OUT = `${ROOT}/out/video`;
const [W, H, SCALE] = [1440, 720, 2]; // captured at 2880 x 1440, so zooms stay sharp
const [OUT_W, OUT_H, BAND] = [1920, 960, 120];
const FPS = 25;
const FONT = "Inter,'DejaVu Sans',sans-serif";

const CHAPTERS = [
	["The order", "One order for five pump skids, followed from sale to delivery", ["tower", "thread"]],
	["Failed inspection blocks stock", "Rejected steel cannot be received", ["reading", "blocked", "ledger", "report"]],
	["Failed inspection blocks delivery", "A skid that fails its pressure test cannot ship", ["delivery"]],
	["Restricted user is refused", "On the screen and on the server", ["refused", "api"]],
	["Stock and accounts agree", "Stock ledger, stock balance and accounts, compared", ["accounts", "standard"]],
	["The 15 acceptance tests", "Each one run live, then all of them together", ["tests", "suite"]],
	["Restore to a separate Docker site", "Database, files and custom app, on the same pinned version", ["restore", "restored", "retest"]],
	["Git history and who wrote what", "Custom code compared with standard ERPNext", ["git", "custom"]],
];

// What each test proves, in plain words.
const TESTS = {
	test_shortages_match_hand_calculation: "Planned shortages equal the hand calculation: 150 kg of steel and 6 seals for order 1.",
	test_each_shortage_was_bought_and_received: "Each shortage has a purchase order, and each one is fully received.",
	test_rejected_steel_never_reached_stock: "The rejected steel has no stock entry. Submitting its receipt again is refused.",
	test_rejection_opened_one_problem_report: "The rejection opened exactly one problem report, and it contains the failed reading.",
	test_order_shipped_and_stock_is_used_up: "The order shipped, and the parts left in stock match what production used.",
	test_other_orders_stop_where_expected: "Order 2 is still in production and order 3 still waits for material.",
	test_serial_traces_to_steel_batches: "All 5 skids trace back to steel heats 5520 and 7804, never to the rejected 7731.",
	test_every_link_opens: "Every record linked to every order exists. No broken links.",
	test_change_history_shows_who_what_when: "The moved delivery date is logged with the user, time, old date and new date.",
	test_inspections_keep_history: "Change tracking is switched on for inspections.",
	test_shop_floor_cannot_open_orders: "The shop-floor user is refused when asking for sales orders.",
	test_sales_sees_only_permitted_details: "Records a user may not open are listed without a name or any details.",
	test_stock_agrees_with_accounts: "Stock ledger, stock balance and accounts differ by zero on every line.",
	test_stock_check_notices_a_wrong_balance: "A balance is changed on purpose, and the check reports it. The change is then undone.",
	test_each_step_was_done_by_the_right_person: "Each document was created by the right user: sales, planner, buyer, stores, operator, quality.",
};

const wait = (p, seconds) => p.waitForTimeout(seconds * 1000);
const form = (doctype, name) => `/desk/${doctype}/${encodeURIComponent(name)}`;
const field = (p, name) => p.locator(`.frappe-control[data-fieldname="${name}"]:visible`);
const escape = (s) => s.replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" })[c]);

async function open(p, url) {
	await p.goto(url);
	await p.waitForLoadState("networkidle").catch(() => {});
	await wait(p, 1);
}

async function scrollTo(p, locator) {
	await locator.first().evaluate((e) => e.scrollIntoView({ behavior: "smooth", block: "center" }));
	await wait(p, 1.2);
}

async function click(p, locator) {
	const box = await locator.first().boundingBox();
	await p.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
	await wait(p, 0.5);
	await locator.first().click();
}

// Live click on Submit. Returns once ERPNext has refused it.
async function submitAndBeRefused(p) {
	await click(p, p.locator(".page-actions .primary-action:visible", { hasText: "Submit" }));
	await wait(p, 1.2);
	await click(p, p.locator(".modal.show").getByRole("button", { name: "Yes" }));
	const message = p.locator(".modal.show .modal-content", { hasText: "rejected" });
	await message.waitFor();
	await wait(p, 0.6);
	return message;
}

async function stockLedger(p, voucher) {
	await p.evaluate((voucher_no) => {
		frappe.route_options = { voucher_no, from_date: "2026-01-01", to_date: "2027-12-31" };
		frappe.set_route("query-report", "Stock Ledger");
	}, voucher);
	await p.waitForLoadState("networkidle").catch(() => {});
	await wait(p, 3);
}

// --- Terminal scenes: a real shell on the left, an explanation on the right ---

const PROMPT = "millrun $";

async function terminal(p, side = "", split = side ? 860 : W) {
	await p.goto(`http://127.0.0.1:${SHELL_PORT}`); // same origin as the frame below, or Chrome blocks it
	await p.setContent(`<!doctype html><style>
		body{margin:0;display:flex;height:${H}px;background:#0f1715;color:#e6efeb;font:400 17px/1.5 ${FONT}}
		iframe{border:0;width:${split}px;height:${H}px;background:#0f1715}
		#side{flex:1;box-sizing:border-box;padding:26px 28px;background:#fff;color:#17211e;overflow:hidden}
		h2{font-size:24px;line-height:1.25;margin:0 0 10px} p{margin:0 0 14px}
		pre{font:400 12.5px/1.5 'DejaVu Sans Mono',monospace;background:#f1f5f3;border-radius:8px;padding:12px;margin:0;white-space:pre-wrap}
		td{padding:7px 10px 7px 0;border-bottom:1px solid #dde5e1;vertical-align:top;font-size:15.5px}
		.tag{color:#1f6f54;font-weight:600} .done{color:#1f6f54}
		</style><iframe src="http://127.0.0.1:${SHELL_PORT}/?fontSize=${side ? 16 : 19}"></iframe>${side ? `<div id="side">${side}</div>` : ""}`);
	const frame = p.frames()[1] ?? (await p.waitForEvent("frameattached"));
	await frame.waitForFunction(() => window.term?.buffer);
	const text = () => frame.evaluate(() => {
		const b = window.term.buffer.active;
		return Array.from({ length: b.length }, (_, i) => {
			const line = b.getLine(i);
			return (line.isWrapped ? "\u0000" : "\n") + line.translateToString(true);
		}).join("").replaceAll("\u0000", "").trimEnd();
	});
	const ready = async (limit) => {
		for (const end = Date.now() + limit * 1000; !(await text()).endsWith(PROMPT); ) {
			if (Date.now() > end) throw new Error(`Command did not finish: ${(await text()).slice(-300)}`);
			await wait(p, 0.2);
		}
	};
	await ready(20);
	await frame.locator(".xterm-helper-textarea").focus();
	// Types a command, waits for it to finish and returns what it printed.
	const run = async (command, limit = 60) => {
		await p.keyboard.type(command, { delay: 14 });
		await wait(p, 0.3);
		await p.keyboard.press("Enter");
		await wait(p, 0.5);
		await ready(limit);
		return text();
	};
	return run;
}

const sidePanel = (p, html) => p.evaluate((h) => (document.getElementById("side").innerHTML = h), html);

function sourceOf(test) {
	const code = readFileSync(`${ROOT}/millrun/tests/test_order_story.py`, "utf8");
	const body = code.slice(code.indexOf(`\tdef ${test}(`)).split(/\n\n\t(?=def )/)[0];
	return body.replace(/^\t/gm, "").replaceAll("\t", "  ").trim();
}

const passed = (output, names) => names.every((n) => output.includes(`✔  ${n}`) || output.includes(`✔ ${n}`)) && /\nOK/.test(output);

async function runSuite(run, site = "") {
	const output = await run(`clear; ${site}bash scripts/test.sh 2>&1 | grep -v '▸'`, 90);
	if (!passed(output, Object.keys(TESTS)) || !output.includes("Ran 15 tests")) throw new Error(`Suite failed: ${output}`);
}

// name: [user, site, what happens]. Tools: say(title, note), zoom(locator, scale), speed(times).
const SCENES = {
	tower: ["manager", MAIN, async (p, { say, zoom }) => {
		say("Every order on one page, and where each one is waiting", "ERPNext v16, live. The company and its data are made up.");
		await open(p, `${MAIN}/desk/control-tower`);
		await wait(p, 5);
		say("We follow order 1, which has shipped", "Order 2 is in production. Order 3 is short of material.");
		await wait(p, 5);
	}],
	thread: ["manager", MAIN, async (p, { say, zoom }, id) => {
		say("Order 1 from sale to delivery", "Each line is a real ERPNext record. This page is custom, the records are standard.");
		await open(p, `${MAIN}/desk/control-tower/${id.order}`);
		await wait(p, 5);
		await scrollTo(p, p.locator(".mr-branch"));
		await zoom(p.locator(".mr-branch"), 1.4);
		say("The rejected steel leaves the line here", "The replacement steel carries on to production.");
		await wait(p, 6);
	}],
	reading: ["quality", MAIN, async (p, { say, zoom }, id) => {
		say("The steel arrives and fails its test", "Signed in as the quality inspector.");
		await open(p, MAIN + form("quality-inspection", id.badInspection));
		await wait(p, 2.5);
		await scrollTo(p, field(p, "readings"));
		await zoom(field(p, "readings"), 1.5);
		say("Yield strength is 231 MPa. The minimum is 275.", "ERPNext compares the reading with the limits and marks it Rejected.");
		await wait(p, 6);
	}],
	blocked: ["stores", MAIN, async (p, { say, zoom }, id) => {
		say("Stores tries to accept that steel anyway", "Signed in as the stores user. This is a live click.");
		await open(p, MAIN + form("purchase-receipt", id.blocked));
		await wait(p, 2);
		const message = await submitAndBeRefused(p);
		await zoom(message, 1.6);
		say("ERPNext refuses the receipt", "The inspection was rejected, so the document cannot be submitted.");
		await wait(p, 6);
	}],
	ledger: ["manager", MAIN, async (p, { say, zoom }, id) => {
		say("The stock ledger has no entry for that receipt", "Standard ERPNext Stock Ledger report, filtered to the refused receipt.");
		await open(p, `${MAIN}/desk`);
		await stockLedger(p, id.blocked);
		await wait(p, 5);
		say("The replacement receipt did enter stock: 150 kg", "Same report, filtered to the receipt that passed inspection.");
		await open(p, `${MAIN}/desk`);
		await stockLedger(p, id.accepted);
		await wait(p, 5);
	}],
	report: ["quality", MAIN, async (p, { say, zoom }, id) => {
		say("The rejection opened a problem report by itself", "Custom: the app fills in the failed reading and links the inspection.");
		await open(p, MAIN + form("non-conformance", id.report));
		await wait(p, 6);
	}],
	delivery: ["stores", MAIN, async (p, { say, zoom, as }, id) => {
		const quality = await as("quality");
		say("Two finished skids for order 2 go for their final pressure test", "Signed in as the quality inspector.");
		await quality.open(MAIN + form("quality-inspection", id.failedDelivery.inspection));
		await wait(p, 2);
		await scrollTo(quality.page, field(quality.page, "readings"));
		await zoom(field(quality.page, "readings"), 1.5);
		say("They hold 12.1 bar. The minimum is 16.", "ERPNext marks the inspection Rejected.");
		await wait(p, 5.5);
		await zoom(null);
		await quality.close();
		say("Stores tries to ship them", "Signed in as the stores user. This is a live click.");
		await open(p, MAIN + form("delivery-note", id.failedDelivery.delivery));
		await wait(p, 2);
		const message = await submitAndBeRefused(p);
		await zoom(message, 1.6);
		say("ERPNext refuses the delivery", "The skids stay in finished goods and nothing is shipped.");
		await wait(p, 6);
		await zoom(null);
		const manager = await as("manager");
		say("The stock ledger has no entry for that delivery", "Standard ERPNext Stock Ledger report, filtered to the refused Delivery Note.");
		await manager.open(`${MAIN}/desk`);
		await stockLedger(manager.page, id.failedDelivery.delivery);
		await wait(p, 5);
	}],
	refused: ["operator", MAIN, async (p, { say, zoom }, id) => {
		say("The shop-floor user can open a work order", "Signed in as the operator.");
		await open(p, MAIN + form("work-order", id.work));
		await wait(p, 4);
		say("The same user asks for the sales order", "Sales orders show customers and prices.");
		await p.evaluate((name) => {
			frappe.call({ method: "frappe.client.get", args: { doctype: "Sales Order", name } }).catch(() => {});
		}, id.order);
		const message = p.locator(".modal.show .modal-content", { hasText: "No permission for Sales Order" });
		await message.waitFor();
		await wait(p, 1);
		await zoom(message, 1.6);
		say("ERPNext refuses: no permission for Sales Order", "The operator's role has no right to that record type.");
		await wait(p, 6);
	}],
	api: [null, null, async (p, { say, zoom }, id) => {
		const run = await terminal(p, `<h2>The same check, without the screen</h2>
			<p>Hiding a button is not security. This asks the server directly, signed in as each user.</p>
			<table><tr><td class="tag">200</td><td>Allowed</td></tr><tr><td class="tag">403</td><td>Refused by the server</td></tr></table>`);
		say("The server refuses too, not only the screen", "One sales order, requested over HTTP by two users.");
		let results = "";
		for (const [user, expected] of [["sales", 200], ["operator", 403]]) {
			await run(`curl -s -o /dev/null -c /tmp/${user} -d usr=${user}@millrun.example -d "pwd=$DEMO_PASSWORD" $URL/api/method/login`);
			const output = await run(`curl -s -o /dev/null -b /tmp/${user} -w '${user}: %{http_code}\\n' $URL/api/resource/Sales%20Order/${id.order}`);
			if (!output.includes(`\n${user}: ${expected}`)) throw new Error(`Expected ${expected}: ${output}`);
			results += `<tr><td style="font-size:22px">${user}</td><td class="tag" style="font-size:22px">${expected}</td><td style="font-size:22px">${expected === 200 ? "Allowed" : "Refused by the server"}</td></tr>`;
			await sidePanel(p, `<h2>What the server answered</h2><table>${results}</table>`);
			await wait(p, 2);
		}
		await wait(p, 4);
	}],
	accounts: ["manager", MAIN, async (p, { say, zoom }) => {
		say("Three records of the same stock, compared line by line", "Custom report: stock ledger, stock balance and accounts.");
		await open(p, `${MAIN}/desk/query-report/Stock%20to%20Accounts%20Check`);
		await wait(p, 4);
		await zoom(p.locator(".report-summary"), 1.25);
		say("The difference is zero", "The accounts hold the same stock value as the stock ledger.");
		await wait(p, 6);
	}],
	standard: ["manager", MAIN, async (p, { say, zoom }) => {
		say("ERPNext's own comparison report finds nothing to correct", "Standard Stock and Account Value Comparison. It lists only documents that disagree.");
		await open(p, `${MAIN}/desk`);
		await p.evaluate(() => {
			frappe.route_options = { company: "Harbour Pump Works", as_on_date: frappe.datetime.get_today() };
			frappe.set_route("query-report", "Stock and Account Value Comparison");
		});
		await p.waitForLoadState("networkidle").catch(() => {});
		await wait(p, 7);
	}],
	tests: [null, null, async (p, { say, zoom, speed }) => {
		const names = Object.keys(TESTS);
		const run = await terminal(p, " ");
		for (const [i, name] of names.entries()) {
			say(`Test ${i + 1} of 15: ${name.replace("test_", "").replaceAll("_", " ")}`, TESTS[name]);
			const show = (done) => sidePanel(p, `<h2 class="${done ? "done" : ""}">${done ? "✔ Passed" : `Test ${i + 1} of 15`}</h2><p>${escape(TESTS[name])}</p><pre>${escape(sourceOf(name))}</pre>`);
			await show(false);
			const output = await run(`clear; bash scripts/test.sh --test ${name} 2>&1 | grep -v '▸'`);
			if (!passed(output, [name])) throw new Error(`${name} failed: ${output}`);
			await show(true);
			await wait(p, 2.6);
		}
	}],
	suite: [null, null, async (p, { say, zoom }) => {
		const run = await terminal(p);
		say("Now all 15 together, in one run", "bash scripts/test.sh");
		await runSuite(run);
		say("15 run, 15 passed", "The same tests run on GitHub after every push.");
		await wait(p, 6);
	}],
	restore: [null, null, async (p, { say, zoom, speed }) => {
		const run = await terminal(p, `<h2>What gets restored</h2><table>
			<tr><td class="tag">Database</td><td>Every record</td></tr>
			<tr><td class="tag">Files</td><td>Public and private attachments</td></tr>
			<tr><td class="tag">Custom app</td><td>Built into the image from this Git commit</td></tr>
			<tr><td class="tag">Key</td><td>The original encryption key, so saved passwords still work</td></tr></table>
			<p style="margin-top:18px">The second site has its own containers, database and volumes. Both run on the same computer here.</p>`);
		say("Both sites use the same pinned versions", "ERPNext v16.64.1 and MariaDB 11.8, set in Git.");
		await run("cat docker/Dockerfile; grep -n 'image:' docker/compose.yaml; git log -1 --format='App commit: %h %s'");
		await wait(p, 6);
		say("One command backs up, restores and compares", "Shown at 4 times normal speed while it works.");
		speed(4);
		const output = await run("clear; KEEP=1 bash scripts/backup_restore.sh", 420);
		speed(1);
		if (!output.includes("Restore matches")) throw new Error(`Restore failed: ${output}`);
		say("Every count, file, version and the stock value match", "The script stops with an error on any difference.");
		await wait(p, 9);
	}],
	restored: ["manager", RESTORED, async (p, { say, zoom, cut }, id) => {
		say("This is the restored site, on port 8081", "Same sign-in, same order, separate containers.");
		await open(p, `${RESTORED}/desk/control-tower/${id.order}`);
		await wait(p, 6);
		say("The private mill certificate came back too", "Opened from the restored site by a user with access to the inspection.");
		await p.goto(RESTORED + id.certificate);
		await p.addStyleTag({ content: "body{font-size:26px;padding:40px} pre{font-size:26px}" });
		await wait(p, 5);
	}],
	retest: [null, null, async (p, { say, zoom }) => {
		const run = await terminal(p);
		say("The same 15 tests, now on the restored site", "COMPOSE_PROJECT_NAME selects the second Docker stack.");
		await runSuite(run, "COMPOSE_PROJECT_NAME=millrun-restore ");
		say("15 run, 15 passed on the restored site", "");
		await wait(p, 6);
	}],
	git: [null, null, async (p, { say, zoom }) => {
		const run = await terminal(p);
		say("Git history, oldest first", "Each commit is one step. The full history is public on GitHub.");
		await run("git log --reverse --date=format:'%d %b %Y' --format='%C(yellow)%h%C(reset)  %ad  %s'");
		await wait(p, 8);
	}],
	custom: [null, null, async (p, { say, speed }) => {
		const run = await terminal(p, `<h2>Standard ERPNext</h2>
			<p>Orders, bills of materials, planning, buying, inspections and the rule that blocks rejected goods, production, stock, serials, batches, accounts, change log.</p>
			<h2>Configured by the app</h2>
			<p>That rule set to Stop, the shop-floor role and its rights, change tracking on inspections.</p>
			<h2>Custom code</h2>
			<p>Problem report after a rejection, Control Tower and order page, order status API and serial trace, Stock to Accounts Check, tests and scripts.</p>`);
		say("This is all of the custom app code", "Lines in each file. Everything else is standard ERPNext.");
		await run("wc -l $(git ls-files millrun | grep -E '(py|js|css)$' | grep -v __init__)");
		await wait(p, 7);
		say("The custom code that opens the problem report", "It runs when an inspection is submitted.");
		await run("clear; grep -A2 doc_events millrun/hooks.py; sed -n '8,31p' millrun/quality.py");
		await wait(p, 7);
		say("ERPNext itself is not modified", "Its code in our image has the same hash as in the official image.");
		speed(6);
		const output = await run("clear; bash scripts/check_untouched.sh", 120);
		speed(1);
		if (!output.includes("Same code.")) throw new Error(output);
		await wait(p, 6);
	}],
};

// --- Capture and edit ---

// Not the sync version: it would freeze the scene being filmed next to this one.
const ffmpeg = (...args) => promisify(execFile)("ffmpeg", ["-y", "-loglevel", "error", ...args]);
const ENCODE = ["-r", String(FPS), "-c:v", "libx264", "-preset", "veryfast", "-crf", "19", "-pix_fmt", "yuv420p"];

const band = (chapter, { title, note, fast }) => `
	<body style="margin:0;height:100vh;background:#17211e;color:#fff;font:600 32px/1.3 ${FONT};display:flex;align-items:center;gap:34px;padding:0 44px;box-sizing:border-box">
	<div style="position:fixed;top:0;left:0;right:0;display:flex;gap:4px">${CHAPTERS.map((_, i) => `<i style="flex:1;height:6px;background:${i <= chapter ? "#4fc79b" : "#36453f"}"></i>`).join("")}</div>
	<div style="font-size:20px;color:#4fc79b;flex:0 0 210px;line-height:1.25">${CHAPTERS[chapter][0]}</div>
	<div style="flex:1">${escape(title)}${note ? `<div style="font-weight:400;font-size:22px;color:#b9c9c3">${escape(note)}</div>` : ""}</div>
	${fast ? `<div style="background:#4fc79b;color:#17211e;border-radius:8px;padding:8px 16px;font-size:24px">${fast}x speed</div>` : ""}</body>`;

const card = (over, title, lines) => `
	<body style="margin:0;height:100vh;background:#1f6f54;color:#fff;font:400 38px/1.5 ${FONT};display:flex;flex-direction:column;justify-content:center;padding:0 160px;box-sizing:border-box">
	${over ? `<div style="font-weight:600;color:#a9e5cd">${over}</div>` : ""}<h1 style="font-size:84px;margin:0 0 24px;line-height:1.1">${title}</h1>${lines.map((l) => `<div>${l}</div>`).join("")}</body>`;

function frameList(file, frames, end) {
	const lines = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? end) - f.at).toFixed(3)}`);
	writeFileSync(file, `${lines.join("\n")}\nfile '${frames.at(-1).file}'\n`);
}

async function signIn(browser, user, site) {
	const context = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: SCALE });
	if (user) {
		const login = await context.request.post(`${site}/api/method/login`, {
			form: { usr: `${user}@millrun.example`, pwd: env.DEMO_PASSWORD },
		});
		if (!login.ok()) throw new Error(`Could not sign in as ${user}`);
	}
	return context;
}

async function findRecords(browser) {
	const { request } = await signIn(browser, "manager", MAIN);
	const get = async (path) => (await (await request.get(MAIN + path)).json());
	const tower = (await get("/api/method/millrun.api.control_tower")).message;
	const order = tower.orders.find((o) => o.stage === "Delivered").sales_order;
	const { records } = (await get(`/api/method/millrun.api.order_status?sales_order=${order}`)).message;
	const one = (doctype, test = () => true) => records.find((r) => r.doctype === doctype && test(r)).name;
	const steel = records.filter((r) => r.doctype === "Purchase Receipt" && r.detail === "Northgate Steel");
	const filters = encodeURIComponent('[["file_name","like","HEAT-7804%"]]');
	return {
		order,
		badInspection: one("Quality Inspection", (r) => r.status === "Rejected"),
		blocked: steel.find((r) => r.status === "Blocked").name,
		accepted: steel.find((r) => r.status !== "Blocked").name,
		report: one("Non Conformance"),
		work: one("Work Order", (r) => r.detail === "PSK-100"),
		certificate: (await get(`/api/resource/File?filters=${filters}&fields=["file_url"]`)).data[0].file_url,
	};
}

// Zoom level or centre at any moment, easing over 0.8 s after each change.
function eased(points, key) {
	return points.reduce((sum, z, i) => {
		const change = z[key] - (i ? points[i - 1][key] : 0);
		if (!i) return change.toFixed(4);
		const u = `clip((on/${FPS}-${z.at.toFixed(2)})/0.8,0,1)`;
		return `${sum}+(${change.toFixed(4)})*${u}*${u}*(3-2*${u})`;
	}, "");
}

async function record(browser, name, id) {
	const [user, site, act] = SCENES[name];
	const chapter = CHAPTERS.findIndex((c) => c[2].includes(name));
	const dir = `${OUT}/${name}`;
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const frames = [], captions = [], zooms = [], speeds = [], contexts = [];
	const now = () => Date.now() / 1000;
	let live; // the page being filmed

	async function film(who) {
		const context = await signIn(browser, who, site);
		contexts.push(context);
		const p = await context.newPage();
		if (site) await open(p, `${site}/desk`); // warm the cache so the scene does not start on a blank screen
		await p.addInitScript(() => {
			addEventListener("DOMContentLoaded", () => {
				if (window !== top) return;
				const dot = document.createElement("div");
				dot.style.cssText = "position:fixed;z-index:99999;width:22px;height:22px;margin:-11px;border-radius:50%;background:#b3261e99;pointer-events:none;left:-50px";
				document.body.append(dot);
				addEventListener("mousemove", (e) => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }), true);
			});
		});
		const cdp = await context.newCDPSession(p);
		cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
			cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
			if (live !== p) return;
			const file = `${dir}/${String(frames.length).padStart(5, "0")}.jpg`;
			writeFileSync(file, Buffer.from(data, "base64"));
			frames.push({ file, at: metadata.timestamp });
		});
		const start = () => cdp.send("Page.startScreencast", { format: "jpeg", quality: 90, maxWidth: W * SCALE, maxHeight: H * SCALE });
		return { page: p, start };
	}

	const main = await film(user);
	const tools = {
		say: (title, note) => captions.push({ title, note, at: now() }),
		speed: (times) => speeds.push({ at: now(), times }),
		zoom: async (locator, scale = 1) => {
			const box = locator && (await locator.first().boundingBox());
			zooms.push({ at: now(), z: scale, x: box ? (box.x + box.width / 2) / W : 0.5, y: box ? (box.y + box.height / 2) / H : 0.5 });
		},
		// Film the same scene as another user for a while.
		as: async (who) => {
			const other = await film(who);
			return {
				page: other.page,
				open: async (url) => { await open(other.page, url); live = other.page; await other.start(); },
				close: async () => { live = main.page; await main.start().catch(() => {}); },
			};
		},
	};
	if (user || !site) { live = main.page; await main.start(); }
	const failedAt = async (error) => {
		await live.screenshot({ path: `${OUT}/${name}-failed.png` }).catch(() => {});
		throw error;
	};
	await act(main.page, tools, id).catch(failedAt);
	const end = now();
	live = null;

	// Speed-ups change the clock, so every recorded time goes through clock().
	const begin = captions[0].at;
	const clock = (at) => {
		let total = 0, from = begin, times = 1;
		for (const s of [...speeds, { at: Infinity }]) {
			const to = Math.max(from, Math.min(at, s.at));
			total += (to - from) / times;
			[from, times] = [to, s.times];
		}
		return total;
	};
	const stills = [];
	const marks = [...captions, ...speeds.map((s) => ({ at: s.at }))].sort((a, b) => a.at - b.at);
	const still = await browser.newPage({ viewport: { width: OUT_W, height: BAND } });
	let text = captions[0];
	for (const [i, mark] of marks.entries()) {
		if (mark.title) text = mark;
		const fast = speeds.filter((s) => s.at <= mark.at).at(-1)?.times;
		await still.setContent(band(chapter, { ...text, fast: fast > 1 && fast }));
		const file = `${dir}/band${i}.png`;
		await still.screenshot({ path: file });
		stills.push({ file, at: clock(mark.at) });
	}
	await still.close();
	await Promise.all(contexts.map((c) => c.close()));

	// Drop what was filmed before the first caption, but keep the last of it as the opening picture.
	const first = Math.max(0, frames.findLastIndex((f) => f.at <= begin));
	const kept = frames.slice(first).map((f) => ({ file: f.file, at: clock(f.at) }));
	kept[0].at = 0;
	const length = clock(end);
	frameList(`${dir}/frames.txt`, kept, length);
	frameList(`${dir}/bands.txt`, stills, length);
	const points = [{ at: 0, z: 1, x: 0.5, y: 0.5 }, ...zooms.map((z) => ({ ...z, at: clock(z.at) }))];
	const move = `zoompan=z='${eased(points, "z")}':x='clip(iw*(${eased(points, "x")})-iw/zoom/2,0,iw-iw/zoom)':y='clip(ih*(${eased(points, "y")})-ih/zoom/2,0,ih-ih/zoom)':d=1:fps=${FPS}:s=${OUT_W}x${OUT_H}`;
	await ffmpeg("-f", "concat", "-safe", "0", "-i", `${dir}/frames.txt`, "-f", "concat", "-safe", "0", "-i", `${dir}/bands.txt`,
		"-filter_complex", `[0]fps=${FPS},scale=${W * SCALE}:${H * SCALE},${move},fade=t=in:d=0.3,fade=t=out:st=${(length - 0.3).toFixed(2)}:d=0.3,setsar=1[a];[1]fps=${FPS},scale=${OUT_W}:${BAND},setsar=1[b];[a][b]vstack`,
		"-t", length.toFixed(2), ...ENCODE, `${OUT}/${name}.mp4`);
	console.log(name, `${length.toFixed(0)}s, ${kept.length} frames`);
}

async function makeCard(browser, name, seconds, html) {
	const p = await browser.newPage({ viewport: { width: OUT_W, height: OUT_H + BAND } });
	await p.setContent(html);
	await p.screenshot({ path: `${OUT}/${name}.png` });
	await p.close();
	await ffmpeg("-loop", "1", "-i", `${OUT}/${name}.png`, "-vf", `fade=t=in:d=0.3,fade=t=out:st=${seconds - 0.3}:d=0.3`, "-t", String(seconds), ...ENCODE, `${OUT}/${name}.mp4`);
}

const seconds = (file) => Number(execFileSync("ffprobe", ["-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", file]));

mkdirSync(OUT, { recursive: true });
writeFileSync(`${OUT}/bashrc`, `PS1='${PROMPT} '\nset -a; source docker/.env; set +a\nURL=${MAIN}\nexport GIT_PAGER=cat\nclear\n`);
writeFileSync(`${OUT}/shell.sh`, `#!/bin/bash\nexec bash --rcfile ${OUT}/bashrc -i\n`, { mode: 0o755 }); // ttyd would read bash options as its own
const shell = spawn("ttyd", ["-p", String(SHELL_PORT), "-i", "127.0.0.1", "-W", "-t", "rendererType=dom", "-t", "fontSize=15", "-t", "fontFamily=DejaVu Sans Mono", "-t", "disableLeaveAlert=true",
	"-t", "disableResizeOverlay=true", "-t", 'theme={"background":"#0f1715","foreground":"#e6efeb"}', `${OUT}/shell.sh`], { cwd: ROOT, stdio: ["ignore", "ignore", "pipe"] });
let shellLog = "";
shell.stderr.on("data", (d) => (shellLog = (shellLog + d).slice(-2000)));
shell.on("exit", (code) => code && console.error(`ttyd stopped: ${shellLog}`));
const browser = await chromium.launch();
try {
	const all = CHAPTERS.flatMap((c) => c[2]);
	const wanted = process.argv.length > 2 ? process.argv.slice(2) : all;
	const id = await findRecords(browser);
	if (wanted.includes("delivery")) {
		const saved = `${OUT}/delivery.json`; // the failed delivery can only be made once
		if (!existsSync(saved)) {
			writeFileSync(saved, execFileSync("bash", ["-c", 'source scripts/lib.sh; bench --site "$SITE" execute millrun.demo.failed_delivery | tail -1'], { cwd: ROOT }));
		}
		id.failedDelivery = JSON.parse(readFileSync(saved, "utf8"));
	}
	const queue = [...wanted], failed = [];
	await Promise.all([1, 2].map(async () => {
		for (let name; (name = queue.shift()); ) {
			await record(browser, name, id).catch((error) => failed.push(`${name}: ${error.message}`));
		}
	}));
	if (failed.length) throw new Error(failed.join("\n"));

	if (all.every((name) => existsSync(`${OUT}/${name}.mp4`))) {
		await makeCard(browser, "start", 6, card("", "ERPNext acceptance walkthrough", ["ERPNext v16.64.1, recorded on a running system.", "Made-up company and data. Real ERPNext records."]));
		await makeCard(browser, "finish", 9, card("", "What this showed", ["15 of 15 tests passed, on the original and on the restored site.", "Rejected goods could not enter stock or ship.", "Not yet deployed to Frappe Cloud. This ran on Docker."]));
		const parts = ["start"], times = [];
		let at = seconds(`${OUT}/start.mp4`);
		for (const [i, [title, line, scenes]] of CHAPTERS.entries()) {
			await makeCard(browser, `chapter${i}`, 3, card(`Part ${i + 1} of ${CHAPTERS.length}`, title, [line]));
			times.push(`${Math.floor(at / 60)}:${String(Math.floor(at % 60)).padStart(2, "0")} ${title}`);
			for (const part of [`chapter${i}`, ...scenes]) {
				parts.push(part);
				at += seconds(`${OUT}/${part}.mp4`);
			}
		}
		writeFileSync(`${OUT}/all.txt`, [...parts, "finish"].map((n) => `file '${OUT}/${n}.mp4'`).join("\n"));
		await ffmpeg("-f", "concat", "-safe", "0", "-i", `${OUT}/all.txt`, "-c", "copy", "-movflags", "+faststart", `${OUT}/walkthrough.mp4`);
		writeFileSync(`${OUT}/chapters.txt`, `${times.join("\n")}\n`);
		console.log(times.join("\n"));
	}
} finally {
	await browser.close();
	shell.kill();
}
