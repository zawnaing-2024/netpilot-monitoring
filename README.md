# NetPilot AI

AI-powered network intelligence for ISPs, MSPs, SMEs and multi-branch companies in Southeast Asia.

This repository contains the first delivery milestone: a working **MikroTik RouterOS portal** with live monitoring, multi-site organization, alert-driven incidents, deterministic AI-style troubleshooting, and approval-gated network automation.

![stack](https://img.shields.io/badge/backend-FastAPI%20%2B%20SQLAlchemy-059669) ![stack](https://img.shields.io/badge/frontend-React%20%2B%20TypeScript%20%2B%20Vite-0891b2) ![device](https://img.shields.io/badge/device-MikroTik%20RouterOS%207-7c3aed)

---

## What is included

| Area | Capability |
| --- | --- |
| Monitoring | Per-device polling (REST API or native RouterOS API), CPU/memory/uptime/temperature, router IP addresses, cached routing table with static/connected/OSPF/BGP classification and search/filter, interface counters and bps rates, traffic history with current/average/min/max per direction and % of link speed, interface grouping (fiber, RJ45, PPPoE, VLAN, bonding, other/VPN), fleet-wide traffic by interface type on the dashboard, SFP fiber RX/TX power history (daily/monthly/yearly), historical charts, device logs, 24-hour and 7-day availability on the device detail card, and super-admin bulk polling of selected devices from the Devices list |
| NOC board | Read-only operating picture (`/noc`) for the NOC team: fleet and per-device availability estimated from poll samples (with fleet-wide collector outages excluded), missed-poll gaps, reboots and poll freshness, alert queue ageing with MTTA/MTTR, grouped WAN degradations, per-router WAN SLA (24h/7d probe windows) and current upstream link utilization columns, grouped upstream SLA breaches, upstream links near capacity, active incidents, maintenance windows, meaningful down links and optical faults, 24-hour log noise by router, and stale or failed configuration backups. Also carries the team graph board: roles with the NOC board editing capability (super admin and network admin by default) can add bandwidth graphs for any router interface or ping history graphs for any probe target, each with its own range, and the shared layout is stored in the app database. 24-hour, 48-hour and 7-day windows with 30-second auto-refresh; nothing on the page writes to a router |
| Multi-site | Sites with rolled-up device health and alert counts; site-scoped dashboards |
| Site topology | Open a site → **Topology** to see routers and unmanaged neighbours as a graph. Neighbour tables (`/ip/neighbor`) are read-only, refreshed automatically every 20 minutes for online routers and on demand from the page; every link shows its negotiated speed, separate ↓ downlink (Rx) and ↑ uplink (Tx) utilization and live up/down/unknown status, with a warning when a manual link names a port that does not exist on the router. Adjacencies seen only via MNDP/CDP (no LLDP) are marked as shared L2 segments and use only the site router's counters. Manual A-port ↔ B-port links override discovered links between the same two routers and can be removed without touching the routers |
| Upstream health | ML-style upstream/WAN interface detection with operator feedback, continuous router-side probes of the gateway/P2P IP and your DNS servers, 6-hour loss/RTT sparklines, a full-day (00:00–23:59) performance report with combined packets sent/received/lost, loss %, normal and peak latency, per-target hourly packet/loss and latency charts for the gateway and each DNS server, upstream traffic and fiber power (when the upstream port is SFP), a fleet-wide daily comparison page across all routers with the same per-target charts and totals, and alerting on packet loss or latency degradation. Per-router and per-target SLA compliance is scored over 24-hour and 7-day windows against a configurable availability target (default 99.5%) plus the loss and RTT thresholds, and the upstream link shows live utilization and 24-hour peak against configurable warning/critical percentages, with an optional manual link-capacity override for VLAN/bonding uplinks that report no speed. Range-selectable ping history graphs live on the NOC board |
| Router tables | NAT rules collected on every poll (chain, action, match, translation, counters, enabled/dynamic state) with a NAT tab on every device page (after Routing) and an action/chain summary; routing-table summary (total/active, static/connected, protocol mix) refreshed every 5 minutes; interface summary (up/down/disabled, fiber, errors, drops) for each router. The Dashboard and every device Overview show a five-card summary strip (NAT, routing, interfaces, logs, alerts); device logs open on their own page (`/devices/:id/logs`) with severity filters and the router's saved traceroutes with AS/organization hops; fleet NAT, routing and interface cards also appear on the Upstream health page |
| Router dashboard | Single-pane per-router view (`/devices/:id/dashboard`, opened from the Devices list or the device header): CPU/memory gauges, availability, interface/alert/temperature summary, NAT/routing/interface summary cards, upstream daily loss/latency/traffic/fiber charts with a day picker, saved traceroutes with expandable AS/organization hops, a 6-hour CPU/memory chart, open alerts, and a compact interface table |
| Alerts & incidents | Threshold rules (CPU, memory, upstream link utilization), reachability, interface down/errors, SFP fiber RX power/loss/TX fault, upstream degradation, Telegram/email notifications, in-portal toasts with sound, desktop notifications when the tab is in the background, auto-resolve, acknowledge/resolve, critical alerts open incidents automatically, per-device/site/fleet maintenance windows that suppress notifications and incident creation |
| Incident timeline | Detail page per incident (`/incidents/:id`) correlating the incident lifecycle with each linked alert: opened, acknowledged, resolved, plus one-click Investigate/Resolve/Reopen and links to the router dashboard and troubleshooting |
| Reports | Per-router daily report (`/reports`) with upstream packets/loss/latency, alert counts and interface state for 1/7/30-day windows, a CSV export, an alert-history CSV export, an optional scheduled daily or weekly summary email, and 30-minute / hourly Telegram upstream bandwidth snapshots |
| AI Troubleshoot | Deterministic correlation engine over live telemetry: findings, ranked root causes with confidence, runbook recommendations, saved diagnosis history |
| Automation | Validated RouterOS actions plus reusable templates or hand-written scripts, proposed as changes with engineer approval, explicit apply step and full command/result audit |
| Diagnostics | Ping and traceroute executed from the router itself for IP or DNS-name targets (names resolved server-side first), with optional source interface and source IP; traceroute hops are labelled with AS number and organization for public addresses, and saved traces are reviewable from Diagnostics and the Troubleshoot page |
| Settings | Alert thresholds and alerting behavior (including upstream link utilization warning/critical percentages), Telegram/email notification channels, an "email every portal user" recipient mode, scheduled report delivery, and user management (super admin only) with super admin, operator (alert triage), network admin (devices, NOC board and monitoring thresholds) and read-only viewer roles; each account can carry an optional email. Any role granted `settings` can open the page read-only; `settings_manage` unlocks the threshold, fiber and notification cards. The AI provider card, application/runtime card, signed-in account card, recommended-defaults note, alert sound test, scheduled reports card, "email every portal user" toggle, notification test button, permission matrix and user table are visible to super admins only |

The AI layer is intentionally **local and deterministic** in this milestone. No prompt or telemetry leaves the server. The settings surface is prepared for an LLM provider later without changing the diagnosis contract.

---

## Architecture

```
frontend/                  React 18 + TypeScript + Vite + Tailwind
  src/pages/               Dashboard, NOC board, Sites, Site topology, Devices, Router dashboard,
                           Device detail, Upstream health, Alerts, Incidents,
                           Incident detail, Maintenance, Reports, AI Troubleshoot,
                           Change Control, Settings
  src/components/          Tables, charts, forms, modals, shared UI
  src/lib/                 Typed API client, formatters

backend/                   FastAPI + SQLAlchemy 2.0 + SQLite
  app/models.py            Sites, devices, interfaces, router addresses, NAT rules,
                           metrics, logs, alerts, incidents, maintenance windows,
                           change proposals, diagnoses, topology links, settings
  app/services/
    mikrotik/              Protocol-agnostic collector with REST + native API connectors
    collector.py           Polling, metric/interface/log persistence, alert evaluation
    topology.py            Read-only neighbour discovery and per-site link graph
    scheduler.py           APScheduler tick with per-device intervals and worker pool
    alerts.py              Rule engine, fingerprints, auto-resolve, incident creation
    maintenance.py         Active/scheduled window matching for alert suppression
    reports.py             Daily/weekly report aggregation, CSV and scheduled email
    troubleshoot.py        Heuristic diagnosis engine
    automation.py          Action catalog, validation, command rendering, approval lifecycle
  app/routers/             Auth, sites, devices, dashboard, alerts, incidents,
                           maintenance, reports, troubleshoot, automation, settings
  scripts/mock_routeros.py Local RouterOS REST mock for development
  scripts/smoke_test.py    End-to-end API smoke test

scripts/                   install.sh, start.sh, dev.sh, docker.sh
Dockerfile                 Multi-stage: Vite build -> Python runtime serving the SPA
docker-compose.yml         Portal container, persistent SQLite volume, demo profile
```

**Polling flow:** the scheduler ticks every `POLL_TICK_SECONDS`, selects devices whose own interval has elapsed, and dispatches them to a thread pool. Each poll collects a shared `SystemSnapshot` from either connector, then persists device state, metrics, interfaces (with bps deltas and negotiated link speed), rolls the traffic sample into an hourly bucket, SFP optics samples (every 2 minutes, retained 400 days), router addresses, the current NAT rule set (replaced atomically per poll; counters update in place), a cached routing-table summary (at most every 5 minutes), and new logs, and evaluates alert rules.

**Traffic history:** raw interface samples are kept for 7 days at poll resolution, while hourly rollups (sum/min/max/sample count per interface) are kept for 400 days so month, year and custom ranges keep working. A separate 15-minute rollup (`interface_traffic_15m`, kept 90 days) stores spike-filtered average, median and max per bucket: samples above the interface's physical speed (or twice the purchased rate when speed is unknown) and isolated values above 20× their neighbours are dropped and counted, so forecasting never has to clean counter spikes at read time. Fleet traffic views and the per-interface series API use the hourly rollups for 24-hour, 7-day, 30-day, 1-year and custom ranges, while the device Interfaces tab shows live rates, counters and optical diagnostics. Every interface row has a **Graph** button that opens the same current/average/min/max breakdown and chart as the router dashboard, with 1h/2h/6h/24h/7d ranges plus a custom start/end window. Traffic charts draw each direction's average rate as a line over a shaded min–max envelope per bucket.

**Fleet traffic:** the dashboard adds a "Traffic by interface type" view that sums Rx/Tx across every device for Fiber, RJ45, PPPoE, VLAN, Bonding and Other/VPN interfaces. It reuses the same range presets and custom dates, showing current, average, min and max per direction plus a chart per category; the backend joins interface metadata to classify samples and switches between raw metrics and hourly rollups based on the selected window.

**Forecast readiness:** the scheduler refreshes 15-minute buckets every 15 minutes (backfilling 48 hours at startup). After enough history accumulates, run `docker exec netpilot python /app/scripts/forecast_check.py` to evaluate 15-minute, 1-hour and 4-hour persistence and a time-of-day profile for each configured upstream link, along with coverage, gap and rejected-spike statistics; the script sets its own readiness thresholds (14-day span, 12 continuous days, 90% coverage, 1-hour MAE ≤ 8 percentage points and a daily profile that beats persistence).

**Traffic by application:** the dashboard also shows a per-router mix of Facebook, YouTube / Google, TikTok, Telegram, VPN, CDN (Akamai, Cloudflare, Fastly, CDN77, Netflix) and Other traffic, with 24-hour volumes in GB estimated by integrating each stored 5-minute sample. Every 5 minutes the scheduler runs a read-only torch capture for 5 seconds on each online router's upstream interface (configured upstream interface, else the default route's interface, else the interface holding the public address) and classifies each flow on the remote endpoint, preferring the side that is not the router itself or its LAN. Classification first matches the router's `/ip/dns/cache/all` names against Facebook/Instagram/WhatsApp, YouTube/googlevideo, TikTok/ByteDance (including `v16-webapp-prime.tiktok.com`) and Telegram domains, then falls back to coarse Meta, Google and Telegram address ranges and VPN ports/protocols (WireGuard, OpenVPN, IPsec, PPTP, L2TP, GRE). Remaining public flows are looked up in batch against Team Cymru (cached 24 hours) and Meta (AS32934), ByteDance/TikTok (AS396986, AS138699), Telegram (AS62014, AS62041, AS59930, AS44907, AS211157), ProtonVPN (AS209103), Datacamp (AS212238) and M247 (AS9009) are folded into their category, so the fetches run only for the top 30 unclassified hosts per sample and only when `NETPILOT_ASN_LOOKUP` is enabled. Captures are serialized and retried with a widened timeout, a pause after 404/400 errors or timeouts, and progressively shorter capture windows (5s, 3s, 2s), which keeps slow or busy management links sampling reliably; the last outcome per router is stored and shown on the card when a router has no fresh sample. Rx/Tx rates for the six categories are stored per sample and kept for 7 days; the card shows the latest mix as a stacked bar with per-category rates, per-category and total 24-hour volumes in GB, and an hourly-average trend for the last 24 hours. Torch only reports per-flow addresses when RouterOS streams them over REST (for example 7.12 returns aggregate counters only, while 7.24 and 7.25 return per-flow rows, so older routers stay unsampled and say so on the card), and traffic that resolves to neither a known domain, range nor VPN port is counted as Other — which is common for CDN, peering and local content. Sampling is passive: no firewall, queue or router configuration is touched.

