"""Authenticated Shop Scan frontend, database API, and optional vision requests."""

import base64
import hmac
import json
import os
from pathlib import Path
import re
import threading

from starlette.applications import Starlette
from starlette.concurrency import run_in_threadpool
from starlette.middleware.base import BaseHTTPMiddleware
from starlette.responses import FileResponse, JSONResponse, Response
from starlette.routing import Mount, Route
from starlette.staticfiles import StaticFiles
import uvicorn

from store import DATABASE_ERRORS, DUPLICATE_ERRORS, InvalidRecord, PostgresStore, Store, image_data
from vision import VisionError, analyze


ROOT = Path(__file__).resolve().parent.parent
PAGES = {
    "index.html", "styles.css", "app.js", "inventory.js", "recognize.js", "label-details.js",
    "catalog.js", "bills.js", "data.js",
}
COLLECTIONS = {"items": "add_item", "bills": "add_bill", "catalog": "import_catalog"}
VISION_SLOT = threading.BoundedSemaphore(1)
MAX_BODY = 8 * 1024 * 1024


def failure(message, code):
    return JSONResponse({"error": message}, status_code=code)


def create_app(store, origin, password=None, vision_account=None, vision_token=None):
    vision_enabled = bool(vision_account and vision_token)
    expected = ("Basic " + base64.b64encode(("owner:" + password).encode("utf-8")).decode("ascii")
                if password else None)

    async def gate(request, call_next):
        if request.url.path != "/healthz" and expected:
            given = request.headers.get("authorization", "").encode("utf-8")
            if not hmac.compare_digest(given, expected.encode("ascii")):
                return JSONResponse({"error": "Sign in to Shop Scan."}, status_code=401,
                                    headers={"WWW-Authenticate": 'Basic realm="Shop Scan"'})
        if request.method == "POST" and request.headers.get("origin") != origin:
            return failure("Use the configured Shop Scan address.", 403)
        response = await call_next(request)
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cache-Control"] = "no-store"
        return response

    def health(_):
        return JSONResponse({"status": "ok"})

    def status(_):
        return JSONResponse({"storage": store.backend, "vision": vision_enabled})

    def page(request):
        name = request.path_params.get("name", "index.html")
        if name not in PAGES:
            return failure("Page not found.", 404)
        return FileResponse(ROOT / name)

    def photo(request):
        try:
            content = store.photo(request.path_params["key"])
        except DATABASE_ERRORS:
            return failure("Could not access the shop database.", 503)
        return Response(content, media_type="image/jpeg") if content else failure("Photo not found.", 404)

    async def read_json(request):
        if request.headers.get("content-type", "").split(";", 1)[0].strip() != "application/json":
            return None, failure("Expected JSON.", 415)
        body = bytearray()
        async for chunk in request.stream():
            if len(body) + len(chunk) > MAX_BODY:
                return None, failure("The request is too large.", 413)
            body.extend(chunk)
        try:
            data = json.loads(body)
        except (ValueError, UnicodeError):
            return None, failure("Invalid JSON.", 400)
        if not isinstance(data, dict):
            return None, failure("Expected a JSON object.", 400)
        return data, None

    async def collection(request):
        name = request.path_params["collection"]
        if name not in COLLECTIONS:
            return failure("Page not found.", 404)
        try:
            if request.method == "GET":
                return JSONResponse(await run_in_threadpool(store.list, name))
            data, error = await read_json(request)
            if error:
                return error
            await run_in_threadpool(getattr(store, COLLECTIONS[name]), data)
            return JSONResponse({"saved": True}, status_code=201)
        except InvalidRecord as error:
            return failure(str(error), 400)
        except DUPLICATE_ERRORS:
            message = "This SKU or barcode is already in your inventory." if name == "items" else "This bill is already in your history."
            return failure(message, 409)
        except DATABASE_ERRORS:
            return failure("Could not access the shop database. Try again shortly.", 503)

    async def vision(request):
        kind = request.path_params["kind"]
        if kind not in ("product", "bill", "bill-names"):
            return failure("Page not found.", 404)
        if not vision_enabled:
            return failure("Vision is not configured on this server.", 503)
        data, error = await read_json(request)
        if error:
            return error
        if data.get("sendToCloudflare") is not True:
            return failure("Confirm that this image can be sent to Cloudflare.", 400)
        image = data.get("photo")
        try:
            await run_in_threadpool(image_data, image)
        except InvalidRecord as error:
            return failure(str(error), 400)

        def run_vision():
            if not VISION_SLOT.acquire(blocking=False):
                return failure("Another photo is being analyzed. Try again shortly.", 429)
            try:
                return JSONResponse(analyze(kind, image, vision_account, vision_token))
            except VisionError as error:
                return failure(str(error), error.status)
            finally:
                VISION_SLOT.release()

        return await run_in_threadpool(run_vision)

    app = Starlette(routes=[
        Route("/healthz", health), Route("/api/status", status),
        Route("/api/vision/{kind}", vision, methods=["POST"]),
        Route("/api/item-photo/{key:path}", photo),
        Route("/api/{collection}", collection, methods=["GET", "POST"]),
        Mount("/vendor", StaticFiles(directory=ROOT / "vendor")),
        Route("/", page), Route("/{name}", page),
    ])
    app.add_middleware(BaseHTTPMiddleware, dispatch=gate)
    return app


