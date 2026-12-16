"""Genera SIEMPRE la misma llave de firma de la APK a partir de un secreto del repositorio.

Así cada versión nueva de la APK queda firmada igual y Android la instala encima
de la anterior sin pedir desinstalar. La llave no se guarda en el repositorio:
se recalcula en cada publicación desde el secreto (que nadie más conoce).

Uso: python firma_fija.py <carpeta_salida>   (lee el secreto de la variable FIRMA_SEMILLA)
Deja llave.pk8 (PKCS#8 DER) y certificado.der (X.509 DER) para apksigner --key/--cert.
"""
import datetime
import hashlib
import hmac
import os
import sys

from Crypto.PublicKey import RSA
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.x509.oid import NameOID


class _Flujo:
    """Bytes 'aleatorios' deterministas (HMAC-SHA256 en modo contador) a partir de la semilla."""

    def __init__(self, semilla: bytes):
        self.k = hmac.new(b"paros-hemco/firma-apk/v1", semilla, hashlib.sha256).digest()
        self.n = 0
        self.buf = b""

    def __call__(self, n: int) -> bytes:
        while len(self.buf) < n:
            self.n += 1
            self.buf += hmac.new(self.k, self.n.to_bytes(8, "big"), hashlib.sha256).digest()
        out, self.buf = self.buf[:n], self.buf[n:]
        return out


def main() -> None:
    semilla = os.environ.get("FIRMA_SEMILLA", "")
    if len(semilla) < 20:
        sys.exit("Falta la semilla de la firma (mínimo 20 caracteres)")
    salida = sys.argv[1]
    os.makedirs(salida, exist_ok=True)

    rsa = RSA.generate(2048, randfunc=_Flujo(semilla.encode()))
    pem = rsa.export_key(format="PEM", pkcs=8)
    llave = serialization.load_pem_private_key(pem, password=None)

    nombre = x509.Name([
        x509.NameAttribute(NameOID.COMMON_NAME, "Paros Planta de Muestreo"),
        x509.NameAttribute(NameOID.ORGANIZATION_NAME, "HEMCO"),
        x509.NameAttribute(NameOID.COUNTRY_NAME, "NI"),
    ])
    cert = (
        x509.CertificateBuilder()
        .subject_name(nombre)
        .issuer_name(nombre)
        .public_key(llave.public_key())
        .serial_number(int.from_bytes(hashlib.sha256(b"serie" + rsa.n.to_bytes(256, "big")).digest()[:8], "big"))
        .not_valid_before(datetime.datetime(2026, 1, 1, tzinfo=datetime.timezone.utc))
        .not_valid_after(datetime.datetime(2076, 1, 1, tzinfo=datetime.timezone.utc))
        .sign(llave, hashes.SHA256())  # RSA PKCS#1 v1.5: misma firma cada vez
    )
    with open(os.path.join(salida, "llave.pk8"), "wb") as f:
        f.write(llave.private_bytes(serialization.Encoding.DER, serialization.PrivateFormat.PKCS8,
                                    serialization.NoEncryption()))
    with open(os.path.join(salida, "certificado.der"), "wb") as f:
        f.write(cert.public_bytes(serialization.Encoding.DER))
    print("Huella SHA-256 del certificado:", cert.fingerprint(hashes.SHA256()).hex(":"))


if __name__ == "__main__":
    main()