**Router state:** each poll stores `/ip/address` entries so router IPs appear in the device inventory and feed the diagnostics source-IP picker. NAT rules from `/ip/firewall/nat` (up to 2,000) are stored per router with their live packet/byte counters; the table is read-only and is replaced on each poll, so removed rules disappear. A routing-table summary (total, active, static, connected, dynamic, protocol counts) is cached on the device and refreshed at most every 5 minutes, which keeps fleet summaries cheap. The routing table itself is read live from `/ip/route` when the Routing tab is opened (up to 2,000 routes) and cached server-side for 120 seconds, so repeat loads are instant; the Refresh button bypasses the cache. When dynamic routes are present, protocol flags are merged from `/routing/route`, so the tab separates connected, static, OSPF, BGP, other dynamic and disabled routes with matching filters. The diagnostics panel offers source interface and source IP drop-downs for ping and traceroute.

**Connectors:**
- `rest` — RouterOS REST API over HTTP/HTTPS with Basic auth (`httpx`, `trust_env=False` so environment proxies never intercept management traffic).
- `api` — native RouterOS binary API via `librouteros`, with SSL support on port 8729.

Credentials are Fernet-encrypted at rest, with the key derived from `SECRET_KEY`. They are never returned by the API (`password_set` is exposed instead).

---

## Install

### Option A — install script (macOS / Linux)

Prerequisites: Python 3.10+, Node.js 20+.

```bash
./scripts/install.sh   # virtualenv, backend deps, frontend build, generates backend/.env
./scripts/start.sh     # built UI + API on http://127.0.0.1:8010
```

`install.sh` creates `backend/.env` with a random `SECRET_KEY` if one does not exist. Edit that file to set `ADMIN_USERNAME` / `ADMIN_PASSWORD` before the first start, or change them afterwards in the database. `start.sh` serves the pre-built SPA from the same process; set `NETPILOT_HOST` / `NETPILOT_PORT` to change the bind address.

For a development loop with hot reload and the RouterOS mock:

```bash
./scripts/dev.sh   # UI http://127.0.0.1:5173, API :8010, mock RouterOS :8099
```

### Option B — Docker Compose (recommended for servers)

```bash
cp .env.example .env   # set SECRET_KEY and ADMIN_PASSWORD
./scripts/docker.sh up # build image, start container, wait for health
```

The same steps manually:

```bash
cp .env.example .env
docker compose up -d --build
```

The portal listens on `http://127.0.0.1:8010` by default (`NETPILOT_PORT` in `.env`); inside the container uvicorn runs on port `8000`. SQLite data lives in the named volume `netpilot-data` mounted at `/data`, so `docker compose down` keeps history while `docker compose down -v` removes it.

To evaluate the portal without hardware, start the bundled RouterOS simulator:

```bash
./scripts/docker.sh demo
```

Then add a device with protocol **REST API**, host `http://mock-routeros:8099`, username `admin`, password `mockpass`. The mock is reachable by service name from the NetPilot container; its host port is `8099`.

Helper commands: `./scripts/docker.sh logs|status|restart|down|build`.

### Ubuntu production server (Docker + nginx)

Tested target: Ubuntu 22.04/24.04, Docker Engine with the Compose plugin, nginx in front for TLS. The portal needs outbound access to the routers' REST API (HTTPS 443 or HTTP 80) or RouterOS API (8728/8729).

1. Install Docker Engine and Compose (official Docker apt repository):

   ```bash
   sudo apt update && sudo apt install -y ca-certificates curl gnupg ufw
   sudo install -m 0755 -d /etc/apt/keyrings
   curl -fsSL https://download.docker.com/linux/ubuntu/gpg | sudo gpg --dearmor -o /etc/apt/keyrings/docker.gpg
   echo "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.gpg] https://download.docker.com/linux/ubuntu $(. /etc/os-release && echo $VERSION_CODENAME) stable" | sudo tee /etc/apt/sources.list.d/docker.list >/dev/null
   sudo apt update && sudo apt install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
   sudo systemctl enable --now docker
   sudo usermod -aG docker "$USER"   # log out and back in
   ```

