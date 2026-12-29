app_name = "millrun"
app_title = "Millrun"
app_publisher = "Abdul Qayyum"
app_description = "Follow one manufacturing order through ERPNext, from sale to delivery"
app_email = "noreply@example.com"
app_license = "gpl-3.0"

required_apps = ["frappe/erpnext"]

after_install = "millrun.setup.apply"
after_migrate = "millrun.setup.apply"

doc_events = {
	"Quality Inspection": {"on_submit": "millrun.quality.open_non_conformance"},
}
