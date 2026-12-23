# Rainbow Packaging: run and deploy

This is the **single merged Rainbow project**:
- **Base:** the live Hostinger code (Reels + Sheets + Purchase Orders, with its latest hotfixes).
- **Ported from the old `rainbow-packaging-main` folder:**
  - reel event edits now save correctly (`markModified('payload')`)
  - **Active / Inactive** reel filter (`activity_filter`) and `record_status` filter. Voided reels stay admin-only.
  - sticky table headers on Reels, Approvals, Audit Logs, Custom Fields and Master Codes
  - Atlas DNS lookup order fix for Windows
- **Bug fixed:** the reel list "Message" button crashed because `ComposeMessageModal` was not imported.

## Run on your PC

```powershell
cd C:\Users\shiva\OneDrive\Desktop\eurve\rainbow-packaging
npm install          # installs backend + frontend, builds the frontend, syncs indexes
npm start            # http://localhost:5000
```

Settings are in `backend\.env`. `MONGODB_URI` must have the **current** Atlas password.

**Without Atlas** (an empty local database for testing):

```powershell
npm run db:local     # window 1: local MongoDB on port 27020 (needs MongoDB installed)
# window 2:
$env:MONGODB_URI="mongodb://127.0.0.1:27020/rainbow_local?replicaSet=rainbow-rs"; $env:MONGODB_DB_NAME="rainbow_local"; npm start
```

The first start creates the user `admin` with `SEED_ADMIN_PASSWORD` (default `Admin@12345`). Change it after signing in.

## Deploy on Hostinger (Node.js Web App)

The code is on GitHub: `https://github.com/ecurvedigital-commits/rainbow` (branch `main`).
`.env` files are **not** in GitHub, so every setting goes into hPanel.

1. In hPanel, open the website `lemonchiffon-squirrel-175798.hostingersite.com` (or your own domain) and go to **Node.js**:
   - **Source:** GitHub → repository `ecurvedigital-commits/rainbow`, branch `main`
   - **Node.js version:** 20
   - **Entry file:** `backend/src/server.js`
   - **Build command:** `npm run build`
   - **Output directory:** leave empty
2. **Environment variables** (hPanel → Node.js → Environment variables). Copy the values from your local `backend\.env`, and change these:
   ```
   NODE_ENV=production
   MONGODB_URI=mongodb+srv://<user>:<current-password>@rainbow-packaging.1yudmqh.mongodb.net/?retryWrites=true&w=majority
   MONGODB_DB_NAME=reel_inventory_prod
   JWT_ACCESS_SECRET=<same as backend\.env, at least 16 characters>
   JWT_REFRESH_SECRET=<same as backend\.env, at least 16 characters>
   FRONTEND_URL=https://<your-domain>
   CORS_ORIGINS=https://<your-domain>
   APP_URL=https://<your-domain>
   COOKIE_SECURE=true
   COOKIE_SAMESITE=lax
   APP_TIMEZONE=Asia/Kolkata
   ```
   Optional: `DIGEST_ENABLED`, `DIGEST_TIME`, `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM`.
   Without `MONGODB_URI` and both `JWT_*` secrets the app will not start.
3. To update the live site later: push to `main` on GitHub, then click **Redeploy** in hPanel (or turn on auto-deploy).
4. **MongoDB Atlas → Network Access:** allow `0.0.0.0/0`, because Hostinger's outgoing IP can change.
5. Upload or redeploy, then check the runtime logs for `Connected to database`, and open `https://<your-domain>/api/v1/health`. It should return `"db":"connected"`.
6. **Rollback:** hPanel → Deployments → redeploy the previous version.
