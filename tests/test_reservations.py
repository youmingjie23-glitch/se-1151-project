import copy
import json
import unittest
from datetime import date, datetime, time, timedelta, timezone
from hashlib import sha256
from unittest.mock import patch
from urllib.parse import urlencode

import anyio

import auth
import main
import reservations


class FakeCursor:
    def __init__(self, rows):
        self._rows = rows

    def fetchone(self):
        return self._rows[0] if self._rows else None

    def fetchall(self):
        return list(self._rows)


class FakeDatabase:
    def __init__(self):
        self.room_required_items = []
        now = datetime.now(timezone.utc)
        self.users = {
            1: {
                "id": 1,
                "username": "admin1",
                "password_hash": auth.passwords.hash("admin-pass-12345"),
                "role": "admin",
                "status": "approved",
                "created_at": now,
                "reviewed_at": None,
                "reviewed_by": None,
            },
            2: {
                "id": 2,
                "username": "alice",
                "password_hash": auth.passwords.hash("alice-pass-12345"),
                "role": "user",
                "status": "approved",
                "created_at": now,
                "reviewed_at": now,
                "reviewed_by": 1,
            },
            3: {
                "id": 3,
                "username": "bob",
                "password_hash": auth.passwords.hash("bob-pass-123456"),
                "role": "user",
                "status": "approved",
                "created_at": now,
                "reviewed_at": now,
                "reviewed_by": 1,
            },
        }
        self.auth_sessions = {}
        self.rooms = {
            1: {"id": 1, "code": "CM101", "name": "管院 CM101 研討室", "capacity": 40},
            2: {"id": 2, "code": "CM202", "name": "管院 CM202 個案教室", "capacity": 60},
        }
        self.items = {
            1: {"id": 1, "name": "無線麥克風組", "total_quantity": 5, "is_active": True},
            2: {"id": 2, "name": "HDMI 轉接線", "total_quantity": 3, "is_active": True},
            3: {"id": 3, "name": "停用舊型轉接頭", "total_quantity": 2, "is_active": False},
        }
        self.reservations = {}
        self.reservation_items = []
        self._seq = {"items": 4, "reservations": 1}

    def snapshot(self):
        return copy.deepcopy(
            (
                self.users,
                self.auth_sessions,
                self.rooms,
                self.items,
                self.reservations,
                self.reservation_items,
                self._seq,
            )
        )

    def restore(self, snap):
        (
            self.users,
            self.auth_sessions,
            self.rooms,
            self.items,
            self.reservations,
            self.reservation_items,
            self._seq,
        ) = snap

    def execute(self, query: str, params: tuple = ()):
        sql = " ".join(query.split())
        now = datetime.now(timezone.utc)

        # Auth queries
        if "FROM auth_sessions AS s JOIN users AS u" in sql:
            token_hash = params[0]
            sess = self.auth_sessions.get(token_hash)
            if sess and sess["expires_at"] > now:
                user = self.users.get(sess["user_id"])
                if user and user["status"] == "approved":
                    return FakeCursor(
                        [
                            {
                                k: user[k]
                                for k in (
                                    "id",
                                    "username",
                                    "role",
                                    "status",
                                    "created_at",
                                    "reviewed_at",
                                    "reviewed_by",
                                )
                            }
                        ]
                    )
            return FakeCursor([])

        if sql == "SELECT id, password_hash, status FROM users WHERE username = %s":
            for user in self.users.values():
                if user["username"] == params[0]:
                    return FakeCursor(
                        [
                            {
                                "id": user["id"],
                                "password_hash": user["password_hash"],
                                "status": user["status"],
                            }
                        ]
                    )
            return FakeCursor([])

        if sql == "DELETE FROM auth_sessions WHERE expires_at <= now()":
            expired = [k for k, v in self.auth_sessions.items() if v["expires_at"] <= now]
            for k in expired:
                del self.auth_sessions[k]
            return FakeCursor([])

        if sql.startswith("INSERT INTO auth_sessions"):
            token_hash, user_id = params
            user = self.users.get(user_id)
            if user and user["status"] == "approved":
                expires_at = now + timedelta(hours=8)
                self.auth_sessions[token_hash] = {
                    "token_hash": token_hash,
                    "user_id": user_id,
                    "expires_at": expires_at,
                }
                return FakeCursor([{"expires_at": expires_at}])
            return FakeCursor([])

        if sql == "DELETE FROM auth_sessions WHERE token_hash = %s":
            self.auth_sessions.pop(params[0], None)
            return FakeCursor([])

        if sql == "SELECT id, code, name, capacity FROM rooms ORDER BY code":
            rows = sorted(self.rooms.values(), key=lambda r: r["code"])
            return FakeCursor([dict(r) for r in rows])

        # Reservations module queries
        if sql == "SELECT id, name, total_quantity, is_active, dedicated_room_id, is_room_key FROM items ORDER BY id":
            return FakeCursor([dict(v) for v in sorted(self.items.values(), key=lambda i: i["id"])])

        if sql.startswith("SELECT id, name, total_quantity, is_active FROM items WHERE is_active = true AND dedicated_room_id IS NULL"):
            required_ids = {row["item_id"] for row in self.room_required_items}
            rows = [
                dict(item) for item in self.items.values()
                if item["is_active"] and item.get("dedicated_room_id") is None
                and item["id"] not in required_ids
            ]
            rows.sort(key=lambda i: i["id"])
            return FakeCursor(rows)

        if sql.startswith("INSERT INTO items"):
            name, total_quantity, is_active, dedicated_room_id = params
            if any(it["name"] == name for it in self.items.values()):
                return FakeCursor([])
            new_id = self._seq["items"]
            self._seq["items"] += 1
            item = {
                "id": new_id,
                "name": name,
                "total_quantity": total_quantity,
                "is_active": is_active,
                "dedicated_room_id": dedicated_room_id,
            }
            self.items[new_id] = item
            return FakeCursor([dict(item)])

        if sql.startswith("INSERT INTO item_stock_changes"):
            return FakeCursor([])

        if sql.startswith("SELECT item_id, room_id, quantity FROM room_required_items"):
            room_id, item_ids = params
            return FakeCursor([
                row for row in self.room_required_items
                if row["room_id"] == room_id or row["item_id"] in item_ids
            ])

        if sql.startswith("SELECT id, code, name, capacity FROM rooms WHERE id = %s"):
            room = self.rooms.get(params[0])
            return FakeCursor([dict(room)] if room else [])

        if sql.startswith("SELECT id FROM rooms WHERE id = %s"):
            room = self.rooms.get(params[0])
            return FakeCursor([{"id": room["id"]}] if room else [])

        if sql.startswith("SELECT id, class_date, start_time, end_time, semester_series_id FROM course_schedules"):
            return FakeCursor([])

        if sql.startswith("SELECT id, user_id, reservation_date, start_time, end_time, checked_out_at, returned_at FROM reservations"):
            room_id, monday, sunday = params
            rows = [
                {
                    "id": r["id"],
                    "user_id": r["user_id"],
                    "reservation_date": r["reservation_date"],
                    "start_time": r["start_time"],
                    "end_time": r["end_time"],
                    "checked_out_at": r["checked_out_at"],
                    "returned_at": r["returned_at"],
                }
                for r in self.reservations.values()
                if r["room_id"] == room_id
                and r["status"] == "approved"
                and monday <= r["reservation_date"] <= sunday
            ]
            rows.sort(key=lambda r: (r["reservation_date"], r["start_time"], r["id"]))
            return FakeCursor(rows)

        if sql.startswith((
            "SELECT id, name, total_quantity, is_active FROM items WHERE id = ANY(%s)",
            "SELECT id, name, total_quantity, is_active, dedicated_room_id FROM items WHERE id = ANY(%s)",
        )):
            wanted = set(params[0])
            rows = [dict(v) for k, v in self.items.items() if k in wanted]
            rows.sort(key=lambda i: i["id"])
            return FakeCursor(rows)

        if sql.startswith("INSERT INTO reservations"):
            user_id, room_id, res_date, start_t, end_t, purpose = params
            new_id = self._seq["reservations"]
            self._seq["reservations"] += 1
            self.reservations[new_id] = {
                "id": new_id,
                "user_id": user_id,
                "room_id": room_id,
                "reservation_date": res_date,
                "start_time": start_t,
                "end_time": end_t,
                "purpose": purpose,
                "status": "pending",
                "review_comment": None,
                "reviewed_by": None,
                "reviewed_at": None,
                "checked_out_at": None,
                "checked_out_by": None,
                "returned_at": None,
                "returned_by": None,
                "created_at": now,
            }
            return FakeCursor([{"id": new_id}])

        if sql.startswith("INSERT INTO reservation_items"):
            reservation_id, item_id, quantity = params
            self.reservation_items.append(
                {"reservation_id": reservation_id, "item_id": item_id, "quantity": quantity}
            )
            return FakeCursor([])

        if "FROM reservations AS r JOIN users AS u ON u.id = r.user_id" in sql:
            rows = list(self.reservations.values())
            idx = 0
            if "WHERE r.id = %s" in sql:
                rid = params[0]
                rows = [r for r in rows if r["id"] == rid]
            elif "WHERE r.user_id = %s" in sql:
                uid = params[0]
                rows = [r for r in rows if r["user_id"] == uid]
                if "AND r.status = %s" in sql:
                    rows = [r for r in rows if r["status"] == params[1]]
            elif "WHERE r.status = 'pending'" in sql:
                rows = [r for r in rows if r["status"] == "pending"]
            elif "WHERE r.status = 'approved' AND r.checked_out_at IS NULL" in sql:
                rows = [
                    r for r in rows if r["status"] == "approved" and r["checked_out_at"] is None
                ]
            elif "WHERE r.status = 'approved' AND r.checked_out_at IS NOT NULL AND r.returned_at IS NULL" in sql:
                rows = [
                    r
                    for r in rows
                    if r["status"] == "approved"
                    and r["checked_out_at"] is not None
                    and r["returned_at"] is None
                ]
            elif "WHERE 1=1" in sql:
                if "r.status = %s" in sql:
                    rows = [r for r in rows if r["status"] == params[idx]]
                    idx += 1
                if "r.room_id = %s" in sql:
                    rows = [r for r in rows if r["room_id"] == params[idx]]
                    idx += 1
                if "r.user_id = %s" in sql:
                    rows = [r for r in rows if r["user_id"] == params[idx]]
                    idx += 1
                if "r.reservation_date >= %s" in sql:
                    rows = [r for r in rows if r["reservation_date"] >= params[idx]]
                    idx += 1
                if "r.reservation_date <= %s" in sql:
                    rows = [r for r in rows if r["reservation_date"] <= params[idx]]
                    idx += 1

            enriched = []
            for r in rows:
                u = self.users[r["user_id"]]
                rm = self.rooms[r["room_id"]]
                rev = self.users.get(r["reviewed_by"]) if r["reviewed_by"] else None
                co = self.users.get(r["checked_out_by"]) if r["checked_out_by"] else None
                ret = self.users.get(r["returned_by"]) if r["returned_by"] else None
                enriched.append(
                    {
                        **r,
                        "username": u["username"],
                        "room_code": rm["code"],
                        "room_name": rm["name"],
                        "reviewed_by_username": rev["username"] if rev else None,
                        "checked_out_by_username": co["username"] if co else None,
                        "returned_by_username": ret["username"] if ret else None,
                    }
                )

            if "ORDER BY r.created_at DESC, r.id DESC" in sql:
                enriched.sort(key=lambda x: (x["created_at"], x["id"]), reverse=True)
            elif "ORDER BY r.reservation_date ASC, r.start_time ASC, r.id ASC" in sql:
                enriched.sort(key=lambda x: (x["reservation_date"], x["start_time"], x["id"]))
            else:
                enriched.sort(
                    key=lambda x: (x["reservation_date"], x["start_time"], x["id"]), reverse=True
                )
            return FakeCursor(enriched)

        if "FROM reservation_items AS ri JOIN items AS i" in sql:
            wanted = set(params[0])
            rows = [
                {
                    "reservation_id": ri["reservation_id"],
                    "item_id": ri["item_id"],
                    "item_name": self.items[ri["item_id"]]["name"],
                    "quantity": ri["quantity"],
                }
                for ri in self.reservation_items
                if ri["reservation_id"] in wanted
            ]
            rows.sort(key=lambda x: (x["reservation_id"], x["item_id"]))
            return FakeCursor(rows)

        if sql == "SELECT id, room_id, reservation_date, start_time, end_time, status FROM reservations WHERE id = %s FOR UPDATE":
            r = self.reservations.get(params[0])
            if not r:
                return FakeCursor([])
            return FakeCursor(
                [
                    {
                        k: r[k]
                        for k in (
                            "id",
                            "room_id",
                            "reservation_date",
                            "start_time",
                            "end_time",
                            "status",
                        )
                    }
                ]
            )

        if sql.startswith("SELECT id FROM reservations WHERE id <> %s AND room_id = %s AND status = 'approved'"):
            rid, room_id, res_date, end_t, start_t = params
            for r in self.reservations.values():
                if (
                    r["id"] != rid
                    and r["room_id"] == room_id
                    and r["status"] == "approved"
                    and r["reservation_date"] == res_date
                    and r["start_time"] < end_t
                    and r["end_time"] > start_t
                ):
                    return FakeCursor([{"id": r["id"]}])
            return FakeCursor([])

        if sql == "SELECT item_id, quantity FROM reservation_items WHERE reservation_id = %s ORDER BY item_id":
            rows = [
                {"item_id": ri["item_id"], "quantity": ri["quantity"]}
                for ri in self.reservation_items
                if ri["reservation_id"] == params[0]
            ]
            rows.sort(key=lambda x: x["item_id"])
            return FakeCursor(rows)

        if "FROM reservation_items AS ri JOIN reservations AS r ON r.id = ri.reservation_id" in sql:
            rid, res_date, end_t, start_t, item_ids = params
            item_id_set = set(item_ids)
            rows = []
            for ri in self.reservation_items:
                if ri["item_id"] not in item_id_set:
                    continue
                r = self.reservations[ri["reservation_id"]]
                if (
                    r["id"] != rid
                    and r["status"] == "approved"
                    and r["returned_at"] is None
                    and r["reservation_date"] == res_date
                    and r["start_time"] < end_t
                    and r["end_time"] > start_t
                ):
                    rows.append(
                        {
                            "item_id": ri["item_id"],
                            "start_time": r["start_time"],
                            "end_time": r["end_time"],
                            "quantity": ri["quantity"],
                        }
                    )
            return FakeCursor(rows)

        if sql.startswith("UPDATE reservations SET status = %s"):
            status, comment, admin_id, rid = params
            r = self.reservations.get(rid)
            if r and r["status"] == "pending":
                r["status"] = status
                r["review_comment"] = comment
                r["reviewed_by"] = admin_id
                r["reviewed_at"] = now
                return FakeCursor([{"id": rid}])
            return FakeCursor([])

        if sql.startswith("SELECT id FROM items WHERE dedicated_room_id = %s AND is_room_key"):
            return FakeCursor([
                {"id": item["id"]}
                for item in self.items.values()
                if item.get("is_room_key") and item.get("dedicated_room_id") == params[0]
            ])

        if sql in (
            "SELECT id, status, checked_out_at, returned_at FROM reservations WHERE id = %s FOR UPDATE",
            "SELECT id, room_id, status, checked_out_at, returned_at FROM reservations WHERE id = %s FOR UPDATE",
        ):
            r = self.reservations.get(params[0])
            if not r:
                return FakeCursor([])
            return FakeCursor(
                [
                    {
                        k: r[k]
                        for k in ("id", "room_id", "status", "checked_out_at", "returned_at")
                    }
                ]
            )

        if sql.startswith("UPDATE reservations SET checked_out_at = now()"):
            admin_id, rid = params
            r = self.reservations.get(rid)
            if r and r["status"] == "approved" and r["checked_out_at"] is None:
                r["checked_out_at"] = now
                r["checked_out_by"] = admin_id
                return FakeCursor([{"id": rid}])
            return FakeCursor([])

        if sql.startswith("UPDATE reservations SET returned_at = now()"):
            admin_id, rid = params
            r = self.reservations.get(rid)
            if (
                r
                and r["status"] == "approved"
                and r["checked_out_at"] is not None
                and r["returned_at"] is None
            ):
                r["returned_at"] = now
                r["returned_by"] = admin_id
                return FakeCursor([{"id": rid}])
            return FakeCursor([])

        raise AssertionError(f"Unhandled mock SQL: {sql}")


