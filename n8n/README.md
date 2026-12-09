# n8n workflows for per-client templates

All WhatsApp numbers share one WABA, so every template in it is visible to every number.
The app keeps clients apart with a **template name prefix**:

- Each login has `template_prefix` (and `waba_id`) in `public.user_schema.custom_settings`.
- `GET /api/templates` returns only templates whose name starts with that prefix.
- `POST /api/templates` creates templates as `<prefix><name>`.
- `POST /api/campaigns` rejects any template that doesn't start with the prefix.
- The browser never calls n8n for templates; only the Next.js server does.

## Files

| File | What it is |
|---|---|
| `get-templates-list.json` | Replaces "Get Templates List". Takes `?auth_user_id=` (sent by the app) or `?username=`, reads that user's `template_prefix` / `waba_id` from `public.user_schema.custom_settings`, fetches all template pages from Graph v23.0 and returns only `<prefix>*` templates with a `display_name`. No user or no prefix → `{ "data": [] }`. Header Auth. |
| `create-template.json` | New "Create WhatsApp Template" workflow: `POST /webhook/create-template` with `{ waba_id, template, header_image? }`. For image headers it uploads the image to Meta (Resumable Upload API, needs the Meta App ID in the *Config* node) and adds the handle to the template. Returns Meta's response. |
| `send-bulk-whatsapp-message.json` | Replaces "Send Bulk Whatsapp Message". Looks up the sender and the template **once** per campaign; for image-header templates it downloads the template's own image from Meta, uploads it as media and sends it as the header of every message. Uses the template's real language, skips empty body params, writes history to the new Supabase project. |

### Image header templates (no storage on our side)
- **Create:** app → n8n → Meta Resumable Upload → `header_handle` → template. The image lives in Meta only.
- **Send:** n8n reads the template's example image URL from Meta, re-uploads it to `/{phone_number_id}/media` (media id, valid 30 days) and uses that id in every message of the campaign.
- To use a different image, create a new template.

## Setup order (so nothing breaks in between)

1. **Account config** (Supabase SQL editor):
   ```sql
   update public.user_schema
   set custom_settings = custom_settings || '{"template_prefix":"oos_","waba_id":"705799418774812"}'
   where username = 'naveen';
   ```
   Until this is set, the account sees no templates and can't create campaigns.
2. **n8n credentials:**
   - New → *Header Auth*, name `WA Campaign App Secret`, Name `X-App-Secret`, Value = a long random string.
   - New → *Supabase API*, name `Supabase - WA Campaign`, Host `https://hknlowucgpdbvenysyzu.supabase.co`,
     Service Role Secret = the project's secret key. (Don't edit the old "Supabase account" credential;
     production quotation/order flows use it.)
3. **App env** (local `.env.local` and the live site), then redeploy:
   ```
   N8N_WEBHOOK_SECRET=<same random string>
   # optional overrides, defaults shown
   TEMPLATES_WEBHOOK_URL=https://n8n.funbook.org.in/webhook/templates
   CREATE_TEMPLATE_WEBHOOK_URL=https://n8n.funbook.org.in/webhook/create-template
   ```
   `NEXT_PUBLIC_WEBHOOK_URL` is no longer used by the app and can be removed.
4. **Import** `create-template.json` (new workflow). Pick the `WA Campaign App Secret`
   and `WhatsApp account` credentials. In the **Config** node set `meta_app_id` to your Meta
   App ID (developers.facebook.com → your app → App settings → Basic; needed for image headers).
   Activate it.
4b. **Replace "Send Bulk Whatsapp Message"** with `send-bulk-whatsapp-message.json` (deactivate the
   old one first; same `/webhook/message` path). Credentials: Webhook → `WA Campaign App Secret`,
   Get Sender / Create Record → `Supabase - WA Campaign`, Meta nodes → `WhatsApp account`. Activate.
5. **Update "Get Templates List":** deactivate the old workflow, import `get-templates-list.json`,
   pick the credentials on *Webhook* (`WA Campaign App Secret`), *Get User Settings*
   (`Supabase - WA Campaign`) and *Get Templates from Meta* (`WhatsApp account`), then activate.
   Only one workflow can own the `/webhook/templates` path, so the old one must be off or deleted.
6. The "WhatsApp account" token needs the `whatsapp_business_management` permission to
   create templates.

## Check

- `https://n8n.funbook.org.in/webhook/templates` opened in a browser (no header) → **403/401**.
- With the header: `...?username=naveen` → only `oos_*` templates; `...?username=unknown` → `{ "data": [] }`.
- App Templates page shows only `oos_*` templates, without the `oos_` part.
- New Template page → submit → the template shows in WhatsApp Manager as `oos_<name>`, PENDING.
