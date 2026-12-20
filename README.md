# Rotaie

**Every train in Italy, live on a map.** Rotaie shows where each train is, how late it's running, which platform it uses and how it got there. It remembers every journey, so you can see which trains, stations and lines are reliable and pick the least risky train for your trip.

It's a small self-hosted app: one Docker container with a SQLite database, opened in your browser.

![Rotaie showing a Frecciarossa from Turin to Salerno, with its stops, delays and route on the map](docs/screenshot.png)
<sub>Screenshot taken in demo mode, with invented trains and the offline map outline. With live data, the map uses OpenFreeMap tiles.</sub>

## What you get

- **Live map.** Every running train is a marker coloured by its delay. Arrows show moving trains, dots show trains standing at a station, and rings show trains about to depart. You get zoom, rotate, tilt, fullscreen and geolocation, light, dark and detailed basemaps, and an optional OpenRailwayMap overlay of the tracks.
- **Search and filters.** Look up a train number (`9519` or `FR 9519`) or a station. Filter by operator, category, delay and status, and by the stations a train calls at, starts from or ends at.
- **Train details.** Every stop with its scheduled time and its actual or expected time, the delay at each stop, platform changes and cancelled stops. You also see disruption notes, where the train was last detected, how its delay grew during the trip, and its last 30 days.
- **Stations.** Live departures and arrivals, trains approaching, punctuality by hour, and the least punctual trains.
- **Trip planner.** Direct trains between two stations, each rated by risk from its own record on that stretch. It also shows the best time of day to travel.
- **Network and lines.** Punctuality for today or any past day, by operator and category, with a 30-day trend. A map layer highlights the stretches where trains gain delay.
- **Time machine.** Replay any past moment and watch how a disruption spread through the network.

## Install with Docker

