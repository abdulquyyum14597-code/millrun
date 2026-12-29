"""Three records of the same stock must agree: the ledger, the running balance and the accounts."""

import frappe
from frappe import _
from frappe.utils import flt


def execute(filters=None):
	columns = [
		{"label": _("Item"), "fieldname": "item_code", "fieldtype": "Link", "options": "Item", "width": 130},
		{"label": _("Warehouse"), "fieldname": "warehouse", "fieldtype": "Link", "options": "Warehouse", "width": 200},
		{"label": _("Ledger Qty"), "fieldname": "ledger_qty", "fieldtype": "Float", "width": 110},
		{"label": _("Balance Qty"), "fieldname": "bin_qty", "fieldtype": "Float", "width": 110},
		{"label": _("Qty Difference"), "fieldname": "qty_difference", "fieldtype": "Float", "width": 120},
		{"label": _("Ledger Value"), "fieldname": "ledger_value", "fieldtype": "Currency", "width": 130},
		{"label": _("Balance Value"), "fieldname": "bin_value", "fieldtype": "Currency", "width": 130},
		{"label": _("Value Difference"), "fieldname": "value_difference", "fieldtype": "Currency", "width": 130},
	]
	rows = item_rows()
	ledger, accounts = sum(r.ledger_value for r in rows), accounts_value()
	difference = flt(ledger - accounts, 2)
	cards = [
		{"label": _("Stock ledger value"), "value": ledger, "datatype": "Currency"},
		{"label": _("Value in accounts"), "value": accounts, "datatype": "Currency"},
		{
			"label": _("Difference"),
			"value": difference,
			"datatype": "Currency",
			"indicator": "Red" if difference else "Green",
		},
	]
	return columns, rows, None, None, cards


def item_rows():
	rows = frappe.db.sql(
		"""
		select s.item_code, s.warehouse, s.qty ledger_qty, s.value ledger_value,
			ifnull(b.actual_qty, 0) bin_qty, ifnull(b.stock_value, 0) bin_value
		from (
			select item_code, warehouse, sum(actual_qty) qty, sum(stock_value_difference) value
			from `tabStock Ledger Entry` where is_cancelled = 0 group by item_code, warehouse
		) s
		left join `tabBin` b on b.item_code = s.item_code and b.warehouse = s.warehouse
		order by s.warehouse, s.item_code
		""",
		as_dict=True,
	)
	for r in rows:
		r.qty_difference = flt(r.ledger_qty - r.bin_qty, 3)
		r.value_difference = flt(r.ledger_value - r.bin_value, 2)
	return rows


def accounts_value():
	return flt(
		frappe.db.sql(
			"""
			select sum(g.debit - g.credit) from `tabGL Entry` g
			join `tabAccount` a on a.name = g.account
			where a.account_type = 'Stock' and g.is_cancelled = 0
			"""
		)[0][0]
	)


def differences():
	"""(stock value, the largest disagreement found anywhere)"""
	rows = item_rows()
	ledger = sum(r.ledger_value for r in rows)
	gaps = [abs(r.qty_difference) for r in rows] + [abs(r.value_difference) for r in rows]
	return flt(ledger, 2), max([*gaps, abs(flt(ledger - accounts_value(), 2))])
