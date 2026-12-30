#!/usr/bin/env python3
"""Score the running demo against targets fixed before it was built. Writes docs/BENCHMARKS.md.

Run scripts/install.sh and scripts/load_demo.sh first. Clean-install and restore results are
picked up from out/ if those scripts have run. Exits 1 if any check fails.
"""

import http.cookiejar
import json
import os
import re
import statistics
import subprocess
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENV = dict(line.split("=", 1) for line in (ROOT / "docker/.env").read_text().split())
URL = f"http://127.0.0.1:{ENV.get('HTTP_PORT', '8080')}"
SPEED_LIMIT_MS, SAMPLES = 500, 50

# Record type -> demo users who may open one. Everyone else must be refused.
MATRIX = {
	"Sales Order": {"sales", "stores", "manager"},
	"Purchase Order": {"buyer", "stores", "manager"},
	"Work Order": {"planner", "stores", "operator", "manager"},
	"Quality Inspection": {"quality", "manager"},
	"Production Plan": {"planner", "manager"},
	"Non Conformance": {"quality", "manager"},
}
USERS = ("sales", "planner", "buyer", "stores", "operator", "quality", "manager")
results = []


def check(name, target, passed, result):
	results.append((name, target, result, passed))
	print("PASS" if passed else "FAIL", "-", name, "-", result)


class Client:
	def __init__(self, user=None, password=None, token=None):
		self.token = token
		self.opener = urllib.request.build_opener(
			urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar())
		)
		if user and self.call("/api/method/login", {"usr": user, "pwd": password})[0] != 200:
			sys.exit(f"Could not log in as {user}. Has scripts/load_demo.sh run?")

	def call(self, path, data=None):
		"""Returns (HTTP status, JSON body)."""
		request = urllib.request.Request(
			URL + path, urllib.parse.urlencode(data).encode() if data else None, {"Accept": "application/json"}
		)
		if self.token:
			request.add_header("Authorization", f"token {self.token}")
		try:
			with self.opener.open(request, timeout=30) as response:
				return response.status, json.load(response)
		except urllib.error.HTTPError as error:
			return error.code, {}


def q(text):
	return urllib.parse.quote(text)


def story_and_tests():
	run = subprocess.run(["bash", ROOT / "scripts/test.sh"], capture_output=True, text=True)
	log = run.stdout + run.stderr
	ran = re.search(r"Ran (\d+) tests?", log)
	count = int(ran.group(1)) if ran else 0
	(ROOT / "out/tests.log").write_text(log)
	check("Acceptance tests", "All pass", run.returncode == 0 and count > 0, f"{count} run, exit code {run.returncode}")


def orders_and_links(manager):
	tower = manager.call("/api/method/millrun.api.control_tower")[1]["message"]
	names = [o["sales_order"] for o in tower["orders"]]
	stages = sorted(o["stage"] for o in tower["orders"])
	check("Order story", "3 orders, each at its planned stage", stages == ["Delivered", "Planned", "Received"], ", ".join(stages))
	gap = tower["numbers"]["stock_difference"]
	check("Stock ledger vs balance vs accounts", "0 difference", gap == 0, f"{gap:g} on {tower['numbers']['stock_value']:,.2f} of stock")

	broken, total = 0, 0
	for name in names:
		for r in manager.call(f"/api/method/millrun.api.order_status?sales_order={q(name)}")[1]["message"]["records"]:
			total += 1
			broken += manager.call(f"/api/resource/{q(r['doctype'])}/{q(r['name'])}")[0] != 200
	check("Links in the order threads", "0 broken", total > 0 and broken == 0, f"{total} opened, {broken} broken")
	return next(o["sales_order"] for o in tower["orders"] if o["stage"] == "Delivered")


