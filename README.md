# Regen Hotline — Customer Support & Follow-up System

Web app for Regen Renewables (Pvt) Ltd. Hotline records every customer call as a job, assigns it to a department and owner, and the owner, their department and the account ME update it until it is closed. Jobs can be handed between departments with full history, and sales jobs can be sent to Design Jobs.

Developed by K U S Panagoda.

## Files
| File | Where it goes |
|---|---|
| `index.html`, `manifest.json`, `sw.js`, `regen-logo.png`, `icon-*.png`, `apple-touch-icon.png`, `badge-96.png` | GitHub repo **Regen-Hotline** → `https://udithapana.github.io/Regen-Hotline/` |
| `Code.gs` | Apps Script of the Google Sheet (not used by GitHub Pages; kept here as a backup copy) |
| `Regen-Hotline-Data.xlsx` | **Do not upload to GitHub.** It has staff PINs. Upload it to Google Drive only. |

## Setup (about 20 minutes)

### 1. Google Sheet
1. Upload `Regen-Hotline-Data.xlsx` to Google Drive → open it → **File → Save as Google Sheets**. Work in the new Google Sheet from now on.
2. **Extensions → Apps Script**. Delete the sample code, paste all of `Code.gs`, and click **Save**.
3. Select **setup** in the function list and click **Run**. Allow the permissions it asks for (Sheets, email, external requests, triggers).
   The log lists everyone's PIN and says whether phone notifications are set up.
4. **Project Settings (gear) → Script properties → Add property**: `DJ_SALES_KEY` = the Design Jobs SALES key. Save.
5. **Deploy → New deployment → Web app**. Set Execute as **Me** and Who has access **Anyone**, then click **Deploy**. Copy the `/exec` URL.

### 2. Design Jobs (one change)
In the Design Jobs app, sign in as Design Lead → Team → add **Hotline** with team **Sales**. The hotline system uses this name for status sync. It also sends requests as a sales person who is already in that list.

### 3. GitHub Pages
1. Create a repo **Regen-Hotline** under `udithapana`. Upload the app files listed above.
2. In `index.html`, find `API_URL_DEFAULT` and paste the `/exec` URL between the quotes. Commit the change.
3. Go to **Settings → Pages**, set Source to **Deploy from a branch**, select **main / root**, and click **Save**.

### 4. Phone notifications (Firebase — about 10 minutes, once)
Notifications use the **same Firebase project as Design Jobs**, but the Hotline needs **its own Web app** inside that project.
Both apps run on udithapana.github.io. If they shared one Web app config, each app would delete the other app's phone token
every time it opened, and Design Jobs notifications would stop.

1. Go to **https://console.firebase.google.com** and open the Design Jobs project.
2. On the project overview page, click **+ Add app**, then the **Web** icon `</>`.
   - Nickname: `Regen Hotline`. Leave Firebase Hosting unticked. Click **Register app**.
   - Copy the whole `firebaseConfig = { … }` part. Its `appId` is different from the Design Jobs one.
3. In the Hotline Apps Script, go to **Project Settings → Script properties** and add:

| Property | Value |
|---|---|
| `FCM_CONFIG` | the **Regen Hotline** `firebaseConfig` from step 2 (not the Design Jobs one) |
| `FCM_VAPID` | copy the same value from the Design Jobs script properties (Cloud Messaging → Web Push certificates key) |
| `FCM_SERVICE_ACCOUNT` | copy the same value from the Design Jobs script properties (the service account JSON) |

4. Select **pushStatus** in the function list and click **Run**. The log should say `Phone notifications set up: YES` and `Google sign-in for notifications: OK`.
5. **Deploy → Manage deployments → ✏ Edit → Version: New version → Deploy** (only needed if you already deployed before adding these properties).

> The service account JSON is a password for sending notifications. Never put it in GitHub.

**Each person, on their own phone:**
1. Open the installed **Regen Hotline** app. Install it first with Chrome ⋮ → *Install app* / *Add to Home screen*.
2. Tap the **🔔 bell** → **Turn on notifications** → **Allow**.
3. Tap **Send me a test**, then close the app. The notification pops up, and tapping it opens the job.

An orange dot on the 🔔 means notifications are still off on that phone. The **Devices** tab of the sheet shows which phones are registered.
- **Xiaomi phones:** if notifications arrive late, open *Settings → Apps → Regen Hotline* (or Chrome). Set **Autostart: on** and **Battery saver: No restrictions**.
- **iPhone:** works on iOS 16.4 or newer, after *Share → Add to Home Screen*.

### 5. People
- The **Staff** tab holds each person's Department(s), Role (Hotline / Head of Support / Member), PIN and Active setting. Give each person their PIN.
- To add a person, add a row and leave PIN blank. Then run `setup` again to fill it in.
- To remove a person, set **Active** to `No`.
- To check that notifications and email reach everyone, run `testAlerts`.

### Who is notified
| What happens | Phone notification | Email |
|---|---|---|
| Job assigned or handed to you | New owner | New owner |
| Owner's response is 75% of the way to the deadline | Owner | — |
| No response by the deadline (OVERDUE) | Owner + Hotline (+ Head of Support for P1) | same |
| Status change or comment | Owner, account ME, opportunity ME and the person who took the call (never the person who made the change) | — |
| Job closed / resolved | Same as status change, plus Hotline | — |
| Design Jobs status change | Owner + account ME + opportunity ME | Owner + MEs when the design is Completed |
| 8 am summary (not Sunday) | Head of Support + Hotline get the summary; each owner gets their own count | Head of Support + Hotline |

## Rules built in
- **Ref No.:** created automatically as RR-BRK / SVC / SAL / CMP / OTH, then the year, then a running number (same as the old sheet).
- **Response targets:** counted from assignment. P1 Critical 4 h, P2 High 1 day, P3 Normal 3 days, Low 7 days. Change these in the **Settings** tab.
- **OVERDUE:** the owner has not responded by the target. The first update, comment, or Send to Design by the owner or their department counts as the response. The owner and Hotline are notified, plus Head of Support for P1 jobs. The owner gets a "respond soon" notification when 25% of the time is left.
- **FOLLOW-UP DUE:** the next follow-up date has passed.
- **Resolved / Closed:** needs a resolution and "Customer informed?" filled in.
- **Hand-off:** the new owner gets a phone notification and email, and a new response target starts. A WhatsApp button with the job details opens after each hand-off.
- **Permissions:** the owner, account ME, opportunity ME, the person who received the call, and anyone in the job's department can change a job. Hotline and Head of Support can change all jobs. Everyone else can comment only.
- **Daily summary:** sent every morning at 8 am except Sunday. Head of Support / Management and Hotline get it by email and phone notification. Each owner gets a notification with their own count.
- **Design Jobs:** "Send to Design" creates a DR request. Its status is checked every 15 minutes and shown on the job. The owner and ME are notified when it changes.

## Storage rules (shared udithapana.github.io origin)
- localStorage keys start with `rhl_` (including `rhl_push` for this phone's notification token), and only those keys are ever removed.
- Service worker scope is `./`, and its caches start with `regen-hotline-`. Only those caches are ever deleted.
- In the manifest, `"id": "/Regen-Hotline/"` and `"scope": "./"`. The maskable icons are separate files.

© Regen Renewables (Pvt) Ltd. All rights reserved. Confidential — for internal use of Regen Renewables (Pvt) Ltd. only.
