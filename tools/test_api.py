"""End-to-end test of the login and portfolio API against `wrangler pages dev` with a throwaway local D1
(.github/workflows/api_test.yml). Never touches the live database. Exit code 1 on any failure."""
import json
import re
import sys

import requests

BASE = sys.argv[1] if len(sys.argv) > 1 else "http://localhost:8788"
ADMIN, ADMIN_PW = "admin@test.local", "admin-test-password"
fails = []


def check(name, cond, extra=""):
    print(("PASS " if cond else "FAIL ") + name + (f"  ({extra})" if extra and not cond else ""))
    if not cond:
        fails.append(name)


def call(method, path, body=None, cookie=None, origin=BASE, ctype="application/json"):
    h = {}
    if origin:
        h["Origin"] = origin
    if cookie:
        h["Cookie"] = cookie
    if body is not None:
        h["Content-Type"] = ctype
    r = requests.request(method, BASE + "/api/" + path, headers=h, data=json.dumps(body) if body is not None else None, timeout=30)
    try:
        j = r.json()
    except ValueError:
        j = {}
    return r, j


def cookie_of(r):
    m = re.search(r"aas_s=([a-f0-9]{64})", r.headers.get("Set-Cookie", ""))
    return f"aas_s={m.group(1)}" if m else None


def login(email, pw):
    r, j = call("POST", "login", {"email": email, "password": pw})
    return r, cookie_of(r)


# --- not logged in
r, j = call("GET", "me"); check("me without login is null", r.status_code == 200 and j.get("user") is None, r.text)
r, j = call("GET", "portfolios"); check("portfolios need a login", r.status_code == 401)
r, _ = login(ADMIN, "wrong-password-123"); check("wrong password refused", r.status_code == 401)
r, j = call("POST", "login", {"email": ADMIN, "password": ADMIN_PW}, origin=None); check("POST without Origin refused", r.status_code == 403)
r, j = call("POST", "login", {"email": ADMIN, "password": ADMIN_PW}, origin="https://evil.example"); check("POST from another site refused", r.status_code == 403)
r, j = call("POST", "login", {"email": ADMIN, "password": ADMIN_PW}, ctype="text/plain"); check("non-JSON POST refused", r.status_code == 415)

# --- admin (made by the Python bootstrap hash: proves Python and Workers PBKDF2 agree)
r, A = login(ADMIN, ADMIN_PW)
check("admin logs in (Python-made hash)", r.status_code == 200 and A, r.text)
sc = r.headers.get("Set-Cookie", "")
check("session cookie is HttpOnly, Secure, SameSite=Strict", all(x in sc for x in ("HttpOnly", "Secure", "SameSite=Strict")), sc)
r, j = call("GET", "me", cookie=A); check("me = admin", (j.get("user") or {}).get("role") == "admin", r.text)


def make_user(email):
    r, j = call("POST", "admin/users", {"email": email, "name": email.split("@")[0], "role": "user"}, cookie=A)
    check(f"admin creates {email}", r.status_code == 200 and "/#/invite/" in j.get("link", ""), r.text)
    return j.get("link", "").rsplit("/", 1)[-1]


t1 = make_user("one@test.local")
r, j = call("POST", "admin/users", {"email": "one@test.local", "name": "x"}, cookie=A); check("duplicate email refused", r.status_code == 400)
r, j = call("GET", "invite?t=" + t1); check("invite link shows its email", j.get("email") == "one@test.local", r.text)
r, j = call("POST", "invite", {"token": t1, "password": "short"}); check("short password refused", r.status_code == 400)
r, j = call("POST", "invite", {"token": t1, "password": "user-one-password"}); U1 = cookie_of(r)
check("invite sets password and logs in", r.status_code == 200 and U1, r.text)
r, j = call("POST", "invite", {"token": t1, "password": "another-password-1"}); check("invite link works only once", r.status_code == 404)
r, j = call("GET", "admin/users", cookie=U1); check("a user cannot see the user list", r.status_code == 403)
r, j = call("POST", "admin/users", {"email": "x@test.local"}, cookie=U1); check("a user cannot create logins", r.status_code == 403)

# --- portfolios
good = {"name": "Test", "market": "in", "capital": 100000, "source": "custom",
        "holdings": [{"symbol": "TCS", "name": "Tata Consultancy", "amount": 50000}, {"symbol": "M&M", "name": "M&M", "amount": 50000}]}
r, j = call("POST", "portfolios", good, cookie=U1); p1 = j.get("id"); check("user creates a portfolio", r.status_code == 200 and p1, r.text)
for bad, why in ((dict(good, capital=10), "capital too small"), (dict(good, market="xx"), "bad market"),
                 (dict(good, holdings=[{"symbol": "TCS", "amount": 200000}]), "amounts above capital"),
                 (dict(good, holdings=[{"symbol": "TCS", "amount": 1}, {"symbol": "TCS", "amount": 1}]), "duplicate stock"),
                 (dict(good, holdings=[{"symbol": "<script>", "amount": 1}]), "bad symbol"), (dict(good, holdings=[]), "no stocks")):
    r, j = call("POST", "portfolios", bad, cookie=U1); check(f"refused: {why}", r.status_code == 400, r.text)
