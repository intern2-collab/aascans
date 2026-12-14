"""Password hash in the format fnlib/auth.js checks: pbkdf2$<rounds>$<salt b64>$<hash b64> (PBKDF2-SHA256)."""
import base64
import hashlib
import os


def pbkdf2(pw: str, iters: int = 100000) -> str:
    salt = os.urandom(16)
    h = hashlib.pbkdf2_hmac("sha256", pw.encode(), salt, iters, 32)
    return f"pbkdf2${iters}${base64.b64encode(salt).decode()}${base64.b64encode(h).decode()}"
