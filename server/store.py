"""SQLite and PostgreSQL storage for reviewed shop records."""

import base64
import binascii
from contextlib import closing
from datetime import date, datetime, timezone
from decimal import Decimal, InvalidOperation
import json
import sqlite3
from pathlib import Path
import re
import ssl
import unicodedata
from uuid import UUID, uuid4

import psycopg


DATABASE_ERRORS = (sqlite3.Error, psycopg.Error)
DUPLICATE_ERRORS = (sqlite3.IntegrityError, psycopg.errors.UniqueViolation)


class InvalidRecord(ValueError):
    pass


def string(value, limit, required=False):
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise InvalidRecord("Expected text in a record field.")
    value = value.strip()
    if len(value) > limit or (required and not value):
        raise InvalidRecord("A required field is blank or a field is too long.")
    return value


def image_data(value):
    if not isinstance(value, str) or not value.startswith("data:image/jpeg;base64,"):
        raise InvalidRecord("Choose a valid JPEG image.")
    try:
        content = base64.b64decode(value.split(",", 1)[1], validate=True)
    except binascii.Error as error:
        raise InvalidRecord("The image could not be decoded.") from error
    if not content.startswith(b"\xff\xd8\xff") or len(content) > 5_000_000:
        raise InvalidRecord("Choose a JPEG under 5 MB.")
    return content


def decimal_text(value, places):
    value = string(value, 25)
    if not value:
        return ""
    if not re.fullmatch(r"[0-9]+(?:\.[0-9]{1," + str(places) + r"})?", value):
        raise InvalidRecord("Use a positive number or zero with the allowed decimal precision.")
    try:
        amount = Decimal(value)
    except InvalidOperation as error:
        raise InvalidRecord("Invalid number.") from error
    if amount > 99_999_999:
        raise InvalidRecord("A bill value is too large.")
    return value


def added_at(value):
    value = string(value, 40)
    if not value:
        return datetime.now(timezone.utc).isoformat()
    try:
        timestamp = datetime.fromisoformat(value)
        if timestamp.tzinfo is None:
            raise ValueError("Time zone is required.")
        return timestamp.astimezone(timezone.utc).isoformat()
    except (ValueError, OverflowError) as error:
        raise InvalidRecord("A saved timestamp is invalid.") from error


