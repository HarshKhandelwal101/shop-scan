import io
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from store import InvalidRecord, Store
from vision import analyze


class ShopDatabaseTests(unittest.TestCase):
    def test_persists_reviewed_hindi_bill_inventory_and_catalog_after_reopening(self):
        with TemporaryDirectory() as directory:
            location = Path(directory) / "test.sqlite3"
            db = Store(location)
            db.add_item({"sku": "RICE-1", "name": "चावल", "barcode": "036000291452"})
            db.import_catalog({"items": [{"key": "vendor-rice", "name": "चावल", "source": "Test supplier"}]})
            db.add_bill({
                "date": "2026-12-26", "total": "240", "notes": "Reviewed",
                "lines": [{"name": "चावल", "quantity": "4", "unit": "kg", "unitPrice": "60", "amount": "240"}],
            })

            reopened = Store(location)
            self.assertEqual(reopened.list("items")[0]["sku"], "RICE-1")
            self.assertEqual(reopened.list("catalog")[0]["source"], "Test supplier")
            self.assertEqual(reopened.list("bills")[0]["lines"][0]["name"], "चावल")
            self.assertEqual(reopened.list("bills")[0]["total"], "240")
            with self.assertRaises(sqlite3.IntegrityError):
                reopened.add_item({"sku": "rIce-1", "name": "Duplicate"})
            with self.assertRaises(InvalidRecord):
                reopened.add_bill({"lines": [{"name": "चावल", "amount": "240.123"}]})


class VisionTests(unittest.TestCase):
    @patch("vision.urllib.request.urlopen")
    def test_hindi_bill_requests_structured_draft_without_saving_provider_response(self, urlopen):
        draft = {"date": None, "vendor": None, "reference": None, "total": "240", "notes": None,
                 "lines": [{"name": "चावल", "quantity": "4", "unit": "kg", "unitPrice": "60", "amount": "240"}]}
        urlopen.return_value = io.BytesIO(json.dumps({
            "status": "completed",
            "output": [{"content": [{"type": "output_text", "text": json.dumps(draft)}]}],
        }).encode())
        self.assertEqual(analyze("bill", "data:image/jpeg;base64,example", "dummy"), draft)
        request = urlopen.call_args.args[0]
        request_body = json.loads(request.data)
        self.assertFalse(request_body["store"])
        self.assertTrue(request_body["text"]["format"]["strict"])
        self.assertEqual(request_body["input"][0]["content"][0]["detail"], "original")
        self.assertIn("Devanagari", request_body["instructions"])
