# NJU EatWhat · 南大仙林吃什么

Left map, right panel, MD3 Expressive, imageless, static. Open `index.html` via a local server, or deploy the folder to GitHub Pages (`main` branch, root).

```bash
python3 -m http.server 8000
```

Data lives in browser localStorage. Export/Import JSON from the top-right buttons.

## Shared data (Supabase, optional)

Without setup the app is local-only. To let every user see everyone's submissions:

1. Open Supabase dashboard → SQL Editor, run `supabase/migration.sql` once.
2. Project Settings → API → copy the `anon public` key into `data/sync-config.json`.
3. Push and wait for Pages to redeploy.

New places/foods/reviews then sync to the cloud and appear live on all clients (realtime). Edits and deletes stay local in v1. Reports from the review “举报” link land in the `reports` table; set `hidden = true` on the row to take it down.

```
index.html / styles.css / app.js   界面与逻辑
sync.js                            云同步（无配置时静默降级）
data/foods.json                    初始种子（空库）
data/sync-config.json              Supabase URL + anon key（可公开）
supabase/migration.sql             建表 + RLS + 实时订阅
manifest.webmanifest / sw.js       PWA
```