class Store:
    backend = "sqlite"
    photo_type = "BLOB"
    placeholder = "?"

    def __init__(self, path):
        self.path = Path(path)
        self.path.parent.mkdir(parents=True, exist_ok=True)
        with closing(self.connect()) as db, db:
            db.execute("PRAGMA journal_mode=WAL")
            self.create_tables(db)

    def create_tables(self, db):
        db.execute(f"""CREATE TABLE IF NOT EXISTS items (
            key TEXT PRIMARY KEY, barcode TEXT UNIQUE, data TEXT NOT NULL, photo {self.photo_type}
        )""")
        db.execute("CREATE TABLE IF NOT EXISTS bills (id TEXT PRIMARY KEY, data TEXT NOT NULL)")
        db.execute("CREATE TABLE IF NOT EXISTS catalog (key TEXT PRIMARY KEY, data TEXT NOT NULL)")

    def connect(self):
        return sqlite3.connect(self.path, timeout=8)

    def list(self, table):
        if table not in ("items", "catalog", "bills"):
            raise ValueError("Unsupported collection.")
        select = (
            "SELECT data, photo IS NOT NULL FROM items"
            if table == "items" else "SELECT data, 0 FROM " + table
        )
        with closing(self.connect()) as db:
            values = []
            for content, has_photo in db.execute(select):
                record = json.loads(content)
                if has_photo:
                    from urllib.parse import quote
                    record["photoUrl"] = "./api/item-photo/" + quote(record["key"], safe="")
                values.append(record)
            return values

    def photo(self, key):
        with closing(self.connect()) as db:
            row = db.execute(f"SELECT photo FROM items WHERE key = {self.placeholder}", (key,)).fetchone()
        return row[0] if row else None

    def add_item(self, body):
        item = {
            "sku": string(body.get("sku"), 80, True), "name": string(body.get("name"), 150, True),
            "brand": string(body.get("brand"), 80), "packSize": string(body.get("packSize"), 50),
            "category": string(body.get("category"), 80), "barcode": string(body.get("barcode"), 128),
            "addedAt": added_at(body.get("addedAt")),
        }
        item["key"] = unicodedata.normalize("NFKC", item["sku"]).lower()
        photo = image_data(body["photo"]) if body.get("photo") else None
        params = ", ".join([self.placeholder] * 4)
        with closing(self.connect()) as db, db:
            db.execute(f"INSERT INTO items VALUES ({params})",
                       (item["key"], item["barcode"] or None, json.dumps(item, ensure_ascii=False), photo))

    def add_bill(self, body):
        supplied_id = string(body.get("id"), 36)
        try:
            bill_id = str(UUID(supplied_id)) if supplied_id else str(uuid4())
        except ValueError as error:
            raise InvalidRecord("A saved bill ID is invalid.") from error
        vendor = string(body.get("vendor"), 120)
        reference = string(body.get("reference"), 90)
        day = string(body.get("date"), 10)
        if day:
            try:
                if date.fromisoformat(day).isoformat() != day:
                    raise ValueError("Invalid format")
            except ValueError as error:
                raise InvalidRecord("Enter a valid bill date.") from error
        rows = body.get("lines")
        if not isinstance(rows, list) or not 1 <= len(rows) <= 100 or not all(isinstance(row, dict) for row in rows):
            raise InvalidRecord("A bill must have between 1 and 100 line items.")
        lines = [{
            "name": string(row.get("name"), 160, True), "unit": string(row.get("unit"), 30),
            "quantity": decimal_text(row.get("quantity"), 3), "unitPrice": decimal_text(row.get("unitPrice"), 2),
            "amount": decimal_text(row.get("amount"), 2),
        } for row in rows]
        bill = {
            "id": bill_id, "date": day, "vendor": vendor, "reference": reference,
            "total": decimal_text(body.get("total"), 2), "lines": lines, "notes": string(body.get("notes"), 400),
            "addedAt": added_at(body.get("addedAt")),
        }
        with closing(self.connect()) as db, db:
            db.execute(f"INSERT INTO bills VALUES ({self.placeholder}, {self.placeholder})",
                       (bill["id"], json.dumps(bill, ensure_ascii=False)))

    def import_catalog(self, body):
        rows = body.get("items")
        if not isinstance(rows, list) or not 1 <= len(rows) <= 5000 or not all(isinstance(row, dict) for row in rows):
            raise InvalidRecord("Select a catalog with 1 to 5,000 rows.")
        values = [{
            field: string(row.get(field), limit, field in ("key", "name"))
            for field, limit in (("key", 650), ("name", 150), ("sku", 80), ("barcode", 128), ("brand", 80),
                                 ("packSize", 50), ("category", 80), ("source", 120))
        } for row in rows]
        with closing(self.connect()) as db, db, closing(db.cursor()) as cursor:
            cursor.executemany(
                f"INSERT INTO catalog VALUES ({self.placeholder}, {self.placeholder}) "
                "ON CONFLICT(key) DO UPDATE SET data=excluded.data",
                ((row["key"], json.dumps(row, ensure_ascii=False)) for row in values),
            )


class PostgresStore(Store):
    backend = "postgres"
    photo_type = "BYTEA"
    placeholder = "%s"

    def __init__(self, database_url):
        self.database_url = database_url
        with self.connect() as db:
            self.create_tables(db)

    def connect(self):
        root_ca = ssl.get_default_verify_paths().cafile or "system"
        return psycopg.connect(self.database_url, connect_timeout=10, sslmode="verify-full",
                               sslrootcert=root_ca, prepare_threshold=None)
