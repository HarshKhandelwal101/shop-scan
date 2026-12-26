# Private Shop Scan backend

The server hosts the app and API together. It stores reviewed products, photos, catalogs, and bills in SQLite. The vision feature sends a selected photo to OpenAI only after a user confirms. Bill photos are used for transcription and the original photo is not saved in bill history.

## Local test run

Use Python 3.11 or newer from the repository root.

```sh
python3 -m venv .venv
./.venv/bin/python -m pip install -r server/requirements.txt
./.venv/bin/python server/app.py
```

Open `http://127.0.0.1:8091/`. By default the database is `~/.shop-scan/shop.sqlite3`. Set `SHOP_SCAN_DB` to use another path. Set `OPENAI_API_KEY` in the server environment to enable vision on that instance. Never put the key in browser code, a catalog, or Git.

## Deploy one private shop instance

On Render, create a paid Python Web Service with a persistent disk. Use the repository root, Python 3.12, build command `pip install -r server/requirements.txt`, and start command `python server/app.py`. The host provides the port via `PORT`. Set the health check path to `/healthz`.

| Environment variable | Value |
| --- | --- |
| `SHOP_SCAN_HOST` | `0.0.0.0` |
| `SHOP_SCAN_ORIGIN` | Exact HTTPS service origin with no path |
| `SHOP_SCAN_DB` | Database on the mounted persistent disk, for example `/var/data/shop.sqlite3` |
| `SHOP_SCAN_PASSWORD` | A privately generated password of at least 16 characters |
| `OPENAI_API_KEY` | Server-side API key for optional vision |
| `SHOP_SCAN_VISION_MODEL` | Optional model override. Default is GPT-5.4 mini |

Open the HTTPS service URL on your phone. Use username `owner` and the configured password. Run a single instance with the attached disk. Keep a database backup using SQLite's online backup procedure or the host's supported backup tools.

The GitHub Pages edition stores data in its own browser origin. Existing entries do not appear automatically in the SQLite edition. Export the inventory CSV before changing where you work. That CSV can be imported as a reference catalog; it excludes photos.
