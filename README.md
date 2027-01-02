# Hexfray

A real-time territory war on a real city map. Players join a team and capture
hexagonal cells of the city, and everyone connected sees the map change live.

> Work in progress.

## Getting started

You need [Node.js](https://nodejs.org) 26, [pnpm](https://pnpm.io) 12 and
[Docker](https://docs.docker.com/get-started/get-docker/) with Compose.

```sh
cp .env.example .env
pnpm install
pnpm services:up
pnpm db:migrate
pnpm city:import
pnpm dev
```

Open <http://localhost:5173>. Pick a nickname and a team, zoom in and click a cell
to capture it.

## Project layout

| Path              | Contents                                        |
| ----------------- | ----------------------------------------------- |
| `apps/web`        | React client, built with Vite                   |
| `apps/server`     | Fastify server                                  |
| `packages/shared` | Schemas and types used by the client and server |
| `docs`            | Explanations of how the parts work              |
| `compose.yaml`    | PostgreSQL with PostGIS, and Redis              |

## Commands

| Command                 | What it does                                          |
| ----------------------- | ----------------------------------------------------- |
| `pnpm dev`              | Runs the server and the client with reload            |
| `pnpm build`            | Builds all packages into `dist`                       |
| `pnpm lint`             | Runs ESLint                                           |
| `pnpm format`           | Formats all files with Prettier                       |
| `pnpm typecheck`        | Checks types in all packages                          |
| `pnpm test`             | Runs unit tests, which need no services               |
| `pnpm test:integration` | Runs tests against the Compose services               |
| `pnpm services:up`      | Starts PostgreSQL and Redis and waits for them        |
| `pnpm services:down`    | Stops them; the data stays in Docker volumes          |
| `pnpm db:migrate`       | Applies pending database migrations                   |
| `pnpm db:rollback`      | Reverts the last migration                            |
| `pnpm city:import`      | Creates the grid of a city, Kyiv by default           |
| `pnpm db:explain`       | Measures the viewport query                           |
| `pnpm match:new`        | Ends the match and starts a new one with an empty map |

To delete the local data as well, run `docker compose down --volumes`.

## Documentation

- [Geodata](docs/geodata.md): the grid, spatial queries, map tiles and their cost
- [Live updates](docs/realtime.md): WebSocket protocol, reconnects and lost messages
- [Rate limits](docs/rate-limits.md): what stops scripts, and how it works
- [Captures and consistency](docs/consistency.md): atomic captures, storage and failures
- [City boundaries](apps/server/data/cities/README.md): how to add another city

## Health endpoints

- `GET /api/health` returns 200 while the process responds. It ignores the
  databases, because restarting the server does not repair them.
- `GET /api/ready` returns 200 when PostgreSQL and Redis both answer, and 503
  with the failing dependency otherwise. Load balancers should use this one.

## License

[MIT](LICENSE) for the code. City boundaries are © OpenStreetMap contributors and
available under the [ODbL](https://opendatacommons.org/licenses/odbl/1-0/).
