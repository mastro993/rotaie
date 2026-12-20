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

Then open **http://localhost:8080**, or `http://<your-server>:8080` from another device.

On the first start, Rotaie downloads the station list (about 3,300 stations) and starts sweeping the station boards. Trains appear within a minute or two, beginning with the big hubs, and the map fills up over the first 20–30 minutes. Statistics get more useful every day it runs, because history is only collected while the container is up.

### Settings

Copy the example file and change what you need. Compose picks up `.env` automatically.

```bash
cp .env.example .env
# edit .env, then apply it:
docker compose up -d
```

The most useful settings:

| Variable | Default | What it does |
|---|---|---|
| `PORT` | `8080` | Port on the host |
| `VT_MAX_RPS` | `6` | Maximum requests per second to ViaggiaTreno. Please keep it low. |
| `TRACK_INTERVAL_S` | `120` | How often each running train is refreshed, in seconds |
| `ENABLE_ITALO` | `true` | Also collect Italo trains |
| `RAIL_GEOMETRY` | `auto` | `auto` downloads the real track shapes once, `off` keeps straight lines between stops |
| `RETENTION_DAYS` | `120` | Days of history to keep, roughly 15–25 MB per day |
| `ON_TIME_MIN` / `LATE_MIN` | `5` / `15` | Delay thresholds used in the statistics |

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
  -p 8080:8080 -v "$(pwd)/data:/data" \
  -e VT_MAX_RPS=6 rotaie
```

## Install on Unraid

Rotaie isn't in Community Applications, so you build its image once from the Unraid terminal. It then shows up in the Docker tab like any other app, with its icon and a WebUI link. Everything is kept in `appdata`.

**1. Download and build.** Open the terminal (the `>_` icon at the top right of the Unraid web UI) and run:

```bash
mkdir -p /mnt/user/appdata/rotaie && cd /mnt/user/appdata/rotaie
wget -qO- https://github.com/mastro993/rotaie/archive/refs/heads/main.tar.gz | tar -xz
docker build -t rotaie:latest rotaie-main
```

**2. Start the container.**

```bash
docker run -d --name rotaie --restart unless-stopped \
  -p 8080:8080 \
  -v /mnt/user/appdata/rotaie/data:/data \
  -l net.unraid.docker.webui='http://[IP]:[PORT:8080]/' \
  -l net.unraid.docker.icon='https://raw.githubusercontent.com/mastro993/rotaie/main/docs/icon.png' \
  rotaie:latest
```

**3. Open it.** In the **Docker** tab, click the Rotaie icon and choose **WebUI**, or go to `http://<unraid-ip>:8080`.

A few things worth knowing:

