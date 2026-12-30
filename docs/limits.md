# Assumptions and limits

These choices were made so the demo could run. For a real company, each one is a question to settle with the people who do the work.

## Assumptions

- A rejected delivery is refused in full, and the supplier replaces it against the same purchase order. Quarantine, partial acceptance and concessions are other options.
- Every steel and seal delivery is inspected, with one measurement each.
- Finished skids get one pressure test for the delivery.
- Steel, frames and pump assemblies are tracked by batch, and skids by serial number.
- Quality staff may read receipts and delivery notes, which include prices.

## Limits

- The trace shows which steel batches went into a group of skids made together. Linking one skid to one plate would need frames tracked by serial number.
- The shop floor can read BOMs, because ERPNext needs that to book production. BOMs show material cost.
- Invoices, operations, machine time, labour cost and subcontracting are not used.
- The Control Tower shows the first 50 orders by delivery date and has no filters.
- The failed-delivery demo (`millrun.demo.failed_delivery`) is run separately, after the tests, because the tests expect order 2 to be unfinished.
- Speed was measured on three orders and one user. There has been no load test.
- The app has not been deployed to Frappe Cloud, and has had no outside security review.
- Installing it turns on "stop" for rejected and missing inspections across the whole site.
