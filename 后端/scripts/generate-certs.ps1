$ErrorActionPreference = "Stop"

$certDir = Join-Path $PSScriptRoot "..\certs"
if (!(Test-Path $certDir)) {
    New-Item -ItemType Directory -Path $certDir -Force | Out-Null
}

Push-Location $certDir

try {
    if (!(Test-Path "ca.key") -or !(Test-Path "ca.pem")) {
        Write-Host "Generating CA certificate..."
        openssl genrsa -out ca.key 2048
        openssl req -new -x509 -days 3650 -key ca.key -out ca.pem `
            -subj "/C=CN/ST=Beijing/L=Beijing/O=CollabDraw/CN=CollabDraw CA"
    }

    Write-Host "Generating server certificate..."

    openssl genrsa -out key.pem 2048

    openssl req -new -key key.pem -out server.csr `
        -subj "/C=CN/ST=Beijing/L=Beijing/O=CollabDraw/CN=localhost"

    $extContent = @"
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
"@

    Set-Content -Path "server.ext" -Value $extContent

    openssl x509 -req -in server.csr -CA ca.pem -CAkey ca.key `
        -CAcreateserial -out cert.pem -days 3650 -sha256 -extfile server.ext

    Remove-Item -Path "server.csr", "server.ext", "ca.srl" -ErrorAction SilentlyContinue

    Write-Host "Certificates generated successfully in $certDir"
    Get-ChildItem $certDir | Format-Table
}
finally {
    Pop-Location
}
