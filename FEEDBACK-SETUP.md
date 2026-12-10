# Design Jobs: client feedback setup

## What it does
- Sales add the client's **contact person, WhatsApp number and email** in each job. The new box is in the request form.
- When the designer or Design Head saves a job as **Completed**, the server automatically sends the client a rating link:
  - **Email:** always works when the job has a client email. It is sent from the Google account that owns the script.
  - **WhatsApp:** fully automatic only after the WhatsApp Business setup below. Until then, the sales person gets a phone notification and a green **Send on WhatsApp** button. One tap opens WhatsApp with the message and link ready to send.
- Messages only go out between 8 am and 7 pm. A job completed at night is sent after 8 am the next morning.
- The client opens `feedback.html` (no login) and scores 5 points from 1 to 5: quality of work, accuracy, on-time delivery, communication and overall satisfaction. There is also an optional comment.
- If the client has not replied after 2 working days, they get one reminder and the sales person gets a notification.
- Results appear in the new **★ Client feedback** tab, on job cards, inside each job, on the Design Head's designer panel, and in the PDF and CSV reports.
- Who sees what:
  - Design Head and Management see all feedback.
  - Sales see the feedback for their own requests.
  - Designers see the feedback for their own jobs.

## Deploy
This update already includes the new deadline rules (v2), so you do not need the earlier `Design-Jobs-deadline-rules-v2.zip`.

1. **Apps Script**
   1. Replace all of `Code.gs` with the new file and Save.
   2. Choose the function **`feedbackStatus`** in the toolbar and press **Run**.
   3. When Google asks, click **Allow**. This is a new permission, "Send email as you". **Do this step: until it is allowed, the app cannot reach the server.**
   4. Go to **Deploy → Manage deployments → ✏ → Version: New version → Deploy**.
   5. Check by opening the /exec link. It should show `"version":"2026-12-10 client feedback"`.
2. **GitHub (Regen-Design-Jobs):** upload `index.html`, `sw.js` and **`feedback.html`** (new). You don't need to delete any files.

Optional Script property: `FEEDBACK_REPLY_TO`. Set it to an office email address so that client replies to the feedback email go there.

## Fully automatic WhatsApp (WhatsApp Business Platform)
This is a one-time setup, done by the person who manages Regen's Meta / Facebook business account.

1. In **business.facebook.com**, make sure Regen has a Meta Business account.
2. Go to **developers.facebook.com → My Apps → Create app → Business**, then add the **WhatsApp** product.
3. **Add a phone number** for Regen. Use a number that is *not* currently active on the WhatsApp or WhatsApp Business app, verify it by SMS, and set the display name to "Regen Renewables".
4. In **WhatsApp Manager**, add a payment method.
5. In **WhatsApp Manager → Message templates → Create**, set up the template:
   - Category: **Utility**
   - Name: **`job_feedback_request`**
   - Language: **English**
   - Body:
     ```
     Dear {{1}}, thank you for choosing Regen Renewables. Your job {{2}} is now complete. How did we do? Please rate our work, it takes about one minute: {{3}}
     ```
   - Sample values: `Mr Perera` / `JJ Mills (DR-0012)` / `https://udithapana.github.io/Regen-Design-Jobs/feedback.html?t=abc`
   - Wait for approval. Meta decides the final category.
6. Get a permanent access token:
   1. Go to **Business settings → Users → System users → Add**.
   2. Assign the app and the WhatsApp account.
   3. **Generate token** with `whatsapp_business_messaging` and `whatsapp_business_management`.
7. In **Apps Script → Project Settings → Script properties**, add:
   - `WA_TOKEN`: the system-user token
   - `WA_PHONE_ID`: the *Phone number ID* (WhatsApp → API Setup)
   - `WA_TEST_TO`: your own WhatsApp number (for the test)
   - Optional: `WA_TEMPLATE` (if you used another name), `WA_LANG` (default `en`), `WA_API_VERSION` (default `v26.0`)
8. Run **`testFeedbackWhatsApp`** and check that the message arrives on your phone. Then run `feedbackStatus`; it should say "Automatic WhatsApp: ON".

Keep the WhatsApp token private, like the Firebase key. It lives only in Script properties and never goes on GitHub.

The "Feedback" tab in the Google Sheet holds every request and score.

© Regen Renewables (Pvt) Ltd. Confidential, for internal use only.
