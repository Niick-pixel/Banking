# Northstar on your iPhone

The phone runs the same app in Safari (added to the Home Screen). It shares your data with the PC through
**OneDrive**: both read and write the one vault file, `aufwind-data.aufwind`, that the PC already keeps there.

```
 PC (Windows app) ──writes──▶ OneDrive folder ◀──Microsoft Graph── iPhone (Safari / Home Screen)
                    encrypted vault file: Microsoft stores only scrambled bytes
```

- **Private:** the file is encrypted on your devices (AES-GCM, your data password) before it leaves them.
  The web page on GitHub Pages is only the app's code. It never holds or sends your data anywhere but your OneDrive.
- **Works anywhere:** the PC can be off. Each device saves within seconds and picks up the other's changes
  when it opens, comes back to the front, or every minute.
- **Conflicts:** if both devices edit the same thing, the newer edit wins and the vault from before the merge
  goes to `backups/`. If OneDrive makes a conflict copy, the app offers to merge it in.

## One-time setup (about 10 minutes)

### 1 · On the PC: data in OneDrive, with a password
- Settings → **Data & sync**: the data folder should be inside OneDrive (e.g. `OneDrive\Northstar Economy`).
- Settings → **Security**: set a **data password**. Without it the file in OneDrive is readable by anyone with
  access to your OneDrive.

### 2 · Turn on the web app (GitHub Pages)
- github.com/Niick-pixel/Banking → **Settings → Pages → Build and deployment → Source: GitHub Actions**.
- Then **Actions → "Web app (GitHub Pages)" → Run workflow** (afterwards it updates on every release).
- The app is then at **https://niick-pixel.github.io/Banking/**

### 3 · Let the app sign in to OneDrive (a free Microsoft "app registration")
Microsoft only lets an app ask for your OneDrive after it's registered. The registration is yours and free.
No secret is created; the ID it gives you is public by design.

1. Open **https://entra.microsoft.com** and sign in with the Microsoft account that owns your OneDrive.
   If it asks to create a directory or a free Azure account, accept. Nothing is charged.
2. **Applications → App registrations → New registration**
   - Name: `Northstar Economy (phone)`
   - Supported account types: **Accounts in any organizational directory and personal Microsoft accounts**
   - Redirect URI: platform **Single-page application (SPA)**, URL **`https://niick-pixel.github.io/Banking/`**
   - **Register**
3. On the app's page: **API permissions → Add a permission → Microsoft Graph → Delegated → `Files.ReadWrite`** → Add.
4. Copy the **Application (client) ID** from **Overview**.
5. Give it to the app, either way:
   - **Recommended:** repo **Settings → Secrets and variables → Actions → Variables → New variable**
     `MS_CLIENT_ID` = the ID, then run the Pages workflow again. It's then built in for every device.
   - or paste it on the phone in Settings → Data & sync → OneDrive.

### 4 · On the iPhone
1. Safari → **https://niick-pixel.github.io/Banking/** → Share → **Add to Home Screen**. Open it from the icon.
   Home Screen apps keep their data. Plain Safari tabs can lose it after 7 days without use.
2. Settings (gear, top right) → **Data & sync → OneDrive → Sign in with Microsoft**.
3. Pick **OneDrive/Northstar Economy** (found automatically; or type the folder name).
4. Enter your **data password** when asked (Settings → Security). The phone remembers the key on this device only.
5. Optional: Settings → Security → **App lock** with a PIN or Face ID.

## Using it
- **Limits** (bottom bar): safe to spend until payday, what's left in each budget line this month (the line on
  each bar is today), and credit left on each card.
- **＋**: Add a movement, the same window as the PC, one column.
- **More**: every other page.

## No signal (bus, elevator, airplane mode)
- Once opened one time from the Home Screen, **the whole app is stored on the phone**: every page opens with no
  connection, including ones you've never visited.
- Add movements as usual. They're saved on the phone straight away. The status line says
  **"Offline · 3 changes waiting"** (Settings → Data & sync shows the same).
- When the connection comes back, or you return to the app, they go to OneDrive within seconds, with no tap needed.
  A change made while a save is in progress is never marked as saved by mistake; it goes in the next pass.
- After an update the app reloads itself once if a page from the older version is still open.

## Check it's working (2 minutes)
1. On the phone, add a test movement (e.g. ₡1 "test"). The status shows *Saved* within a few seconds.
2. On the PC, open the app (or bring it to the front). The movement appears. Delete it there.
3. On the phone, bring the app to the front. The movement is gone.
4. Turn on airplane mode, add another test movement: *Offline · 1 change waiting*. Turn it off: *Saved*.

## If something goes wrong
- *"OneDrive is not set up yet"*: step 3 isn't finished (no client ID).
- Sign-in page says the **redirect URI doesn't match**: the SPA redirect must be exactly
  `https://niick-pixel.github.io/Banking/` (with the final slash).
- *Not found by search*: OneDrive indexes new files after a few minutes. Type the folder name instead.
- **Disconnect**: Settings → Data & sync → Disconnect OneDrive. The data already on the phone stays.
