"""The acceptance tests. They check what ERPNext recorded for the loaded demo.
Expected quantities are worked out by hand in docs/acceptance-tests.md."""

import frappe
from frappe.tests import IntegrationTestCase

from millrun import api, demo
from millrun.checks import fingerprint
from millrun.demo import COMPANY, SEAL, STEEL, as_user, email
from millrun.millrun.report.stock_to_accounts_check.stock_to_accounts_check import execute


class TestOrderStory(IntegrationTestCase):
	@classmethod
	def setUpClass(cls):
		super().setUpClass()
		if not frappe.db.exists("Sales Order", {"company": COMPANY}):
			# Frappe keeps no change history during a test run, so the demo must be loaded before it.
			raise RuntimeError("Run scripts/load_demo.sh first")
		cls.delivered, cls.running, cls.short = frappe.get_all(
			"Sales Order", {"company": COMPANY}, pluck="name", order_by="creation"
		)
		with as_user("manager"):
			cls.orders = {n: api.order_status(n) for n in (cls.delivered, cls.running, cls.short)}

	def records(self, order, doctype):
		return [r for r in self.orders[order]["records"] if r["doctype"] == doctype]

	def requested(self, order):
		names = [r["name"] for r in self.records(order, "Material Request")]
		rows = frappe.get_all("Material Request Item", {"parent": ("in", names)}, ["item_code", "stock_qty"])
		return {r.item_code: r.stock_qty for r in rows}

	def test_shortages_match_hand_calculation(self):
		self.assertEqual(self.requested(self.delivered), {STEEL: 150, SEAL: 6})
		self.assertEqual(self.requested(self.running), {STEEL: 80, SEAL: 4})
		self.assertEqual(self.requested(self.short), {STEEL: 160, SEAL: 8})

	def test_each_shortage_was_bought_and_received(self):
		orders = self.records(self.delivered, "Purchase Order")
		self.assertEqual({o["detail"] for o in orders}, {"Northgate Steel", "Sealtec Supplies"})
		for order in orders:
			self.assertEqual(frappe.db.get_value("Purchase Order", order["name"], "per_received"), 100)

	def test_rejected_steel_never_reached_stock(self):
		blocked = [r for r in self.records(self.delivered, "Purchase Receipt") if r["status"] == "Blocked"]
		self.assertEqual(len(blocked), 1)
		self.assertEqual(frappe.db.count("Stock Ledger Entry", {"voucher_no": blocked[0]["name"]}), 0)
		self.assertFalse(frappe.db.exists("Serial and Batch Entry", {"batch_no": "HEAT-7731", "docstatus": 1}))
		with as_user("stores"), self.assertRaises(frappe.ValidationError) as stop:
			frappe.get_doc("Purchase Receipt", blocked[0]["name"]).submit()
		self.assertEqual(type(stop.exception).__name__, "QualityInspectionRejectedError")

	def test_rejection_opened_one_problem_report(self):
		reports = self.records(self.delivered, "Non Conformance")
		self.assertEqual(len(reports), 1)
		report = frappe.get_doc("Non Conformance", reports[0]["name"])
		self.assertEqual(report.status, "Resolved")
		self.assertIn("231", report.details)
		self.assertEqual(frappe.db.count("Non Conformance"), 1)

	def test_order_shipped_and_stock_is_used_up(self):
		self.assertEqual(self.orders[self.delivered]["stage"], "Delivered")
		stock = dict(
			frappe.get_all("Bin", {"warehouse": demo.STORES}, ["item_code", "actual_qty"], as_list=True)
		)
		self.assertEqual(stock[STEEL], 0)
		self.assertEqual(stock[SEAL], 0)
		self.assertEqual(stock["CST-100"], 12 - 7)
		self.assertEqual(stock["BRG-6308"], 40 - 14)

	def test_other_orders_stop_where_expected(self):
		self.assertEqual(self.orders[self.running]["stage"], "Received")
		self.assertEqual(self.orders[self.short]["stage"], "Planned")
		self.assertEqual({s["item_code"]: s["qty"] for s in self.orders[self.short]["shortages"]}, {STEEL: 160, SEAL: 8})

	def test_serial_traces_to_steel_batches(self):
		serials = self.orders[self.delivered]["serials"]
		self.assertEqual(len(serials), 5)

		def heats(rows):
			for row in rows:
				if row["item_code"] == STEEL:
					yield row["batch_no"]
				yield from heats(row.get("from", []))

		for serial in serials:
			self.assertEqual(set(heats(serial["from"])), {"HEAT-5520", "HEAT-7804"})

	def test_every_link_opens(self):
		for order in self.orders.values():
			for record in order["records"]:
				self.assertTrue(frappe.db.exists(record["doctype"], record["name"]), record)
		kinds = {r["doctype"] for r in self.orders[self.delivered]["records"]}
		self.assertEqual(kinds, set(api.STAGE_OF_RECORD) | {"Quality Inspection"})

	def test_change_history_shows_who_what_when(self):
		change = next(c for c in self.orders[self.delivered]["history"] if c["field"] == "Delivery Date")
		self.assertEqual(change["user"], email("sales"))
		self.assertNotEqual(change["old"], change["new"])
		self.assertTrue(change["at"])
		self.assertEqual(
			frappe.utils.getdate(change["new"]),
			frappe.db.get_value("Sales Order", self.delivered, "delivery_date"),
		)

	def test_inspections_keep_history(self):
		self.assertTrue(frappe.get_meta("Quality Inspection").track_changes)

	def test_shop_floor_cannot_open_orders(self):
		with as_user("operator"):
			for call in (api.control_tower, lambda: api.order_status(self.delivered)):
				self.assertRaises(frappe.PermissionError, call)

	def test_sales_sees_only_permitted_details(self):
		with as_user("sales"):
			records = api.order_status(self.delivered)["records"]
		hidden = [r for r in records if r.get("restricted")]
		self.assertTrue(hidden)
		self.assertTrue(all("name" not in r for r in hidden))

	def test_stock_agrees_with_accounts(self):
		rows, cards = execute()[1], execute()[4]
		self.assertTrue(rows)
		self.assertTrue(all(r.qty_difference == 0 and r.value_difference == 0 for r in rows))
		self.assertEqual(cards[2]["value"], 0)
		self.assertGreater(fingerprint()["stock_value"], 0)

	def test_stock_check_notices_a_wrong_balance(self):
		bin_name = frappe.db.get_value("Bin", {"item_code": "BLT-M16", "warehouse": demo.STORES})
		frappe.db.set_value("Bin", bin_name, "actual_qty", 1)
		wrong = [r for r in execute()[1] if r.qty_difference]
		self.assertEqual([r.item_code for r in wrong], ["BLT-M16"])
		frappe.db.rollback()

	def test_each_step_was_done_by_the_right_person(self):
		for doctype, who in {
			"Sales Order": "sales",
			"Production Plan": "planner",
			"Purchase Order": "buyer",
			"Purchase Receipt": "stores",
			"Stock Entry": "operator",
			"Quality Inspection": "quality",
			"Delivery Note": "stores",
		}.items():
			for record in self.records(self.delivered, doctype):
				self.assertEqual(frappe.db.get_value(doctype, record["name"], "owner"), email(who), record)
