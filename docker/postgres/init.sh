#!/bin/sh
# Выполняется один раз, при создании тома. Каждому сервису своя роль и своя схема.
set -eu
psql -v ON_ERROR_STOP=1 -v app_pw="$APP_DB_PASSWORD" -v queue_pw="$QUEUE_DB_PASSWORD" \
  --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE ROLE app LOGIN PASSWORD :'app_pw';
CREATE ROLE queue_mock LOGIN PASSWORD :'queue_pw';
CREATE SCHEMA app AUTHORIZATION app;
CREATE SCHEMA queue_mock AUTHORIZATION queue_mock;
SQL