2. Clone the repository (read-only deploy key is enough):

   ```bash
   sudo mkdir -p /opt/netpilot && sudo chown "$USER" /opt/netpilot
   ssh-keygen -t ed25519 -C netpilot-server -f ~/.ssh/netpilot_deploy -N ""
   cat ~/.ssh/netpilot_deploy.pub   # add as a Deploy key (read-only) on the GitHub repo
   git clone git@github.com:zawnaing-2024/noc-portal.git /opt/netpilot
   ```

3. Configure secrets before the first start:

   ```bash
   cd /opt/netpilot
   cp .env.example .env
   chmod 600 .env
   sed -i "s|^SECRET_KEY=.*|SECRET_KEY=$(openssl rand -base64 48 | tr -d '\n')|" .env
   # set a strong ADMIN_PASSWORD in .env now — it is only applied when the admin is first created
   ```

   Keep `SECRET_KEY` backed up somewhere safe: it decrypts the stored router passwords and notification secrets. Changing it makes existing encrypted values unreadable (re-enter them afterwards).

4. Start the stack. To keep port 8010 off the public interface, change the port mapping in `docker-compose.yml` to `127.0.0.1:${NETPILOT_PORT:-8010}:8000` before starting:

   ```bash
   ./scripts/docker.sh up     # or: docker compose up -d --build
   curl -fsS http://127.0.0.1:8010/api/health
   ```

   Data lives in the named volume `netpilot-data` (`/data/netpilot.db`), so rebuilds and `docker compose down` keep history. The container restarts automatically (`restart: unless-stopped`) and health-checks `/api/health`.

5. Firewall and TLS reverse proxy:

   ```bash
   sudo ufw allow OpenSSH && sudo ufw allow 'Nginx Full' && sudo ufw enable
   sudo apt install -y nginx certbot python3-certbot-nginx
   sudo tee /etc/nginx/sites-available/netpilot >/dev/null <<'EOF'
   server {
       listen 80;
       server_name noc.example.com;
       client_max_body_size 25m;
       location / {
           proxy_pass http://127.0.0.1:8010;
           proxy_set_header Host $host;
           proxy_set_header X-Real-IP $remote_addr;
           proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
           proxy_set_header X-Forwarded-Proto $scheme;
           proxy_read_timeout 120s;
       }
   }
   EOF
   sudo ln -s /etc/nginx/sites-available/netpilot /etc/nginx/sites-enabled/netpilot
   sudo nginx -t && sudo systemctl reload nginx
   sudo certbot --nginx -d noc.example.com
   ```

6. First login at `https://noc.example.com` with the `ADMIN_USERNAME` / `ADMIN_PASSWORD` from `.env`, then change the password in **Settings → Users and permissions**, add sites and routers, and configure Telegram/site groups as needed.

7. Updates:

   ```bash
   cd /opt/netpilot
   git pull
   docker compose up -d --build
   ```

8. Backup (online, no downtime) and restore:

   ```bash
   mkdir -p /opt/netpilot/backups
   docker compose exec -T netpilot python -c "import sqlite3; s=sqlite3.connect('/data/netpilot.db'); d=sqlite3.connect('/data/backup.db'); s.backup(d); d.close(); s.close()"
   docker cp netpilot:/data/backup.db "/opt/netpilot/backups/netpilot-$(date +%F).db"
   docker compose exec -T netpilot rm -f /data/backup.db
   ```

   To restore, stop the container, copy the file back over `/data/netpilot.db` inside the volume, and start again. Back up `/opt/netpilot/.env` too (SECRET_KEY).

9. Housekeeping: keep the host clock synced (`timedatectl status`), restrict RouterOS `www-ssl`/API services to the server's address, and use a least-privilege RouterOS user for monitoring. See **Onboarding a real MikroTik router** below.


### Option C — manual development

Backend:

```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env
# edit SECRET_KEY and ADMIN_PASSWORD before any shared deployment
uvicorn app.main:app --host 127.0.0.1 --port 8010 --reload
```

Frontend, in a second terminal:

```bash
cd frontend
npm install
npm run dev
```

The API is at `http://127.0.0.1:8010/api` with interactive docs at `/docs`; the Vite dev server proxies `/api` to `8010` and serves the UI at `http://127.0.0.1:5173`.

First-run credentials (from `.env`): **admin / admin123**. Change them, then open **Settings → Users and permissions** to create operator accounts (acknowledge/resolve alerts), network admin accounts (add and edit devices, manage NOC board graphs and monitoring thresholds) or viewer accounts for people who only need to watch the NOC board and device health.

### Demo without hardware

A RouterOS REST mock is included so the full portal can be exercised locally:

```bash
cd backend
source .venv/bin/activate
python -m uvicorn scripts.mock_routeros:app --host 127.0.0.1 --port 8099
```

Then in the portal:

1. Create a site (or use the seeded **Demo Lab**).
2. Add a device:
   - Protocol: **REST API**
   - Host: `http://127.0.0.1:8099`
   - Username: `admin`, Password: `mockpass`
   - TLS verification: off
   - Poll interval: `30` seconds
3. Wait for the first poll. The mock exposes seven interfaces, including VLAN and bonding ports, `ether2` down and SFP interfaces with periodic errors, so alerts, incidents, diagnostics and diagnoses become populated.

End-to-end API check against a locally running stack:

```bash
cd backend && source .venv/bin/activate
python scripts/smoke_test.py
```

### Production-style single process

`./scripts/start.sh` (or `install.sh` + `start.sh`) runs the built SPA and API from one uvicorn process. For anything beyond a lab, put a reverse proxy with TLS in front and restrict management access; the seeded account is a super admin and every other account should be created from Settings → Users and permissions.

---

## Onboarding a real MikroTik router

### REST API (recommended)

RouterOS 7.9+ exposes REST. On the router:

```routeros
# Lab only: plain HTTP. Prefer HTTPS with a certificate in production.
/ip service enable www
/ip service set www port=80

# Production: HTTPS REST
/ip service enable www-ssl
/ip service set www-ssl port=443 certificate=<your-certificate>
/ip service set www-ssl address=10.0.0.0/8

# Dedicated least-privilege user.
# Monitoring only:
/user group add name=netpilot-read policy=read,api,rest-api,test
# Monitoring plus approved automation:
/user group add name=netpilot-ops policy=read,write,api,rest-api,test
/user add name=netpilot group=netpilot-ops password=<strong-password>

# Restrict management access at the firewall as well.
```

In NetPilot:
- Protocol: **REST API**
- Host: `https://192.168.88.1` (include the scheme; include a non-standard port if needed)
- Username/password: the dedicated account
- Verify TLS: on for CA-signed certificates, off only for self-signed lab devices

> RouterOS uses a self-signed certificate by default for `www-ssl`. Either import a proper certificate or disable verification for that device. Never expose management ports to the internet.

### Native RouterOS API

```routeros
/ip service enable api
/ip service set api address=10.0.0.0/8
# TLS variant:
/ip service enable api-ssl
```

In NetPilot:
- Protocol: **RouterOS API**
- Host: router IP without a scheme, e.g. `192.168.88.1`
- Port: `8728` (plain) or `8729` (TLS)

The native connector uses `librouteros`. It is implemented against the same snapshot/action contract as REST; validate against your RouterOS version before production use.

### Connectivity notes

- The router must be reachable from the **NetPilot backend**, not from your browser.
- Management traffic deliberately ignores `HTTP(S)_PROXY` / `NO_PROXY` environment variables.
- Use the **Test connection** button in the device form before saving.

---

## Alerting and incidents

Rules currently evaluated on every poll:

- `device_unreachable` — consecutive poll failures exceed `offline_after_failures`
- `cpu_high` / `memory_high` — warning and critical threshold bands
- `interface_down` — an enabled, in-use interface is not running. Empty unused ports (no comment, IP address, traffic counters or SFP module) are ignored; if such an alert already exists it is resolved on the next poll
- `interface_errors` — error or drop counters increased
- `fiber_rx_low` — SFP receive power at or below the warning/critical dBm thresholds
- `fiber_rx_loss` / `fiber_tx_fault` — SFP reports no received light or a transmit fault (critical)
- `upstream_degraded` — an upstream probe (gateway/P2P or DNS) crosses its packet-loss or RTT threshold, or the probe itself fails
- `link_utilization` — each monitored WAN link's traffic (the higher of Rx and Tx) reaches the warning or critical share of that link's speed (default 70% / 90%, disableable in Settings). The link speed comes from the interface, or from the per-link **Purchased Mbps** value on the upstream panel (primary fallback: **Primary link capacity (Mbps)** in Configure); it auto-resolves when utilization drops back below the warning band, the link is unticked in **Monitor**, or monitoring is turned off
- `link_capacity_exceeded` — a monitored WAN link reaches or passes 100% of its purchased Mbps. This is a separate critical rule from `link_utilization` (a new alert is opened instead of silently updating the near-congestion one), so it notifies again and the title says "upgrade bandwidth or add a second link"; when a purchased capacity is set, the message also recommends a target plan ("move the purchased capacity from 1000 Mbps to at least 1240 Mbps"). It resolves (with a recovery message) when traffic drops back under 100%, and the near-congestion `link_utilization` alert takes over if the link stays above the warning band

