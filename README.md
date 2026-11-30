# Northstar Economy

> **Steer your money by what matters.**

*Northstar Economy*: like the North Star sailors steer by, it gives your money one fixed point to navigate from. The app helps you get ahead with the money you already have: seeing it clearly, never counting it twice, and steadily building room to breathe. (It was called *Aufwind* until v0.13; data files keep the `.aufwind` extension so nothing has to move.)

A local-first personal finance and banking tracker for Costa Rica (CRC/USD, quincenas, aguinaldo, Asociación Solidarista), with a liquid-glass UI. It replaces a hand-built Excel workbook.

- Spec: see the build brief. Plan, decisions and open questions: [`docs/PLAN.md`](docs/PLAN.md)
- Money is stored as integer céntimos only (`src/lib/money.ts`).
- Your data stays in your browser (IndexedDB). `.xlsx` files are git-ignored so personal workbooks never get committed.

```bash
npm install
```

```bash
npm run dev      # then open http://localhost:5173/design
```

```bash
npm test
```

## Windows app

The desktop app (Tauri) keeps your data in one file, `aufwind-data.aufwind`, in a folder you choose (OneDrive recommended), and updates itself from GitHub Releases. See [`docs/DESKTOP_PLAN.md`](docs/DESKTOP_PLAN.md).

```bash
npm run desktop:dev      # needs Rust; on Windows also WebView2 (preinstalled on Win 10/11)
```

Releases: bump the version in `package.json` and `src-tauri/Cargo.toml`, then push a `v*` tag. GitHub Actions builds the signed installer and `latest.json`.

## iPhone (and any browser)

Parked for now. When wanted, the web version can be published to GitHub Pages with `.github/workflows/pages.yml` (manual run). One-time setup: repo **Settings → Pages → Source: GitHub Actions**. Then open `https://<user>.github.io/Banking/` in **Safari → Share → Add to Home Screen**. It runs full screen, works offline, and can be locked with Face ID. Data stays on the phone; move it between devices with a backup file (Settings → Backup file) through the Files app / OneDrive.
