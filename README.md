# ex-t

Self-hosted chat assistant. The API key stays on the server, and nothing sent to visitors names the AI provider.

## Run
Needs Node 22.13 or later.

1. `npm install`
2. Copy `.env.example` to `.env` and set `ANTHROPIC_API_KEY` (from https://platform.claude.com).
3. `npm start`, then open http://localhost:3000 and sign up with an email and password.

## Put it on your domain
Any host that runs a Dockerfile and offers a persistent disk works. Mount the disk at `/data`, set the variables from `.env.example`, point your domain at it and serve it over HTTPS. The host's proxy must send `X-Forwarded-Proto` so sign-in cookies are marked secure.

All chats and accounts are in `ex-t.db` in the data folder: back it up. The AI account needs 30-day data retention for the default model.

The microphone button uses the speech recognition built into the browser, which may send audio to the browser maker (Google for Chrome). It needs HTTPS.

## Get a public link with Render
1. Put this folder's contents at the top level of a private GitHub repository.
2. On render.com choose New > Blueprint and pick that repository. `render.yaml` sets up the server and a permanent disk, which needs a paid plan.
3. Enter your API key, and an invite code if you want one.
4. When it finishes, Render shows the public link.

## Accounts
People sign up with an email and password and stay signed in for 30 days after their last visit. Emails are not verified, and there is no "forgot password" email. To reset someone's password, run `npm run reset-password -- their@email.com` on the server.

Sign-up is open unless you set `SIGNUP_CODE`. `DAILY_MESSAGES` and `DAILY_TOTAL` cap what you can be charged for.