Alerts are keyed by a stable fingerprint (`device:rule[:subject]`), so repeated breaches update the existing alert instead of duplicating it. Conditions clearing auto-resolve the alert. A **critical** alert opens an incident (or attaches to the open incident for that device) so an outage is triaged as one unit.

Thresholds and toggles live in **Settings** and apply from the next poll.

### Push notifications (Telegram / email)

Alert notifications can be pushed to Telegram, email, or both, for routers in the fleet. Configure them in **Settings → Notifications**:

1. Enable notifications and at least one channel.
2. **Telegram** — create a bot with @BotFather, then enter the bot credential and the default chat ID (or `@channel`). To send each site's routers to their own group: create the group, add the bot as a member, post any message in the group, click **Find chat IDs** in Settings (reads the bot's recent chats), and copy the negative `-100…` group ID into that site's row under **Telegram groups by site**. Routers in a mapped site deliver to that group; routers without a mapping (or a site row left blank) use the default chat ID.
3. **Email** — enter SMTP host/port, sender, comma-separated recipients, optional username/password, and STARTTLS. Port `465` uses implicit SSL. Tick **Email every portal user** to also deliver to the email saved on each user account (alerts, test messages and scheduled reports); accounts without an email are skipped, and the To list is kept alongside them.
4. Save, then use **Send test** to verify delivery. The test covers the default Telegram chat and each configured site group, with one result row per destination.

**Message language:** alerts, recovery messages, test notifications and the Telegram bandwidth snapshots are bilingual — the English message first, then a `မြန်မာ` block with the same condition in Burmese. Scheduled report emails, in-portal notifications and every other message stay English-only. Technical terms are kept in English in both blocks: interface and VLAN names, rx/tx, Mbps/Gbps, CPU, memory, SFP, RTT, packet loss, QoS/queues, rate limits, bandwidth, capacity, congestion, demand, fault and provider names.

Messages are sent once when a `device_unreachable`, `cpu_high`, `memory_high`, `interface_down` (link down), fiber optical-power alert (`fiber_rx_low`/`fiber_rx_loss`/`fiber_tx_fault`), `upstream_degraded` (packet loss / RTT), `link_utilization` (near congestion) or `link_capacity_exceeded` (over the purchased plan) alert opens or updates on any router — interface down and link events are delivered per router and per port/link, and packet-loss/RTT alerts fire even when traffic is well within the purchased capacity. `interface_errors` stays in the portal and is not pushed. A recovery message with a `[RECOVERED]` subject follows when `device_unreachable`, `interface_down`, `upstream_degraded` or `link_capacity_exceeded` clears (for example "Interface ether5 is up again" or "Upstream link ether1 back within purchased capacity on HQ Core"). Telegram bot credentials and SMTP passwords are Fernet-encrypted at rest, masked in API responses, and reused when the field is left blank. Delivery runs on a background pool, so router polling is never blocked; failures are logged and do not affect alert state. Alerts raised inside an active maintenance window are stored as `suppressed` and never reach any delivery channel.

### In-portal notifications

The web console also watches open alerts while you are signed in. The header polls `GET /api/alerts?status=open` and `?status=resolved` every 20 seconds; when a new critical alert — or an interface down/up, errors, CPU/memory, fiber, unreachable-device, upstream packet-loss, upstream link near-congestion or link-over-capacity alert — appears, a toast slides in at the bottom right with the title, message and router, links to **Alerts**, and plays a louder Web Audio chime with a distinct per-event tone: a sharp repeated square-wave alarm for critical, a descending sawtooth "down" tone for interface down, an ascending "up" tone when an interface/router/upstream/link recovers, and a two-note triangle tone for warnings (CPU/memory, errors, fiber). Recovered alerts show a green toast ("Interface is up again", "Router is reachable again", "Upstream recovered", "Back within purchased capacity"). The speaker button in the header mutes or unmutes the chime, previews the sound when unmuted, and is remembered in `localStorage`; **Settings → Alert sound test** plays each of the four tones (critical, interface down, interface up, warning) on demand — a **Play all four tones in sequence** button compares them back to back with the playing row highlighted, and each row can still be clicked alone. Rows show a toast-style sample title and a router name from your fleet (down and up preview the same router), so volume and the down/up distinction can be checked before an event happens. Browser autoplay rules mean the first chime after a page load is unlocked by your next click or keypress. On first load, up to three already-open notable alerts are surfaced once (the rest are marked as seen), so a login highlights current problems without replaying the whole backlog on every refresh.

### Desktop notifications

The bell button next to the speaker enables browser notifications. When the tab is hidden, each new notable alert raises a desktop notification (tagged per alert, so updates replace rather than stack; critical alerts stay until dismissed). Recovery of an interface, router or upstream also raises a desktop notification with the recovery headline. Clicking a notification focuses the portal and opens **Alerts**. The first enable asks the browser for permission; if the browser has blocked notifications for the site, the button is disabled with an explanatory tooltip. Sound plays only while the tab is visible, so a backgrounded tab notifies once instead of chiming and notifying twice. The preference is stored in `localStorage`.

### Maintenance windows

Plan quiet periods under **Maintenance** (`/maintenance`) before firmware upgrades, fiber splicing or carrier work:

- A window has a name, reason, start/end in local time, and a scope: one device, one site, or the whole fleet.
- While a window is active, every alert rule still evaluates, but new alerts are written with status `suppressed`; they appear under the **Suppressed** tab on Alerts, never post to Telegram/email, never toast or notify, and never open an incident. Existing open alerts stay visible but their outgoing messages are skipped.
- When the window ends, conditions that are still present open as normal alerts on the next poll; suppressed alerts that have cleared simply resolve.
- Active windows are highlighted at the top of the page with the devices they cover. **End now** closes a window immediately; delete removes it. Ended windows are pruned 90 days after their end time.

### Incident timeline

Every incident links to `/incidents/:id`, which shows the incident summary, the linked alert count, a button row (Refresh, Investigate, Reopen, Router dashboard, Diagnose) and a chronological timeline built from the incident's own timestamps and every alert attached to it: incident opened, alert opened, acknowledged, resolved, incident resolved. Each alert in the linked list can be acknowledged or resolved inline.

### Reports and scheduled delivery

**Reports** (`/reports`) aggregates one day or a 1/7/30-day range (UTC day boundaries) across every router:

- Fleet cards for reporting routers, packet loss %, alerts opened and interfaces currently down.
- A per-router table with probe count, loss %, normal/peak RTT, worst target, alert totals (critical/warning/fiber/open) and down interfaces, each row linking to the device.
- **Download CSV** exports the same table (`netpilot-report-<day>[-<N>d].csv`).
- **Alert history CSV** exports every alert opened in the selected range (`netpilot-alerts-<day>[-<N>d].csv`) with created time, status, severity, rule, device, site, title, message and resolution time.

Scheduled delivery is configured in **Settings → Scheduled reports**: enable it, pick daily or weekly (Mondays), the send hour in UTC, and optional recipients (falls back to the notification recipients). The scheduler checks every 10 minutes and sends the CSV summary by email through the SMTP configuration from Notifications; the last send time is shown on the card. Delivery requires notifications and the email channel to be configured. When **Email every portal user** is enabled, every account email is added to the report recipients as well.

The same card carries **Telegram upstream bandwidth reports**. Each enabled interval sends its own snapshot: the hourly window at `:30` UTC and, optionally, the 30-minute window at `:00` UTC. Each message lists every enabled router with its monitored upstream links, showing current downlink/uplink rates and utilization, the window average, the window peak with peak utilization against the purchased capacity, and upstream probe loss/RTT. Offline routers are listed by status. Routers with a per-site Telegram group are delivered to that group; the rest go to the default chat. This uses the Telegram credentials and the notification master switch from Notifications. The snapshot and its Telegram subject use English labels (`now`, `60m avg`, `60m peak`, `N% of capacity`, `Total now`, `N routers · M upstream links`).

## Upstream detection and monitoring

The **Upstream health** panel on each device overview answers two questions: which interface leaves the network, and is that path healthy right now.

### Upstream interface detection

A logistic-style scoring model ranks interfaces on features that describe a WAN uplink: an active default route through the interface, the default route's preferred source, a gateway inside the connected subnet, the gateway's interface, a public/upstream-facing address, a point-to-point (/30, /31, /126, /127) peer, link state, interface naming (`wan`, `uplink`, `pppoe`, …), interface type, dynamic addressing, traffic share, and whether a P2P peer exists. Route data comes from the cached routing table, so detection does not add a live `/ip/route` fetch on every page load.

