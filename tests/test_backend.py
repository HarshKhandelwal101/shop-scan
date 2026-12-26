import io
import json
from pathlib import Path
import sqlite3
import sys
from tempfile import TemporaryDirectory
import unittest
from urllib.error import HTTPError
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "server"))

from store import InvalidRecord, Store
from vision import VisionError, analyze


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
    def test_hindi_bill_requests_an_editable_draft_from_cloudflare(self, urlopen):
        draft = {"date": None, "vendor": None, "reference": None, "total": "240", "notes": None,
                 "lines": [{"name": "चावल", "quantity": "4", "unit": "kg", "unitPrice": "60", "amount": "240"}]}
        urlopen.return_value = io.BytesIO(json.dumps({
            "choices": [{"message": {"content": json.dumps(draft)}, "finish_reason": "stop"}],
        }).encode())
        self.assertEqual(analyze("bill", "data:image/jpeg;base64,example", "test-account", "dummy"), draft)
        request = urlopen.call_args.args[0]
        request_body = json.loads(request.data)
        self.assertEqual(request.full_url, "https://api.cloudflare.com/client/v4/accounts/test-account/ai/v1/chat/completions")
        self.assertEqual(request_body["response_format"], {"type": "json_object"})
        self.assertFalse(request_body["chat_template_kwargs"]["enable_thinking"])
        self.assertEqual(request_body["messages"][1]["content"][1]["image_url"]["url"],
                         "data:image/jpeg;base64,example")
        self.assertIn("Devanagari", request_body["messages"][0]["content"])

    @patch("vision.urllib.request.urlopen")
    def test_name_recheck_returns_only_names_and_alignment_amounts(self, urlopen):
        response = {"lines": [{"name": "चीनी", "amount": "330", "quantity": "50"}], "total": "999"}
        urlopen.return_value = io.BytesIO(json.dumps({"choices": [{"message": {"content": response}}]}).encode())
        result = analyze("bill-names", "data:image/jpeg;base64,example", "test-account", "dummy")
        self.assertEqual(result, {"lines": [{"name": "चीनी", "amount": "330"}]})
        prompt = json.loads(urlopen.call_args.args[0].data)["messages"][0]["content"]
        self.assertIn("बूरा, चावल", prompt)
        self.assertIn("Do not substitute", prompt)

    @patch("vision.urllib.request.urlopen")
    def test_product_discards_unexpected_identifiers_and_keeps_missing_size_blank(self, urlopen):
        urlopen.return_value = io.BytesIO(json.dumps({"choices": [{
            "message": {"content": '{"brand":"Example","packSize":150,"barcode":"123456789"}'},
        }]}).encode())
        self.assertEqual(analyze("product", "data:image/jpeg;base64,example", "test-account", "dummy"),
                         {"name": None, "brand": "Example", "packSize": None, "category": None, "notes": None})

    @patch("vision.urllib.request.urlopen")
    def test_quota_failure_keeps_manual_entry_available(self, urlopen):
        urlopen.side_effect = HTTPError("https://api.cloudflare.com", 429, "Free allocation exhausted", {}, None)
        with self.assertRaises(VisionError) as result:
            analyze("bill", "data:image/jpeg;base64,example", "test-account", "dummy")
        self.assertEqual(result.exception.status, 429)
        self.assertIn("manually", str(result.exception))