r, j = call("GET", "portfolios", cookie=U1)
ps = j.get("portfolios", [])
check("user sees own portfolio with holdings", len(ps) == 1 and len(ps[0]["holdings"]) == 2 and ps[0]["holdings"][0]["entry_price"] is None, r.text)

t2 = make_user("two@test.local")
r, j = call("POST", "invite", {"token": t2, "password": "user-two-password"}); U2 = cookie_of(r)
r, j = call("GET", "portfolios", cookie=U2); check("another user sees none of them", r.status_code == 200 and j.get("portfolios") == [], r.text)
r, j = call("DELETE", f"portfolios/{p1}", {}, cookie=U2); check("another user cannot delete it", r.status_code == 404)
r, j = call("PATCH", f"portfolios/{p1}", {"name": "hacked"}, cookie=U2); check("another user cannot rename it", r.status_code == 404)
r, j = call("PATCH", f"portfolios/{p1}", {"name": "Renamed"}, cookie=U1); check("owner renames it", r.status_code == 200)
r, j = call("GET", "portfolios", cookie=U1); check("rename kept, not hacked", j["portfolios"][0]["name"] == "Renamed")

# --- password change logs out other sessions
r, U1b = login("one@test.local", "user-one-password")
r, j = call("POST", "password", {"old": "wrong-old-pass", "new": "user-one-new-password"}, cookie=U1); check("wrong current password refused", r.status_code == 401)
r, j = call("POST", "password", {"old": "user-one-password", "new": "user-one-new-password"}, cookie=U1); U1 = cookie_of(r) or U1
check("password changed", r.status_code == 200)
r, j = call("GET", "me", cookie=U1b); check("other sessions logged out after a change", j.get("user") is None)
r, _ = login("one@test.local", "user-one-password"); check("old password no longer works", r.status_code == 401)
r, U1 = login("one@test.local", "user-one-new-password"); check("new password works", r.status_code == 200 and U1)

# --- admin actions
r, j = call("GET", "admin/users", cookie=A); users = {u["email"]: u for u in j.get("users", [])}
check("user list has no password field", r.status_code == 200 and all("pass" not in u for u in users.values()), r.text)
uid2 = users["two@test.local"]["id"]
r, j = call("POST", f"admin/users/{uid2}", {"action": "disable"}, cookie=A); check("admin switches off a login", r.status_code == 200)
r, j = call("GET", "me", cookie=U2); check("switched-off user is logged out", j.get("user") is None)
r, _ = login("two@test.local", "user-two-password"); check("switched-off user cannot log in", r.status_code == 401)
aid = users[ADMIN]["id"]
r, j = call("POST", f"admin/users/{aid}", {"action": "disable"}, cookie=A); check("admin cannot switch off themself", r.status_code == 400)
r, j = call("POST", f"admin/users/{uid2}", {"action": "reset"}, cookie=A); check("reset gives a new link", "/#/invite/" in j.get("link", ""))

# --- delete, logout
r, j = call("DELETE", f"portfolios/{p1}", {}, cookie=U1); check("owner deletes it", r.status_code == 200)
r, j = call("GET", "portfolios", cookie=U1); check("deleted portfolio is gone", j.get("portfolios") == [])
r, j = call("POST", "logout", {}, cookie=U1); r, j = call("GET", "me", cookie=U1); check("logout ends the session", j.get("user") is None)

# --- lockout after 10 failed tries
for _ in range(10):
    login("victim@test.local", "nope-nope-nope")
r, _ = login("victim@test.local", "nope-nope-nope"); check("11th failed try in 15 minutes is locked out", r.status_code == 429, r.status_code)

# --- news (public, no login)
r, j = call("GET", "news"); check("news lists newest first", r.status_code == 200 and [x["id"] for x in j.get("items", [])][:2] == ["n1", "n2"], r.text)
r, j = call("GET", "news?section=orders"); check("news filters by section", [x["id"] for x in j.get("items", [])] == ["n1"], r.text)
r, j = call("GET", "news?market=IN&symbol=hal"); check("news filters by company", [x["id"] for x in j.get("items", [])] == ["n1"], r.text)
r, j = call("GET", "news?q=RBI"); check("news searches titles", [x["id"] for x in j.get("items", [])] == ["n2"], r.text)
r, j = call("GET", "news?min_importance=4"); check("news filters by importance", [x["id"] for x in j.get("items", [])] == ["n1"], r.text)
r, j = call("GET", "news?q=Defence"); check("news searches summaries", [x["id"] for x in j.get("items", [])] == ["n1"], r.text)
r, j = call("GET", "news?section=bogus"); check("unknown news section is refused", r.status_code == 400, r.status_code)

print(f"\n{len(fails)} failed" if fails else "\nall passed")
sys.exit(1 if fails else 0)
