# Email bill import with n8n

n8n watches a Gmail inbox and sends each bill to Carbon Aura. Every imported bill waits in a review queue until the user confirms it. The same email, file or billing period is refused twice.

## Choose a workflow

| File in `docs/n8n/` | Reads the PDF with | Use it when |
|---|---|---|
| `carbon-aura-bill-email-local.json` (recommended) | Carbon Aura's own reader | You want bills kept away from AI services. Handles electricity, LPG and piped gas. |
| `carbon-aura-electricity-bill-email.json` | Gemini | Bills are scanned and Tesseract isn't installed |
| `carbon-aura-gas-bill-email.json` | Gemini | As above, for gas bills |

The files contain no keys or credentials.

## Set up

1. Start Carbon Aura (see the main README).
2. In Carbon Aura, open **Settings → Email bill import → Create token** and copy the token.
3. In n8n, choose **Workflows → Import from file** and pick a workflow.
4. Open each node and attach its credential:
   - **Gmail Trigger:** your Gmail account.
   - **Send to Carbon Aura:** Header Auth, name `Authorization`, value `Bearer <token>`.
   - **Gemini: read the bill** (Gemini workflows only): Header Auth, name `x-goog-api-key`, value your Gemini key.
5. Set the URL in **Send to Carbon Aura**:
   - n8n in Docker on the same computer: `http://host.docker.internal:8000`
   - n8n installed directly: `http://127.0.0.1:8000`
   - n8n Cloud: the address of your deployed app
6. Run the workflow with a bill in the inbox. The last node should return `"status": "pending_review"`.

Campus and organisation admins can add `scope` and `facility_id` to the request body to import bills for a facility.

Keep API keys in n8n credentials, never in node headers. Exported workflows include header values in plain text.

`prepare-for-carbon-aura.js` is the code used by the Gemini workflows to turn the model's reply into the fields Carbon Aura expects. Values the model couldn't read stay empty, and the user is asked for them.