- **Port already in use.** If another container already uses 8080, pick a free host port: change `-p 8080:8080` to, say, `-p 8090:8080` and `[PORT:8080]` to `[PORT:8090]`.
- **Settings.** Add `-e NAME=value` before `rotaie:latest`, for example `-e RETENTION_DAYS=60`, using the variables from the [settings table](#settings). To change them later, run `docker rm -f rotaie` and the `docker run` command again. Your data stays in appdata.
- **Database speed.** If your appdata share lives on a cache pool, using `/mnt/cache/appdata/rotaie/data` for the volume keeps the SQLite database off the user-share layer, which is a little faster.
- **Logs.** Click the Rotaie icon and choose **Logs**, or run `docker logs -f rotaie`.

**Updating.** Download and build the new version, then recreate the container with the same `docker run` command as in step 2:

```bash
cd /mnt/user/appdata/rotaie && rm -rf rotaie-main
wget -qO- https://github.com/mastro993/rotaie/archive/refs/heads/main.tar.gz | tar -xz
docker build -t rotaie:latest rotaie-main
docker rm -f rotaie
```

### With the Docker Compose Manager plugin

If you use the Docker Compose Manager plugin from Community Applications, do step 1 above. Then, in the Docker tab, add a new stack called `rotaie`, paste this compose file into it and press **Compose Up**:

```yaml
services:
  rotaie:
    build: /mnt/user/appdata/rotaie/rotaie-main
    image: rotaie:latest
    container_name: rotaie
    restart: unless-stopped
    ports:
      - "8080:8080"
    volumes:
      - /mnt/user/appdata/rotaie/data:/data
    environment:
      - VT_MAX_RPS=6
      - RETENTION_DAYS=120
    labels:
      net.unraid.docker.webui: "http://[IP]:[PORT:8080]/"
      net.unraid.docker.icon: "https://raw.githubusercontent.com/mastro993/rotaie/main/docs/icon.png"
```

To update, repeat step 1, then press **Compose Down** and **Compose Up**.

## Run without Docker

You need Node.js 22.13 or newer.

```bash
npm ci
npm start          # reads .env if present
```

To try the interface without contacting the real services, run `npm run demo`. It starts a local mock of the railway APIs with an invented timetable and three weeks of invented history.

## How it works

| Source | Covers | How it's used |
|---|---|---|
| [ViaggiaTreno](http://www.viaggiatreno.it) (RFI / Trenitalia public endpoints) | Every train on the RFI network: Frecce, Intercity, Regionale, Tper, Trenord on RFI lines, EC/EN | Station boards are swept to find trains, then each train's full status is polled |
| Italo In Viaggio (Italo's live station boards) | Italo trains | The boards of about 60 Italo stations are stitched together into trains |
| OpenStreetMap through Overpass (optional, one-off) | Track geometry | Trains follow the rails between stops instead of straight lines |
| OpenFreeMap, OpenRailwayMap | Map tiles | Loaded by your browser |

**Positions are estimated.** No public source gives GPS positions for Italian trains. Rotaie places each train along its route from three things: actual times at the stops it has passed, the schedule plus the live delay for the stops ahead, and the last point where RFI detected it. Between stops the train speeds up, cruises and brakes. That's accurate to roughly a minute of running. It's not a GPS fix.

**Track shapes.** With `RAIL_GEOMETRY=auto`, about 90 seconds after the first start Rotaie downloads the Italian railway network from OpenStreetMap in the background. This takes 30–60 minutes and a few hundred MB of memory, once. Until it finishes, trains move in straight lines. To rebuild it later, run `docker compose exec rotaie npm run rail:build`.

## Limitations

- **Unofficial interfaces.** ViaggiaTreno and Italo In Viaggio are public but unofficial, and they can change without notice. The defaults are deliberately gentle: at most 6 requests per second.
- **Missing operators.** Operators that ViaggiaTreno doesn't publish are missing, such as Ferrovienord lines out of Milano Cadorna, EAV, FSE (not all lines), GTT SFM and ARST.
- **Italo may be blocked.** Italo's boards sit behind bot protection. If they refuse requests from your server, the status endpoint reports `blocked` and everything else keeps working.
- **No login.** Keep Rotaie on your home network, or put it behind a reverse proxy with authentication before you expose it to the internet.

## API

The web page uses a JSON API that you can use too:

| Endpoint | Returns |
|---|---|
| `GET /api/live`, `GET /api/stream` | Snapshot of all trains; Server-Sent Events with `pos` and `meta` updates |
| `GET /api/search?q=` | Trains and stations matching a number or a name |
| `GET /api/train/:id` | One run: stops, times, delays, route geometry, history summary |
| `GET /api/train-number/:num?days=` | History of a train number |
| `GET /api/station/:code`, `/board` | Station statistics; live departures and arrivals |
| `GET /api/trip?from=&to=&date=&time=` | Direct trains between two stations, with risk |
| `GET /api/corridor?from=&to=&days=` | Performance of a stretch |
| `GET /api/overview?date=`, `/api/trend?days=` | Network punctuality for a day; daily trend |
| `GET /api/segments?days=`, `/api/routes?days=` | Where delay builds up; busiest relations |
| `GET /api/replay?t=` | Every train's position at a past moment |
| `GET /api/status` | Collector health |

Train ids look like `VT:S01700:9515:2026-12-15` (origin station, number, service day) or `IT:9975:2026-12-15` for Italo.

## Development

```bash
npm ci
npm test           # unit tests (node:test)
npm run demo       # mock data, no network needed
npm run dev        # restart on file changes
```

```
src/
  server.js          wiring, HTTP server, periodic jobs
  upstream/          ViaggiaTreno and Italo clients
  collectors/        train discovery and tracking, Italo board stitching
  runs.js            train model and delay estimates
  positions.js       where a train is at a given moment
  railgraph.js       OpenStreetMap rail graph and routing
  analytics.js       punctuality, stretches, risk
  replay.js          time machine
  api.js, hub.js     REST API and live push
public/              the web page (MapLibre GL, no build step)
tools/               mock services, demo, history seeder, rail graph builder
test/                unit tests
```

## License

[MIT](LICENSE). Rotaie is not affiliated with Trenitalia, RFI, Italo or any other operator. Train data belongs to its publishers. Map data © OpenStreetMap contributors, outline © Natural Earth.
