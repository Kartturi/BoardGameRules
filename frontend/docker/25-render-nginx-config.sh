#!/bin/sh
set -eu

PORT="${PORT:-8080}"
BACKEND_ORIGIN="${BACKEND_ORIGIN:-}"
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

NORMALIZED_BACKEND_ORIGIN=""
if [ -n "${BACKEND_ORIGIN}" ]; then
  case "${BACKEND_ORIGIN}" in
    *[!A-Za-z0-9.:/_-]*)
      echo "Invalid BACKEND_ORIGIN '${BACKEND_ORIGIN}': contains disallowed characters." >&2
      exit 1
      ;;
  esac
  if ! printf '%s' "${BACKEND_ORIGIN}" | grep -Eq '^https?://[A-Za-z0-9._-]+(:[0-9]{1,5})?/?$'; then
    echo "Invalid BACKEND_ORIGIN '${BACKEND_ORIGIN}': expected http(s)://host[:port]." >&2
    exit 1
  fi
  NORMALIZED_BACKEND_ORIGIN="${BACKEND_ORIGIN%/}"
fi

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

  cat <<'EOF'

    location /assets/ {
        add_header Cache-Control "public, max-age=31536000, immutable" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;
        try_files $uri =404;
    }

    location = /index.html {
        add_header Cache-Control "no-cache" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header X-Frame-Options "DENY" always;
        add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        add_header Cross-Origin-Opener-Policy "same-origin-allow-popups" always;
    }

    location / {
        try_files $uri $uri/ /index.html;
    }
}
EOF
} > "${NGINX_CONF_PATH}"
