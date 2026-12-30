"""Synthetic pump-skid factory. Every record goes through ERPNext's own document logic,
signed in as the person who would do that job, so links, stock and history are real.

bench --site <site> execute millrun.demo.run --kwargs '{"password": "..."}'
"""

from contextlib import contextmanager

import frappe
from frappe.utils import add_days, getdate, nowdate

from millrun.setup import stock_settings

COMPANY, ABBR = "Harbour Pump Works", "HPW"
STORES, WIP, FINISHED = (f"{w} - {ABBR}" for w in ("Stores", "Work In Progress", "Finished Goods"))

USERS = {
	"sales": ("Sana Sales", ["Sales User"]),
	"planner": ("Pablo Planner", ["Manufacturing User"]),
	"buyer": ("Bea Buyer", ["Purchase User"]),
	"stores": ("Sam Stores", ["Stock User"]),
	"operator": ("Olu Operator", ["Shop Floor Operator"]),
	"quality": ("Quinn Quality", ["Quality Manager"]),
	"manager": (
		"Mara Manager",
		[
			"Sales Manager",
			"Sales User",
			"Manufacturing Manager",
			"Manufacturing User",
			"Purchase Manager",
			"Purchase User",
			"Stock Manager",
			"Stock User",
			"Quality Manager",
			"Accounts User",
		],
	),
}

SKID, FRAME, PUMP = "PSK-100", "FRM-100", "PMP-100"
STEEL, SEAL = "STL-PL10", "SEAL-45"

# code: (name, unit, cost, opening stock, supplier)
RAW = {
	STEEL: ("Steel Plate 10 mm S275", "Kg", 1.8, 50, "Northgate Steel"),
	SEAL: ("Mechanical Seal 45 mm", "Nos", 38, 4, "Sealtec Supplies"),
	"BLT-M16": ("Bolt Set M16", "Nos", 0.9, 500, "Sealtec Supplies"),
	"CST-100": ("Pump Casing DN100", "Nos", 210, 12, "Northgate Steel"),
	"BRG-6308": ("Bearing 6308", "Nos", 22, 40, "Sealtec Supplies"),
	"MTR-75": ("Motor 7.5 kW", "Nos", 480, 12, "Sealtec Supplies"),
}
BOMS = {
	FRAME: {STEEL: 40, "BLT-M16": 16},
	PUMP: {"CST-100": 1, SEAL: 2, "BRG-6308": 2},
	SKID: {FRAME: 1, PUMP: 1, "MTR-75": 1, "BLT-M16": 8},
}
CHECKS = {
	"Steel Plate Incoming": ("Yield strength (MPa)", 275, 410),
	"Seal Incoming": ("Bore diameter (mm)", 44.95, 45.05),
	"Skid Pressure Test": ("Pressure held (bar)", 16, 20),
}


def email(key):
	return f"{key}@millrun.example"


@contextmanager
def as_user(key):
	previous = frappe.session.user
	frappe.set_user(email(key))
	try:
		yield
	finally:
		frappe.set_user(previous)


def run(password):
	if frappe.db.exists("Sales Order", {"company": COMPANY}):
		frappe.throw("The demo is already loaded on this site.")
	frappe.flags.mute_messages = True
	make_company()
	stock_settings()  # the setup wizard writes its own stock defaults
	make_users(password)
	make_masters()
	open_stock()
	first = delivered_order()
	second = order_in_production()
	third = order_short_of_material()
	frappe.db.commit()
	return {"delivered": first, "in_production": second, "short": third}


# Setup


def make_company():
	from frappe.desk.page.setup_wizard.setup_wizard import setup_complete

	if not frappe.db.exists("Company", COMPANY):
		year = getdate().year
		setup_complete(
			{
				"language": "English",
				"country": "United States",
				"timezone": "America/New_York",
				"currency": "USD",
				"company_name": COMPANY,
				"company_abbr": ABBR,
				"chart_of_accounts": "Standard",
				"fy_start_date": f"{year}-01-01",
				"fy_end_date": f"{year}-12-31",
				"setup_demo": 0,
			}
		)
	company = frappe.get_doc("Company", COMPANY)
	company.update(
		{
			"default_wip_warehouse": WIP,
			"default_fg_warehouse": FINISHED,
			"default_inventory_account": f"Stock In Hand - {ABBR}",
			"stock_received_but_not_billed": f"Stock Received But Not Billed - {ABBR}",
			"stock_adjustment_account": f"Stock Adjustment - {ABBR}",
			"default_expense_account": f"Cost of Goods Sold - {ABBR}",
			"default_income_account": f"Sales - {ABBR}",
		}
	)
	company.save()
	frappe.clear_cache()
	next_year = getdate().year + 1
	if not frappe.db.exists("Fiscal Year", {"year_start_date": f"{next_year}-01-01"}):
		insert(
			"Fiscal Year",
			year=str(next_year),
			year_start_date=f"{next_year}-01-01",
			year_end_date=f"{next_year}-12-31",
		)


