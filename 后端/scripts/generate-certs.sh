#!/bin/bash

set -e

CERT_DIR="$(cd "$(dirname "$0")/../certs" && pwd)"
mkdir -p "$CERT_DIR"

cd "$CERT_DIR"

if [ ! -f "ca.key" ] || [ ! -f "ca.pem" ]; then
    echo "Generating CA certificate..."
    openssl genrsa -out ca.key 2048
    openssl req -new -x509 -days 3650 -key ca.key -out ca.pem \
        -subj "/C=CN/ST=Beijing/L=Beijing/O=CollabDraw/CN=CollabDraw CA"
fi

echo "Generating server certificate..."

openssl genrsa -out key.pem 2048

openssl req -new -key key.pem -out server.csr \
    -subj "/C=CN/ST=Beijing/L=Beijing/O=CollabDraw/CN=localhost"

cat > server.ext <<EOF
authorityKeyIdentifier=keyid,issuer
basicConstraints=CA:FALSE
keyUsage = digitalSignature, nonRepudiation, keyEncipherment, dataEncipherment
extendedKeyUsage = serverAuth
subjectAltName = @alt_names

[alt_names]
DNS.1 = localhost
DNS.2 = *.localhost
IP.1 = 127.0.0.1
IP.2 = ::1
EOF

openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key \
    -CAcreateserial -out cert.pem -days 3650 -sha256 -extfile server.ext

rm -f server.csr server.ext ca.srl

echo "Certificates generated successfully in $CERT_DIR"
ls -la "$CERT_DIR"