class FakeConnection:
    def __init__(self, db: FakeDatabase):
        self._db = db
        self._snap = None

    def __enter__(self):
        self._snap = self._db.snapshot()
        return self._db

    def __exit__(self, exc_type, exc_val, exc_tb):
        if exc_type is not None:
            self._db.restore(self._snap)
        return False


async def asgi_request(
    method: str,
    path: str,
    *,
    json_body=None,
    token: str | None = None,
    query: dict | None = None,
):
    query_string = urlencode(query, doseq=True).encode("utf-8") if query else b""
    headers = [(b"host", b"testserver")]
    body = b""
    if json_body is not None:
        body = json.dumps(json_body).encode("utf-8")
        headers.append((b"content-type", b"application/json"))
    if token:
        headers.append((b"authorization", f"Bearer {token}".encode("utf-8")))

    scope = {
        "type": "http",
        "asgi": {"version": "3.0"},
        "http_version": "1.1",
        "method": method.upper(),
        "scheme": "http",
        "path": path,
        "raw_path": path.encode("utf-8"),
        "query_string": query_string,
        "headers": headers,
        "client": ("127.0.0.1", 50000),
        "server": ("testserver", 80),
    }

    sent = False
    done_event = anyio.Event()
    status_code = 500
    resp_headers = {}
    chunks = []

    async def receive():
        nonlocal sent
        if not sent:
            sent = True
            return {"type": "http.request", "body": body, "more_body": False}
        await done_event.wait()
        return {"type": "http.disconnect"}

    async def send(message):
        nonlocal status_code, resp_headers
        if message["type"] == "http.response.start":
            status_code = message["status"]
            resp_headers = {
                k.decode("latin1").lower(): v.decode("latin1")
                for k, v in message.get("headers", [])
            }
        elif message["type"] == "http.response.body":
            chunks.append(message.get("body", b""))
            if not message.get("more_body", False):
                done_event.set()

    try:
        await main.app(scope, receive, send)
    finally:
        done_event.set()
    raw_body = b"".join(chunks)
    parsed = None
    if raw_body and resp_headers.get("content-type", "").startswith("application/json"):
        parsed = json.loads(raw_body.decode("utf-8"))
    return status_code, parsed, raw_body.decode("utf-8", errors="replace"), resp_headers


