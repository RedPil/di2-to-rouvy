# Releasing

## GitHub Actions (1-click)

Run **Actions → Release Windows Installer & Portable → Run workflow** on `main` (`patch` / `minor` / `major`, exact `X.Y.Z`, or `none` for a dry-run build). It commits, tags, and publishes the GitHub Release only after tests, clippy, and the NSIS build pass.

## Local CLI

```powershell
npm version patch   # or: minor, major, 0.3.0
git push origin main --follow-tags
```

`npm version` updates `package.json` + `package-lock.json`, runs [scripts/sync-version.mjs](scripts/sync-version.mjs) (`src-tauri/tauri.conf.json`, `Cargo.toml`, `Cargo.lock`), commits, and creates the `v*` tag.

> GitHub's `--generate-notes` only lists merged PRs — edit the release page on GitHub if commits went straight to `main`.
