"""Read-only views of an order. The desk page and outside systems call the same functions,
and both see only what the signed-in user may read."""

import json

import frappe
from frappe import _
from frappe.utils import flt

STAGES = ("Sold", "Planned", "Bought", "Received", "Built", "Delivered")
STAGE_OF_RECORD = {
	"Sales Order": "Sold",
	"Production Plan": "Planned",
	"Material Request": "Planned",
	"Purchase Order": "Bought",
	"Purchase Receipt": "Received",
	"Non Conformance": "Received",
	"Work Order": "Built",
	"Stock Entry": "Built",
	"Delivery Note": "Delivered",
}


@frappe.whitelist(methods=["GET"])
def order_status(sales_order: str):
	"""Every record linked to one sales order, its stage, serial trace and change history."""
	so = frappe.get_doc("Sales Order", sales_order, check_permission="read")
	records = linked_records(so)
	return {
		**summary(so, records),
		"items": [{"item_code": i.item_code, "item_name": i.item_name, "qty": i.qty} for i in so.items],
		"records": [public(r) for r in records],
		"serials": trace_serials(records) if frappe.has_permission("Serial No", "read") else [],
		"history": change_history(so),
	}


@frappe.whitelist(methods=["GET"])
def control_tower():
	"""One line for each order, plus the numbers on top of the page."""
	orders = []
	for name in frappe.get_list("Sales Order", {"docstatus": 1}, pluck="name", order_by="delivery_date", limit=50):
		so = frappe.get_doc("Sales Order", name)
		orders.append(summary(so, linked_records(so)))
	orders.sort(key=lambda o: o["stage"] == "Delivered")  # stable, so due date still decides the rest
	return {"orders": orders, "numbers": numbers(orders)}


def numbers(orders):
	from millrun.millrun.report.stock_to_accounts_check.stock_to_accounts_check import differences

	open_orders = [o for o in orders if o["stage"] != "Delivered"]
	out = {"open_orders": len(open_orders), "waiting": len([o for o in open_orders if o["shortages"]])}
	if frappe.has_permission("Quality Inspection", "read"):
		out["inspections"] = frappe.db.count("Quality Inspection", {"docstatus": 1})
		out["rejected"] = frappe.db.count("Quality Inspection", {"docstatus": 1, "status": "Rejected"})
	if frappe.has_permission("Stock Ledger Entry", "read") and frappe.has_permission("GL Entry", "read"):
		out["stock_value"], out["stock_difference"] = differences()
	return out


def summary(so, records):
	stage, note, shortages = stage_of(so, records)
	return {
		"sales_order": so.name,
		"customer": so.customer_name,
		"delivery_date": str(so.delivery_date),
		"qty": so.total_qty,
		"stage": stage,
		"note": note,
		"shortages": shortages,
		"stages": STAGES,
	}


def linked_records(so):
	"""Follow the links ERPNext keeps, from the order down to delivery."""

	def rows(doctype, filters, fields):
		if not all(v[1] if isinstance(v, (list, tuple)) else v for v in filters.values()):
			return []
		found = frappe.get_all(
			doctype, filters={"docstatus": ("<", 2), **filters}, fields=["name", "owner", "creation", "docstatus", *fields]
		)
		return [frappe._dict(r, doctype=doctype) for r in found]

	def parents(child, field, names):
		if not names:
			return []
		return frappe.get_all(child, {field: ("in", names), "docstatus": ("<", 2)}, pluck="parent", distinct=True)

	def names(records):
		return [r.name for r in records]

	plans = rows(
		"Production Plan", {"name": ("in", parents("Production Plan Item", "sales_order", [so.name]))}, ["status"]
	)
	requests = rows(
		"Material Request",
		{"name": ("in", parents("Material Request Item", "production_plan", names(plans)))},
		["status", "per_ordered"],
	)
	orders = rows(
		"Purchase Order",
		{"name": ("in", parents("Purchase Order Item", "material_request", names(requests)))},
		["status", "per_received", "supplier"],
	)
	receipts = rows(
		"Purchase Receipt",
		{"name": ("in", parents("Purchase Receipt Item", "purchase_order", names(orders)))},
		["status", "supplier"],
	)
	works = rows(
		"Work Order",
		{"production_plan": ("in", names(plans))},
		["status", "production_item", "qty", "produced_qty"],
	)
	entries = rows("Stock Entry", {"work_order": ("in", names(works))}, ["purpose as status", "work_order"])
	notes = rows(
		"Delivery Note",
		{"name": ("in", parents("Delivery Note Item", "against_sales_order", [so.name]))},
		["status"],
	)
	inspections = rows(
		"Quality Inspection",
		{"reference_name": ("in", names(receipts) + names(entries) + names(notes))},
		["status", "item_code", "batch_no", "reference_type", "reference_name"],
	)
	reports = rows(
		"Non Conformance",
		{"quality_inspection": ("in", names(inspections))},
		["status", "subject", "quality_inspection"],
	)

	own = frappe._dict(so.as_dict(), doctype="Sales Order")
	records = [own, *plans, *requests, *orders, *receipts, *inspections, *reports, *works, *entries, *notes]
	rejected = {q.reference_name for q in inspections if q.status == "Rejected"}
	for r in receipts:
		if r.docstatus == 0 and r.name in rejected:
			r.status = "Blocked"
	return sorted(records, key=lambda r: r.creation)


