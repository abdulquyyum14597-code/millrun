# Benchmarks

11 of 11 checks pass. Measured 29 December 2026, 20:17 UTC on commit `8ccc87d`, using 4 CPU cores.

The targets were set before the app was built. `scripts/benchmark.py` writes this file, including any misses.

| Check | Target | Result | |
|---|---|---|---|
| Order story | 3 orders, each at its planned stage | Delivered, Planned, Received | Pass |
| Stock ledger vs balance vs accounts | 0 difference | 0 on 6,128.00 of stock | Pass |
| Links in the order threads | 0 broken | 43 opened, 0 broken | Pass |
| Permission matrix over HTTP | All as expected | 42 of 42 correct | Pass |
| Shop floor opens a sales order | 403 | 403 | Pass |
| Order status API | Refused without the right token | no token 403, wrong token 401, shop floor token 403, sales token 200 | Pass |
| Control Tower data, 50 requests | 95% under 500 ms | median 37 ms, 95% under 39 ms | Pass |
| Order Thread data, 50 requests | 95% under 500 ms | median 94 ms, 95% under 107 ms | Pass |
| Acceptance tests | All pass | 15 run, exit code 0 | Pass |
| Clean `bench get-app` install | Installs, tests pass | Passed | Pass |
| Backup restored to a second install | Same counts and stock value | Passed | Pass |

The speed figures come from three orders and one user at a time. They are not a load test.
