# Architecture

ERPNext holds every record. The app reads the links ERPNext already keeps and adds a few pieces around them, so there is one set of data and nothing to synchronise.

```mermaid
flowchart LR
    SO[Sales Order] --> PP[Production Plan] --> MR[Material Request] --> PO[Purchase Order] --> PR[Purchase Receipt]
    PR --> QI[Quality Inspection]
    QI -. rejected .-> NC[Non Conformance]
    PP --> WO[Work Order] --> SE[Stock Entry]
    SO --> DN[Delivery Note] --> QF[Final inspection]
```

## Where each part lives

| Kind | What | Where |
|---|---|---|
| Standard | Orders, BOM, planning, buying, production, stock, serials, batches, version log | ERPNext v16.64.1 |
| Configuration | Rejected or missing inspections stop the document, serial and batch tracking on, change log on for inspections | `millrun/setup.py` |
| Configuration | Shop Floor Operator role, and two rights ERPNext leaves out | `millrun/setup.py` |
| Custom | Problem report for each rejected inspection | `millrun/quality.py` |
| Custom | Order status API and serial trace | `millrun/api.py` |
| Custom | Control Tower and order page | `millrun/millrun/page/control_tower` |
| Custom | Stock to Accounts Check report | `millrun/millrun/report/stock_to_accounts_check` |
| Demo only | The made-up factory. Never runs on install | `millrun/demo.py` |

## Order status API

`GET /api/method/millrun.api.order_status?sales_order=SAL-ORD-2026-00001`

Send `Authorization: token <api_key>:<api_secret>` for a user made for that integration. The page and the API are the same function. It is read-only and checks the user's rights on every record. A record the user may not open is returned as `"restricted": true` with its type and stage only.

## Later phases

A new area, such as scheduling or a supplier portal, can be another module in this app or a separate Frappe app on the same site. Either way it links to the same records. Outside systems should use the API with their own user, so their access can be limited and removed.
