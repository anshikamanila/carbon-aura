# Demo accounts (SAMPLE, fictional)

Seeded on startup for the demo. The institutions are fictional and use reserved `.test` domains; all their data is SAMPLE.
Override every value with environment variables, and set `SEED_DEMO_USERS=0` on any real deployment.

Password for all demo accounts: `demo-pass-2026` (env `DEMO_PASSWORD`).

| Sign in to | Email | Institution | Role |
|---|---|---|---|
| Personal | student@personal-demo.test | – | the sample student (SAMPLE months, routes, targets) |
| Campus | member@campus-demo.test | Sample Engineering College (fictional) | member (view, simulate) |
| Campus | admin@campus-demo.test | Sample Engineering College (fictional) | admin (edit rooms, wattages, transport; reset) |
| Organization | staff@org-demo.test | Sample Organisation (fictional) | member |
| Organization | admin@org-demo.test | Sample Organisation (fictional) | admin |

Access codes (to create a NEW campus / organisation account; the email must end in the institution's domain):

| Institution | Domain | Member code | Admin code |
|---|---|---|---|
| Sample Engineering College (fictional) | campus-demo.test | `CAMPUS-2026` (env `DEMO_CAMPUS_CODE`) | `CAMPUS-ADMIN-2026` (env `DEMO_CAMPUS_ADMIN_CODE`) |
| Sample Organisation (fictional) | org-demo.test | `ORG-2026` (env `DEMO_ORG_CODE`) | `ORG-ADMIN-2026` (env `DEMO_ORG_ADMIN_CODE`) |

Changing an env value after the first start does not re-hash codes already in the database; delete `backend/carbon_aura.db` (sample data only) or update the row.

Try the rules: a `@gmail.com` email with the right code is refused; a `@campus-demo.test` email with a wrong code is refused; a member cannot save rooms or transport; the student cannot open Campus or Organization data until they join with a code.
