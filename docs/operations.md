# Install and maintain

## Versions

| Part | Version |
|---|---|
| ERPNext image | `frappe/erpnext:v16.64.1` |
| MariaDB | 11.8 |
| Redis | 6.2 |

The ERPNext version is set in `docker/Dockerfile`, `docker/compose.yaml` and `scripts/clean_install_test.sh`.

## Install

`bash scripts/install.sh` generates passwords in `docker/.env` (never committed), builds the image and creates the site. Set `HTTP_PORT` or `SITE` in that file to change them. The site listens on localhost only. For a server, put an HTTPS proxy in front of it.

## Back up and restore

```bash
bash scripts/backup_restore.sh
```

This backs up the site, starts a second empty stack on the same pinned version, restores into it, and compares the number of records of every type plus the stock value. Any difference makes it fail. The second stack is removed afterwards and the backup stays in `out/backup`.

That folder also holds the site configuration with its encryption key. Store it somewhere private, and copy backups off the server.

## Upgrade

1. Take a backup and run the restore check.
2. Change the version in the three files above.
3. Run `bash scripts/install.sh`, then `bench --site <site> migrate` in the `backend` container.
4. Run `scripts/test.sh` on a copy that has the demo loaded before upgrading the real site.

## Check stock

Open the Stock to Accounts Check report. Any difference shows on its own line with the item and warehouse.

## Remake the video

`node scripts/record_video.mjs`. The setup is described at the top of the file.
