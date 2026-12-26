# Web Rebuilds & Apps — Adding New Entries

All **Apps** and **Web Rebuilds** are driven by one file: [`/assets/catalog.json`](../assets/catalog.json).

Adding an entry there automatically updates:
- The **Apps** / **Web Rebuilds** tab switcher on `/`
- The `/apps/` directory
- The `/webs/` directory

---

## 1. Add a self-hosted Web Rebuild (HTML / CSS / JS)

Use this for lightweight rebuilds hosted directly on `mohamedtharik.in/webs/<slug>/`:

1. Copy `webs/_template/` to `webs/<slug>/` (for example, `webs/minstagram/`).
2. Build your app inside `webs/<slug>/index.html`.
3. Update its entry in `assets/catalog.json` under `"webs"`:

```json
{
  "id": "minstagram",
  "index": "01",
  "name": "Minstagram",
  "inspiredBy": "Instagram",
  "category": "Social UI",
  "status": "live",
  "statusLabel": "Live",
  "hosting": "hosted",
  "route": "/webs/minstagram/",
  "url": "/webs/minstagram/",
  "urlLabel": "/webs/minstagram/",
  "description": "Short 1–2 sentence description.",
  "featured": true
}
```

## 2. Add an external Web Rebuild (React / Vite / Next.js / separate repo)

Host it on Vercel or its own GitHub Pages repo (`mohamedtharik.in/<repo>/`), then add an entry to `"webs"` in `assets/catalog.json` with `"hosting": "external"`:

```json
{
  "id": "spottify",
  "index": "02",
  "name": "Spottify",
  "inspiredBy": "Spotify",
  "category": "Audio UI",
  "status": "live",
  "statusLabel": "Live",
  "hosting": "external",
  "url": "https://spottify.vercel.app",
  "urlLabel": "spottify.vercel.app",
  "description": "Short 1–2 sentence description.",
  "featured": true
}
```

## 3. Add a new App

Add an entry under `"apps"` in `assets/catalog.json`:
- `"filter"`: `"saas"` | `"mobile"` | `"utility"`
- `"hosting"`: `"hosted"` (if stored in `/apps/<slug>/`) or `"external"` (own domain or Vercel)
- `"status"`: `"Live"` | `"Award Winner"` | `"Utility"`
- Optional `"image"`: path like `"/apps/<slug>/cover.jpg"` for a 16:9 card cover