def stage_of(so, records):
	"""The first stage that is not finished, in plain words."""
	kind = {}
	for r in records:
		if r.docstatus == 1 or r.doctype == "Non Conformance":
			kind.setdefault(r.doctype, []).append(r)

	plans, requests = kind.get("Production Plan"), kind.get("Material Request", [])
	orders, works = kind.get("Purchase Order", []), kind.get("Work Order", [])
	shortages = []
	unbought = [r.name for r in requests if flt(r.per_ordered) < 100]
	if unbought:
		for row in frappe.get_all(
			"Material Request Item",
			{"parent": ("in", unbought)},
			["item_code", "item_name", "stock_qty", "ordered_qty", "stock_uom"],
			order_by="idx",
		):
			shortages.append(
				{
					"item_code": row.item_code,
					"item_name": row.item_name,
					"qty": flt(row.stock_qty) - flt(row.ordered_qty),
					"uom": row.stock_uom,
				}
			)

	if flt(so.per_delivered) >= 100:
		return "Delivered", _("Shipped to the customer"), []
	if not plans:
		return "Sold", _("Waiting for a production plan"), []
	if shortages:
		return "Planned", _("Waiting for the buyer to order short material"), shortages
	if any(flt(r.per_received) < 100 for r in orders):
		return "Bought", _("Waiting for suppliers"), []
	if not works or any(r.status != "Completed" for r in works):
		done = len([r for r in works if r.status == "Completed"])
		return "Received", _("{0} of {1} work orders finished").format(done, len(works)), []
	return "Built", _("Ready for final inspection and delivery"), []


def record_stage(record):
	return STAGE_OF_RECORD[record.reference_type or record.doctype]


def public(record):
	"""Hide the details of records this user has no right to open."""
	if not frappe.has_permission(record.doctype, "read", record.name):
		return {"doctype": record.doctype, "stage": record_stage(record), "restricted": True}
	detail = record.production_item or record.item_code or record.supplier or record.subject or record.work_order
	return {
		"doctype": record.doctype,
		"name": record.name,
		"status": record.status,
		"detail": detail or "",
		"stage": record_stage(record),
		"failed": record.status in ("Blocked", "Rejected") or record.doctype == "Non Conformance",
		"by": frappe.utils.get_fullname(record.owner),
		"at": str(record.creation),
	}


def trace_serials(records):
	"""Finished serial number -> batches used -> supplier receipt."""
	entries = [r.name for r in records if r.doctype == "Stock Entry" and r.status == "Manufacture" and r.docstatus == 1]
	made = bundle_rows({"voucher_no": ("in", entries), "type_of_transaction": "Inward"}) if entries else []
	return [
		{"serial_no": row.serial_no, "item_code": row.item_code, "made_in": row.voucher_no, "from": used_in(row.voucher_no)}
		for row in made
		if row.serial_no
	]


def used_in(stock_entry):
	batches = {}
	for row in bundle_rows({"voucher_no": stock_entry, "type_of_transaction": "Outward"}):
		if row.batch_no and row.batch_no not in batches:
			batches[row.batch_no] = {"batch_no": row.batch_no, "item_code": row.item_code, **origin(row.batch_no)}
	return list(batches.values())


def origin(batch_no):
	for row in bundle_rows({"type_of_transaction": "Inward"}, batch_no):
		if row.voucher_type == "Stock Entry":
			if frappe.db.get_value("Stock Entry", row.voucher_no, "purpose") == "Manufacture":
				return {"made_in": row.voucher_no, "from": used_in(row.voucher_no)}
		else:
			return {"received_in": row.voucher_no}
	return {}


def bundle_rows(filters, batch_no=None):
	bundles = frappe.get_all(
		"Serial and Batch Bundle",
		filters={"docstatus": 1, "is_cancelled": 0, **filters, **({"name": ("in", bundles_of(batch_no))} if batch_no else {})},
		fields=["name", "item_code", "voucher_type", "voucher_no"],
		order_by="creation",
	)
	out = []
	for b in bundles:
		for e in frappe.get_all(
			"Serial and Batch Entry", {"parent": b.name}, ["serial_no", "batch_no"], order_by="idx"
		):
			out.append(frappe._dict(b, **e))
	return out


def bundles_of(batch_no):
	return frappe.get_all("Serial and Batch Entry", {"batch_no": batch_no}, pluck="parent", distinct=True) or [""]


def change_history(doc):
	"""Who changed what, when, with the old and the new value."""
	changes = []
	for v in frappe.get_all(
		"Version",
		{"ref_doctype": doc.doctype, "docname": doc.name},
		["owner", "creation", "data"],
		order_by="creation",
	):
		for field, old, new in json.loads(v.data).get("changed", []):
			df = doc.meta.get_field(field)
			if df and not df.hidden and (flt(old) or flt(new) or f"{old or ''}{new or ''}".strip("0.")):
				changes.append(
					{
						"field": _(df.label),
						"old": old,
						"new": new,
						"by": frappe.utils.get_fullname(v.owner),
						"user": v.owner,
						"at": str(v.creation),
					}
				)
	return changes
