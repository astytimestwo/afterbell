# Sanket: one container, one service.
# No make on your machine? The commands behind each target are listed in README.md.

ifeq ($(OS),Windows_NT)
PY := backend/.venv/Scripts/python.exe
else
PY := backend/.venv/bin/python
endif

.PHONY: install dev dev-backend dev-frontend test seed build docker lint

install:  ## Create the Python environment and install both sets of dependencies
	python -m venv backend/.venv
	$(PY) -m pip install -r backend/requirements-dev.txt
	cd frontend && npm ci

dev:  ## Backend on :8000 and frontend on :5173, both with reload
	$(MAKE) -j2 dev-backend dev-frontend

dev-backend:
	$(PY) -m uvicorn app.main:app --app-dir backend --reload --reload-dir backend/app --port 8000

dev-frontend:
	cd frontend && npm run dev

test:  ## Backend tests
	cd backend && ../$(PY) -m pytest -q

seed:  ## Idempotent: safe to run again and again
	$(PY) backend/scripts/seed.py

lint:
	$(PY) -m ruff check backend/app backend/tests backend/scripts

build:  ## Frontend build plus backend checks
	cd frontend && npm run build
	$(PY) -m ruff check backend/app backend/tests backend/scripts
	cd backend && ../$(PY) -m pytest -q

docker:  ## Build the single container
	docker build -t sanket .
