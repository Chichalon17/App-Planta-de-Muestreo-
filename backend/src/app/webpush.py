"""Notificaciones Web Push (RFC 8030/8291/8292) sin librerías externas.

Todo está en Python puro (curva P-256, AES-128-GCM, HKDF con hashlib) para que funcione igual
en el Worker de Cloudflare y en las pruebas. Solo el envío HTTP cambia: en el Worker usa fetch().
No hace falta ninguna cuenta: el servidor firma con su propia llave VAPID, guardada en la base.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import struct
import time
from urllib.parse import urlsplit

# ---------------- utilidades ----------------
def b64u(b: bytes) -> str:
    return base64.urlsafe_b64encode(b).rstrip(b"=").decode()


def b64u_dec(s: str) -> bytes:
    s = s.strip()
    return base64.urlsafe_b64decode(s + "=" * (-len(s) % 4))


def _hmac(key: bytes, data: bytes) -> bytes:
    return hmac.new(key, data, hashlib.sha256).digest()


# ---------------- curva P-256 ----------------
P = 0xFFFFFFFF00000001000000000000000000000000FFFFFFFFFFFFFFFFFFFFFFFF
A = P - 3
B = 0x5AC635D8AA3A93E7B3EBBD55769886BC651D06B0CC53B0F63BCE3C3E27D2604B
N = 0xFFFFFFFF00000000FFFFFFFFFFFFFFFFBCE6FAADA7179E84F3B9CAC2FC632551
G = (0x6B17D1F2E12C4247F8BCE6E563A440F277037D812DEB33A0F4A13945D898C296,
     0x4FE342E2FE1A7F9B8EE7EB4A7C0F9E162BCE33576B315ECECBB6406837BF51F5)


# Coordenadas jacobianas (X, Y, Z) para no invertir en cada paso
def _jdouble(p1):
    X, Y, Z = p1
    if not Y:
        return (0, 1, 0)
    YY = Y * Y % P
    S = 4 * X * YY % P
    ZZ = Z * Z % P
    M = 3 * (X - ZZ) * (X + ZZ) % P
    X3 = (M * M - 2 * S) % P
    Y3 = (M * (S - X3) - 8 * YY * YY) % P
    Z3 = 2 * Y * Z % P
    return (X3, Y3, Z3)


def _jadd(p1, p2):
    if not p1[2]:
        return p2
    if not p2[2]:
        return p1
    X1, Y1, Z1 = p1
    X2, Y2, Z2 = p2
    Z1Z1, Z2Z2 = Z1 * Z1 % P, Z2 * Z2 % P
    U1, U2 = X1 * Z2Z2 % P, X2 * Z1Z1 % P
    S1, S2 = Y1 * Z2 * Z2Z2 % P, Y2 * Z1 * Z1Z1 % P
    if U1 == U2:
        return _jdouble(p1) if S1 == S2 else (0, 1, 0)
    H = (U2 - U1) % P
    R = (S2 - S1) % P
    HH = H * H % P
    HHH = H * HH % P
    V = U1 * HH % P
    X3 = (R * R - HHH - 2 * V) % P
    Y3 = (R * (V - X3) - S1 * HHH) % P
    Z3 = H * Z1 * Z2 % P
    return (X3, Y3, Z3)


def _mul(k: int, pt) -> tuple[int, int]:
    acc = (0, 1, 0)
    add = (pt[0], pt[1], 1)
    while k:
        if k & 1:
            acc = _jadd(acc, add)
        add = _jdouble(add)
        k >>= 1
    X, Y, Z = acc
    if not Z:
        raise ValueError("punto en el infinito")
    zi = pow(Z, -1, P)
    zi2 = zi * zi % P
    return (X * zi2 % P, Y * zi2 * zi % P)


def _on_curve(pt) -> bool:
    x, y = pt
    return 0 <= x < P and 0 <= y < P and (y * y - (x * x * x + A * x + B)) % P == 0


def pub_bytes(pt) -> bytes:
    return b"\x04" + pt[0].to_bytes(32, "big") + pt[1].to_bytes(32, "big")


def pub_from_bytes(b: bytes):
    if len(b) != 65 or b[0] != 4:
        raise ValueError("llave pública inválida")
    pt = (int.from_bytes(b[1:33], "big"), int.from_bytes(b[33:], "big"))
    if not _on_curve(pt):
        raise ValueError("la llave pública no está en la curva")
    return pt


def new_private() -> int:
    return secrets.randbelow(N - 1) + 1


def public_of(d: int):
    return _mul(d, G)


def ecdh(d: int, pub) -> bytes:
    return _mul(d, pub)[0].to_bytes(32, "big")


def ecdsa_sign(d: int, msg: bytes) -> bytes:
    """Firma ES256 en formato JWS (r || s, 64 bytes)."""
    z = int.from_bytes(hashlib.sha256(msg).digest(), "big")
    while True:
        k = new_private()
        r = _mul(k, G)[0] % N
        if not r:
            continue
        s = pow(k, -1, N) * (z + r * d) % N
        if s:
            return r.to_bytes(32, "big") + s.to_bytes(32, "big")


# ---------------- AES-128-GCM ----------------
_SBOX = bytes.fromhex(
    "637c777bf26b6fc53001672bfed7ab76ca82c97dfa5947f0add4a2af9ca472c0"
    "b7fd9326363ff7cc34a5e5f171d8311504c723c31896059a071280e2eb27b275"
    "09832c1a1b6e5aa0523bd6b329e32f8453d100ed20fcb15b6acbbe394a4c58cf"
    "d0efaafb434d338545f9027f503c9fa851a3408f929d38f5bcb6da2110fff3d2"
    "cd0c13ec5f974417c4a77e3d645d197360814fdc222a908846eeb814de5e0bdb"
    "e0323a0a4906245cc2d3ac629195e479e7c8376d8dd54ea96c56f4ea657aae08"
    "ba78252e1ca6b4c6e8dd741f4bbd8b8a703eb5664803f60e613557b986c11d9e"
    "e1f8981169d98e949b1e87e9ce5528df8ca1890dbfe6426841992d0fb054bb16")
_RCON = [1, 2, 4, 8, 16, 32, 64, 128, 27, 54]


def _xt(a: int) -> int:
    a <<= 1
    return (a ^ 0x11B) & 0xFF if a & 0x100 else a


def _expand(key: bytes) -> list[list[int]]:
    w = [list(key[i:i + 4]) for i in range(0, 16, 4)]
    for i in range(4, 44):
        t = list(w[i - 1])
        if i % 4 == 0:
            t = t[1:] + t[:1]
            t = [_SBOX[x] for x in t]
            t[0] ^= _RCON[i // 4 - 1]
        w.append([a ^ b for a, b in zip(w[i - 4], t)])
    return [sum(w[r * 4:r * 4 + 4], []) for r in range(11)]


def _aes_block(rk: list[list[int]], block: bytes) -> bytes:
    s = [b ^ k for b, k in zip(block, rk[0])]
    for r in range(1, 11):
        s = [_SBOX[x] for x in s]
        # ShiftRows (estado por columnas: índice = 4*col + fila)
        s = [s[(4 * ((c + row) % 4)) + row] for c in range(4) for row in range(4)]
        if r < 10:
            m = []
            for c in range(4):
                a0, a1, a2, a3 = s[4 * c:4 * c + 4]
                t = a0 ^ a1 ^ a2 ^ a3
                m += [a0 ^ t ^ _xt(a0 ^ a1), a1 ^ t ^ _xt(a1 ^ a2), a2 ^ t ^ _xt(a2 ^ a3), a3 ^ t ^ _xt(a3 ^ a0)]
            s = m
        s = [x ^ k for x, k in zip(s, rk[r])]
    return bytes(s)


_R = 0xE1 << 120


def _gmul(x: int, y: int) -> int:
    z, v = 0, y
    for i in range(127, -1, -1):
        if (x >> i) & 1:
            z ^= v
        v = (v >> 1) ^ _R if v & 1 else v >> 1
    return z


def aes128gcm_encrypt(key: bytes, nonce: bytes, plaintext: bytes) -> bytes:
    """Devuelve texto cifrado || etiqueta de 16 bytes (sin datos adicionales)."""
    rk = _expand(key)
    h = int.from_bytes(_aes_block(rk, b"\x00" * 16), "big")
    j0 = nonce + b"\x00\x00\x00\x01"
    out = bytearray()
    ctr = int.from_bytes(j0[12:], "big")
    for i in range(0, len(plaintext), 16):
        ctr = (ctr + 1) & 0xFFFFFFFF
        ks = _aes_block(rk, nonce + ctr.to_bytes(4, "big"))
        chunk = plaintext[i:i + 16]
        out += bytes(a ^ b for a, b in zip(chunk, ks))
    g = 0
    for i in range(0, len(out), 16):
        blk = bytes(out[i:i + 16]).ljust(16, b"\x00")
        g = _gmul(g ^ int.from_bytes(blk, "big"), h)
    g = _gmul(g ^ ((0 << 64) | (len(out) * 8)), h)
    tag = (g ^ int.from_bytes(_aes_block(rk, j0), "big")).to_bytes(16, "big")
    return bytes(out) + tag


# ---------------- motores de cifrado ----------------
# En Cloudflare las operaciones pesadas (curva y AES) van con WebCrypto, que es nativo y rápido
# (el plan gratuito limita el tiempo de CPU). En pruebas y en el servidor local va todo en Python.
class PyCrypto:
    async def new_vapid(self) -> tuple[str, str]:
        d = new_private()
        return format(d, "064x"), b64u(pub_bytes(public_of(d)))

    async def ecdh_ephemeral(self, peer: bytes) -> tuple[bytes, bytes]:
        d = new_private()
        return pub_bytes(public_of(d)), ecdh(d, pub_from_bytes(peer))

    async def aes_gcm(self, key: bytes, nonce: bytes, pt: bytes) -> bytes:
        return aes128gcm_encrypt(key, nonce, pt)

    async def sign(self, d_hex: str, pub_b64: str, msg: bytes) -> bytes:
        return ecdsa_sign(int(d_hex, 16), msg)


class JsCrypto:
    def __init__(self):
        from js import Object, Uint8Array, crypto  # type: ignore
        from pyodide.ffi import to_js  # type: ignore
        self.subtle, self.Object, self.U8, self._to_js = crypto.subtle, Object, Uint8Array, to_js
        self._keys: dict = {}

    def _obj(self, d):
        return self._to_js(d, dict_converter=self.Object.fromEntries)

    def _u8(self, b: bytes):
        a = self.U8.new(len(b))
        a.assign(b)
        return a

    def _bytes(self, buf) -> bytes:
        return bytes(self.U8.new(buf).to_bytes())

    async def new_vapid(self) -> tuple[str, str]:
        kp = await self.subtle.generateKey(self._obj({"name": "ECDSA", "namedCurve": "P-256"}), True, self._to_js(["sign", "verify"]))
        jwk = (await self.subtle.exportKey("jwk", kp.privateKey)).to_py()
        pub = b"\x04" + b64u_dec(jwk["x"]) + b64u_dec(jwk["y"])
        return b64u_dec(jwk["d"]).hex(), b64u(pub)

    async def ecdh_ephemeral(self, peer: bytes) -> tuple[bytes, bytes]:
        alg = self._obj({"name": "ECDH", "namedCurve": "P-256"})
        kp = await self.subtle.generateKey(alg, True, self._to_js(["deriveBits"]))
        mine = self._bytes(await self.subtle.exportKey("raw", kp.publicKey))
        other = await self.subtle.importKey("raw", self._u8(peer), alg, False, self._to_js([]))
        bits = await self.subtle.deriveBits(self._obj({"name": "ECDH", "public": other}), kp.privateKey, 256)
        return mine, self._bytes(bits)

    async def aes_gcm(self, key: bytes, nonce: bytes, pt: bytes) -> bytes:
        k = await self.subtle.importKey("raw", self._u8(key), self._obj({"name": "AES-GCM"}), False, self._to_js(["encrypt"]))
        ct = await self.subtle.encrypt(self._obj({"name": "AES-GCM", "iv": self._u8(nonce)}), k, self._u8(pt))
        return self._bytes(ct)

    async def sign(self, d_hex: str, pub_b64: str, msg: bytes) -> bytes:
        k = self._keys.get(d_hex)
        if k is None:
            pub = b64u_dec(pub_b64)
            jwk = {"kty": "EC", "crv": "P-256", "d": b64u(bytes.fromhex(d_hex)), "x": b64u(pub[1:33]), "y": b64u(pub[33:]), "ext": True}
            k = await self.subtle.importKey("jwk", self._obj(jwk), self._obj({"name": "ECDSA", "namedCurve": "P-256"}),
                                            False, self._to_js(["sign"]))
            self._keys[d_hex] = k
        sig = await self.subtle.sign(self._obj({"name": "ECDSA", "hash": "SHA-256"}), k, self._u8(msg))
        return self._bytes(sig)


_motor = None


def motor():
    """WebCrypto si corre en Cloudflare; si no, Python puro."""
    global _motor
    if _motor is None:
        try:
            _motor = JsCrypto()
        except ImportError:
            _motor = PyCrypto()
    return _motor


# ---------------- RFC 8291: cifrado del mensaje ----------------
async def encrypt_payload(payload: bytes, ua_public_b64: str, auth_b64: str, cx=None, salt: bytes | None = None) -> bytes:
    cx = cx or motor()
    ua_pub_b = b64u_dec(ua_public_b64)
    if len(ua_pub_b) != 65 or ua_pub_b[0] != 4:
        raise ValueError("llave pública inválida")
    auth = b64u_dec(auth_b64)
    as_pub_b, shared = await cx.ecdh_ephemeral(ua_pub_b)
    prk_key = _hmac(auth, shared)
    ikm = _hmac(prk_key, b"WebPush: info\x00" + ua_pub_b + as_pub_b + b"\x01")
    salt = salt or secrets.token_bytes(16)
    prk = _hmac(salt, ikm)
    cek = _hmac(prk, b"Content-Encoding: aes128gcm\x00\x01")[:16]
    nonce = _hmac(prk, b"Content-Encoding: nonce\x00\x01")[:12]
    ct = await cx.aes_gcm(cek, nonce, payload + b"\x02")
    return salt + struct.pack(">I", 4096) + bytes([65]) + as_pub_b + ct


# ---------------- RFC 8292: VAPID ----------------
_jwts: dict = {}


async def vapid_header(vapid: dict, endpoint: str, sub: str, cx=None) -> str:
    """vapid: {"d": privada en hex, "pub": pública en base64url}. El JWT se reutiliza unas horas por servicio."""
    cx = cx or motor()
    u = urlsplit(endpoint)
    aud = f"{u.scheme}://{u.netloc}"
    now = int(time.time())
    key = (vapid["d"], aud, sub)
    hit = _jwts.get(key)
    if hit and hit[1] - now > 3600:
        return f"vapid t={hit[0]}, k={vapid['pub']}"
    exp = now + 12 * 3600
    claims = {"aud": aud, "exp": exp, "sub": sub}
    head = b64u(json.dumps({"typ": "JWT", "alg": "ES256"}, separators=(",", ":")).encode())
    body = b64u(json.dumps(claims, separators=(",", ":")).encode())
    sig = await cx.sign(vapid["d"], vapid["pub"], f"{head}.{body}".encode())
    jwt = f"{head}.{body}.{b64u(sig)}"
    _jwts[key] = (jwt, exp)
    return f"vapid t={jwt}, k={vapid['pub']}"


async def build_request(sub_row: dict, vapid: dict, payload: dict, sub_claim: str, ttl: int = 86400, cx=None) -> tuple[str, dict, bytes]:
    body = await encrypt_payload(json.dumps(payload, ensure_ascii=False).encode(), sub_row["p256dh"], sub_row["auth"], cx)
    headers = {
        "Authorization": await vapid_header(vapid, sub_row["endpoint"], sub_claim, cx),
        "Content-Encoding": "aes128gcm",
        "Content-Type": "application/octet-stream",
        "TTL": str(ttl),
        "Urgency": "high",
    }
    return sub_row["endpoint"], headers, body
