# Frappe Cloud

**Not yet deployed to Frappe Cloud. Tested with a clean `bench get-app` install only.**

Frappe Cloud installs custom apps from GitHub onto a private bench group. These steps follow its documented flow and still have to be confirmed on a real account.

1. Create a private bench group on Version 16 and add ERPNext.
2. Under Apps, choose to add an app from GitHub. Give Frappe Cloud access to this repository and select the `main` branch.
3. Deploy the bench group.
4. Create a site on it and install ERPNext, then Millrun.
5. Run the setup wizard. Skip `load_demo.sh` unless the site is for demonstration.
6. Create users and give them roles. Shop Floor Operator comes with the app.

A plan that allows custom apps is a recurring cost. Check the current price on Frappe Cloud before ordering.

## What Frappe Cloud looks for

| File | Purpose |
|---|---|
| `pyproject.toml` | Build settings, and the Frappe and ERPNext versions the app accepts |
| `millrun/hooks.py` | App details and `required_apps` |
| `millrun/__init__.py` | App version |
| `millrun/modules.txt`, `millrun/patches.txt` | Module list and upgrade steps |

## Moving to your own server

Download a backup from Frappe Cloud and restore it into the Docker stack in this repository on the same ERPNext version. `scripts/backup_restore.sh` shows the restore command. Moving from Frappe Cloud itself has not been tested.