def insert(doctype, **values):
	return frappe.get_doc(doctype=doctype, **values).insert()


def make_users(password):
	for key, (full_name, roles) in USERS.items():
		first, last = full_name.split()
		insert(
			"User",
			email=email(key),
			first_name=first,
			last_name=last,
			send_welcome_email=0,
			new_password=password,
			roles=[{"role": r} for r in roles],
		)


def make_masters():
	for kind in ("Selling", "Buying"):
		if not frappe.db.exists("Price List", f"Standard {kind}"):
			insert("Price List", price_list_name=f"Standard {kind}", currency="USD", **{kind.lower(): 1})
		frappe.db.set_single_value(f"{kind} Settings", f"{kind.lower()}_price_list", f"Standard {kind}")

	insert("Customer", customer_name="Bayline Water Utility", customer_type="Company")
	insert("Customer", customer_name="Kestrel Foods", customer_type="Company")
	for supplier in ("Northgate Steel", "Sealtec Supplies"):
		insert("Supplier", supplier_name=supplier)

	for name, (parameter, low, high) in CHECKS.items():
		insert("Quality Inspection Parameter", parameter=parameter)
		insert(
			"Quality Inspection Template",
			quality_inspection_template_name=name,
			item_quality_inspection_parameter=[
				{"specification": parameter, "numeric": 1, "min_value": low, "max_value": high}
			],
		)

	for code, (name, unit, cost, _opening, supplier) in RAW.items():
		extra = {}
		if code == STEEL:
			extra = {
				"has_batch_no": 1,
				"inspection_required_before_purchase": 1,
				"quality_inspection_template": "Steel Plate Incoming",
			}
		elif code == SEAL:
			extra = {"inspection_required_before_purchase": 1, "quality_inspection_template": "Seal Incoming"}
		make_item(code, name, unit, "Raw Material", STORES, supplier, valuation_rate=cost, **extra)

	for code, name in {FRAME: "Welded Base Frame", PUMP: "Pump Assembly DN100"}.items():
		make_item(
			code,
			name,
			"Nos",
			"Sub Assemblies",
			STORES,
			has_batch_no=1,
			create_new_batch=1,
			batch_number_series=f"{code[:3]}-.#####",
		)
	make_item(
		SKID,
		"Transfer Pump Skid 7.5 kW",
		"Nos",
		"Products",
		FINISHED,
		has_serial_no=1,
		serial_no_series="PSK-.#####",
		inspection_required_before_delivery=1,
		quality_inspection_template="Skid Pressure Test",
	)

	for code, parts in BOMS.items():
		bom = frappe.get_doc(
			doctype="BOM",
			item=code,
			company=COMPANY,
			quantity=1,
			with_operations=0,
			rm_cost_as_per="Valuation Rate",
			items=[
				{
					"item_code": part,
					"qty": qty,
					"source_warehouse": STORES,
					"bom_no": frappe.db.get_value("BOM", {"item": part, "is_default": 1, "docstatus": 1}),
				}
				for part, qty in parts.items()
			],
		)
		bom.insert()
		bom.submit()


def make_item(code, name, unit, group, warehouse, supplier=None, **extra):
	insert(
		"Item",
		item_code=code,
		item_name=name,
		stock_uom=unit,
		item_group=group,
		is_stock_item=1,
		item_defaults=[{"company": COMPANY, "default_warehouse": warehouse, "default_supplier": supplier}],
		**extra,
	)


def open_stock():
	insert("Batch", item=STEEL, batch_id="HEAT-5520")
	with as_user("manager"):
		entry = frappe.get_doc(
			doctype="Stock Reconciliation",
			purpose="Opening Stock",
			company=COMPANY,
			expense_account=f"Temporary Opening - {ABBR}",
			items=[
				{
					"item_code": code,
					"warehouse": STORES,
					"qty": opening,
					"valuation_rate": cost,
					**({"use_serial_batch_fields": 1, "batch_no": "HEAT-5520"} if code == STEEL else {}),
				}
				for code, (_n, _u, cost, opening, _s) in RAW.items()
			],
		)
		entry.insert()
		entry.submit()