def main():
    host = os.environ.get("SHOP_SCAN_HOST", "127.0.0.1")
    port = int(os.environ.get("PORT") or os.environ.get("SHOP_SCAN_PORT", "8091"))
    origin = (os.environ.get("SHOP_SCAN_ORIGIN") or os.environ.get("RENDER_EXTERNAL_URL")
              or f"http://127.0.0.1:{port}").rstrip("/")
    password = os.environ.get("SHOP_SCAN_PASSWORD")
    database_url = os.environ.get("DATABASE_URL")
    sqlite_path = os.environ.get("SHOP_SCAN_DB")
    local = host == "127.0.0.1" and origin.startswith("http://127.0.0.1:")
    if not local and (not password or not origin.startswith("https://") or not (database_url or sqlite_path)):
        raise SystemExit("Network mode requires SHOP_SCAN_PASSWORD, an HTTPS origin, and an explicit database.")
    if os.environ.get("RENDER") and not database_url:
        raise SystemExit("Render requires DATABASE_URL for durable storage.")
    if password and len(password) < 16:
        raise SystemExit("Use a password with at least 16 characters.")
    os.umask(0o077)
    try:
        store = PostgresStore(database_url) if database_url else Store(
            sqlite_path or Path.home() / ".shop-scan" / "shop.sqlite3"
        )
    except DATABASE_ERRORS as error:
        detail = str(error).lower()
        if "certificate" in detail or "ssl" in detail:
            problem = "Check the database TLS and certificate configuration."
        elif "password" in detail or "authentication" in detail:
            problem = "Check the Neon connection credentials."
        elif "timeout" in detail or "could not translate" in detail:
            problem = "Check that the configured database host is reachable."
        else:
            problem = "Check the database configuration and permissions."
        raise SystemExit(f"Could not initialize Shop Scan storage. {problem}") from None
    vision_account = os.environ.get("CLOUDFLARE_ACCOUNT_ID")
    if vision_account and not re.fullmatch(r"[0-9a-f]{32}", vision_account):
        raise SystemExit("CLOUDFLARE_ACCOUNT_ID must be a 32-character Cloudflare account ID.")
    app = create_app(store, origin, password, vision_account, os.environ.get("CLOUDFLARE_API_TOKEN"))
    uvicorn.run(app, host=host, port=port, proxy_headers=False, access_log=False)


if __name__ == "__main__":
    main()
