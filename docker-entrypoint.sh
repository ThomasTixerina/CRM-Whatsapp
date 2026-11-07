#!/bin/sh
set -eu

role="${SERVICE_ROLE:-web}"

echo "[entrypoint] role=${role}"

if [ "${RUN_MIGRATIONS:-true}" = "true" ]; then
  echo "[entrypoint] applying database migrations"
  ./node_modules/.bin/prisma migrate deploy
fi

if [ "$role" = "worker" ]; then
  echo "[entrypoint] starting worker"
  exec ./node_modules/.bin/tsx src/worker/index.ts
fi

if [ "${RUN_BOOTSTRAP:-true}" = "true" ]; then
  echo "[entrypoint] running bootstrap"
  ./node_modules/.bin/tsx scripts/bootstrap.ts
fi

echo "[entrypoint] starting web on port ${PORT:-3000}"
exec ./node_modules/.bin/next start -H 0.0.0.0 -p "${PORT:-3000}"
