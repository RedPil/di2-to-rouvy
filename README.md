# Di2 to ROUVY

Windows desktop app that connects **Shimano Di2 D-Fly** Bluetooth levers and hood buttons directly to **ROUVY** virtual shifting.

Built with **Tauri v2** (Pure Rust Windows BLE + keyboard input) and **React + TypeScript + Tailwind CSS**.

![Di2 to ROUVY — Interactive STI Handlebar Mapper](docs/screenshots/buttons.png)

![Di2 to ROUVY — Live Ride View](docs/screenshots/ride.png)

## Features

- **3-Step Setup Guide** — Groupset-aware E-Tube checklist (including 105 Di2 `ST-R7170`), Windows Bluetooth pairing (`000000` PIN), live button detection, ROUVY permission check, and safe + live shift testing.
- **Interactive STI Mapper** — Straight-on Dura-Ace cockpit diagram with Top Hood (`A`), Outer Paddle (`X`), Inner Paddle (`Y`), and optional Sprint/Satellite buttons; supports Short, Double, and Long press actions (multi-gear shifts or ROUVY shortcuts like `Space`, `K`, `E`, `W`, `S`).
- **Ride-Safe Protection** — Automatic reconnect after Di2 or PC sleep, ROUVY focus guard (on by default), Administrator permission mismatch detection, and persistent outdoor-restore reminders for indoor paddle profiles.
- **Mini-HUD, Tray & Adaptive Theme** — Non-focus-stealing always-on-top HUD pill with click-through lock, system tray controls, single-instance lock, optional launch at startup, and Light / Dark / System themes.

## Install & Quick Setup (Windows)

1. Download either the Windows installer (`Di2 to ROUVY_<version>_x64-setup.exe`) or the standalone portable executable (`Di2-to-ROUVY_<version>_x64-portable.exe`) from **Releases**. *(Early releases are unsigned — if Windows SmartScreen prompts, click **More info → Run anyway**.)*
2. **Shimano E-Tube Project Cyclist (phone app):** Assign your hood buttons or shift paddles to D-Fly channels (`CH1`–`CH4`), then **close E-Tube** so it releases the Bluetooth connection.
3. **Pair Di2:** Wake your Di2, hold the derailleur/junction button until the LED flashes, and pair in-app or via Windows Bluetooth Settings (default PIN: `000000`).
4. **ROUVY:** Enable **Virtual Shifting** in ROUVY settings and keep ROUVY focused while riding.

## Development & Build

Requires Node.js, Rust, and the Windows WebView2 runtime.

```powershell
npm install
npm run tauri dev
```

Build the per-user Windows NSIS installer (or `--no-bundle` for the standalone `.exe` only):

```powershell
npx tauri build --bundles nsis
npx tauri build --no-bundle
```

Run backend unit tests:

```powershell
cd src-tauri
cargo test
```

See [RELEASING.md](RELEASING.md) for version bumping and publishing releases.

## Notes

Built with AI assistance (Google Antigravity) and tested on real Shimano Di2 hardware with ROUVY on Windows.

*This is an independent, unofficial open-source project and is not affiliated with, endorsed by, or sponsored by Shimano Inc. or ROUVY (VirtualTraining s.r.o.). All product names and trademarks are the property of their respective owners.*

## License

[MIT](LICENSE)
