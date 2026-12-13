.PHONY: dev build build-firefox lint lint-fix typecheck test test-watch test-coverage ci

dev:
	pnpm dev

build:
	pnpm build

build-firefox:
	pnpm build:firefox

lint:
	pnpm lint

lint-fix:
	pnpm lint:fix

typecheck:
	pnpm typecheck

test:
	pnpm test:run

test-watch:
	pnpm test

test-coverage:
	pnpm test:coverage

ci: lint typecheck test build
