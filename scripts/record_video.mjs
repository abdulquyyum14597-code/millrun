// Records the captioned walkthrough from the running demo.
// Needs ffmpeg, plus: npm i --prefix out playwright && npx --prefix out playwright install chromium
// Usage: node scripts/record_video.mjs [scene name]   Output: out/video/walkthrough.mp4
import { execFileSync } from "node:child_process";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const { chromium } = createRequire(`${ROOT}/out/`)("playwright");
const env = Object.fromEntries(
	readFileSync(`${ROOT}/docker/.env`, "utf8").trim().split("\n").map((l) => l.split(/=(.*)/s).slice(0, 2)),
);
const URL = `http://127.0.0.1:${env.HTTP_PORT || 8080}`;
const OUT = `${ROOT}/out/video`;
const [W, H, BAND] = [1440, 790, 110];

const wait = (p, seconds) => p.waitForTimeout(seconds * 1000);

async function open(p, path) {
	await p.goto(URL + path);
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
	await wait(p, 0.4);
	await locator.first().click();
}

const form = (doctype, name) => `/desk/${doctype}/${encodeURIComponent(name)}`;
const field = (p, name) => p.locator(`.frappe-control[data-fieldname="${name}"]:visible`);
const tab = (p, name) => p.locator(".form-tabs .nav-link:visible", { hasText: name });

// [name, demo user, what happens]. say() changes the caption below the screen.
const SCENES = [
	["tower", "manager", async (p, say, id) => {
		say("Every open order on one page, and where each one is waiting.", "Signed in as the plant manager. All data is synthetic.");
		await open(p, "/desk/control-tower");
		await wait(p, 7);
		say("Order 3 is short of steel and seals. Order 2 is being built. Order 1 has shipped, so we follow that one.", "");
		await wait(p, 7);
	}],
	["sale", "sales", async (p, say, id) => {
		say("1. A customer orders five pump skids.", "Standard ERPNext Sales Order, entered by the sales user.");
		await open(p, form("sales-order", id.order));
		await wait(p, 4);
		await scrollTo(p, field(p, "items"));
		await wait(p, 5);
	}],
	["bom", "planner", async (p, say, id) => {
		say("2. Each skid is a frame and a pump assembly, and each of those has its own parts.", "Standard multi-level bill of materials.");
		await open(p, "/desk/bom");
		await p.evaluate((bom) => {
			frappe.route_options = { bom };
			frappe.set_route("Tree", "BOM");
		}, id.bom);
		await wait(p, 3);
		for (const code of ["FRM-100", "PMP-100"]) {
			await click(p, p.locator(".tree-link:visible", { hasText: code }));
			await wait(p, 2);
		}
		await wait(p, 6);
	}],
	["shortage", "buyer", async (p, say, id) => {
		say("3. Planning compares the order with stock and finds two shortages.", "Need 200 kg steel, have 50. Need 10 seals, have 4.");
		await open(p, form("material-request", id.request));
		await wait(p, 3);
		await scrollTo(p, field(p, "items"));
		say("3. The request asks for exactly the difference: 150 kg of steel and 6 seals.", "The tests check these against a hand calculation.");
		await wait(p, 8);
	}],
	["buy", "buyer", async (p, say, id) => {
		say("4. The buyer turns that request into one purchase order for each supplier.", "Material Request to Purchase Order, using ERPNext's own link.");
		await open(p, "/desk/purchase-order");
		await wait(p, 5);
		await open(p, form("purchase-order", id.po));
		await scrollTo(p, field(p, "items"));
		await wait(p, 6);
	}],
	["fail", "quality", async (p, say, id) => {
		say("5. The steel arrives and fails. Yield strength is 231 MPa and the minimum is 275.", "ERPNext compares the reading with the limits and rejects it.");
		await open(p, form("quality-inspection", id.badInspection));
		await wait(p, 3);
		await scrollTo(p, field(p, "readings"));
		await wait(p, 7);
	}],
	["blocked", "stores", async (p, say, id) => {
		say("5. Stores tries to accept that steel anyway.", "This is a live click on the running system.");
		await open(p, form("purchase-receipt", id.blocked));
		await wait(p, 3);
		await click(p, p.locator(".page-actions .primary-action:visible", { hasText: "Submit" }));
		await wait(p, 1.5);
		await click(p, p.locator(".modal.show").getByRole("button", { name: "Yes" }));
		await p.locator(".modal.show", { hasText: "rejected" }).waitFor();
		say("5. ERPNext refuses. The rejected steel never enters stock.", "");
		await wait(p, 7);
	}],
	["report", "quality", async (p, say, id) => {
		say("6. The rejection opened a problem report by itself, with the failed reading filled in.", "Custom: the app adds this link between inspection and report.");
		await open(p, form("non-conformance", id.report));
		await wait(p, 8);
		say("6. Quality records the fix, and replacement steel passes inspection.", "");
		await scrollTo(p, field(p, "corrective_action"));
		await wait(p, 6);
	}],
	["build", "planner", async (p, say, id) => {
		say("7. Frames and pumps are built first, then the skids.", "Three linked work orders for this order, and three for the next one.");
		await open(p, "/desk/work-order");
		await wait(p, 6);
		say("7. Each one moves material from stores to work in progress, then to finished goods.", "Booked by the shop-floor user.");
		await open(p, form("work-order", id.work));
		await scrollTo(p, field(p, "required_items"));
		await wait(p, 6);
	}],
	["ship", "stores", async (p, say, id) => {
		say("8. The skids pass a final pressure test, and only then can they ship.", "A Delivery Note cannot be submitted without that inspection.");
		await open(p, form("delivery-note", id.delivery));
		await wait(p, 3);
		await scrollTo(p, field(p, "items"));
		await wait(p, 6);
	}],
	["thread", "manager", async (p, say, id) => {
		say("The whole order on one page, from sale to delivery.", "Custom page. Every line opens the real ERPNext record.");
		await open(p, `/desk/control-tower/${id.order}`);
		await wait(p, 5);
		await scrollTo(p, p.locator(".mr-branch"));
		say("The rejected steel leaves the line here. The replacement carries on.", "");
		await wait(p, 7);
	}],
	["trace", "manager", async (p, say, id) => {
		say("9. Any skid traces back to its steel. These five used heats 5520 and 7804.", "The rejected heat, 7731, is not in them.");
		await open(p, `/desk/control-tower/${id.order}`);
		await highlight(p, ".mr aside section:nth-of-type(1)");
		await wait(p, 9);
	}],
	["audit", "manager", async (p, say, id) => {
		say("11. The delivery date was moved. The history shows who, when, the old value and the new one.", "From ERPNext's own version log.");
		await open(p, `/desk/control-tower/${id.order}`);
		await highlight(p, ".mr aside section:nth-of-type(2)");
		await wait(p, 9);
	}],
	["refused", "operator", async (p, say, id) => {
		say("10. The shop-floor user can open the work order.", "Signed in as the operator.");
		await open(p, form("work-order", id.work));
		await wait(p, 5);
		say("10. The same user tries the sales order, with its prices, and is refused.", "The server returns 403, so the API is closed to them too.");
		await p.evaluate((order) => frappe.set_route("Form", "Sales Order", order), id.order);
		await wait(p, 7);
	}],
	["accounts", "manager", async (p, say, id) => {
		say("12. Stock ledger, stock balance and accounts all agree. The difference is zero.", "Custom report, checked line by line.");
		await open(p, "/desk/query-report/Stock%20to%20Accounts%20Check");
		await wait(p, 9);
	}],
];
const ORDER = "tower sale bom shortage buy fail blocked report build ship thread trace refused audit accounts".split(" ");

