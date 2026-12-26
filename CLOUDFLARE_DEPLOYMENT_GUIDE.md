# Deploying to Cloudflare Workers

The app runs on Cloudflare Workers through [OpenNext](https://opennext.js.org/cloudflare). The PostgreSQL database stays where it is.
Vercel keeps working from the same code, so you can test Cloudflare first and switch schools over afterwards.

## How it fits the free plan

A plain Worker on the free plan may use only 10 ms of processing per request, and signing in needs over 300 ms. So `cloudflare/worker.mjs` runs the whole app inside one **Durable Object**, which has a far larger allowance on the same plan.

Tried on 26 December 2026 on the free plan with a copy of the live database, in real browsers at human pace:

| Setup | Logins | Pages |
|---|---|---|
| Plain Worker, 1 to 3 people | 8 of 9 | 24 of 29 |
| Durable Object, 3 to 8 people at once | 44 of 44 | 112 of 112 |

Good to know:

- All schools share one object, which does one piece of processing at a time. It suits a few logins per second, not hundreds of people signing in within the same minute.
- The free plan has daily limits (100,000 requests). Past them the site stops until 00:00 UTC (3 a.m. in Kenya). **Workers & Pages → the Worker → Metrics** shows the use.
- Do not rename `SchoolApp` or remove its entry under `migrations` in `wrangler.jsonc`.

## Before you start

- **A Cloudflare account.** The free plan is enough; see above.
- **The production values of your Vercel environment variables**, from Vercel → Project → Settings → Environment Variables.
- **An up-to-date database.** Back it up, then run `npm run db:deploy` against it.

For a safe first try, use a copy of the database (for example a Neon branch), not the live one.

## 1. Create the Worker from GitHub

In the Cloudflare dashboard, open **Workers & Pages → Create → Import a repository** and choose this repository.

| Setting | Value |
|---|---|
| Project name | `student-performance-system` (must match `name` in `wrangler.jsonc`) |
| Build command | `npx opennextjs-cloudflare build` |
| Deploy command | `npx opennextjs-cloudflare deploy` |
| Production branch | `main` (to test unmerged work, choose its branch and change this back later) |

## 2. Add the settings

In the Worker, open **Settings → Variables and Secrets**. Add each one with type **Secret**: plain-text variables are removed by the next deployment.

| Name | Value |
|---|---|
| `DATABASE_URL` | Same as Vercel, or the copy while testing. Use the pooled URL. |
| `NEXTAUTH_SECRET` | **Exactly** the Vercel value. A different one signs everyone out and breaks two-step verification. |
| `MFA_ENCRYPTION_KEY` | Only if Vercel has it; exactly the same value |
| `NEXTAUTH_URL` | The address people will use, such as `https://student-performance-system.<account>.workers.dev` |
| `EMAIL_PROVIDER`, `EMAIL_FROM`, and `RESEND_API_KEY` or `GMAIL_USER` + `GMAIL_APP_PASSWORD` | Same as Vercel |
| `AT_USERNAME`, `AT_API_KEY`, `AT_SENDER_ID` | Same as Vercel. **Leave out while testing**, so no real SMS is sent. |
| `ANTHROPIC_API_KEY` | Same as Vercel, if used |

`DIRECT_URL` is only for database updates and is not needed here.

## 3. Check it

1. Open `/api/health` on the new address. It should show `{"status":"ok"}`.
2. Sign in as an administrator, a teacher and a parent.
3. Record and void a fee payment, download a PDF and an Excel report.
4. As Super Admin, use **Account security → Email delivery → Send test email**.

If something fails, **Workers → Logs** shows the error.

## 4. Switch over

1. Point `DATABASE_URL` at the live database, and add the SMS settings.
2. In the Worker, open **Settings → Domains & Routes** and add your domain.
3. Change `NEXTAUTH_URL` to that domain.
4. Keep the Vercel project for a week or two. To go back, point the domain at Vercel again.

## Trying it on your own computer

Put the settings in `.dev.vars` (ignored by Git), then run `npm run cf:preview`.
Never keep production values in `.env` while running `npm run cf:build`: the build copies `.env` files into its output.
