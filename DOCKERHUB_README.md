# CF Football Bypass

Automatically bypasses IP blocks during football broadcasts in Spain by toggling Cloudflare proxy status on your domains.

**Real-time monitoring** | **Multi-account Cloudflare** | **15+ notifications** | **Multi-arch (amd64 + arm64)**

[![GitHub](https://img.shields.io/badge/GitHub-Source-181717?logo=github)](https://github.com/JoseManuelPedraja/cffootballbypass-docker)
[![License: GPL-2.0](https://img.shields.io/badge/License-GPL--2.0-blue.svg)](https://github.com/JoseManuelPedraja/cffootballbypass-docker/blob/main/LICENSE)

---

## What does it do?

When Spanish ISPs block Cloudflare IP ranges during football broadcasts, sites using Cloudflare proxy become unreachable. **CF Football Bypass** monitors the data feed from [hayahora.futbol](https://hayahora.futbol) in real-time and automatically toggles the Cloudflare proxy for your domains:

| Block detected | No blocks |
|:-:|:-:|
| Disables Cloudflare proxy | Enables Cloudflare proxy |
| Your server responds directly | DDoS protection + CDN active |

---

## Quick Start

```bash
docker pull harlekesp/cffootballbypass-docker:latest
```

### Docker Run

```bash
docker run -d \
  --name cfb-panel \
  -p 3001:3001 \
  -v cfb-data:/app/data \
  harlekesp/cffootballbypass-docker:latest
```

### Docker Compose

```yaml
services:
  cfb-panel:
    image: harlekesp/cffootballbypass-docker:latest
    container_name: cfb-panel
    restart: unless-stopped
    ports:
      - "3001:3001"
    volumes:
      - cfb-data:/app/data
    environment:
      - CFB_PORT=3001

volumes:
  cfb-data:
```

Open `http://your-server:3001`. On first start, a setup wizard creates your admin account.

---

## Features

| Feature | Details |
|---------|--------|
| **Dashboard** | Real-time bypass status, feed stats, DNS records, mode control |
| **Multi-account Cloudflare** | Multiple accounts and zones from a single panel |
| **DNS import** | Import records directly from Cloudflare API |
| **Per-domain control** | Enable/disable domains individually |
| **Dark/Light mode** | Automatic (system) or manual |
| **Languages** | Spanish and English |
| **2FA (TOTP)** | Google Authenticator, Authy, etc. |
| **15+ notifications** | Telegram, Discord, Slack, SMTP, Webhook, Pushover, Gotify, ntfy, Teams, Signal, PagerDuty, Twilio, Matrix, Google Chat, Apprise |
| **Multi-DB** | SQLite (default), MySQL/MariaDB, PostgreSQL |
| **Prometheus** | `/metrics` endpoint for Grafana |
| **API keys** | Granular permissions: read, write, metrics, admin |
| **Reverse proxy** | Compatible with nginx, Traefik, Caddy, cloudflared |
| **Security** | Helmet CSP, rate limiting, bcrypt, AES-256-GCM, audit log |

---

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `CFB_PORT` | `3001` | Web panel port |
| `CFB_SESSION_SECRET` | (auto-generated) | Session signing secret |
| `CFB_TRUST_PROXY` | `false` | Set `true` behind a reverse proxy |
| `CFB_DB_TYPE` | `sqlite` | Database: `sqlite`, `mysql`, `postgres` |

---

## Supported Architectures

| Architecture | Tag |
|:---:|---|
| x86-64 | `amd64` |
| ARM64 | `arm64` |

Multi-arch manifest — works on Raspberry Pi and x86 servers.

---

## Security Notice

**This panel manages Cloudflare API credentials.** Do not expose it to the public internet. Access it via your local network, VPN, or through a secured reverse proxy with authentication.

---

## Source Code

[https://github.com/JoseManuelPedraja/cffootballbypass-docker](https://github.com/JoseManuelPedraja/cffootballbypass-docker)

## License

GPL-2.0
