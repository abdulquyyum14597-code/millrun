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
	# shortcut: reads the whole ledger, add a date filter with a stored opening balance past ~1M entries
	ledger = {}
	for e in frappe.get_all(
		"Stock Ledger Entry",
		{"is_cancelled": 0},
		["item_code", "warehouse", "voucher_type", "actual_qty", "qty_after_transaction", "stock_value_difference"],
		order_by="posting_datetime, creation",
	):
		row = ledger.setdefault((e.warehouse, e.item_code), frappe._dict(qty=0, value=0))
		# A stock count sets the balance instead of moving stock, so it carries no quantity change.
		counted = e.voucher_type == "Stock Reconciliation" and not e.actual_qty
		row.qty = e.qty_after_transaction if counted else row.qty + e.actual_qty
		row.value += e.stock_value_difference

	bins = {
		(b.warehouse, b.item_code): b
		for b in frappe.get_all("Bin", fields=["item_code", "warehouse", "actual_qty", "stock_value"])
	}
	empty = frappe._dict(qty=0, value=0, actual_qty=0, stock_value=0)
	rows = []
	for key in sorted({*ledger, *(k for k, b in bins.items() if b.actual_qty or b.stock_value)}):
		moved, held = ledger.get(key, empty), bins.get(key, empty)
		rows.append(
			frappe._dict(
				warehouse=key[0],
				item_code=key[1],
				ledger_qty=moved.qty,
				bin_qty=held.actual_qty,
				qty_difference=flt(moved.qty - held.actual_qty, 3),
				ledger_value=moved.value,
				bin_value=held.stock_value,
				value_difference=flt(moved.value - held.stock_value, 2),
			)
		)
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
