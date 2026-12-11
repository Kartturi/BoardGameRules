#!/bin/sh
set -eu

PORT="${PORT:-8080}"
BACKEND_ORIGIN="${BACKEND_ORIGIN:-}"
CSP_CONNECT_ORIGIN="${CSP_CONNECT_ORIGIN:-}"
NGINX_CONF_PATH="${NGINX_CONF_PATH:-/etc/nginx/conf.d/default.conf}"

case "${PORT}" in
  ""|*[!0-9]*)
    echo "Invalid PORT '${PORT}': must be an integer between 1 and 65535." >&2
    exit 1
    ;;
esac

if [ "${PORT}" -lt 1 ] || [ "${PORT}" -gt 65535 ]; then
  echo "Invalid PORT '${PORT}': must be between 1 and 65535." >&2
  exit 1
fi

validate_origin() {
  var_name="$1"
  raw_value="$2"
  if [ -z "${raw_value}" ]; then
    printf ''
    return 0
  fi
  case "${raw_value}" in
    *[!A-Za-z0-9.:/_-]*)
      echo "Invalid ${var_name} '${raw_value}': contains disallowed characters." >&2
      exit 1
      ;;
  esac
  if ! printf '%s' "${raw_value}" | grep -Eq '^https?://[A-Za-z0-9._-]+(:[0-9]{1,5})?/?$'; then
    echo "Invalid ${var_name} '${raw_value}': expected http(s)://host[:port]." >&2
    exit 1
  fi
  printf '%s' "${raw_value%/}"
}

NORMALIZED_BACKEND_ORIGIN="$(validate_origin BACKEND_ORIGIN "${BACKEND_ORIGIN}")"
NORMALIZED_CSP_CONNECT_ORIGIN="$(validate_origin CSP_CONNECT_ORIGIN "${CSP_CONNECT_ORIGIN}")"

CONNECT_SRC="'self' https://accounts.google.com/gsi/"
if [ -n "${NORMALIZED_CSP_CONNECT_ORIGIN}" ]; then
  CONNECT_SRC="${CONNECT_SRC} ${NORMALIZED_CSP_CONNECT_ORIGIN}"
fi

# CONCEPT: [System Design] Content-Security-Policy (Defense in Depth)
# Restricts script execution, frame embedding, and outbound connect-src targets
# on Nginx SPA responses so any future XSS cannot exfiltrate sessionStorage JWTs.
CSP_POLICY="default-src 'self'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'; img-src 'self' data:; script-src 'self' https://accounts.google.com/gsi/client; style-src 'self' 'unsafe-inline' https://accounts.google.com/gsi/style; frame-src https://accounts.google.com/gsi/; connect-src ${CONNECT_SRC}"

CONF_DIR="$(dirname "${NGINX_CONF_PATH}")"
mkdir -p "${CONF_DIR}"

{
  cat <<EOF
server {
    listen ${PORT};
    server_tokens off;
    root /usr/share/nginx/html;
    index index.html;

    add_header X-Content-Type-Options "nosniff" always;
    add_header X-Frame-Options "DENY" always;
    add_header Referrer-Policy "strict-origin-when-cross-origin" always;
    add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;
    add_header Content-Security-Policy "${CSP_POLICY}" always;

    location = /health {
        access_log off;
        default_type application/json;
        return 200 '{"status":"ok"}';
    }
EOF

  if [ -n "${NORMALIZED_BACKEND_ORIGIN}" ]; then
    cat <<EOF

    location /api/ {
        client_max_body_size 52m;
        proxy_pass ${NORMALIZED_BACKEND_ORIGIN};
        proxy_http_version 1.1;
        proxy_request_buffering off;
        proxy_read_timeout 120s;
        proxy_ssl_server_name on;
        proxy_set_header Host \$proxy_host;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
EOF
  fi

  cat <<EOF

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;
        add_header Content-Security-Policy "${CSP_POLICY}" always;
        try_files \$uri =404;
    }

    location = /index.html {
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;
        add_header Content-Security-Policy "${CSP_POLICY}" always;
    }

    location / {
        try_files \$uri \$uri/ /index.html;
    }
}
EOF
} > "${NGINX_CONF_PATH}"
