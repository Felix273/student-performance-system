# Student Performance System

A multi-tenant school management platform for student records, assessments, attendance, fees, reporting, and AI-assisted performance analysis.

The primary assessment workflow is CBC competency-based assessment; the legacy score-based workflow remains separate for existing records.

## Stack

- Next.js 15 App Router with React 19 and TypeScript
- PostgreSQL with Prisma ORM
- NextAuth credentials authentication with role-based access
- Tailwind CSS v4 and Recharts
- Responsive dashboard UI; service-worker caching is intentionally disabled until authenticated offline sync is account-scoped
- PDF, Excel, CSV, email, and Anthropic integrations

## Local setup

1. Install dependencies:

   ```bash
   npm ci
   ```

2. Create a local `.env` from [`/.env.example`](./.env.example) and provide at minimum:
   - `DATABASE_URL`
   - `DIRECT_URL` (or `DATABASE_URL_UNPOOLED`) when the database URL is pooled; use the direct URL for Prisma migrations
   - `NEXTAUTH_SECRET`
   - `NEXTAUTH_URL`
   - `ANTHROPIC_API_KEY` only if AI analysis is enabled

3. Generate the Prisma client and apply migrations:

   ```bash
   npm run db:generate
   npm run db:migrate
   npm run db:seed
   ```

4. Start the development server:

   ```bash
   npm run dev
   ```

Open [http://localhost:3000](http://localhost:3000) and sign in at `/login`.

## What each role can do

- **School admin** — learners, classes (including moving learners between them), staff and subject assignments, attendance, assessments and moderation, fee plans, payments and voids, overdue balances with CSV export and SMS reminders, a learner support list, broadcasts, bulk import and reports.
- **Teacher** — registers, assessments, lesson workspace and learner support, limited to the classes and subjects assigned to them.
- **Parent** — their own children's results, attendance, fee statements and receipts, plus a choice of alerts.
- **Super admin** — schools, billing, support and operators. Requires two-factor sign-in.

Learner support uses fixed rules (absences, low averages, falling results), and shows the reason for each flag. Fee balances cover every plan set for the current academic year, including terms not yet due. Unpaid fees from earlier years carry over on the class the learner was in at the time. This starts with 2026, because class changes were not recorded before then; older plans appear only for learners who paid towards them. Change a learner's class only through `changeClass()` in `lib/students/changeClass.ts`, which records the class they left.

At the end of a year, make the new academic year current **before** moving learners to their next class. Until then they are billed on the new class's plans for the old year.

## Quality checks

```bash
npm run lint
npm run typecheck
npm run build
npm test
```

`npm test` skips the database tests unless `TEST_DATABASE_URL` is set. Point it at a throwaway PostgreSQL database with the migrations applied:

```bash
export TEST_DATABASE_URL=postgresql://USER:PASSWORD@localhost:5432/studentos_test
DATABASE_URL=$TEST_DATABASE_URL DIRECT_URL=$TEST_DATABASE_URL npx prisma migrate deploy
npm test
```

GitHub Actions (`.github/workflows/ci.yml`) runs all of these on pull requests, and also fails if the migrations no longer match `prisma/schema.prisma`. Browser tests in `tests/e2e` run with `npm run test:e2e` and need the `E2E_*` accounts named at the top of each file.

After saving data in a client component, reload it with `useRefresh()` from `lib/hooks/useRefresh.ts`, not `router.refresh()`; the hook explains why.

## Main areas

- `app/dashboard/` — role-aware dashboards and administration screens
- `app/api/` — authenticated data, report, upload, and analysis endpoints
- `prisma/` — schema, migrations, and seed data
- `lib/reports/` — PDF and Excel generation
- `lib/offline/` — IndexedDB caching and synchronization

See [CLOUDFLARE_DEPLOYMENT_GUIDE.md](./CLOUDFLARE_DEPLOYMENT_GUIDE.md) or [VERCEL_DEPLOYMENT_GUIDE.md](./VERCEL_DEPLOYMENT_GUIDE.md) for deployment steps and environment variables.

The repository includes the PostgreSQL schema and all migrations, but it does not include a database or credentials. Run `npx prisma migrate status` after setting `DATABASE_URL` to verify that the target database is reachable and up to date. Never commit `.env` or real connection strings.

### Production notes

- Run `npm run db:deploy` against the hosted database before the first deployment and before every release that adds migrations.
- `GET /api/health` reports whether the app can reach its database; use it for uptime checks.
- SMS is simulated until `AT_API_KEY` and `AT_USERNAME` are set. The Communications page shows which mode is active.
- Do not run the demo seed in production. For a disposable staging environment only, set `ALLOW_DEMO_SEED=true` and provide unique `DEMO_ADMIN_PASSWORD` and `DEMO_SCHOOL_ADMIN_PASSWORD` values.
- Change or remove any demo accounts created in development before inviting real schools.