def permissions(clients, order):
	wrong = []
	for doctype, allowed in MATRIX.items():
		listed = clients["manager"].call(f"/api/resource/{q(doctype)}?limit_page_length=1")[1]["data"]
		record = f"/api/resource/{q(doctype)}/{q(listed[0]['name'])}"
		for user in USERS:
			status = clients[user].call(record)[0]
			if status != (200 if user in allowed else 403):
				wrong.append(f"{user} on {doctype}: {status}")
	total = len(MATRIX) * len(USERS)
	check("Permission matrix over HTTP", "All as expected", not wrong, "; ".join(wrong) or f"{total} of {total} correct")

	price = clients["operator"].call(f"/api/resource/Sales%20Order/{q(order)}")[0]
	check("Shop floor opens a sales order", "403", price == 403, str(price))


def api_access(admin, order):
	path = f"/api/method/millrun.api.order_status?sales_order={q(order)}"

	def token(user):
		mail = f"{user}@millrun.example"
		made = admin.call("/api/method/frappe.core.doctype.user.user.generate_keys", {"user": mail})[1]["message"]
		key = admin.call(f"/api/resource/User/{q(mail)}")[1]["data"]["api_key"]
		return f"{key}:{made['api_secret']}"

	got = {
		"no token": Client().call(path)[0],
		"wrong token": Client(token="wrong:wrong").call(path)[0],
		"shop floor token": Client(token=token("operator")).call(path)[0],
		"sales token": Client(token=token("sales")).call(path)[0],
	}
	passed = got["sales token"] == 200 and all(v in (401, 403) for k, v in got.items() if k != "sales token")
	check("Order status API", "Refused without the right token", passed, ", ".join(f"{k} {v}" for k, v in got.items()))


def speed(manager, order):
	for name, path in {
		"Control Tower": "/api/method/millrun.api.control_tower",
		"Order Thread": f"/api/method/millrun.api.order_status?sales_order={q(order)}",
	}.items():
		times = []
		for _ in range(SAMPLES):
			start = time.perf_counter()
			manager.call(path)
			times.append((time.perf_counter() - start) * 1000)
		p95 = statistics.quantiles(times, n=20)[-1]
		check(
			f"{name} data, {SAMPLES} requests",
			f"95% under {SPEED_LIMIT_MS} ms",
			p95 < SPEED_LIMIT_MS,
			f"median {statistics.median(times):.0f} ms, 95% under {p95:.0f} ms",
		)


def from_file(name, file, target):
	path = ROOT / "out" / file
	done = path.exists() and path.read_text().strip() == "pass"
	check(name, target, done, "Passed" if done else "Not run, or failed")


def write_report():
	passed = sum(r[3] for r in results)
	commit = subprocess.run(["git", "-C", ROOT, "rev-parse", "--short", "HEAD"], capture_output=True, text=True)
	lines = [
		"# Benchmarks",
		"",
		f"{passed} of {len(results)} checks pass. Measured {datetime.now(timezone.utc):%d %B %Y, %H:%M} UTC on commit "
		f"`{commit.stdout.strip()}`, using {os.cpu_count()} CPU cores.",
		"",
		"The targets were set before the app was built. `scripts/benchmark.py` writes this file, including any misses.",
		"",
		"| Check | Target | Result | |",
		"|---|---|---|---|",
		*(f"| {n} | {t} | {r} | {'Pass' if ok else '**Miss**'} |" for n, t, r, ok in results),
		"",
		"The speed figures come from three orders and one user at a time. They are not a load test.",
	]
	(ROOT / "docs/BENCHMARKS.md").write_text("\n".join(lines) + "\n")
	return passed == len(results)


def main():
	(ROOT / "out").mkdir(exist_ok=True)
	(ROOT / "docs").mkdir(exist_ok=True)
	clients = {u: Client(f"{u}@millrun.example", ENV["DEMO_PASSWORD"]) for u in USERS}
	order = orders_and_links(clients["manager"])
	permissions(clients, order)
	api_access(Client("Administrator", ENV["ADMIN_PASSWORD"]), order)
	speed(clients["manager"], order)
	story_and_tests()
	if "--skip-clean-install" not in sys.argv:
		from_file("Clean `bench get-app` install", "clean_install.result", "Installs, tests pass")
	from_file("Backup restored to a second install", "restore.result", "Same counts, files and stock value")
	sys.exit(0 if write_report() else 1)


main()