async function highlight(p, selector) {
	await p.locator(selector).evaluate((e) => {
		e.style.cssText = "outline:3px solid #1f6f54;outline-offset:14px;transition:outline-color .4s";
	});
}

const card = (title, lines) => `
	<body style="margin:0;height:100vh;background:#1f6f54;color:#fff;font:400 30px/1.5 Inter,'DejaVu Sans',sans-serif;display:flex;flex-direction:column;justify-content:center;padding:0 120px;box-sizing:border-box">
	<h1 style="font-size:76px;margin:0 0 24px;line-height:1.1">${title}</h1>${lines.map((l) => `<div>${l}</div>`).join("")}</body>`;

const band = (title, note) => `
	<body style="margin:0;height:100vh;background:#17211e;color:#fff;font:600 25px/1.35 Inter,'DejaVu Sans',sans-serif;display:flex;flex-direction:column;justify-content:center;padding:0 40px;box-sizing:border-box">
	<div>${title}</div>${note ? `<div style="font-weight:400;font-size:19px;color:#b9c9c3">${note}</div>` : ""}</body>`;

const ffmpeg = (...args) => execFileSync("ffmpeg", ["-y", "-loglevel", "error", ...args], { stdio: "inherit" });
const ENCODE = ["-r", "25", "-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"];

function frameList(file, frames, end) {
	const lines = frames.map((f, i) => `file '${f.file}'\nduration ${Math.max(0.001, (frames[i + 1]?.at ?? end) - f.at).toFixed(3)}`);
	writeFileSync(file, `${lines.join("\n")}\nfile '${frames.at(-1).file}'\n`);
}

async function signIn(browser, user) {
	const context = await browser.newContext({ viewport: { width: W, height: H } });
	const login = await context.request.post(`${URL}/api/method/login`, {
		form: { usr: `${user}@millrun.example`, pwd: env.DEMO_PASSWORD },
	});
	if (!login.ok()) throw new Error(`Could not sign in as ${user}`);
	return context;
}

