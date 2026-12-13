# One container, one service: FastAPI serves the API and the built frontend.

# ---- Stage 1: build the frontend ----
FROM node:22-slim AS frontend
WORKDIR /build/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# ---- Stage 2: runtime ----
FROM python:3.11-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    SANKET_ENV=production \
    PORT=8000
WORKDIR /app

# requirements.lock pins every package, direct and indirect.
COPY backend/requirements.lock backend/requirements.lock
RUN pip install -r backend/requirements.lock

COPY backend/app backend/app
COPY backend/scripts backend/scripts
COPY examples/partner-app examples/partner-app
COPY --from=frontend /build/frontend/dist frontend/dist

# Run as an unprivileged user. backend/var holds the SQLite file and is rebuilt on every start.
RUN useradd --create-home --uid 10001 afterbell \
    && mkdir -p backend/var \
    && chown -R afterbell:afterbell backend/var
USER afterbell

EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=40s --retries=3 \
    CMD python -c "import os,urllib.request,sys; sys.exit(0 if urllib.request.urlopen('http://127.0.0.1:%s/api/v1/health' % os.environ.get('PORT','8000'), timeout=4).status == 200 else 1)"

CMD ["sh", "-c", "exec uvicorn app.main:app --app-dir backend --host 0.0.0.0 --port ${PORT:-8000} --no-server-header"]
