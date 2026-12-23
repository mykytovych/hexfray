# Hexfray

A real-time territory war on a real city map. Players join a team and capture
hexagonal cells of the city, and everyone connected sees the map change live.

> Work in progress. The project is built in milestones, one pull request at a time.
> Right now it contains the project setup: an empty page that shows whether the
> server can reach PostgreSQL and Redis.

## Getting started

You need [Node.js](https://nodejs.org) 26, [pnpm](https://pnpm.io) 12 and
[Docker](https://docs.docker.com/get-started/get-docker/) with Compose.

```sh
cp .env.example .env
pnpm install
pnpm services:up
pnpm dev
```

Open <http://localhost:5173>. The page should list PostgreSQL and Redis as `up`.

## Project layout

| Path              | Contents                                        |
| ----------------- | ----------------------------------------------- |
| `apps/web`        | React client, built with Vite                   |
| `apps/server`     | Fastify server                                  |
| `packages/shared` | Schemas and types used by the client and server |
| `compose.yaml`    | PostgreSQL with PostGIS, and Redis              |

## Commands

| Command                 | What it does                                   |
| ----------------------- | ---------------------------------------------- |
| `pnpm dev`              | Runs the server and the client with reload     |
| `pnpm build`            | Builds all packages into `dist`                |
| `pnpm lint`             | Runs ESLint                                    |
| `pnpm format`           | Formats all files with Prettier                |
| `pnpm typecheck`        | Checks types in all packages                   |
| `pnpm test`             | Runs unit tests, which need no services        |
| `pnpm test:integration` | Runs tests against the Compose services        |
| `pnpm services:up`      | Starts PostgreSQL and Redis and waits for them |
| `pnpm services:down`    | Stops them; the data stays in Docker volumes   |

To delete the local data as well, run `docker compose down --volumes`.

## Health endpoints

- `GET /api/health` returns 200 while the process responds. It ignores the
  databases, because restarting the server does not repair them.
- `GET /api/ready` returns 200 when PostgreSQL and Redis both answer, and 503
  with the failing dependency otherwise. Load balancers should use this one.

## License

[MIT](LICENSE)
