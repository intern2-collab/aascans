# AASCANS on Cloudflare Pages, behind a login

The site is built by the two GitHub workflows and deployed to **https://aascans.pages.dev**. Cloudflare Access puts
an e-mail login in front of it, so only the people you list can open it. The scan data never goes into this (public)
repository: the feeds travel between the workflows in the Actions cache.

## 1. Cloudflare API token and account ID (once)
1. Cloudflare dashboard → **My Profile → API Tokens → Create Token → Custom token**.
   Permission: **Account · Cloudflare Pages · Edit**. Account resources: your account. Create, copy the token.
2. Cloudflare dashboard → **Workers & Pages** → the right-hand side shows **Account ID**. Copy it.
3. GitHub → `intern2-collab/aascans` → **Settings → Secrets and variables → Actions → New repository secret**:
   - `CLOUDFLARE_API_TOKEN` = the token
   - `CLOUDFLARE_ACCOUNT_ID` = the account ID

## 2. Screener data from the Google Sheet (once)
The build reads only the `screener` and `US Screener` tabs, read-only, with the same service account the screener
scripts already use (the sheet is already shared with it).
- `GOOGLE_SA_JSON` = the full contents of the service account's `credentials.json`
- `SCREENER_SHEET_ID` = the ID in the screener sheet's URL (between `/d/` and `/edit`)

## 3. First deploy
GitHub → **Actions → AASCANS scan & publish → Run workflow**. The first run creates the `aascans` Pages project.
Then run **AASCANS Russell-3000 (daily)** once, so the Russell feed exists too.

## 4. Lock it with Cloudflare Access (once, after the first deploy)
1. Cloudflare dashboard → **Zero Trust** (the free plan covers up to 50 users) → **Access → Applications → Add an
   application → Self-hosted**.
2. Application domain: `aascans.pages.dev`. Add a second domain `*.aascans.pages.dev` (the per-deploy preview links).
3. Policy: Action **Allow**, Include **Emails** → the people who may see the site (or **Emails ending in**
   `@yourcompany.com`).
4. Login method: **One-time PIN** (a code by e-mail; nothing to install).
5. Open https://aascans.pages.dev in a private window: it should ask for an e-mail first.

## 5. Switch off the old public site
After step 4 works: GitHub → `intern2-collab/aascans` → **Settings → Pages** → **Unpublish site** (or set the source
to None). The workflows no longer deploy to GitHub Pages, so the old site would otherwise stay up with old data.