async function findRecords(browser) {
	const { request } = await signIn(browser, "manager");
	const get = async (path) => (await (await request.get(URL + path)).json());
	const tower = (await get("/api/method/millrun.api.control_tower")).message;
	const order = tower.orders.find((o) => o.stage === "Delivered").sales_order;
	const { records } = (await get(`/api/method/millrun.api.order_status?sales_order=${order}`)).message;
	const one = (doctype, test = () => true) => records.find((r) => r.doctype === doctype && test(r)).name;
	return {
		order,
		bom: (await get('/api/resource/BOM?filters=[["item","=","PSK-100"]]')).data[0].name,
		request: one("Material Request"),
		po: one("Purchase Order", (r) => r.detail === "Northgate Steel"),
		badInspection: one("Quality Inspection", (r) => r.status === "Rejected"),
		blocked: one("Purchase Receipt", (r) => r.status === "Blocked"),
		report: one("Non Conformance"),
		work: one("Work Order", (r) => r.detail === "PSK-100"),
		delivery: one("Delivery Note"),
	};
}

async function record(browser, [name, user, act], id) {
	const dir = `${OUT}/${name}`;
	rmSync(dir, { recursive: true, force: true });
	mkdirSync(dir, { recursive: true });
	const context = await signIn(browser, user);
	const p = await context.newPage();
	await open(p, "/desk"); // warm the cache so the scene does not start on a blank screen
	await p.addInitScript(() => {
		addEventListener("DOMContentLoaded", () => {
			const dot = document.createElement("div");
			dot.style.cssText = "position:fixed;z-index:99999;width:22px;height:22px;margin:-11px;border-radius:50%;background:#b3261e99;pointer-events:none;left:-50px";
			document.body.append(dot);
			addEventListener("mousemove", (e) => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }), true);
		});
	});

	const frames = [], captions = [];
	const cdp = await context.newCDPSession(p);
	cdp.on("Page.screencastFrame", ({ data, metadata, sessionId }) => {
		const file = `${dir}/${String(frames.length).padStart(5, "0")}.jpg`;
		writeFileSync(file, Buffer.from(data, "base64"));
		frames.push({ file, at: metadata.timestamp });
		cdp.send("Page.screencastFrameAck", { sessionId }).catch(() => {});
	});
	const say = (title, note) => captions.push({ title, note, at: Date.now() / 1000 });
	await cdp.send("Page.startScreencast", { format: "jpeg", quality: 92, maxWidth: W, maxHeight: H });
	await act(p, say, id);
	const end = Date.now() / 1000;
	await cdp.send("Page.stopScreencast");

	const still = await context.newPage();
	await still.setViewportSize({ width: W, height: BAND });
	for (const [i, c] of captions.entries()) {
		await still.setContent(band(c.title, c.note));
		c.file = `${dir}/band${i}.png`;
		await still.screenshot({ path: c.file });
	}
	await context.close();

	frames[0].at = captions[0].at = Math.min(frames[0].at, captions[0].at);
	frameList(`${dir}/frames.txt`, frames, end);
	frameList(`${dir}/bands.txt`, captions, end);
	ffmpeg("-f", "concat", "-safe", "0", "-i", `${dir}/frames.txt`, "-f", "concat", "-safe", "0", "-i", `${dir}/bands.txt`,
		"-filter_complex", `[0]fps=25,scale=${W}:${H}[a];[1]fps=25,scale=${W}:${BAND}[b];[a][b]vstack`,
		"-t", (end - frames[0].at).toFixed(2), ...ENCODE, `${OUT}/${name}.mp4`);
	console.log(name, `${(end - frames[0].at).toFixed(0)}s, ${frames.length} frames`);
}

async function makeCard(browser, name, seconds, html) {
	const p = await browser.newPage({ viewport: { width: W, height: H + BAND } });
	await p.setContent(html);
	await p.screenshot({ path: `${OUT}/${name}.png` });
	await p.close();
	ffmpeg("-loop", "1", "-i", `${OUT}/${name}.png`, "-t", String(seconds), ...ENCODE, `${OUT}/${name}.mp4`);
}

mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();
const id = await findRecords(browser);
const wanted = SCENES.filter(([name]) => !process.argv[2] || name === process.argv[2]);
const queue = [...wanted];
const failed = [];
await Promise.all([1, 2, 3].map(async () => {
	for (let scene; (scene = queue.shift()); ) {
		await record(browser, scene, id).catch((error) => failed.push(`${scene[0]}: ${error.message.split("\n")[0]}`));
	}
}));
if (failed.length) {
	console.error(failed.join("\n"));
	process.exit(1);
}

if (!process.argv[2]) {
	const score = readFileSync(`${ROOT}/docs/BENCHMARKS.md`, "utf8").match(/\d+ of \d+ checks pass/)[0];
	await makeCard(browser, "start", 6, card("One order, from sale to delivery", ["A working ERPNext v16 manufacturing demo.", "Made-up company, made-up data, real ERPNext records."]));
	await makeCard(browser, "finish", 10, card("How it was checked", [`${score}. The full list is in docs/BENCHMARKS.md.`, "The backup was restored into a second install and matched.", "Installs with bench get-app. Not yet deployed to Frappe Cloud."]));
	writeFileSync(`${OUT}/all.txt`, ["start", ...ORDER, "finish"].map((n) => `file '${OUT}/${n}.mp4'`).join("\n"));
	ffmpeg("-f", "concat", "-safe", "0", "-i", `${OUT}/all.txt`, "-c", "copy", "-movflags", "+faststart", `${OUT}/walkthrough.mp4`);
}
await browser.close();