- Weights and bias live in the `upstream_model` setting; the panel shows the model version, confirmation count, top candidate's confidence, and the reasons behind the score.
- **Confirm** / **Not upstream** applies a gradient step (`learning rate 0.25`) to the feature weights, so the model adapts to this deployment's naming and addressing conventions.
- The detected interface can be overridden in **Configure**, which keeps detection automatic but pins monitoring to a specific port.

### Continuous probes

When monitoring is enabled, the backend scheduler pings each target **from the router itself** (`/rest/ping` or `/ping`, five packets) on the configured interval:

- the detected gateway/P2P IP (or a target override),
- each DNS server entered in **Configure** (comma, semicolon, or newline separated; validated as IP addresses).

Every probe is stored with sent/received counts, loss %, average RTT, min/max RTT, status, and any error. Loss and RTT warning/critical thresholds are per device. The mini dashboard shows the current state, degraded target count, worst loss/RTT, and 6-hour sparklines per target.

### Daily performance report

Below the live cards, **Daily performance** aggregates one calendar day (00:00–23:59 local time) from the stored probes, with a day picker covering the last 30 days:

- Combined and per-target totals for packets sent, received and lost, packet loss %, normal latency (received-weighted average RTT) and peak latency (worst max-RTT observed), plus probe counts and errors.
- Per-target hourly charts — one card per P2P/gateway and DNS server, each with its own sent/received/loss chart and normal-vs-peak latency chart, so a single bad target cannot hide in an aggregate line.
- The throughput graph for the effective upstream interface over the same window, and an SFP fiber power graph when that interface reports optical diagnostics.
- Hours with no probes stay on the 00:00–23:59 axis but are plotted as gaps rather than zeros, so a partially collected day never draws a flat zero-hours tail. Sparse series show point markers.
- Today refreshes every minute and after **Check now**; days with no probes show an explicit empty state.

### SLA compliance

Each router is scored on the probes it already collects, for rolling **24-hour** and **7-day** windows:

- **Availability** — received probes divided by sent probes, compared with the router's **SLA availability target** (set to 99.5% by default in **Configure**, 50–100%).
- **Loss** — combined loss % must stay within the router's loss warning threshold.
- **Latency** — average RTT must stay within the RTT warning threshold.

A window is **SLA met** only when all three checks pass, **SLA breach** when any fails, and **SLA —** when there are no probes in the window. The same checks are scored on the combined totals and on each target (gateway/P2P and every DNS server), so a single flapping target is visible next to its window result. The device upstream panel shows the 24h and 7d badges, each target card carries its own 24h SLA line, the **Upstream health** page shows router badges, per-target badges, an SLA column in the per-target totals table, and an SLA result for every router in the fleet daily view, and the **Dashboard** device table and **WAN SLA & congestion** card plus the **NOC board** device table and alert queue carry the same 24h/7d results. The Dashboard card lists every router in breach with its availability against target; the NOC board groups breaches under the alert queue. SLA scoring is read-only: it does not change probe scheduling, thresholds or router configuration.

### Link utilization and near congestion

Every WAN link on the router is sampled on each poll, and its current Rx/Tx rate is compared with its own link speed:

