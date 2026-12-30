# Millrun

[![CI](https://github.com/abdulquyyum14597-code/millrun/actions/workflows/ci.yml/badge.svg)](https://github.com/abdulquyyum14597-code/millrun/actions/workflows/ci.yml)

A working ERPNext v16 manufacturing demo. It follows one order for five pump skids from the sale to the delivery, through planning, buying, a failed inspection, production and shipping. The company and all its data are made up. The records are real ERPNext documents, created through ERPNext's own logic by a different user for each job.

**[Watch the acceptance walkthrough](https://abdulquyyum14597-code.github.io/millrun/acceptance.mp4)** (7 minutes): all 15 tests run live, failed inspections block a receipt and a delivery, a restricted user is refused, and a backup is restored to a second Docker site.

**[Watch the 4-minute order story](https://abdulquyyum14597-code.github.io/millrun/walkthrough.mp4)**: one order from sale to delivery.

[![One order followed through every stage, with a rejected steel delivery branching off the line](docs/images/order-thread.png)](https://abdulquyyum14597-code.github.io/millrun/walkthrough.mp4)

## What it shows

| Step | Record | Built with |
|---|---|---|
| Customer orders 5 skids | Sales Order | Standard |
| Skid, frame and pump assembly each have their own parts | Multi-level BOM | Standard |
| Steel and seals are short: 150 kg and 6 | Production Plan, Material Request | Standard |
| One purchase order for each supplier | Purchase Order | Standard |
| Steel fails at 231 MPa and cannot be received | Quality Inspection, Purchase Receipt | Configured |
| The failure opens a problem report | Non Conformance | **Custom** |
| Frames and pumps are built, then skids | Work Order, Stock Entry | Standard |
| Final pressure test, then shipping | Quality Inspection, Delivery Note | Configured |
| Each skid's serial number traces to its steel batches | Serial and Batch Bundle | Standard data, **custom** view |
| The shop floor cannot open sales orders | Roles | Configured |
| A moved delivery date shows who, when, old and new | Version | Standard data, **custom** view |
| Stock ledger, balance and accounts agree | Stock to Accounts Check | **Custom** |

Two more orders stop partway, one short of material and one in production, so the overview has something to show.

![Control Tower: every order and the stage it is waiting at](docs/images/control-tower.png)

ERPNext itself is not modified.

## Test results

[docs/BENCHMARKS.md](docs/BENCHMARKS.md) lists 11 checks with targets that were set before the app was built. CI repeats the install, tests, backup and restore on clean machines after every push.

## Run it

You need Docker, about 8 GB of free memory and 15 GB of disk.

```bash
git clone https://github.com/abdulquyyum14597-code/millrun && cd millrun
bash scripts/install.sh      # builds the image and creates an empty site
bash scripts/load_demo.sh    # adds the made-up factory
```

Open http://localhost:8080 and sign in as `manager@millrun.example`. The password is `DEMO_PASSWORD` in `docker/.env`, which the installer generates. The other users are `sales`, `planner`, `buyer`, `stores`, `operator` and `quality` at the same address. The Control Tower is at `/desk/control-tower`.

## Frappe Cloud

The repository has the layout Frappe Cloud expects for a custom app. It has been installed with `bench get-app` on an untouched ERPNext image, and CI repeats that test. **It has not been deployed to Frappe Cloud yet.** The steps are in [docs/frappe-cloud.md](docs/frappe-cloud.md).

## Documents

- [Architecture](docs/architecture.md): what is standard, configured and custom
- [Acceptance tests](docs/acceptance-tests.md): each requirement, its test and the hand calculation
- [Install and maintain](docs/operations.md): upgrades, backup and restore
- [Assumptions and limits](docs/limits.md)
- [Licences](docs/licences.md)

## Licence

GPL-3.0, because the app is built on ERPNext, which is GPL-3.0.
