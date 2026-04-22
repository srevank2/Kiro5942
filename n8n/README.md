# n8n Workflows — AI Recruitment Platform

This directory contains n8n workflow templates for the AI Recruitment Platform ingestion layer.

---

## Workflows

| File | Description |
|------|-------------|
| `workflows/resume-ingestion.workflow.json` | IMAP inbox monitor — polls for new emails, validates attachments, routes to processing or rejection |
| `workflows/inbox-health-monitor.workflow.json` | Scheduled health check — pings IMAP inbox every 5 minutes; emits alert to ops channel on failure |

---

## Importing the Workflow into n8n

1. Open your n8n instance (e.g., `http://localhost:5678`).
2. In the left sidebar, click **Workflows**.
3. Click the **Import from file** button (or use the menu → **Import**).
4. Select `workflows/resume-ingestion.workflow.json`.
5. The workflow will be imported in an **inactive** state. Configure credentials and environment variables before activating.

> **Tip:** You can also import via the n8n CLI:
> ```bash
> n8n import:workflow --input=workflows/resume-ingestion.workflow.json
> ```

---

## Required Credentials

Configure these in n8n under **Settings → Credentials** before activating the workflow.

### 1. IMAP Account (`imapAccount`)

Used by the **IMAP Email Trigger** node to poll the monitored inbox.

| Field | Description | Example |
|-------|-------------|---------|
| Host | IMAP server hostname | `imap.gmail.com` |
| Port | IMAP port (SSL) | `993` |
| User | Email address to monitor | `recruitment@yourcompany.com` |
| Password | Email account password or app password | — |
| SSL/TLS | Enable secure connection | `true` |