# The three orders


def delivered_order():
	"""Order one goes the whole way, including the steel that fails."""
	so = sell("Bayline Water Utility", 5, days=21)
	with as_user("sales"):
		doc = frappe.get_doc("Sales Order", so)
		move_delivery_date(doc, add_days(nowdate(), 28))
	plan, requests = plan_order(so)
	orders = buy(requests)
	receive(orders[SEAL], SEAL, reading=45.01)
	refused = receive(orders[STEEL], STEEL, reading=231, batch="HEAT-7731")
	resolve(refused)
	passed = receive(orders[STEEL], STEEL, reading=302, batch="HEAT-7804")
	attach_files(passed)
	build(plan)
	deliver(so)
	return so


def order_in_production():
	"""Order two has its sub-assemblies built and the skids started."""
	so = sell("Kestrel Foods", 2, days=14)
	plan, requests = plan_order(so)
	orders = buy(requests)
	receive(orders[SEAL], SEAL, reading=44.99)
	receive(orders[STEEL], STEEL, reading=296, batch="HEAT-7911")
	build(plan, finish_skids=False)
	return so


def order_short_of_material():
	"""Order three is planned, and its shortages are waiting for the buyer."""
	so = sell("Bayline Water Utility", 4, days=35)
	plan_order(so)
	return so


def failed_delivery():
	"""Finish order two, then fail its pressure test. Separate from run(): the tests expect that order unfinished."""
	from erpnext.exceptions import QualityInspectionRejectedError
	from erpnext.selling.doctype.sales_order.sales_order import make_delivery_note

	so = frappe.get_all("Sales Order", {"company": COMPANY}, pluck="name", order_by="creation")[1]
	plan = frappe.db.get_value("Production Plan Item", {"sales_order": so}, "parent")
	move_stock(frappe.db.get_value("Work Order", {"production_plan": plan, "production_item": SKID}), "Manufacture")
	with as_user("stores"):
		note = make_delivery_note(so)
		note.insert()
	inspection = inspect(note, "Outgoing", 12.1)
	with as_user("stores"):
		note.reload()
		frappe.db.savepoint("delivery")
		try:
			note.submit()
		except QualityInspectionRejectedError:
			frappe.db.rollback(save_point="delivery")
		else:
			frappe.throw("A failed pressure test did not stop the delivery.")
	frappe.db.commit()
	return {"delivery": note.name, "inspection": inspection}


# One function for each job


def sell(customer, qty, days):
	with as_user("sales"):
		so = frappe.get_doc(
			doctype="Sales Order",
			company=COMPANY,
			customer=customer,
			delivery_date=add_days(nowdate(), days),
			items=[
				{
					"item_code": SKID,
					"qty": qty,
					"rate": 2450,
					"warehouse": FINISHED,
					"delivery_date": add_days(nowdate(), days),
				}
			],
		)
		so.insert()
		so.submit()
		return so.name


def move_delivery_date(so, date):
	"""What the Update Items button does on a submitted order."""
	so.delivery_date = date
	for row in so.items:
		row.delivery_date = date
	so.save()


def plan_order(so_name):
	from erpnext.manufacturing.doctype.production_plan.production_plan import get_items_for_material_requests

	with as_user("planner"):
		so = frappe.db.get_value(
			"Sales Order", so_name, ["customer", "transaction_date", "grand_total"], as_dict=True
		)
		plan = frappe.new_doc("Production Plan")
		plan.update({"company": COMPANY, "get_items_from": "Sales Order", "for_warehouse": STORES})
		plan.sub_assembly_warehouse = STORES
		plan.append(
			"sales_orders",
			{
				"sales_order": so_name,
				"customer": so.customer,
				"sales_order_date": so.transaction_date,
				"grand_total": so.grand_total,
			},
		)
		plan.get_items()
		plan.insert()
		plan.get_sub_assembly_items()
		plan.save()
		for row in get_items_for_material_requests(plan.as_dict()):
			plan.append("mr_items", row)
		plan.submit()
		plan.submit_material_request = 1
		plan.make_material_request()
		requests = frappe.get_all(
			"Material Request Item",
			filters={"production_plan": plan.name, "docstatus": 1},
			pluck="parent",
			distinct=True,
		)
		return plan.name, requests


