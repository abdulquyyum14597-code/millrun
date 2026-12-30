"""Numbers that must be identical before a backup and after a restore."""

import hashlib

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
	return {
		"apps": {app: frappe.get_attr(f"{app}.__version__") for app in frappe.get_installed_apps()},
		"records": {d: n for d, n in counts.items() if n},
		"files": file_hashes(),
		"stock_value": value,
		"stock_difference": difference,
	}


def file_hashes():
	"""Hash what is on disk, so a file that is listed but missing or damaged is caught."""
	hashes = {}
	for name in frappe.get_all("File", {"is_folder": 0, "file_url": ("like", "%/files/%")}, pluck="name", order_by="name"):
		file = frappe.get_doc("File", name)
		with open(file.get_full_path(), "rb") as content:
			hashes[file.file_url] = hashlib.sha256(content.read()).hexdigest()
	return hashes
