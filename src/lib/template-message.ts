// Helpers for sending one approved template to one contact (used by the chat
// view when the 24-hour customer service window is closed). Safe to import on
// both the client and the server.

export interface SendableTemplateComponent {
  type: string;
  format?: string;
  text?: string;
  example?: {
    header_handle?: string[];
    header_text?: string[];
    header_text_named_params?: { param_name: string; example: string }[];
    body_text?: string[][];
    body_text_named_params?: { param_name: string; example: string }[];
  };
}

export interface SendableTemplate {
  name: string;
  display_name?: string;
  language?: string;
  status?: string;
  category?: string;
  components?: SendableTemplateComponent[];
}

/** WhatsApp allows free-form messages only within 24 hours of the customer's last message. */
export const SERVICE_WINDOW_MS = 24 * 60 * 60 * 1000;

const VARIABLE = /\{\{\s*([A-Za-z0-9_]+)\s*\}\}/g;

function variablesIn(text?: string): string[] {
  if (!text) return [];
  const names: string[] = [];
  for (const match of text.matchAll(VARIABLE)) {
    if (!names.includes(match[1])) names.push(match[1]);
  }
  return names;
}

function component(template: SendableTemplate, type: string) {
  return (template.components || []).find((c) => c.type === type);
}

/** Variable names used in the template's text header and body. */
export function getTemplateVariables(template: SendableTemplate): { header: string[]; body: string[] } {
  const header = component(template, 'HEADER');
  return {
    header: header?.format === 'TEXT' ? variablesIn(header.text) : [],
    body: variablesIn(component(template, 'BODY')?.text),
  };
}

/** The template's own sample values, used to prefill the form. */
export function getTemplateExampleValues(template: SendableTemplate): Record<string, string> {
  const values: Record<string, string> = {};
  const header = component(template, 'HEADER');
  const body = component(template, 'BODY');
  const { header: headerVars, body: bodyVars } = getTemplateVariables(template);

  header?.example?.header_text_named_params?.forEach((p) => (values[p.param_name] = p.example));
  header?.example?.header_text?.forEach((v, i) => headerVars[i] && (values[headerVars[i]] ??= v));
  body?.example?.body_text_named_params?.forEach((p) => (values[p.param_name] = p.example));
  body?.example?.body_text?.[0]?.forEach((v, i) => bodyVars[i] && (values[bodyVars[i]] ??= v));
  return values;
}

/** Public URL of the template's header image, if it has one. */
export function getTemplateHeaderImage(template: SendableTemplate): string | null {
  const header = component(template, 'HEADER');
  if (header?.format !== 'IMAGE') return null;
  const url = header.example?.header_handle?.[0];
  return typeof url === 'string' && url.startsWith('https://') ? url : null;
}

/** Header media types we cannot send from the chat (no sample file to reuse). */
export function hasUnsupportedHeader(template: SendableTemplate): boolean {
  const header = component(template, 'HEADER');
  return !!header && !!header.format && !['TEXT', 'IMAGE'].includes(header.format);
}

function fill(text: string | undefined, values: Record<string, string>): string {
  return (text || '').replace(VARIABLE, (whole, name: string) => values[name] ?? whole);
}

/** The text the customer will see, for the chat history and the preview. */
export function renderTemplateText(template: SendableTemplate, values: Record<string, string>): string {
  const header = component(template, 'HEADER');
  const parts = [
    header?.format === 'TEXT' ? fill(header.text, values) : '',
    fill(component(template, 'BODY')?.text, values),
    component(template, 'FOOTER')?.text || '',
  ];
  return parts.filter((p) => p.trim()).join('\n\n');
}

function parameters(names: string[], values: Record<string, string>) {
  // Positional templates use {{1}}, {{2}} ...; named ones use {{first_name}}.
  return names.map((name) =>
    /^\d+$/.test(name)
      ? { type: 'text', text: values[name] }
      : { type: 'text', parameter_name: name, text: values[name] },
  );
}

/** Names of variables that still need a value. */
export function missingTemplateValues(template: SendableTemplate, values: Record<string, string>): string[] {
  const { header, body } = getTemplateVariables(template);
  return [...header, ...body].filter((name) => !String(values[name] ?? '').trim());
}

/** The `template` object for the WhatsApp Cloud API /messages call. */
export function buildTemplateMessage(template: SendableTemplate, values: Record<string, string>) {
  const { header, body } = getTemplateVariables(template);
  const components: object[] = [];
  const image = getTemplateHeaderImage(template);
  if (image) {
    components.push({ type: 'header', parameters: [{ type: 'image', image: { link: image } }] });
  } else if (header.length) {
    components.push({ type: 'header', parameters: parameters(header, values) });
  }
  if (body.length) components.push({ type: 'body', parameters: parameters(body, values) });

  return {
    type: 'template',
    template: {
      name: template.name,
      language: { code: template.language || 'en' },
      ...(components.length && { components }),
    },
  };
}
