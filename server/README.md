# Private Shop Scan backend

The server hosts the app and API together. It stores reviewed products, photos, catalogs, and bills in local SQLite or shared PostgreSQL. The optional vision feature sends a selected photo to Cloudflare after the user confirms. The original bill photo is not saved in bill history.

## Local test run

Use Python 3.11 or newer from the repository root.

```sh
python3 -m venv .venv
./.venv/bin/python -m pip install -r server/requirements.txt
./.venv/bin/python server/app.py
```

Open `http://127.0.0.1:8091/`. By default the database is `~/.shop-scan/shop.sqlite3`. Set `SHOP_SCAN_DB` to use another path.

## Deploy on Render Free and Neon Free

1. Create a project on Neon Free and copy its PostgreSQL connection string using the **Connect** dialog. Use a project dedicated to Shop Scan.
2. On Render, create a Free Python Web Service from this public repository. Use branch `main`, build command `pip install -r server/requirements.txt`, start command `python server/app.py`, and health check path `/healthz`. The included `render.yaml` specifies the same settings for Blueprint deployments.
3. Add `SHOP_SCAN_HOST=0.0.0.0`, `DATABASE_URL` with the Neon connection string, and `SHOP_SCAN_PASSWORD` with a unique password of at least 16 characters. Enter the credentials under Render's environment settings. The app uses Render's supplied HTTPS URL and port.
4. Open the HTTPS service URL on your phone and Mac. Sign in with username `owner` and the configured password. Both devices use the same Neon database.

Keep the Render service and Neon project on their Free plans. To avoid Render usage charges, use a workspace without a payment method. Render may take about a minute to start after idling.

To move existing inventory and bill history, open the GitHub Pages edition in each browser with saved records and select **Download backup** under **Saved items**. Open the new site and select **Import backup**. The file includes inventory, product photos and bills. Existing SKUs, barcodes and bill IDs are skipped on retry. Import the original supplier CSV separately if you want the same catalog on the new site.

## Enable free image suggestions

Use a Cloudflare Workers Free account. In **Workers AI → Use REST API**, create a token using the Workers AI template and copy the account ID. Set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` in the Render environment. Keep the token out of the browser code and Git.

Shop Scan sends images to the Cloudflare-hosted Qwen 3.8 27B vision model after confirmation. Workers Free stops inference when the daily free allowance is exhausted. Manual entry, local label OCR and saved records remain available. Keep the Cloudflare account on Workers Free to avoid inference charges.
