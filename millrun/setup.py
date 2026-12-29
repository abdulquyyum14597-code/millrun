import frappe
from frappe.custom.doctype.custom_field.custom_field import create_custom_fields
from frappe.custom.doctype.property_setter.property_setter import make_property_setter
from frappe.permissions import add_permission, update_permission_property

SHOP_FLOOR = "Shop Floor Operator"
PROCEDURE = "Rejected Material"

# Rights added on top of ERPNext's own. The shop floor gets no sales or buying records.
GRANTS = {
	SHOP_FLOOR: {
		"Work Order": ("read",),
		"BOM": ("read",),  # ERPNext needs this to book production. It does show material cost.
		"Stock Entry": ("read", "write", "create", "submit"),
		"Serial and Batch Bundle": ("read", "write", "create", "submit"),
		"Item": ("read",),
		"Warehouse": ("read",),
		"Batch": ("read",),
		"Serial No": ("read",),
	},
	# Stores staff book in supplier batches. ERPNext reserves that for Item Manager.
	"Stock User": {"Batch": ("read", "write", "create")},
	# An inspector must read the document being inspected, which ERPNext does not grant.
	"Quality Manager": {"Purchase Receipt": ("read",), "Delivery Note": ("read",)},
}


def after_install():
	apply()
	# Only on install, so a site that later changes these settings keeps its own choice.
	stock_settings()


def stock_settings():
	settings = frappe.get_single("Stock Settings")
	settings.action_if_quality_inspection_is_not_submitted = "Stop"
	settings.action_if_quality_inspection_is_rejected = "Stop"
	settings.enable_serial_and_batch_no_for_item = 1
	settings.auto_create_serial_and_batch_bundle_for_outward = 1
	settings.pick_serial_and_batch_based_on = "FIFO"
	settings.save(ignore_permissions=True)


def apply():
	"""Create what the app needs. Safe to run on every migrate."""
	if not frappe.db.exists("Role", SHOP_FLOOR):
		frappe.get_doc(doctype="Role", role_name=SHOP_FLOOR, desk_access=1).insert(ignore_permissions=True)
		grant()

	# ERPNext does not keep a change history for inspections by default.
	make_property_setter(
		"Quality Inspection", None, "track_changes", 1, "Check", for_doctype=True, validate_fields_for_doctype=False
	)
	create_custom_fields(
		{
			"Non Conformance": [
				{
					"fieldname": "quality_inspection",
					"label": "Quality Inspection",
					"fieldtype": "Link",
					"options": "Quality Inspection",
					"insert_after": "procedure",
					"read_only": 1,
					"in_list_view": 1,
				}
			]
		},
		ignore_validate=True,
	)
	if not frappe.db.exists("Quality Procedure", PROCEDURE):
		frappe.get_doc(doctype="Quality Procedure", quality_procedure_name=PROCEDURE).insert(
			ignore_permissions=True
		)


def grant():
	for role, doctypes in GRANTS.items():
		for doctype, rights in doctypes.items():
			add_permission(doctype, role)
			for right in rights:
				update_permission_property(doctype, role, 0, right, 1)
