# ex-t

Self-hosted chat assistant. The API key stays on the server, and nothing sent to visitors names the AI provider.

## Run
Needs Node 22.13 or later and a Postgres database (15 or later).

1. `npm install`
2. Copy `.env.example` to `.env` and set `DATABASE_URL` and `ANTHROPIC_API_KEY` (from https://platform.claude.com).
3. `npm start`, then open http://localhost:3000 and sign up with an email and password.

## Free hosting: Render and Neon
`render.yaml` starts with Render's own free database, which **expires 30 days after it is created**. Use Neon, as below, to keep accounts and chats permanently.

1. On neon.com create a free project in AWS US West (Oregon) and copy its connection string.
2. On render.com choose New > Blueprint and pick this repository. `render.yaml` uses the free plan.
3. On the site's Environment page set `DATABASE_URL`, `ANTHROPIC_API_KEY` and `SIGNUP_CODE`.

A free site sleeps after 15 minutes without visitors and takes about a minute to wake. Accounts and chats are in the database, so they are kept.

Any other host that runs a Dockerfile works too. Serve it over HTTPS, and have its proxy send `X-Forwarded-Proto` so sign-in cookies are marked secure.

The microphone button uses the speech recognition built into the browser, which may send audio to the browser maker (Google for Chrome). It needs HTTPS.

## Accounts
People sign up with an email and password and stay signed in for 30 days after their last visit. Emails are not verified, and there is no "forgot password" email. To reset someone's password, run `npm run reset-password -- their@email.com` on any computer with this code and a `.env` holding `DATABASE_URL`.

Sign-up is open unless you set `SIGNUP_CODE`. `DAILY_MESSAGES` and `DAILY_TOTAL` cap how many messages you can be charged for, and `STORAGE_MB` how much each person can store. `MODEL` picks a different AI model.

## Sign in with Google
1. In https://console.cloud.google.com create a project, then set up the Google Auth Platform with the audience **External**, and publish the app.
2. Create an OAuth client of type **Web application**. Under **Authorized redirect URIs** add your site address with a slash at the end, such as `https://ex-t.onrender.com/`.
3. Put the client ID in `GOOGLE_CLIENT_ID` and restart. The client secret is not used.
