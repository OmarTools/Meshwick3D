# Working in Meshwick3D

A browser 3D asset studio (React + Three.js) with an MCP server that exposes the
same scene tools to AI agents. Read `README.md` for the product and
`ROADMAP.md` for what is shipped and queued.

## Commands

```bash
npm ci
npm run dev        # http://localhost:8080
npm test           # Node test suites in scripts/*.test.mjs
npm run typecheck
npm run lint
npm run build      # vite build (no deploy, no database writes)
```

`npm run db:migrate` applies `migrations/*.sql` to the database in
`DATABASE_URL`. Without `DATABASE_URL` the app uses an in-memory PGLite store
seeded from the same migrations, so a plain `dev`/`build` never touches an
external database. Do not run migrations against a database you were not asked
to change.

## Layout

| Path | Contents |
|---|---|
| `src/components/meshwick/` | Studio shell, viewport, inspector, panels |
| `src/lib/meshwick/` | Scene model, geometry, rigging, checks, MCP, planner |
| `src/routes/` | TanStack Start routes, including `/api/mcp` |
| `scripts/` | Node test suites and measurement scripts |
| `migrations/` | Postgres schema, applied in name order |

## Invariants

- **One tool layer, two authors.** The editor and MCP dispatch into
  `src/lib/meshwick/ops.ts`. Add behaviour there once; do not fork it in the
  UI or in a route.
- **The scene document is the contract.** Mutations return a new `SceneDoc`;
  keep them serializable and undoable, and route them through `applyTool`.
- **Tools stay typed.** Every tool needs a schema and a description in
  `catalog.ts`, and a matching dispatch case in `ops.ts`.
- **Server-only code stays server-only.** `projects.server.ts`, `plan-asset.ts`
  and anything reading `process.env` must never be imported by client
  components.
- **No secrets in the repo.** AI keys live in `.env` (gitignored) and are read
  server-side only.

## Testing

`npm test` runs the geometry, rigging, export, contract, planner and MCP
suites. Node suites load TypeScript through Vite (`server.ssrLoadModule`), so a
new module gets a test file next to the others in `scripts/`. Run the suite you
touched, not everything, when iterating; run `npm test` before finishing.

`node scripts/meshwick-sdf-bench.mjs` re-measures the Surface Nets resolution
trade-off printed in the README's Field notes.

## Style

TypeScript strict, Prettier formatting, ESLint on every touched file. Match the
surrounding code: named exports, small pure helpers, comments that explain why
rather than what.
