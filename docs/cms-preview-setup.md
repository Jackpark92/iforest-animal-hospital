# CMS Preview setup

This checklist is for a separate Supabase Preview project only. Do not run any
of these commands against the production project.

## 1. Preview Supabase

1. Create a separate Supabase project, or use a database that has no production
   schema, auth users, or Storage data.
2. In the SQL editor, apply `db/cms-schema.sql`, then `db/cms-rls.sql`.
3. Create a Preview-only Supabase Auth email/password user.
4. As the database owner, add that user's UUID to `content_admins`:

   ```sql
   insert into public.content_admins (user_id, email, role)
   values ('PREVIEW_AUTH_USER_UUID', 'preview-admin@example.invalid', 'admin');
   ```

5. Run `db/cms-preview-rls-check.sql`. It runs in a transaction and rolls its
   temporary rows back. Expected result: anonymous published count is `1`, and
   anonymous draft count is `0`; every CMS table reports `rowsecurity = true`.

## 2. Vercel Preview variables

Set these values only in the **Preview** environment of the existing Vercel
project. Do not set Preview values in Production.

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL` | Preview project URL |
| `SUPABASE_PUBLISHABLE_KEY` | Preview project publishable key used by the static build to read published rows only |
| `CMS_ADMIN_MODE` | Literal value `preview`; forces the Preview-only administrator and blocks any live-config fallback |

Do not add `CMS_PREVIEW_MOCK` in Vercel. That variable is reserved for local
mock-data checks and deliberately prevents a real Preview Supabase connection.
| `VERCEL_ENV` | Supplied automatically by Vercel; expected value is `preview` |

Future Edge Function secrets are configured in Supabase Edge Function secrets,
not Vercel client code: `VERCEL_PREVIEW_DEPLOY_HOOK_URL`,
`VERCEL_API_TOKEN`, and `VERCEL_WEBHOOK_SECRET`.

## 3. Local integration test

Use a local, untracked `.env.local` file or your CI secret store. Never commit
the values.

```text
SUPABASE_URL=https://preview-project.supabase.co
SUPABASE_PUBLISHABLE_KEY=sb_publishable_...
CMS_PREVIEW_ADMIN_EMAIL=preview-admin@example.invalid
CMS_PREVIEW_ADMIN_PASSWORD=...
```

Run `pnpm run test:cms-preview`. The test verifies that an anonymous request
cannot read draft rows and that the configured Preview administrator can read
the CMS table. It does not create, publish, or delete content.

## 4. Vercel deployment status

Vercel account webhooks are available to Pro and Enterprise plans. If the
project plan does not include them, the Preview publication worker must poll the
Vercel Deployments API using a scoped server-only token after a Deploy Hook
call. In both implementations, a post is not considered deployed until the
deployment state is `READY`.
