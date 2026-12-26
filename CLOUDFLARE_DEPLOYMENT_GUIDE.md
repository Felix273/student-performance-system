# Deploying to Cloudflare Workers

The app runs on Cloudflare Workers through [OpenNext](https://opennext.js.org/cloudflare). The PostgreSQL database stays where it is.
Vercel keeps working from the same code, so you can test Cloudflare first and switch schools over afterwards.

## Read this first: results of a real trial

Tried on 26 December 2026 with a copy of the live database.

- **The free plan is not reliable enough.** At the pace of one to three people, about 1 page in 6 and 1 login in 9 failed with "Error 1102: Worker exceeded resource limits".
- **One change is needed before any real use**, on any plan. Prisma's default engine leaves requests hanging when visitors overlap ("Error 1101"). With the change below there were no hangs in 310 requests, and all tests passed. It is not switched on because it also changes how the Vercel site talks to its database.
  1. In `prisma/schema.prisma`, add `engineType = "client"` to `generator client`.
  2. In `lib/prisma.ts`, give the client in `sharedClient()` an adapter: `adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL }),`

## Before you start

- **Workers Paid plan.** The free plan allows 10 ms of processing per request, which password checks and PDF reports exceed.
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

## Optional: faster database connections

Hyperdrive keeps database connections open near the database. **Create it with caching disabled**, or fee balances and "sign out everywhere" can be out of date for a minute:

```bash
npx wrangler hyperdrive create studentos-db --caching-disabled --connection-string="<direct database URL>"
```

Then add the printed id to `wrangler.jsonc` as shown in the comment there. The app uses it automatically.

## Trying it on your own computer

Put the settings in `.dev.vars` (ignored by Git), then run `npm run cf:preview`.
Never keep production values in `.env` while running `npm run cf:build`: the build copies `.env` files into its output.
