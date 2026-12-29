"""Numbers that must be identical before a backup and after a restore."""

import frappe

MODULES = (
	"Stock",
	"Manufacturing",
	"Buying",
	"Selling",
	"Accounts",
	"Quality Management",
	"Setup",
	"Millrun",
)


def fingerprint():
	from millrun.millrun.report.stock_to_accounts_check.stock_to_accounts_check import differences

	doctypes = frappe.get_all(
		"DocType", {"module": ("in", MODULES), "issingle": 0, "is_virtual": 0}, pluck="name", order_by="name"
	)
	counts = {d: frappe.db.count(d) for d in [*doctypes, "User", "Version", "Custom Field", "Custom DocPerm"]}
	value, difference = differences()
	return {"records": {d: n for d, n in counts.items() if n}, "stock_value": value, "stock_difference": difference}
