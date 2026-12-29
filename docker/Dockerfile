# Official ERPNext image plus this app. Bump the tag and the app's frappe-dependencies together.
FROM frappe/erpnext:v16.64.1
COPY --chown=frappe:frappe . apps/millrun
RUN env/bin/pip install --no-cache-dir -e apps/millrun
