# @kit/server

`createProductWorker()` builds a product's Worker: the Hono API under `/api`, and later auth,
the D1 data layer, R2 storage, the pipeline Workflow and the email handler.

Phase 0 contents: the Worker entry with `GET /api/health`, a JSON 404 for unknown API routes,
and fall-through to the static assets binding for everything else.
