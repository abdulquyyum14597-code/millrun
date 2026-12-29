# Acceptance tests

Run them with `bash scripts/test.sh` after loading the demo. The tests are in `millrun/tests/test_order_story.py`. Checks marked HTTP are in `scripts/benchmark.py`, which signs in as each user.

| Requirement | Passes when | Check |
|---|---|---|
| Shortage planning | Quantities equal the hand calculation below | `test_shortages_match_hand_calculation` |
| Buying | Each shortage has a purchase order that is fully received | `test_each_shortage_was_bought_and_received` |
| Failed inspection | The steel has no stock entry, and submitting it again is refused | `test_rejected_steel_never_reached_stock` |
| Problem report | One report, containing the failed reading | `test_rejection_opened_one_problem_report` |
| Production and delivery | The order ships and the parts are used up | `test_order_shipped_and_stock_is_used_up` |
| Other orders | One waits for material, one is in production | `test_other_orders_stop_where_expected` |
| Serial and batch trace | All 5 skids lead to heats 5520 and 7804 and never to 7731 | `test_serial_traces_to_steel_batches` |
| Linked records | Every record in every order exists and opens | `test_every_link_opens`, HTTP |
| Audit trail | User, time, old date and new date are recorded | `test_change_history_shows_who_what_when` |
| Restricted user | Server answers 403 | `test_shop_floor_cannot_open_orders`, HTTP |
| Partial access | Records the user may not open show no name or detail | `test_sales_sees_only_permitted_details` |
| Separate duties | Each document was created by the right user | `test_each_step_was_done_by_the_right_person` |
| Stock reconciliation | Ledger, balance and accounts differ by 0 | `test_stock_agrees_with_accounts` |
| Reconciliation can fail | A balance changed on purpose is reported | `test_stock_check_notices_a_wrong_balance` |
| Role permissions | 6 record types for 7 users, 42 answers | HTTP |
| Secure API | Refused with no token, a wrong token or the wrong role | HTTP |

## Shortages by hand

One skid needs 40 kg of steel (in its frame) and 2 seals (in its pump assembly).

| Order | Skids | Steel needed | In stock | Short | Seals needed | In stock | Short |
|---|---|---|---|---|---|---|---|
| 1 | 5 | 200 kg | 50 | **150** | 10 | 4 | **6** |
| 2 | 2 | 80 kg | 0 | **80** | 4 | 0 | **4** |
| 3 | 4 | 160 kg | 0 | **160** | 8 | 0 | **8** |
