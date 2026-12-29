import frappe
from frappe import _
from frappe.utils import escape_html

from millrun.setup import PROCEDURE


def open_non_conformance(doc, method=None):
	"""Open one Non Conformance for each rejected inspection, listing the readings that failed."""
	if doc.status != "Rejected" or frappe.db.exists("Non Conformance", {"quality_inspection": doc.name}):
		return

	failed = "".join(
		f"<li>{escape_html(r.specification)}: {escape_html(r.reading_1 or r.reading_value or '')}"
		f" ({_('allowed')} {r.min_value:g} - {r.max_value:g})</li>"
		if r.numeric
		else f"<li>{escape_html(r.specification)}: {escape_html(r.reading_value or '')}</li>"
		for r in doc.readings
		if r.status == "Rejected"
	)
	frappe.get_doc(
		doctype="Non Conformance",
		subject=_("{0} rejected: {1}").format(doc.item_code, doc.batch_no or doc.reference_name),
		procedure=PROCEDURE,
		quality_inspection=doc.name,
		status="Open",
		details=f"<ul>{failed}</ul>",
	).insert(ignore_permissions=True)  # the inspector may not hold create rights on Non Conformance