class ReservationsTestCase(unittest.TestCase):
    def setUp(self):
        self.db = FakeDatabase()
        self.patch_auth = patch.object(auth, "connect", side_effect=lambda: FakeConnection(self.db))
        self.patch_res = patch.object(
            reservations, "connect", side_effect=lambda: FakeConnection(self.db)
        )
        self.patch_auth.start()
        self.patch_res.start()

        self.admin_token = self._login("admin1", "admin-pass-12345")
        self.alice_token = self._login("alice", "alice-pass-12345")
        self.bob_token = self._login("bob", "bob-pass-123456")

    def tearDown(self):
        self.patch_auth.stop()
        self.patch_res.stop()

    def request(self, method: str, path: str, **kwargs):
        return anyio.run(lambda: asgi_request(method, path, **kwargs))

    def _login(self, username: str, password: str) -> str:
        status, data, _, _ = self.request(
            "POST",
            "/auth/login",
            json_body={"username": username, "password": password},
        )
        self.assertEqual(status, 200)
        return data["access_token"]

    def _create_reservation(self, token: str, **overrides):
        payload = {
            "room_id": 1,
            "reservation_date": "2026-12-09",
            "start_time": "09:00",
            "end_time": "11:00",
            "purpose": "專題討論",
            "items": [{"item_id": 1, "quantity": 2}, {"item_id": 2, "quantity": 1}],
        }
        payload.update(overrides)
        return self.request("POST", "/reservations", json_body=payload, token=token)

    def test_unauthenticated_access_rejected(self):
        for method, path in [
            ("GET", "/reservations/items"),
            ("GET", "/reservations/weekly?room_id=1"),
            ("POST", "/reservations"),
            ("GET", "/reservations/my"),
            ("GET", "/reservations/admin/pending"),
        ]:
            status, _, _, _ = self.request(method, path)
            self.assertEqual(status, 401, f"Expected 401 for {method} {path}")

    def test_non_admin_cannot_perform_admin_actions(self):
        status, data, _, _ = self._create_reservation(self.alice_token)
        self.assertEqual(status, 201)
        rid = data["id"]

        for method, path, body in [
            ("GET", "/reservations/admin/pending", None),
            ("GET", "/reservations/admin/checkout-pending", None),
            ("GET", "/reservations/admin/return-pending", None),
            ("GET", "/reservations/admin/all", None),
            ("POST", "/reservations/items", {"name": "雷射筆", "total_quantity": 3}),
            ("PATCH", f"/reservations/{rid}/review", {"status": "approved"}),
            ("PATCH", f"/reservations/{rid}/checkout", None),
            ("PATCH", f"/reservations/{rid}/return", None),
        ]:
            code, _, _, _ = self.request(method, path, json_body=body, token=self.alice_token)
            self.assertEqual(code, 403, f"Expected 403 for {method} {path}")

    def test_user_cannot_read_other_users_private_records_or_spoof_user_id(self):
        # Cannot spoof user_id or status
        code, _, _, _ = self.request(
            "POST",
            "/reservations",
            json_body={
                "user_id": 3,
                "room_id": 1,
                "reservation_date": "2026-12-09",
                "start_time": "09:00",
                "end_time": "11:00",
                "items": [],
            },
            token=self.alice_token,
        )
        self.assertEqual(code, 422)

        code, created, _, _ = self._create_reservation(self.alice_token)
        self.assertEqual(code, 201)
        self.assertEqual(created["user_id"], 2)
        self.assertEqual(created["status"], "pending")

        # Bob cannot view Alice's reservation detail
        code, _, _, _ = self.request(
            "GET", f"/reservations/{created['id']}", token=self.bob_token
        )
        self.assertEqual(code, 403)

        # Bob's /my list does not include Alice's reservation
        code, bob_list, _, _ = self.request("GET", "/reservations/my", token=self.bob_token)
        self.assertEqual(code, 200)
        self.assertEqual(bob_list, [])

    def test_invalid_inputs_and_nonexistent_or_inactive_resources(self):
        # start_time >= end_time
        code, _, _, _ = self._create_reservation(
            self.alice_token, start_time="11:00", end_time="11:00"
        )
        self.assertEqual(code, 422)

        code, _, _, _ = self._create_reservation(
            self.alice_token, start_time="13:00", end_time="11:00"
        )
        self.assertEqual(code, 422)

        # quantity <= 0
        code, _, _, _ = self._create_reservation(
            self.alice_token, items=[{"item_id": 1, "quantity": 0}]
        )
        self.assertEqual(code, 422)

        # duplicate item_id in payload
        code, _, _, _ = self._create_reservation(
            self.alice_token,
            items=[{"item_id": 1, "quantity": 1}, {"item_id": 1, "quantity": 1}],
        )
        self.assertEqual(code, 400)

        # nonexistent room
        code, _, _, _ = self._create_reservation(self.alice_token, room_id=999)
        self.assertEqual(code, 404)

        # nonexistent item
        code, _, _, _ = self._create_reservation(
            self.alice_token, items=[{"item_id": 999, "quantity": 1}]
        )
        self.assertEqual(code, 404)

        # inactive item
        code, _, _, _ = self._create_reservation(
            self.alice_token, items=[{"item_id": 3, "quantity": 1}]
        )
        self.assertEqual(code, 400)

        # quantity > total_quantity
        code, _, _, _ = self._create_reservation(
            self.alice_token, items=[{"item_id": 1, "quantity": 99}]
        )
        self.assertEqual(code, 409)

    def test_required_equipment_is_added_server_side_and_cannot_be_added_to_other_rooms(self):
        self.db.items[2]["dedicated_room_id"] = 1
        self.db.room_required_items.append({"room_id": 1, "item_id": 2, "quantity": 1})

        status, items, _, _ = self.request("GET", "/reservations/items", token=self.alice_token)
        self.assertEqual(status, 200)
        self.assertEqual({item["id"] for item in items}, {1})

        status, reservation, _, _ = self._create_reservation(
            self.alice_token, items=[{"item_id": 1, "quantity": 2}]
        )
        self.assertEqual(status, 201)
        self.assertEqual({(item["item_id"], item["quantity"]) for item in reservation["items"]}, {(1, 2), (2, 1)})

        status, _, _, _ = self._create_reservation(
            self.alice_token, room_id=2, items=[{"item_id": 2, "quantity": 1}]
        )
        self.assertEqual(status, 400)

    def test_room_overlap_and_adjacent_slots_approval(self):
        _, r1, _, _ = self._create_reservation(
            self.alice_token, start_time="09:00", end_time="11:00", items=[]
        )
        _, r2, _, _ = self._create_reservation(
            self.bob_token, start_time="10:00", end_time="12:00", items=[]
        )
        _, r3, _, _ = self._create_reservation(
            self.bob_token, start_time="11:00", end_time="13:00", items=[]
        )

        # Approve r1
        code, _, _, _ = self.request(
            "PATCH",
            f"/reservations/{r1['id']}/review",
            json_body={"status": "approved", "review_comment": "OK"},
            token=self.admin_token,
        )
        self.assertEqual(code, 200)

        # Overlapping r2 must fail with 409
        code, _, _, _ = self.request(
            "PATCH",
            f"/reservations/{r2['id']}/review",
            json_body={"status": "approved"},
            token=self.admin_token,
        )
        self.assertEqual(code, 409)

        # Adjacent r3 (11:00-13:00) must succeed
        code, _, _, _ = self.request(
            "PATCH",
            f"/reservations/{r3['id']}/review",
            json_body={"status": "approved"},
            token=self.admin_token,
        )
        self.assertEqual(code, 200)

    def test_item_stock_conflict_across_rooms_and_peak_calculation(self):
        # Item 1 has total_quantity = 5
        # R1 (Room 1, 09:00-10:00, qty 3) -> approve
        _, r1, _, _ = self._create_reservation(
            self.alice_token,
            room_id=1,
            start_time="09:00",
            end_time="10:00",
            items=[{"item_id": 1, "quantity": 3}],
        )
        # R2 (Room 1, 11:00-12:00, qty 3) -> approve (disjoint time from R1 in same room)
        _, r2, _, _ = self._create_reservation(
            self.bob_token,
            room_id=1,
            start_time="11:00",
            end_time="12:00",
            items=[{"item_id": 1, "quantity": 3}],
        )
        # R3 (Room 2, 09:30-11:30, qty 2) -> peak is max(3, 3)=3, 3+2=5 <= 5 -> should succeed!
        _, r3, _, _ = self._create_reservation(
            self.alice_token,
            room_id=2,
            start_time="09:30",
            end_time="11:30",
            items=[{"item_id": 1, "quantity": 2}],
        )
        # R4 (Room 2, 10:00-10:30, qty 1) -> disjoint from R3 on Room 2? No, overlaps R3 on Room 2!
        # Use non-overlapping Room 2? Wait: test item conflict by approving R4 on a new Room 3!
        self.db.rooms[3] = {"id": 3, "code": "CM305", "name": "管院 CM305 會議室", "capacity": 20}
        _, r4, _, _ = self._create_reservation(
            self.bob_token,
            room_id=3,
            start_time="09:30",
            end_time="10:30",
            items=[{"item_id": 1, "quantity": 1}],
        )

        for rid in (r1["id"], r2["id"], r3["id"]):
            code, _, _, _ = self.request(
                "PATCH",
                f"/reservations/{rid}/review",
                json_body={"status": "approved"},
                token=self.admin_token,
            )
            self.assertEqual(code, 200)

        code, _, _, _ = self.request(
            "PATCH",
            f"/reservations/{r4['id']}/review",
            json_body={"status": "approved"},
            token=self.admin_token,
        )
        self.assertEqual(code, 409)

    def test_state_transition_guards_and_full_lifecycle(self):
        code, created, _, _ = self._create_reservation(self.alice_token)
        self.assertEqual(code, 201)
        rid = created["id"]

        # Cannot checkout or return before approval
        c1, _, _, _ = self.request("PATCH", f"/reservations/{rid}/checkout", token=self.admin_token)
        c2, _, _, _ = self.request("PATCH", f"/reservations/{rid}/return", token=self.admin_token)
        self.assertEqual(c1, 409)
        self.assertEqual(c2, 409)

        # Approve
        c3, reviewed, _, _ = self.request(
            "PATCH",
            f"/reservations/{rid}/review",
            json_body={"status": "approved", "review_comment": "準時歸還"},
            token=self.admin_token,
        )
        self.assertEqual(c3, 200)
        self.assertEqual(reviewed["status"], "approved")
        self.assertEqual(reviewed["reviewed_by_username"], "admin1")

        # Cannot double-review
        c4, _, _, _ = self.request(
            "PATCH",
            f"/reservations/{rid}/review",
            json_body={"status": "rejected", "review_comment": "改主意"},
            token=self.admin_token,
        )
        self.assertEqual(c4, 409)

        # Cannot return before checkout
        c5, _, _, _ = self.request("PATCH", f"/reservations/{rid}/return", token=self.admin_token)
        self.assertEqual(c5, 409)

        # Weekly schedule (checked by Bob) shows approved slot without Alice's private fields
        c_week, week_data, _, _ = self.request(
            "GET",
            "/reservations/weekly",
            query={"room_id": 1, "week_start": "2026-12-09"},
            token=self.bob_token,
        )
        self.assertEqual(c_week, 200)
        self.assertEqual(week_data["week_start"], "2026-12-07")
        self.assertEqual(week_data["week_end"], "2026-12-13")
        self.assertEqual(len(week_data["days"]), 7)
        wednesday = week_data["days"][2]
        self.assertEqual(wednesday["date"], "2026-12-09")
        self.assertEqual(len(wednesday["slots"]), 1)
        slot = wednesday["slots"][0]
        self.assertFalse(slot["is_mine"])
        self.assertNotIn("username", slot)
        self.assertNotIn("user_id", slot)
        self.assertNotIn("purpose", slot)

        # Checkout
        c6, checked_out, _, _ = self.request(
            "PATCH", f"/reservations/{rid}/checkout", token=self.admin_token
        )
        self.assertEqual(c6, 200)
        self.assertIsNotNone(checked_out["checked_out_at"])
        self.assertEqual(checked_out["checked_out_by_username"], "admin1")

        # Cannot double-checkout
        c7, _, _, _ = self.request(
            "PATCH", f"/reservations/{rid}/checkout", token=self.admin_token
        )
        self.assertEqual(c7, 409)

        # Return
        c8, returned, _, _ = self.request(
            "PATCH", f"/reservations/{rid}/return", token=self.admin_token
        )
        self.assertEqual(c8, 200)
        self.assertIsNotNone(returned["returned_at"])
        self.assertEqual(returned["returned_by_username"], "admin1")

        # Cannot double-return
        c9, _, _, _ = self.request(
            "PATCH", f"/reservations/{rid}/return", token=self.admin_token
        )
        self.assertEqual(c9, 409)

        # Alice sees full details in /my; Admin sees in /admin/all
        c_my, my_rows, _, _ = self.request("GET", "/reservations/my", token=self.alice_token)
        self.assertEqual(c_my, 200)
        self.assertEqual(len(my_rows), 1)
        self.assertEqual(my_rows[0]["review_comment"], "準時歸還")
        self.assertEqual(len(my_rows[0]["items"]), 2)

        c_all, all_rows, _, _ = self.request("GET", "/reservations/admin/all", token=self.admin_token)
        self.assertEqual(c_all, 200)
        self.assertEqual(len(all_rows), 1)

    def test_ui_and_root_endpoints(self):
        c_root, root_json, _, _ = self.request("GET", "/")
        self.assertEqual(c_root, 200)
        self.assertEqual(root_json, {"message": "FastAPI 啟動成功"})

        c_ui, _, ui_html, _ = self.request("GET", "/ui")
        self.assertEqual(c_ui, 200)
        self.assertIn("空間／物品預約借用系統", ui_html)

        c_js, _, _, _ = self.request("GET", "/static/app.js")
        c_css, _, _, _ = self.request("GET", "/static/styles.css")
        self.assertEqual(c_js, 200)
        self.assertEqual(c_css, 200)


if __name__ == "__main__":
    unittest.main()