You need Docker with the Compose plugin. Rotaie runs on any Docker host: a Linux server, a NAS, a Mac, or an arm64 board like a Raspberry Pi 4 or 5. On Unraid, follow [Install on Unraid](#install-on-unraid) instead.

```bash
git clone https://github.com/mastro993/rotaie.git
cd rotaie
docker compose up -d --build
```

Then open **http://localhost:8736**, or `http://<your-server>:8736` from another device.

On the first start, Rotaie downloads the station list (about 3,300 stations) and starts sweeping the station boards. Trains appear within a minute or two, beginning with the big hubs, and the map fills up over the first 20–30 minutes. Statistics get more useful every day it runs, because history is only collected while the container is up.

### Settings

Copy the example file and change what you need. Compose picks up `.env` automatically.

```bash
cp .env.example .env
# edit .env, then apply it:
docker compose up -d
```

The most useful settings:

| Variable                   | Default    | What it does                                                                          |
| -------------------------- | ---------- | ------------------------------------------------------------------------------------- |
| `PORT`                     | `8736`     | Port on the host                                                                      |
| `VT_MAX_RPS`               | `6`        | Maximum requests per second to ViaggiaTreno. Please keep it low.                      |
| `TRACK_INTERVAL_S`         | `120`      | How often each running train is refreshed, in seconds                                 |
| `ENABLE_ITALO`             | `true`     | Also collect Italo trains                                                             |
| `RAIL_GEOMETRY`            | `auto`     | `auto` downloads the real track shapes once, `off` keeps straight lines between stops |
| `RETENTION_DAYS`           | `120`      | Days of history to keep, roughly 15–25 MB per day                                     |
| `ON_TIME_MIN` / `LATE_MIN` | `5` / `15` | Delay thresholds used in the statistics                                               |

`.env.example` lists every option with a short explanation.

### Everyday commands

```bash
docker compose logs -f          # follow the logs
docker compose restart          # restart
docker compose down             # stop (your data stays in ./data)
git pull && docker compose up -d --build   # update to the latest version
```

### Your data

Everything Rotaie stores lives in the `./data` folder next to `docker-compose.yml`:

- `rotaie.sqlite`: stations, every train run and its stops, the delay history
- `rail-graph.bin`: the track network used to draw routes, if `RAIL_GEOMETRY=auto`

To back it up, stop the container and copy the folder. To start fresh, stop the container and delete the folder.

### Without Compose

```bash
docker build -t rotaie .
docker run -d --name rotaie --restart unless-stopped \
  -p 8736:8736 -v "$(pwd)/data:/data" \
  -e VT_MAX_RPS=6 rotaie
```

## Install on Unraid

On Unraid, Rotaie runs as a Compose stack using the ready-made image `ghcr.io/mastro993/rotaie`. You don't need the terminal or a copy of the code.

1. **Install a Compose plugin.** In the **Apps** tab, search for _Docker Compose Manager_ (or _Compose Manager Plus_) and install it. Skip this if you already have one.
2. **Create the stack.** In the **Docker** tab, scroll down to the Compose section, click **Add New Stack** and name it `rotaie`.
3. **Paste the compose file.** Click the gear next to the `rotaie` stack, choose **Edit Stack**, then **Compose File**, paste this and save:

   ```yaml
   services:
     rotaie:
       image: ghcr.io/mastro993/rotaie:latest
       container_name: rotaie
       restart: unless-stopped
       ports:
         - '8736:8736'
       volumes:
         - /mnt/user/appdata/rotaie:/data
       environment:
         - VT_MAX_RPS=6
         - TRACK_INTERVAL_S=120
         - ENABLE_ITALO=true
         - RAIL_GEOMETRY=auto
         - RETENTION_DAYS=120
       labels:
         net.unraid.docker.webui: 'http://[IP]:[PORT:8736]/'
         net.unraid.docker.icon: 'https://raw.githubusercontent.com/mastro993/rotaie/main/docs/icon.png'
   ```

4. **Start it.** Click **Compose Up**. Rotaie then appears in the Docker tab with its icon. Click it and choose **WebUI**, or open `http://<unraid-ip>:8736`.

To **update**, click **Update Stack**: it pulls the latest image and recreates the container. Your data in `/mnt/user/appdata/rotaie` is kept.

A few things worth knowing:

- **Port already in use.** If another container already uses 8736, change the left number in `ports`, for example `"8737:8736"`, and the port in the `webui` label to match.
- **Settings.** Any variable from the [settings table](#settings) goes under `environment`. After changing them, click **Compose Up** again.
- **Database speed.** If your appdata share lives on a cache pool, mapping `/mnt/cache/appdata/rotaie` instead keeps the SQLite database off the user-share layer, which is a little faster.
- **Logs.** Click the Rotaie icon and choose **Logs**.

## Run without Docker

You need Node.js 22.13 or newer and [pnpm](https://pnpm.io) 10.

```bash
pnpm install
pnpm build
pnpm start         # reads .env if present, serves the API and the web app on :8736
```

To try the interface without contacting the real services, run `pnpm demo`. It builds the web app, starts a local mock of the railway APIs with an invented timetable and three weeks of invented history, and serves everything on http://localhost:8736.

## How it works

| Source                                                                         | Covers                                                                                          | How it's used                                                                    |
| ------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| [ViaggiaTreno](http://www.viaggiatreno.it) (RFI / Trenitalia public endpoints) | Every train on the RFI network: Frecce, Intercity, Regionale, Tper, Trenord on RFI lines, EC/EN | Station boards are swept to find trains, then each train's full status is polled |
| Italo In Viaggio (Italo's live station boards)                                 | Italo trains                                                                                    | The boards of about 60 Italo stations are stitched together into trains          |
| OpenStreetMap through Overpass (optional, one-off)                             | Track geometry                                                                                  | Trains follow the rails between stops instead of straight lines                  |
| OpenFreeMap, OpenRailwayMap                                                    | Map tiles                                                                                       | Loaded by your browser                                                           |

**Positions are estimated.** No public source gives GPS positions for Italian trains. Rotaie places each train along its route from three things: actual times at the stops it has passed, the schedule plus the live delay for the stops ahead, and the last point where RFI detected it. Between stops the train speeds up, cruises and brakes. That's accurate to roughly a minute of running. It's not a GPS fix.

**Track shapes.** With `RAIL_GEOMETRY=auto`, about 90 seconds after the first start Rotaie downloads the Italian railway network from OpenStreetMap in the background. This takes 30–60 minutes and a few hundred MB of memory, once. Until it finishes, trains move in straight lines. To rebuild it later, run `docker compose exec rotaie node dist/build-rail-graph.mjs` (or `pnpm rail:build` without Docker).

## Limitations

- **Unofficial interfaces.** ViaggiaTreno and Italo In Viaggio are public but unofficial, and they can change without notice. The defaults are deliberately gentle: at most 6 requests per second.
- **Missing operators.** Operators that ViaggiaTreno doesn't publish are missing, such as Ferrovienord lines out of Milano Cadorna, EAV, FSE (not all lines), GTT SFM and ARST.
- **Italo may be blocked.** Italo's boards sit behind bot protection. If they refuse requests from your server, the status endpoint reports `blocked` and everything else keeps working.
- **No login.** Keep Rotaie on your home network, or put it behind a reverse proxy with authentication before you expose it to the internet.

## API

The web page uses a JSON API that you can use too:

| Endpoint                                       | Returns                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------ |
| `GET /api/live`, `GET /api/stream`             | Snapshot of all trains; Server-Sent Events with `pos` and `meta` updates |
| `GET /api/search?q=`                           | Trains and stations matching a number or a name                          |
| `GET /api/train/:id`                           | One run: stops, times, delays, route geometry, history summary           |
| `GET /api/train-number/:num?days=`             | History of a train number                                                |
| `GET /api/station/:code`, `/board`             | Station statistics; live departures and arrivals                         |
| `GET /api/trip?from=&to=&date=&time=`          | Direct trains between two stations, with risk                            |
| `GET /api/corridor?from=&to=&days=`            | Performance of a stretch                                                 |
| `GET /api/overview?date=`, `/api/trend?days=`  | Network punctuality for a day; daily trend                               |
| `GET /api/segments?days=`, `/api/routes?days=` | Where delay builds up; busiest relations                                 |
| `GET /api/replay?t=`                           | Every train's position at a past moment                                  |
| `GET /api/status`                              | Collector health                                                         |

Train ids look like `VT:S01700:9515:2026-12-15` (origin station, number, service day) or `IT:9975:2026-12-15` for Italo.

## Development

Rotaie is a TypeScript monorepo managed with pnpm workspaces.

```bash
pnpm install
pnpm dev           # server on :8736 (restarts on changes), web app with hot reload on :5173
pnpm demo          # mock data, no network needed
pnpm check         # oxlint, oxfmt check, type check and tests for every package
pnpm format        # format everything with oxfmt
```

`pnpm dev` talks to the real ViaggiaTreno and Italo services. To develop against the mock instead, run `pnpm --filter @rotaie/server demo` in one terminal and `pnpm --filter @rotaie/web dev` in another, then open http://localhost:5173.

```
apps/
  server/            Fastify API, collectors and live push (Node, SQLite)
    src/
      main.ts        entry point; context.ts wires the services, app.ts the HTTP server
      api/routes.ts  REST API, validated with zod
      upstream/      ViaggiaTreno and Italo clients
      collectors/    train discovery and tracking, Italo board stitching
      runs.ts        train model and delay estimates
      positions.ts   where a train is at a given moment
      railgraph.ts   OpenStreetMap rail graph and routing
      analytics.ts   punctuality, stretches, risk
      replay.ts      time machine
      hub.ts, sse.ts live positions over Server-Sent Events
    scripts/         mock services, demo, history seeder, rail graph builder
    test/            unit and API tests (Vitest)
  web/               React app built with Vite
    src/
      router.tsx     TanStack Router: one route per tab, the detail sheet in the URL
      lib/api.ts     TanStack Query options for every endpoint
      lib/map-view.ts MapLibre map (imperative, outside React)
      lib/live-store.ts live and replayed train positions
      panels/        Trains, Plan a trip, Network, Lines, and the detail sheet
packages/
  shared/            API types, operators, delay bands and Europe/Rome time, used by both apps
```

Every view has its own URL, so trains, stations and trips can be shared: `/?train=VT:S01700:9515:2026-12-15`, `/?station=S01700`, `/trip?from=S01700&to=S08409`, `/network?date=2026-12-14`, `/lines?days=30`.

## License

[MIT](LICENSE). Rotaie is not affiliated with Trenitalia, RFI, Italo or any other operator. Train data belongs to its publishers. Map data © OpenStreetMap contributors, outline © Natural Earth.