> **Gmail users:** Enable IMAP in Gmail settings and use an [App Password](https://support.google.com/accounts/answer/185833) if 2FA is enabled.

### 2. SMTP Account (`smtpAccount`)

Used by the **Send Rejection Email** node to send automated replies to applicants.

| Field | Description | Example |
|-------|-------------|---------|
| Host | SMTP server hostname | `smtp.gmail.com` |
| Port | SMTP port | `587` (TLS) or `465` (SSL) |
| User | Sender email address | `recruitment@yourcompany.com` |
| Password | Email account password or app password | — |
| SSL/TLS | Enable secure connection | `true` |

---

## Required Environment Variables

Set these in your n8n instance environment (`.env` file or container environment).

| Variable | Description | Example |
|----------|-------------|---------|
| `REJECTION_LOG_WEBHOOK_URL` | Webhook endpoint that receives rejection event payloads | `https://your-ops-service.com/webhooks/rejection` |
| `PROCESSING_SERVICE_URL` | Base URL of the Processing Service | `http://processing-service:3001` |
| `SUPABASE_STORAGE_URL` | Supabase project URL (used for storage uploads) | `https://xxxx.supabase.co` |
| `SUPABASE_SERVICE_KEY` | Supabase service role key (for authenticated storage writes) | `eyJ...` |
| `REPLY_FROM_EMAIL` | From address used in automated rejection replies | `no-reply@yourcompany.com` |
| `INBOX_ID` | UUID of the inbox_configs record for this workflow instance | `550e8400-e29b-41d4-a716-446655440000` |
| `INBOX_HEALTH_CHECK_URL` | URL of the IMAP health check endpoint | `http://imap-health-checker:8080/check` |
| `OPS_ALERT_WEBHOOK_URL` | Webhook URL for operations alerts (Slack, PagerDuty, etc.) | `https://hooks.slack.com/services/...` |
| `INBOX_EMAIL` | Email address of the monitored inbox (used in alert payloads) | `recruitment@yourcompany.com` |
| `IMAP_HOST` | IMAP server hostname (used in alert payloads) | `imap.yourcompany.com` |
| `IMAP_PORT` | IMAP server port (used in alert payloads) | `993` |

> **Security:** Never commit `SUPABASE_SERVICE_KEY` or email passwords to source control. Use n8n's built-in credential store or a secrets manager.

---

## Workflow Node Reference

### IMAP Email Trigger
- Polls the configured inbox every **60 seconds** for unseen (unread) messages.
- Downloads all attachments as binary data.
- Marks messages as seen after reading to prevent duplicate processing.

### Attachment Filter (Function node)
Validates each attachment against two rules:

| Rule | Accepted Values |
|------|----------------|
| MIME type | `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document` |
| File size | ≤ 10 MB (10,485,760 bytes) |

Outputs items with metadata fields:
- `fileName` — original attachment filename
- `mimeType` — detected MIME type
- `fileSize` — size in bytes
- `isValid` — `true` if attachment passes all checks
- `rejectionReason` — `NO_VALID_ATTACHMENT`, `INVALID_MIME_TYPE`, or `FILE_TOO_LARGE` (if invalid)
- `rejectionMessage` — human-readable explanation for the sender

### Route by Validity (Switch node)
Routes items to two branches:
- **Output 0 (`valid`)** → Upload to Supabase Storage → Enqueue for Processing
- **Output 1 (`invalid`)** → Send Rejection Email + Log Rejection Event (parallel)

### Upload to Supabase Storage
Uploads the raw attachment bytes to the `resumes/` bucket in Supabase Storage. Returns the storage path used to construct the public URL passed to the Processing Service.

### Enqueue for Processing
HTTP POST to the Processing Service `/process` endpoint with the following payload:

```json
{
  "fileUrl": "https://<supabase-url>/storage/v1/object/public/resumes/<timestamp>-<fileName>",
  "fileName": "resume_john_doe.pdf",
  "fileSize": 524288,
  "mimeType": "application/pdf",
  "inboxId": "550e8400-e29b-41d4-a716-446655440000",
  "senderEmail": "john@example.com",
  "receivedAt": "2024-01-15T10:30:00Z"
}
```

### Send Rejection Email
Sends an automated reply to the original sender explaining why their submission was rejected. The message body includes the human-readable `rejectionMessage` from the Attachment Filter.

### Log Rejection Event
HTTP POST to `REJECTION_LOG_WEBHOOK_URL` with a structured event payload:

```json
{
  "event": "attachment_rejected",
  "senderEmail": "applicant@example.com",
  "subject": "Application for Software Engineer",
  "fileName": "resume.exe",
  "rejectionReason": "INVALID_MIME_TYPE",
  "timestamp": "2024-01-15T10:30:00.000Z"
}
```

---

## Inbox Health Monitor

The `inbox-health-monitor.workflow.json` workflow satisfies **Requirement 1.5**: if the email inbox becomes unreachable for more than 5 minutes, the Pipeline emits an alert to the configured operations notification channel.

### Schedule Trigger
Fires every **5 minutes**. Because the check runs on this cadence, any inbox outage lasting longer than one interval will trigger an alert on the next execution.

### Check Inbox Health (Function node)
Reads `IMAP_HOST`, `IMAP_PORT`, and `INBOX_EMAIL` from the environment and constructs a health check payload:

```json
{
  "inboxEmail": "recruitment@yourcompany.com",
  "imapHost": "imap.yourcompany.com",
  "imapPort": "993",
  "checkedAt": "2024-01-15T10:30:00.000Z",
  "isHealthy": true
}
```

The `isHealthy` flag is set optimistically here; the actual reachability verdict comes from the HTTP Request node.

### Ping IMAP Inbox (HTTP Request node)
Makes a GET request to `INBOX_HEALTH_CHECK_URL`. This should point to a lightweight sidecar service (or n8n's own IMAP check endpoint) that attempts a TCP/IMAP connection and returns HTTP 200 on success or a non-200 status on failure.

`continueOnFail` is enabled so that a network-level error (connection refused, DNS failure, timeout) is treated the same as a non-200 response — both route to the alert path.

### Check Health Response (Switch node)
Routes the result of the HTTP request:

| Output | Condition | Next node |
|--------|-----------|-----------|
| 0 — `healthy` | HTTP status code = 200 | Inbox Healthy |
| 1 — `unhealthy` | HTTP status code ≠ 200 (or error) | Emit Alert |

### Inbox Healthy (Set node)
Terminal node for the healthy path. Sets `{ status: "healthy", message: "Inbox is reachable" }`. No further action is taken.

### Emit Alert (HTTP Request node)
POSTs a critical alert to `OPS_ALERT_WEBHOOK_URL`:

```json
{
  "alert": "inbox_unreachable",
  "inboxEmail": "recruitment@yourcompany.com",
  "imapHost": "imap.yourcompany.com",
  "severity": "critical",
  "message": "Email inbox has been unreachable. Immediate attention required.",
  "timestamp": "2024-01-15T10:30:00.000Z"
}
```

The webhook URL is compatible with Slack incoming webhooks, PagerDuty Events API v2, and similar alerting services.

---

## Configuring the Inbox for a Specific Job Description

Each monitored inbox is associated with exactly one Job Description in the database. To configure a new inbox:

1. **Create a Job Description** in the `job_descriptions` table (via the Admin dashboard or direct SQL).

2. **Insert an Inbox Configuration** record:

   ```sql
   INSERT INTO inbox_configs (
     email_address,
     imap_host,
     imap_port,
     credentials_secret,
     job_description_id,
     is_active
   ) VALUES (
     'engineering-applications@yourcompany.com',
     'imap.yourcompany.com',
     993,
     'imap-engineering-secret',   -- reference to your secrets manager key
     '<job_description_uuid>',
     true
   );
   ```

3. **Duplicate the workflow** in n8n for each additional inbox:
   - Import the workflow template again (or duplicate it in the n8n UI).
   - Update the IMAP credential to point to the new inbox.
   - The `inboxId` field in the processing request payload should be updated to match the `inbox_configs.id` for that inbox.

4. **Activate the workflow** once credentials and environment variables are configured.

---

## Monitoring and Alerts

- Rejection events are logged to `REJECTION_LOG_WEBHOOK_URL` for every invalid or oversized attachment.
- Processing outcomes are logged to the `pipeline_events` table by the Processing Service.
- For inbox health monitoring (Requirement 1.4 — alert if inbox unreachable > 5 minutes), a separate scheduled workflow should be configured to ping the IMAP server and emit an alert to the operations notification channel on failure.

---

## Troubleshooting

| Symptom | Likely Cause | Resolution |
|---------|-------------|------------|
| Workflow not triggering | IMAP credentials incorrect or inbox unreachable | Verify credentials in n8n; check IMAP server connectivity |
| Emails processed multiple times | `markSeen` option disabled | Ensure the IMAP trigger has `markSeen: true` |
| Rejection emails not sending | SMTP credentials missing or incorrect | Configure `smtpAccount` credential in n8n |
| Storage upload failing | `SUPABASE_SERVICE_KEY` missing or expired | Rotate and update the service key in n8n environment |
| Processing service not receiving requests | `PROCESSING_SERVICE_URL` incorrect or service down | Verify the URL and that the Processing Service is running |