- **Which links** — the ML detector's primary upstream plus every other interface that carries an active default route (loopback interfaces are ignored), so dual-provider routers list each WAN separately. The panel's **Upstream links** card shows them all, and the interface override in **Configure** still decides the primary link. SLA probes follow the primary link.
- **Per-link capacity** — set **Purchased Mbps** on each row of the **Upstream links** card: the rate bought from the provider (for example 1000, 1500 or 4000), not the port speed. The **Primary link capacity (Mbps)** field in **Configure** is the fallback when a primary link has no saved row. A manual value takes precedence over the interface's reported speed and `speed_source` in the API says which one was used; with no speed and no capacity the row reads **no speed** / **Set capacity**.
- **Utilization** is `max(rx, tx)` as a share of the link speed, shown per link on the upstream panel, as a `% link util` badge on the Upstream health page, and as **Link util** cells on the Dashboard and NOC board device tables with the interface and a `N WANs` count. The fleet boards show the **worst monitored WAN** for each router (a hot secondary link outranks a quiet primary), and the Dashboard **WAN SLA & congestion** card lists every hot link with its own interface.
- Because the purchased plan can be smaller than the physical port (a 1 Gbps plan on a 10G port), utilization over 100% means demand is above the plan, not that the port is saturated. The API returns a `links` array plus `link` for the worst link; each entry has `purchased_mbps`, `physical_mbps`, `over_capacity`, `role` (`primary`/`secondary`), `monitored` and a `diagnosis` object. The upstream panel, Dashboard and NOC cards label each hot link:
  - **Upstream issue** (provider side) — traffic is over or near the plan and probes are degraded (loss/RTT above the router's thresholds), so the provider path is impaired or delivering less than the bought rate; actions point at the provider/circuit and SLA evidence.
  - **Our issue** (capacity or interface) — traffic is over or near the plan while probes are healthy, or the interface shows errors: demand exceeds the plan, or the local link is faulty. Actions suggest upgrading the plan/adding a second link, QoS, reviewing heavy consumers, or clearing interface errors.
  - **Set capacity** — no usable link speed yet; the fix is entering the purchased capacity for that link.
  Diagnosis is read-only advice attached to the link alert message; it never changes router configuration.
- Each monitored link gets its own `link_utilization` alert (fingerprint subject is the interface) at the warning/critical percentage from **Settings → Alerting behavior** (default 70% / 90%). The alert updates in place while the link stays hot, auto-resolves when it drops below the warning band, and is resolved when the link is unticked in **Monitor** or disappears from detection. Unticking **Monitor** keeps the row and its capacity but stops scoring and alerting. Row changes are saved with **Save capacities**; roles with `settings_manage` control the thresholds.
- At or above 100% of the purchased plan the link flips to the `link_capacity_exceeded` critical rule instead: a fresh alert whose title says **upgrade bandwidth or add a second link**, whose message carries the diagnosis plus an explicit upgrade target (current purchased Mbps → at least the observed peak demand), and which is pushed to Telegram/email and in-portal toasts. It resolves with a recovery message when traffic falls back under 100%; a link that stays above the warning band reverts to the `link_utilization` near-congestion alert.

### Fleet comparison

The **Upstream health** page (`/upstream`) applies the same day view to every router at once:

- Pick a day (today back 30 days) and optionally scope to one site.
- Fleet totals for packet loss, reporting router count, worst-loss router, normal and peak latency.
- Two hourly comparison charts with one line per router: packet loss % and normal latency.
- **Packets, loss & latency per target** — one block per reporting router showing every one of its targets (P2P/gateway and DNS servers), each with its own sent/received/loss chart and normal-vs-peak latency chart. The router's effective upstream interface is charted underneath that block with the same current/average/min/max traffic graph and 1h/2h/6h/24h/7d ranges plus a custom window as the router dashboard, so no router or target is hidden behind a selector.
- **Per-target totals** — a table of every router × target with sent, received, lost, loss %, normal and peak latency and probe counts, so a single bad gateway or DNS server is visible without opening each router.
- **Fleet summary cards** — collected NAT rules (enabled count, matched packets/bytes, action mix), routing-table totals (active/static/connected and protocol mix) and interface totals (up/down/fiber/errors/drops).
- **NAT table** — select any router to inspect its collected NAT rules (chain, action, match, translation, interfaces, packets/bytes, comment, disabled/dynamic state).
- **Interface traffic** — select any router for a searchable list of its interfaces, with a **Graph** button per row that opens the same current/average/min/max breakdown and 1h/2h/6h/24h/7d history chart, with a custom start/end option, as the router dashboard.
- A router table with per-device sent/received/lost, loss %, normal and peak latency, effective upstream interface (SFP and monitoring-off badges), probe counts, plus NAT rule, route and interface counts. Columns sort on click, loss and latency are colored against each router's own thresholds, rows link to the device's full upstream panel, and each row's **Traffic** column opens the current/average/min/max graph for that router's upstream interface. Router blocks and table rows also show the device's 24h/7d SLA result and current link utilization with its 24h peak, and the per-target totals table has an **SLA** column.
- Routers with monitoring disabled or no probes stay listed with empty metrics, so gaps are visible at a glance.

`upstream_degraded` alerts are keyed by `device:upstream_degraded:<target>` and auto-resolve on the next healthy probe. They flow through the same Telegram/email notifier as every other rule and also toast in the portal with the warning tone and a "Upstream recovered" toast when they clear: enable notifications in **Settings → Notifications** and each degradation opens with the target IP and measured loss/RTT. Probe history is retained for 30 days.

### Router dashboard

The dedicated router dashboard (`/devices/<id>/dashboard`) is the single-pane view for one router. Open it from the dashboard icon in the **Devices** table or the **Dashboard** button in a device header. The device page itself keeps an Overview (summary cards, the Upstream health panel and a searchable interface traffic list), Interfaces, Routing, NAT, Alerts and Changes tabs; the Logs tab opens a dedicated logs page.

- **KPI cards** — CPU and memory gauges, availability (uptime, last seen, poll latency, consecutive failures), and a running-interface/open-alert/temperature summary.
- **NAT, routing and interfaces** — three summary cards: collected NAT rules with enabled count, action mix and matched traffic; routing table with active/static/connected counts and protocol mix; interface state with up/down/disabled, fiber modules and error/drop counts (the full interfaces table lives on the device page's Interfaces tab).
- **Interface traffic** — pick any interfaces (the detected upstream link is added by default) and chart them side by side for 1h, 2h, 6h, 24h or 7d, or pick a custom start and end time. Each panel shows current, average, min and max for Rx and Tx, plus a history graph with the average rate as a line and the min–max spread as a shaded envelope. The selection and time range are remembered per device in the browser. A searchable **All interfaces** list below the charts has a **Graph** button on every row that opens the same current/average/min/max breakdown and chart in a modal.
- **Upstream daily performance** — the same day picker and charts as the per-device report (combined day totals, per-target packet/loss and latency charts for the gateway and each DNS server, fiber power for SFP) rendered in one card, with the current upstream state badge. Below the per-target charts, the router's effective upstream interface is charted with the same current/average/min/max traffic panel, 1h/2h/6h/24h/7d and custom ranges and min–max envelope as the interface traffic section.
- **Resources** — CPU and memory over the last 6 hours.
- **Alerts needing attention** — unresolved alerts for the router, newest first.

The page refreshes device state every 10 seconds, alerts and upstream probes every 20 seconds, metrics every 30 seconds, and NAT rules/summaries every 60 seconds; every panel has an empty state for routers with no samples yet.

## NOC board

The NOC board (`/noc`) is a read-only operating picture for the network operations team. It is assembled entirely from data NetPilot already collects — poll samples, alerts, incidents, maintenance windows, interface state, router logs and backup metadata — and it never sends a configuration change to a router.

- **Availability and SLA** — per router, availability is derived from `DeviceMetric` poll samples: missed-poll gaps are treated as downtime (beyond the poll interval), uptime counter resets are counted as reboots, and a trailing gap up to now counts as an outage. Gaps where no enabled router reported at all (the collector was down, for example an overnight shutdown) are detected across the fleet and excluded from both downtime and the measured window, so application outages do not drag router SLA down. Fleet availability is weighted by each router's measured time. 24-hour, 48-hour and 7-day windows are available. The same calculation drives the 24-hour and 7-day rows on each device page's Availability card (`GET /api/devices/{id}/availability`).
- **Alert queue** — open and acknowledged alerts with ageing buckets (under 15 minutes to over 24 hours), oldest alert age, MTTA from creation to acknowledgement, MTTR from creation to resolution, and the top active alert rules. WAN degradations are grouped per router with the number of affected probe targets, and routers whose 24h upstream probe SLA is in breach are listed with their measured availability and target.
- **Device health** — status, uptime, CPU/memory, last poll and last seen, poll-staleness warnings, open and critical alert counts, backup age/status, maintenance badges, samples, gaps and reboots per router. The table also shows each router's **WAN SLA** (24h availability versus target plus the 7d result) and **Link util** for the worst monitored WAN (current %, 24h peak, interface and a WAN count, or "no speed" / "set capacity" when the uplink reports none and no purchased capacity is set).
- **Link and optics** — down physical interfaces that are actually in use (a comment, an IP address, non-zero traffic counters or an SFP module), plus SFP RX-loss/TX-fault flags from the latest poll. Unused empty ports are skipped so the board is not drowned in noise. Upstream links at or above the link-utilization warning percentage are listed underneath with current utilization, 24h peak, the warning/critical thresholds, and the diagnosis side (**Upstream issue** or **Our issue**) with its first suggested action; the Dashboard **WAN SLA & congestion** card shows the same list.
- **Operations context** — active incidents with age, active and upcoming maintenance windows, 24-hour warning/error log volume by router, and backups that failed or exceeded their configured interval.
- **Team graphs** — a customize-it-yourself board for the NOC team. Add a bandwidth graph for any router interface (the router's detected upstream link is pre-selected) or a ping graph for any probe target the router monitors, remove a graph with its × control, reorder graphs with the up/down arrows in each graph's header, and set each graph's range independently (1h, 2h, 6h, 24h, 7d or a custom start/end). Up to 12 graphs. Additions, range changes, removals and moves are separate per-graph API calls stored in the app's `settings` table, so every signed-in user sees the same board and one person's edit cannot overwrite another's. Bandwidth graphs reuse the interface traffic panel (current/average/min/max with a min–max envelope); ping graphs show normal/peak latency and sent/received/loss charts from the router-side probes.
- **Per-router network summary** — three compact tables, routing table, NAT rules and interface status, with exactly one row per router (MGK-R1, MGK-ROUTER, POL Core Router, Mock HQ Core). Nothing is summed across the fleet, so a problem router stands out immediately: total/active/static/connected/dynamic routes (protocol mix in the tooltip), total/enabled/dynamic NAT rules with packet and traffic counters, and port totals with up/down/disabled/fiber and error/drop counters. Each router's own device page shows the same three tables for that router alone, from the same snapshot.

The overview refreshes every 30 seconds and the team board polls every 30 seconds, so other users' changes appear without a manual reload. `GET /api/noc/overview?hours=24` returns the whole overview payload in one request; the board is managed with `GET /api/noc/board`, `POST /api/noc/board/graphs`, `PUT /api/noc/board/graphs/{id}`, `DELETE /api/noc/board/graphs/{id}` and `POST /api/noc/board/graphs/{id}/move`.

## AI Troubleshoot engine

The engine (`engine: heuristic-v1`) gathers evidence from device state, open alerts, interfaces, recent logs, and open incidents across the selected scope (network, site, or device), then produces:

- **Findings** — severity, evidence, and a targeted recommendation
- **Ranked root causes** — confidence score plus reasoning and related devices
- **Recommended next steps** — including ready-to-run RouterOS CLI for verification

Every analysis is persisted with its scope and result, and recent analyses can be reloaded into the workspace. The response includes an explicit note that no external model is in use.

## Automation model

Supported actions (validated server-side with `ipaddress`/regex checks and newline rejection):

1. Enable / disable interface
2. Set interface comment
3. Add IP address to interface
4. Set DNS servers
5. Add static route
6. Set system identity

Lifecycle: **pending → approved → applied** (or rejected / failed). Commands are rendered from validated parameters at proposal time and shown to the reviewer. Only an approved proposal can be applied, and the router's exact result or error is recorded. Destructive actions such as firmware upgrades or resets are intentionally excluded.

### Configuration templates

The Automation page keeps a reusable template library. A template is a RouterOS script with optional `{{variable}}` placeholders — for example `/interface vlan add name=vlan{{vlan_id}} interface=bridge vlan-id={{vlan_id}}`. Templates can be created, edited and deleted in the portal, and **Use** opens a composer that asks for the variable values, substitutes them into the script, and shows the generated commands. The same composer can be opened with **Write script** to type commands from scratch.

Neither mode touches a router. Submitting creates a `script.run` change proposal with the exact commands; the usual **approve → apply** gate applies. On apply NetPilot creates a temporary RouterOS script with policy `read,write,policy,test`, runs it, and removes it afterwards, on both REST and binary-API devices. A failed run records the router's error and still removes the temporary script.

Template values are router-aware. Any variable with `interface` in its name (`parent_interface`, `outbound_interface`, `inbound_interface`, …) becomes a dropdown of the selected router's collected interfaces, including type and down/disabled state. Chain, action and protocol fields suggest their common RouterOS values. Variables named for a network, gateway, prefix, router ID or DNS server suggest the router's collected IP addresses, and each row in **Router interfaces and addresses** has a **Use** button that fills the matching network, prefix and gateway values.

**Save IP plan** stores the selected router's IPv4 calculations — each network, prefix, usable host range, broadcast address and host count — as an **IP address plan**, together with a read-only used/free snapshot. Used addresses come from the router's own addresses, bound DHCP leases and complete ARP entries; free ranges exclude the network, broadcast and used addresses. Plans are kept separately from configuration templates, are never proposed to a router, and are listed in the **IP address plans** panel, where each subnet expands into its used-address sources and free ranges. Saving again for the same router refreshes the plan after addresses, leases or ARP entries change. If DHCP or ARP data is unavailable, the plan still saves and marks the snapshot as incomplete.

Seven starter templates are seeded: **VLAN interface with IP and DHCP**, **Firewall rule for a subnet and port**, **Source NAT for an outbound interface**, **Destination NAT (port forward)**, **Static route to a network**, **OSPF instance, area and interface**, and **BGP peer connection**. The NAT templates use chain, action and interface dropdowns. They are ordinary templates — edit or delete them like any other. Seeding is versioned and idempotent: an upgrade adds templates that are missing by name without recreating ones that were deleted or edited, and upgrades the untouched source-NAT starter to the dropdown version.

Diagnostics (`ping`, `traceroute`) are read-only and execute on the router, so results reflect the device's own view of the network. The target can be an IP address or a DNS name: RouterOS refuses hostnames for these arguments over its REST API, so NetPilot resolves the name on the server first, sends the resulting IP to the router, and shows the resolved address with the result. Public hops in a traceroute are enriched with the originating **AS number and organization** (for example `AS15169 · Google LLC, US`) by looking them up against Team Cymru's public whois service in a single bulk query per run; results are cached in memory for 24 hours. Private, CGNAT, loopback, link-local and documentation addresses are skipped, and lookup failures just leave the hop unenriched. Public hop IPs are sent to whois.cymru.com, so set `NETPILOT_ASN_LOOKUP=off` to disable the enrichment entirely. The Diagnostics card remembers the selected tool (ping or traceroute), the last target, the ping count and the source interface / source IP in browser storage, so it reopens on the same tool with the same values; a remembered source that no longer exists on the selected router is dropped and the field falls back to the router default. A **Reset** button next to **Run** clears all of these remembered values and returns the card to its defaults (Ping, `8.8.8.8`, count 4, router-default sources).

Every successful traceroute is saved with its enriched hops, so a past trace can be reviewed later without re-running it: the **Recent traceroutes** list under the Diagnostics panel (Automation page, and the Diagnostics modal on a device page) opens the stored result, including the AS/organization labels captured at run time. The **Troubleshoot** page lists saved traces for the selected analysis scope (network, site or device), and each router dashboard and device logs page shows that router's own saved traces with expandable hops, in all cases with the same AS/organization table. Saved traces are pruned after 30 days.

### Configuration backups

Each device page has a **Backups** tab. **Back up now** runs RouterOS `/export` (compact; passwords and keys are omitted unless RouterOS `show-sensitive` is requested, which NetPilot never sends), writes a temporary `.rsc` on the router, reads it in 32 KB chunks through `/rest/file/read`, stores the text with its size and SHA-256 in NetPilot, and removes the temporary file from the router. A stored backup can be viewed in the browser or downloaded as `.rsc`.

Scheduling is per device: enable **Scheduled backups**, set an interval between 1 and 720 hours (24 = daily, 168 = weekly) and save. The scheduler checks every minute and records the last attempt time plus `ok` / `error` and the error text on the device. Backups need the REST protocol and RouterOS 7.13 or newer; on older versions RouterOS cannot read files over REST, so the tab reports that limitation instead of storing an incomplete copy. Stored backups are not pruned automatically — remove them from the tab when no longer needed.

---

## Configuration

Local installs read `backend/.env`; Docker Compose reads the repository-root `.env`. The same variable names apply to both (the container sets `DATABASE_URL` itself so data lands in the mounted volume).

| Variable | Default | Purpose |
| --- | --- | --- |
| `SECRET_KEY` | dev placeholder | JWT signing and credential encryption key derivation. **Change in production.** |
| `ADMIN_USERNAME` | `admin` | Seeded operator account |
| `ADMIN_PASSWORD` | `admin123` | Seeded operator password. **Change before first start.** |
| `DATABASE_URL` | `sqlite:///./netpilot.db` | SQLAlchemy database URL (container: `sqlite:////data/netpilot.db`) |
| `CORS_ORIGINS` | `http://localhost:5173,http://127.0.0.1:5173` | Comma-separated allowed browser origins (only needed for the dev server) |
| `POLL_TICK_SECONDS` | `10` | Scheduler resolution |
| `MAX_POLL_WORKERS` | `8` | Concurrent device poll threads |
| `NETPILOT_PORT` | `8010` | Docker Compose host port (portal always listens on `8000` in the container) |

Credentials are seeded once, on first start, when the database is empty. Changing `ADMIN_PASSWORD` later does not reset an existing account.

Retention: metrics and logs are pruned after 7 days; hourly traffic rollups and SFP fiber power samples after 400 days; 15-minute traffic rollups after 90 days; upstream probe samples after 30 days; resolved alerts and incidents after 30 days; traceroute runs after 30 days; maintenance windows 90 days after they end; configuration backups are kept until deleted; polling and upstream probes continue while the backend runs.

## API surface

| Method | Path | Description |
| --- | --- | --- |
| POST | `/api/auth/login` | OAuth2 password flow, returns JWT |
| GET | `/api/auth/me` | Current operator |
| GET | `/api/users` | List portal users (super admin only) |
| POST | `/api/users` | Create a user with role `admin`, `operator`, `networkadmin` or `viewer` and an optional email (super admin only) |
| PUT | `/api/users/{id}` | Change a user's name, email, role or password (super admin only) |
| DELETE | `/api/users/{id}` | Delete a user; blocked for yourself and the last super admin (super admin only) |
| GET | `/api/dashboard` | Fleet stats, traffic, resource series, top talkers |
| GET | `/api/noc/overview` | Read-only NOC snapshot: fleet/per-device availability from poll history, alert ageing/MTTA/MTTR, incidents, maintenance, down links, optics, log noise and backup hygiene (`hours` 1–168, default 24) |
| GET | `/api/noc/board` | Shared team graph board (up to 12 entries: traffic graphs for a router interface, ping graphs for a probe target, each with its own range) |
| POST | `/api/noc/board/graphs` | Add one graph to the shared board (409 if it is already present, 422 at the limit or on invalid input) |
| PUT | `/api/noc/board/graphs/{id}` | Update one graph (range, custom start/end) without touching the others |
| DELETE | `/api/noc/board/graphs/{id}` | Remove one graph from the shared board |
| POST | `/api/noc/board/graphs/{id}/move` | Move one graph one slot earlier or later (no-op at the edges) |
| GET | `/api/dashboard/traffic-by-type` | Aggregated Rx/Tx per interface category (`start`/`end` ISO timestamps or `hours`) |
| GET | `/api/dashboard/app-traffic` | Per-router Facebook / YouTube / TikTok / Telegram / VPN / Other mix with a 24-hour hourly trend |
| CRUD | `/api/sites`, `/api/devices` | Inventory management; creating, editing and credential-testing devices also require the `devices_manage` capability for non-admins (delete, polling, backups and upstream config stay super admin) |
| POST | `/api/devices/test` | Test credentials without saving |
| POST | `/api/devices/{id}/poll` | Immediate poll |
| GET/POST | `/api/devices/{id}/backups` | List stored configuration backups / capture one now |
| GET/DELETE | `/api/devices/{id}/backups/{backup_id}` | Backup metadata and config / delete the stored copy |
| GET | `/api/devices/{id}/backups/{backup_id}/download` | Download the stored `.rsc` |
| PUT | `/api/devices/{id}/backup-schedule` | Enable scheduled exports and set the interval (1–720 hours) |
| GET | `/api/devices/{id}` | Device detail, interfaces, router IP addresses and cached route summary |
| GET | `/api/devices/{id}/availability` | 24-hour and 7-day availability, samples, gaps and reboots derived from poll samples (collector outages excluded) |
| GET | `/api/devices/network/overview` | Fleet NAT/routing/interface summary per device plus fleet totals (optional `site_id`) |
| GET | `/api/devices/{id}/nat` | Collected NAT rules for the router with an action/chain/traffic summary |
| GET | `/api/devices/{id}/routes` | Routing table from the router (cached 120s; `?refresh=true` bypasses) |
| GET | `/api/devices/{id}/upstream` | Upstream detection, config, targets, latest probes, 6-hour series, current link utilization (`links` for every WAN plus `link` for the worst one, including `speed_source`, purchased/physical capacity, over-capacity flag, role/monitored, diagnosis side/severity/headline/actions, 24h peak and warning/critical percentages) and SLA windows (`sla`: 24h/7d overall and per-target availability, loss and latency checks) (`?refresh=true` re-reads routes) |
| PUT | `/api/devices/{id}/upstream/config` | Enable probes, DNS targets, interface override, target override, interval, loss/RTT thresholds, SLA availability target and primary link capacity (Mbps) |
| PUT | `/api/devices/{id}/upstream/links` | Save per-WAN purchased capacity and the **Monitor** flag (`{"links": [{"interface": "VLAN1002-MYTEL", "purchased_mbps": 1500, "monitored": true}]}`); unknown interfaces are rejected |
| POST | `/api/devices/{id}/upstream/check` | Run probes immediately and return alert changes |
| POST | `/api/devices/{id}/upstream/feedback` | Confirm or reject the detected upstream interface (updates model weights) |
| GET | `/api/devices/{id}/upstream/history` | Probe history in adaptive buckets (1m for 1h views up to 1h for multi-day ranges): combined and per-target sent/received/lost, loss %, normal/peak latency and bucket series for the latency and packets/loss charts (`start`/`end` ISO timestamps or `hours`, up to 31 days) |
| GET | `/api/devices/{id}/upstream/daily` | One-day (or up to 31 days) probe aggregation in hourly buckets: combined and per-target sent/received/lost, loss %, normal and peak latency, and per-target hourly buckets for target-specific latency charts (`start`/`end` ISO timestamps) |
| GET | `/api/devices/upstream/daily` | Fleet-wide version of the daily aggregation for every router (optional `site_id`): per-device totals, thresholds, upstream interface, hourly buckets, per-target breakdown with its own hourly buckets, per-device and per-target SLA checks, plus fleet totals |
| GET | `/api/devices/{id}/metrics`, `/interfaces/series`, `/optics/series`, `/logs` | History (`/interfaces/series` accepts `start`/`end` ISO timestamps or `hours`; `/optics/series` accepts `start`/`end` with 5-minute, hourly or daily buckets) |
| GET/POST | `/api/alerts`, `/api/alerts/{id}/acknowledge|resolve` | Alert lifecycle |
| GET/PATCH | `/api/incidents`, `/api/incidents/{id}` | Incident lifecycle |
| GET/POST/PATCH/DELETE | `/api/maintenance`, `/api/maintenance/{id}` | Maintenance windows (`scope=device|site|all`, local start/end); PATCH can end a window now |
| GET | `/api/reports/daily`, `/api/reports/daily.csv` | Per-router report for a day or up to 31-day range; CSV export |
| GET | `/api/reports/alerts.csv` | Alert history CSV for a day or up to 31-day range (created time, status, severity, rule, device, site, title, message, resolution time) |
| GET | `/api/permissions` | Effective page permissions for the signed-in role |
| POST | `/api/troubleshoot/analyze` | Run diagnosis |
| GET | `/api/troubleshoot/history[/{id}]` | Saved diagnoses |
| GET | `/api/automation/actions` | Action catalog |
| CRUD | `/api/automation/proposals` | Proposals, approve/reject/apply |
| CRUD | `/api/automation/templates` | Configuration templates with derived `{{variable}}` list |
| POST | `/api/automation/templates/{id}/render` | Substitute variables and preview the generated commands |
| POST | `/api/automation/templates/{id}/propose` | Render a template and create a pending proposal |
| POST | `/api/automation/scripts` | Create a pending proposal from a hand-written RouterOS script |
| GET/POST/DELETE | `/api/automation/subnet-plans` | Saved per-router IP address plans with IPv4 subnet ranges and a read-only used/free snapshot from router addresses, DHCP leases and ARP; POST upserts by device |
| POST | `/api/automation/diagnostics/ping|traceroute` | Router-executed diagnostics with optional `source_ip` / `source_interface`; traceroute rows include `asn`/`org` for public hops and each run is saved |
| GET | `/api/automation/diagnostics/traceroutes` | Saved traceroute runs (optional `device_id`, `limit`) with stored rows, summary and AS/org labels |
| GET/PUT | `/api/settings`, `/api/settings/thresholds` | Configuration: GET returns thresholds and notifications to every signed-in role, and adds reports, permissions, AI and app details only for super admins; writes need `settings_manage` (super admin by default) |
| PUT | `/api/settings/permissions` | Update the operator/networkadmin/viewer page permission matrix (super admin only) |
| GET/PUT/POST | `/api/settings/notifications[/test]` | Alert delivery channels (Telegram/email); writes need `settings_manage`, while the test endpoint and the `email_all_users` recipient mode are super admin only |
| PUT | `/api/settings/reports` | Scheduled report frequency, hour (UTC) and recipients (super admin only) |

## Security posture

- Router passwords encrypted at rest; never serialized back to clients.
- JWT for portal sessions; bcrypt password hashing.
- All router actions are explicit, validated, and approval-gated.
- Management HTTP clients ignore proxy environment variables.
- Four roles enforced by the API: `admin` (super admin), `operator` (NOC triage), `networkadmin` (devices, NOC board and monitoring thresholds) and `viewer` (read-only). All four can read the NOC board, graphs, reports and alerts; non-admin sign-ins land on `/noc`. Operators can acknowledge and resolve alerts — resolving the last alert of an incident closes that incident with it — and network admins can add/edit devices, add, reorder or remove NOC board graphs (traffic and ping), and change resource thresholds, alerting behavior, fiber optics and notification channels (the email-every-portal-user mode and test sends stay super admin only). Site management, maintenance, incident status, automation, backups, scheduled reports, device deletion/polling/upstream configuration, the permission matrix and user management return 403 for these roles. User management is super-admin only, the last super admin cannot be demoted or deleted, and an account cannot delete itself.
- Page access for operators, network admins and viewers is an editable matrix, stored in the database and changed under **Settings → Users and permissions**; it is enforced in the UI (navigation, route guards and landing page), and alert triage, device changes, NOC board changes and threshold/notification changes are additionally enforced by the API (`alerts_manage`, `devices_manage`, `noc_board_manage`, `settings_manage`). Super admin access is fixed, and mutating admin-only endpoints stay admin-only regardless of the matrix.
- UI hides admin-only navigation and action buttons: Change control is super-admin only; Settings opens for any role whose matrix grants `settings`, the threshold/fiber/notification cards become editable when the role also has `settings_manage`, while the AI provider card, application/runtime card, signed-in account card, recommended-defaults note, alert sound test, scheduled reports card, "email every portal user" toggle, notification test button, permission matrix and user table are rendered for super admins only; alert Ack/Resolve buttons, Add/Edit device actions and Add graph controls appear only when the role's matrix grants them — the API check is the actual barrier.
- In-portal alert toasts, sounds and desktop notifications are mounted for every signed-in user regardless of role, so all operators, network admins and viewers receive them; Telegram delivery is server-level and goes to the configured chat, while email goes to the configured recipients plus, when **Email every portal user** is enabled, the email saved on each account.

### Permission matrix

The same matrix is shown in **Settings → Users and permissions** to the super admin, who can tick or untick each capability for the Operator, Network admin and Viewer roles and save; the values below are the defaults. Page visibility (Dashboard, NOC, Sites, Devices, Upstream, Alerts, Incidents, Maintenance, Troubleshoot, Reports and the Settings page), device add/edit, NOC board editing, threshold/notification editing and alert triage are editable; the Super admin column is fixed and the remaining admin-only mutations (scheduled reports, permissions, users, automation, backups, device deletion) are not governed by the matrix.

| Capability | Super admin | Operator | Network admin | Viewer |
| --- | :---: | :---: | :---: | :---: |
| View the main Dashboard overview | Yes | — | — | — |
| View the NOC board and graphs | Yes | Yes | Yes | Yes |
| View sites, devices, alerts, incidents and reports | Yes | Yes | Yes | Yes |
| Run read-only diagnostics (ping, traceroute) | Yes | Yes | Yes | Yes |
| Open Settings (thresholds, alerting behavior and notification channels) | Yes | Yes | Yes | — |
| See AI provider, application info, signed-in card, recommended defaults, alert sound test, scheduled reports card, "email every portal user" toggle, notification test button, permission matrix and users | Yes | — | — | — |
| Acknowledge and resolve alerts | Yes | Yes | — | — |
| Investigate and resolve incidents | Yes | — | — | — |
| Manage maintenance windows | Yes | — | — | — |
| Add and edit devices (no delete, polling, backups or upstream config) | Yes | — | Yes | — |
| Add, reorder and remove NOC board graphs | Yes | — | Yes | — |
| Change thresholds, alerting behavior, fiber optics and notification channels | Yes | — | Yes | — |
| Add or edit sites and config backups | Yes | — | — | — |
| Change scheduled report settings | Yes | — | — | — |
| Change control: proposals, scripts and templates | Yes | — | — | — |
| Manage users and roles | Yes | — | — | — |

By default operators, network admins and viewers land on the NOC board; if the Dashboard page is enabled for their role they can open `/` as well. Operators can still close an incident: resolving its last open alert resolves the incident automatically. A role whose enabled pages are all switched off sees a "No access" notice.

## Known limitations / next steps

- Native API connector is implemented but has not been validated against physical hardware in this build.
- SQLite is used for a zero-dependency milestone; move to PostgreSQL for multi-writer production scale (models are portable, migrations not yet included).
- Role separation stops at super admin, operator (alert triage), network admin (devices, NOC board and monitoring thresholds) and read-only viewer; there is no separate change requester/approver role yet.
- The "AI" in this milestone is a deterministic evidence engine; an LLM provider can be added behind the existing diagnosis contract.
- SNMP/client-experience telemetry and per-tenant MSP separation are planned next.

---

Built as the first milestone of NetPilot AI — start with MikroTik, then extend across vendors and sites.
