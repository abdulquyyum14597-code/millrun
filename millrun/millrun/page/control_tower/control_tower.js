frappe.pages["control-tower"].on_page_load = (wrapper) => {
	const page = frappe.ui.make_app_page({ parent: wrapper, title: __("Control Tower"), single_column: true });
	page.set_secondary_action(__("Refresh"), () => show(wrapper), "refresh");
	page.main.addClass("mr");
	wrapper.mr_page = page;
};

frappe.pages["control-tower"].on_page_show = (wrapper) => show(wrapper);

const esc = (v) => frappe.utils.escape_html(String(v ?? ""));
const day = (v) => esc(frappe.datetime.str_to_user(v));
const moment_of = (v) => esc(frappe.datetime.str_to_user(v.slice(0, 19)).slice(0, -3));
const link = (doctype, name) => `<a href="${frappe.utils.get_form_link(doctype, name)}">${esc(name)}</a>`;

async function show(wrapper) {
	const page = wrapper.mr_page;
	const order = frappe.get_route()[1];
	page.set_title(order ? __("Order {0}", [order]) : __("Control Tower"));
	const get = (method, args) => frappe.call({ method: `millrun.api.${method}`, type: "GET", args });
	try {
		const { message } = await (order ? get("order_status", { sales_order: order }) : get("control_tower"));
		page.main.html(order ? thread(message) : tower(message));
	} catch {
		page.main.html(`<p class="mr-empty">${__("This could not be loaded. Check that you have access to sales orders, then refresh.")}</p>`);
	}
}

// All orders

function tower({ orders, numbers: n }) {
	if (!orders.length) return `<p class="mr-empty">${__("No confirmed orders yet. Submit a sales order and it will appear here.")}</p>`;
	const money = (v) => format_currency(v, frappe.boot.sysdefaults.currency, 2);
	const figures = [
		[n.open_orders, __("open orders")],
		[n.waiting, __("short of material"), n.waiting ? "wait" : ""],
	];
	if ("inspections" in n) figures.push([`${n.rejected} / ${n.inspections}`, __("inspections rejected"), n.rejected ? "stop" : ""]);
	if ("stock_value" in n) {
		figures.push([money(n.stock_value), __("stock on hand")]);
		figures.push([money(n.stock_difference), __("stock vs accounts gap"), n.stock_difference ? "stop" : "good"]);
	}
	return `
		<dl class="mr-figures">${figures.map(([v, label, tone]) => `<div class="${tone || ""}"><dt>${label}</dt><dd>${v}</dd></div>`).join("")}</dl>
		<ul class="mr-orders">${orders.map(order_row).join("")}</ul>`;
}

function order_row(o) {
	const at = o.stages.indexOf(o.stage);
	const done = o.stage === "Delivered";
	const stops = o.stages
		.map((s, i) => {
			const state = i <= at ? "done" : i === at + 1 ? (o.shortages.length ? "wait" : "now") : "";
			return `<li class="${state}"><span>${__(s)}</span></li>`;
		})
		.join("");
	const short = o.shortages.map((s) => `${format_number(s.qty, null, 0)} ${esc(s.uom)} ${esc(s.item_name)}`).join(", ");
	return `
		<li><a class="mr-order" href="/desk/control-tower/${encodeURIComponent(o.sales_order)}">
			<div><strong>${esc(o.customer)}</strong><small>${esc(o.sales_order)}, ${format_number(o.qty, null, 0)} ${__("skids")}</small></div>
			<ol class="mr-stops">${stops}</ol>
			<div><strong>${esc(o.note)}</strong><small>${short || (done ? "" : __("Due {0}", [day(o.delivery_date)]))}</small></div>
		</a></li>`;
}

// One order

function thread(o) {
	return `
		<header class="mr-head">
			<a href="/desk/control-tower">${__("All orders")}</a>
			<h2>${esc(o.customer)}</h2>
			<p>${o.items.map((i) => `${format_number(i.qty, null, 0)} ${esc(i.item_name)}`).join(", ")}. ${__("Due {0}", [day(o.delivery_date)])}. ${esc(o.note)}.</p>
		</header>
		<div class="mr-cols">
			<ol class="mr-route">${o.stages.map((s) => stage(s, o)).join("")}</ol>
			<aside>
				${o.serials.length ? `<section><h3>${__("What went into each skid")}</h3>${serials(o.serials)}</section>` : ""}
				<section><h3>${__("Changes to this order")}</h3>${history(o.history)}</section>
			</aside>
		</div>`;
}

function stage(name, o) {
	const reached = o.stages.indexOf(name) <= o.stages.indexOf(o.stage);
	const mine = o.records.filter((r) => r.stage === name);
	const open = mine.filter((r) => !r.restricted);
	const hidden = mine.length - open.length;
	const failed = open.filter((r) => r.failed);
	const state = reached ? "done" : mine.length ? "now" : "";
	return `
		<li class="${state}">
			<h3>${__(name)}</h3>
			${failed.length ? `<div class="mr-branch"><b>${__("Rejected, taken off the line")}</b>${failed.map(record).join("")}</div>` : ""}
			${open.filter((r) => !r.failed).map(record).join("")}
			${hidden ? `<p class="mr-hidden">${__("{0} records you do not have access to", [hidden])}</p>` : ""}
			${!mine.length ? `<p class="mr-hidden">${__("Not started")}</p>` : ""}
		</li>`;
}

function record(r) {
	return `
		<div class="mr-record">
			<div>${link(r.doctype, r.name)}<small>${__(r.doctype)}</small></div>
			<div>${esc(r.detail)}<small>${esc(r.by)}, ${moment_of(r.at)}</small></div>
			<span class="mr-status">${__(esc(r.status))}</span>
		</div>`;
}

function serials(rows) {
	// Skids made in one stock entry share their parts, so list them together.
	const groups = {};
	rows.forEach((r) => (groups[r.made_in] ??= { from: r.from, names: [] }).names.push(r.serial_no));
	return Object.values(groups)
		.map((g) => `<div class="mr-trace"><p>${g.names.map((n) => link("Serial No", n)).join(" ")}</p>${batches(g.from)}</div>`)
		.join("");
}

function batches(list) {
	if (!list?.length) return "";
	return `<ul>${list
		.map((b) => `<li>${link("Batch", b.batch_no)}<small>${esc(b.item_code)}${b.received_in ? `, ${__("received in {0}", [esc(b.received_in)])}` : ""}</small>${batches(b.from)}</li>`)
		.join("")}</ul>`;
}

function history(rows) {
	if (!rows.length) return `<p class="mr-hidden">${__("No changes since it was created")}</p>`;
	return `<ul class="mr-history">${rows
		.map((c) => `<li><strong>${esc(c.field)}</strong><span><del>${esc(c.old)}</del> <ins>${esc(c.new)}</ins></span><small>${esc(c.by)}, ${moment_of(c.at)}</small></li>`)
		.join("")}</ul>`;
}
