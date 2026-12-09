// Server-only helpers for WhatsApp templates.
//
// All templates for every number live in one shared WABA, so the app shows a
// login only the templates whose name starts with its `template_prefix`
// (public.user_schema.custom_settings). Filtering happens here, on the server,
// so the browser never receives other clients' templates.

/* eslint-disable @typescript-eslint/no-explicit-any */
type SupabaseLike = {
  auth: { getUser: () => Promise<{ data: { user: { id: string } | null }; error: unknown }> };
  schema: (schema: string) => { from: (table: string) => any };
};
/* eslint-enable @typescript-eslint/no-explicit-any */

export interface TemplateConfig {
  prefix: string;
  wabaId: string | null;
}

export interface RawTemplate {
  id: string;
  name: string;
  language?: string;
  status?: string;
  category?: string;
  components?: unknown[];
  parameter_format?: string;
  [key: string]: unknown;
}

export class TemplateAccessError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

const PREFIX_PATTERN = /^[a-z0-9_]+$/;
const WABA_ID_PATTERN = /^\d+$/;

const TEMPLATES_WEBHOOK_URL =
  process.env.TEMPLATES_WEBHOOK_URL || 'https://n8n.funbook.org.in/webhook/templates';
const CREATE_TEMPLATE_WEBHOOK_URL =
  process.env.CREATE_TEMPLATE_WEBHOOK_URL || 'https://n8n.funbook.org.in/webhook/create-template';

/** Headers for every call to an n8n webhook (adds X-App-Secret when configured). */
export function n8nHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  // Sent once n8n Header Auth is switched on for the webhooks.
  if (process.env.N8N_WEBHOOK_SECRET) headers['X-App-Secret'] = process.env.N8N_WEBHOOK_SECRET;
  return headers;
}

/**
 * Template settings for the logged-in user. `config` is null when the account
 * has no valid template_prefix, and callers must then show/allow nothing.
 */
export async function getUserTemplateConfig(
  supabase: SupabaseLike,
): Promise<{ userId: string; config: TemplateConfig | null }> {
  const { data, error } = await supabase.auth.getUser();
  const user = data?.user;
  if (error || !user) {
    const reason = error instanceof Error ? error.message : 'no session cookie';
    console.warn('Template access: not authenticated:', reason);
    throw new TemplateAccessError(`User not authenticated (${reason}). Please log out and log in again.`, 401);
  }

  const { data: row, error: rowError } = await supabase
    .schema('public')
    .from('user_schema')
    .select('custom_settings')
    .eq('auth_user_id', user.id)
    .maybeSingle();
  if (rowError) throw new TemplateAccessError('Could not load account settings', 500);

  const settings = (row?.custom_settings ?? {}) as Record<string, unknown>;
  const prefix = typeof settings.template_prefix === 'string' ? settings.template_prefix : '';
  const wabaId =
    typeof settings.waba_id === 'string' && WABA_ID_PATTERN.test(settings.waba_id)
      ? settings.waba_id
      : null;

  return {
    userId: user.id,
    config: PREFIX_PATTERN.test(prefix) ? { prefix, wabaId } : null,
  };
}

/**
 * Templates for this user via the n8n "Get Templates List" workflow. n8n looks
 * up the user's template_prefix and returns only matching templates; callers
 * still filter again with filterTemplatesForPrefix.
 */
export async function fetchUserTemplates(userId: string, wabaId: string | null): Promise<RawTemplate[]> {
  const url = new URL(TEMPLATES_WEBHOOK_URL);
  url.searchParams.set('auth_user_id', userId);
  if (wabaId) url.searchParams.set('waba_id', wabaId);

  const response = await fetch(url, { method: 'GET', headers: n8nHeaders(), cache: 'no-store' });
  const text = await response.text();
  let json: { data?: unknown; error?: string } | null = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {
    json = null;
  }
  if (!response.ok || json?.error) {
    const reason =
      json?.error ||
      (response.status === 403 ? 'Template service rejected the request (check N8N_WEBHOOK_SECRET)' : '') ||
      (response.status === 404 ? 'Template service is not active in n8n' : '') ||
      `Template service returned ${response.status}`;
    throw new TemplateAccessError(reason, 502);
  }
  if (!json) throw new TemplateAccessError('Template service returned an empty response', 502);
  return Array.isArray(json.data) ? (json.data as RawTemplate[]) : [];
}

/** Keep only this client's templates and add a display_name without the prefix. */
export function filterTemplatesForPrefix(templates: RawTemplate[], prefix: string) {
  return templates
    .filter((t) => typeof t?.name === 'string' && t.name.startsWith(prefix))
    .map((t) => ({ ...t, display_name: t.name.slice(prefix.length) }));
}

export interface HeaderImageUpload {
  /** File bytes, base64 encoded. */
  base64: string;
  type: string;
  size: number;
  name: string;
}

/**
 * Create a template through the n8n "Create WhatsApp Template" workflow (Meta's response is passed through).
 * For IMAGE headers, n8n uploads `header_image` to Meta first and adds the returned handle to the template.
 */
export async function createWabaTemplate(wabaId: string, template: object, headerImage?: HeaderImageUpload | null) {
  const response = await fetch(CREATE_TEMPLATE_WEBHOOK_URL, {
    method: 'POST',
    headers: n8nHeaders(),
    body: JSON.stringify({ waba_id: wabaId, template, ...(headerImage && { header_image: headerImage }) }),
    cache: 'no-store',
  });

  const text = await response.text();
  let data: Record<string, unknown> | null = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }

  const metaError = (data?.error ?? null) as
    | { message?: string; error_user_title?: string; error_user_msg?: string }
    | null;
  const ok = response.ok && !metaError && typeof data?.id === 'string';
  const message = metaError
    ? metaError.error_user_msg || metaError.message || 'WhatsApp rejected the template'
    : !response.ok
      ? `Template service returned ${response.status}`
      : !ok
        ? 'Unexpected response from template service'
        : null;

  return { ok, status: response.status, data, message };
}