def buy(requests):
	"""One purchase order for each supplier. Returns {item: purchase order}."""
	from erpnext.stock.doctype.material_request.material_request import make_purchase_order

	orders = {}
	with as_user("buyer"):
		for request in requests:
			suppliers = {RAW[r.item_code][4] for r in frappe.get_doc("Material Request", request).items}
			for supplier in sorted(suppliers):
				po = make_purchase_order(request)
				po.supplier = supplier
				po.items = [row for row in po.items if RAW[row.item_code][4] == supplier]
				for row in po.items:
					row.rate = RAW[row.item_code][2]
				po.insert()
				po.submit()
				orders.update({row.item_code: po.name for row in po.items})
	return orders


def receive(po, item, reading, batch=None):
	"""Book goods in, inspect them, then try to accept them. Returns the inspection."""
	from erpnext.buying.doctype.purchase_order.purchase_order import make_purchase_receipt
	from erpnext.exceptions import QualityInspectionRejectedError

	with as_user("stores"):
		if batch:
			insert("Batch", item=item, batch_id=batch)
		receipt = make_purchase_receipt(po)
		if batch:
			receipt.items[0].update({"use_serial_batch_fields": 1, "batch_no": batch})
		receipt.insert()
	inspection = inspect(receipt, "Incoming", reading)
	with as_user("stores"):
		receipt.reload()
		frappe.db.savepoint("receipt")
		try:
			receipt.submit()
		except QualityInspectionRejectedError:
			frappe.db.rollback(save_point="receipt")
	return inspection


def inspect(doc, kind, reading):
	row = doc.items[0]
	with as_user("quality"):
		qi = frappe.get_doc(
			doctype="Quality Inspection",
			inspection_type=kind,
			reference_type=doc.doctype,
			reference_name=doc.name,
			child_row_reference=row.name,
			item_code=row.item_code,
			batch_no=row.get("batch_no"),
			sample_size=1,
			inspected_by=frappe.session.user,
		)
		qi.get_item_specification_details()
		qi.readings[0].reading_1 = str(reading)
		qi.insert()
		qi.submit()
		return qi.name


def resolve(inspection):
	with as_user("quality"):
		report = frappe.get_doc("Non Conformance", {"quality_inspection": inspection})
		report.corrective_action = "Plate refused at goods-in. Supplier sent a new heat against the same order."
		report.preventive_action = "Mill certificate to be checked before the truck is unloaded."
		report.status = "Resolved"
		report.save()


def attach_files(inspection):
	"""One private and one public file, so a restore has both kinds to bring back."""
	for name, doctype, record, private, text in (
		("HEAT-7804-mill-certificate.txt", "Quality Inspection", inspection, 1, "Heat 7804. Yield strength 302 MPa."),
		("PSK-100-data-sheet.txt", "Item", SKID, 0, "Transfer Pump Skid 7.5 kW. Test pressure 16 to 20 bar."),
	):
		insert(
			"File",
			file_name=name,
			attached_to_doctype=doctype,
			attached_to_name=record,
			is_private=private,
			content=f"SYNTHETIC DEMO FILE\n{text}\n",
		)


def build(plan_name, finish_skids=True):
	with as_user("planner"):
		plan = frappe.get_doc("Production Plan", plan_name)
		plan.make_work_order()
		for name in frappe.get_all("Work Order", {"production_plan": plan_name, "docstatus": 0}, pluck="name"):
			frappe.get_doc("Work Order", name).submit()
	for item in (FRAME, PUMP, SKID):
		work_order = frappe.db.get_value("Work Order", {"production_plan": plan_name, "production_item": item})
		move_stock(work_order, "Material Transfer for Manufacture")
		if item != SKID or finish_skids:
			move_stock(work_order, "Manufacture")


def move_stock(work_order, purpose):
	from erpnext.manufacturing.doctype.work_order.work_order import make_stock_entry

	with as_user("operator"):
		entry = frappe.get_doc(make_stock_entry(work_order, purpose))
		entry.insert()
		entry.submit()


def deliver(so):
	from erpnext.selling.doctype.sales_order.sales_order import make_delivery_note

	with as_user("stores"):
		note = make_delivery_note(so)
		note.insert()
	inspect(note, "Outgoing", 17.4)
	with as_user("stores"):
		note.reload()
		note.submit()
