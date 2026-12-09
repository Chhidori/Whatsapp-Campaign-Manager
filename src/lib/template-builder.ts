// Shared (client + server) rules for creating WhatsApp templates from the app.
// The server is the source of truth: it re-runs validateTemplateInput and
// builds the Meta payload itself, so the browser can't skip these checks.

export const TEMPLATE_CATEGORIES = ['MARKETING', 'UTILITY'] as const;
export type TemplateCategory = (typeof TEMPLATE_CATEGORIES)[number];

// The n8n send workflows always send language "en", so templates must be "en".
export const TEMPLATE_LANGUAGE = 'en';

export const TEMPLATE_LIMITS = {
  name: 100,
  header: 60,
  body: 1024,
  footer: 60,
  buttonText: 25,
  buttons: 3,
  example: 200,
} as const;

export const HEADER_TYPES = ['NONE', 'TEXT', 'IMAGE'] as const;
export type HeaderType = (typeof HEADER_TYPES)[number];

// WhatsApp image header limits.
export const HEADER_IMAGE_TYPES = ['image/jpeg', 'image/png'] as const;
export const HEADER_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export interface NewTemplateInput {
  name: string;
  category: TemplateCategory | string;
  /** Defaults to TEXT when `header` has text, otherwise NONE. */
  headerType?: HeaderType | string;
  header?: string;
  /** For IMAGE headers: the selected file's type and size (the bytes are uploaded separately). */
  headerImage?: { type: string; size: number } | null;
  body: string;
  footer?: string;
  buttons?: string[];
  examples?: Record<string, string>;
}

export function resolveHeaderType(input: Pick<NewTemplateInput, 'headerType' | 'header'>): HeaderType {
  if (HEADER_TYPES.includes(input.headerType as HeaderType)) return input.headerType as HeaderType;
  return (input.header ?? '').trim() ? 'TEXT' : 'NONE';
}

/** Error message for an image file, or null when it is fine. */
export function validateHeaderImage(file: { type: string; size: number } | null | undefined): string | null {
  if (!file) return 'Choose a header image (JPG or PNG, up to 5 MB).';
  if (!HEADER_IMAGE_TYPES.includes(file.type as (typeof HEADER_IMAGE_TYPES)[number])) {
    return 'Header image must be a JPG or PNG file.';
  }
  if (file.size <= 0) return 'The selected image is empty.';
  if (file.size > HEADER_IMAGE_MAX_BYTES) return 'Header image must be 5 MB or smaller.';
  return null;
}

export type TemplateErrors = Record<string, string>;

const VARIABLE_PATTERN = /\{\{\s*([^{}]*?)\s*\}\}/g;
const VARIABLE_NAME = /^[a-z_][a-z0-9_]*$/;

/** "Welcome Offer!" -> "welcome_offer" (Meta allows only [a-z0-9_]). */
export function slugifyTemplateName(value: string): string {
  return value
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

/** Unique variable names in the order they first appear: "Hi {{name}}" -> ["name"]. */
export function extractVariables(text: string): string[] {
  const names: string[] = [];
  for (const match of text.matchAll(VARIABLE_PATTERN)) {
    const name = match[1];
    if (!names.includes(name)) names.push(name);
  }
  return names;
}

function hasVariable(text: string): boolean {
  return /\{\{[^{}]*\}\}/.test(text);
}

export function validateTemplateInput(input: NewTemplateInput): TemplateErrors {
  const errors: TemplateErrors = {};

  const slug = slugifyTemplateName(input.name ?? '');
  if (!slug) {
    errors.name = 'Template name is required (letters, numbers or spaces).';
  } else if (slug.length > TEMPLATE_LIMITS.name) {
    errors.name = `Template name must be at most ${TEMPLATE_LIMITS.name} characters.`;
  }

  if (!TEMPLATE_CATEGORIES.includes(input.category as TemplateCategory)) {
    errors.category = 'Choose Marketing or Utility.';
  }

  const headerType = resolveHeaderType(input);
  const header = (input.header ?? '').trim();
  if (!HEADER_TYPES.includes(input.headerType as HeaderType) && input.headerType) {
    errors.header = 'Choose None, Text or Image for the header.';
  } else if (headerType === 'TEXT') {
    if (!header) {
      errors.header = 'Enter the header text, or choose None.';
    } else if (header.length > TEMPLATE_LIMITS.header) {
      errors.header = `Header must be at most ${TEMPLATE_LIMITS.header} characters.`;
    } else if (hasVariable(header)) {
      errors.header = 'Variables are only supported in the message body.';
    }
  } else if (headerType === 'IMAGE') {
    const imageError = validateHeaderImage(input.headerImage);
    if (imageError) errors.headerImage = imageError;
  }

  const body = (input.body ?? '').trim();
  if (!body) {
    errors.body = 'Message body is required.';
  } else if (body.length > TEMPLATE_LIMITS.body) {
    errors.body = `Message body must be at most ${TEMPLATE_LIMITS.body} characters.`;
  } else {
    const variables = extractVariables(body);
    const badName = variables.find((name) => !VARIABLE_NAME.test(name));
    if (badName !== undefined) {
      errors.body = `Variable "{{${badName}}}" is invalid. Use lowercase letters, numbers and underscores, starting with a letter (e.g. {{customer_name}}).`;
    } else if (body.startsWith('{{') || body.endsWith('}}')) {
      errors.body = 'WhatsApp does not allow the message to start or end with a variable. Add some text before/after it.';
    } else {
      for (const name of variables) {
        const example = (input.examples?.[name] ?? '').trim();
        if (!example) {
          errors[`examples.${name}`] = 'Sample value is required for review.';
        } else if (example.length > TEMPLATE_LIMITS.example) {
          errors[`examples.${name}`] = `Sample value must be at most ${TEMPLATE_LIMITS.example} characters.`;
        }
      }
    }
  }

  const footer = (input.footer ?? '').trim();
  if (footer.length > TEMPLATE_LIMITS.footer) {
    errors.footer = `Footer must be at most ${TEMPLATE_LIMITS.footer} characters.`;
  } else if (hasVariable(footer)) {
    errors.footer = 'Variables are only supported in the message body.';
  }

  const buttons = (input.buttons ?? []).map((b) => (b ?? '').trim());
  if (buttons.length > TEMPLATE_LIMITS.buttons) {
    errors.buttons = `At most ${TEMPLATE_LIMITS.buttons} quick-reply buttons.`;
  } else if (buttons.some((b) => !b)) {
    errors.buttons = 'Button text cannot be empty. Remove unused buttons.';
  } else if (buttons.some((b) => b.length > TEMPLATE_LIMITS.buttonText)) {
    errors.buttons = `Button text must be at most ${TEMPLATE_LIMITS.buttonText} characters.`;
  } else if (new Set(buttons.map((b) => b.toLowerCase())).size !== buttons.length) {
    errors.buttons = 'Button texts must be different.';
  }

  return errors;
}

/**
 * Meta "create message template" body. Call only after validateTemplateInput passes.
 * For IMAGE headers the HEADER component has no example yet: the n8n
 * "Create WhatsApp Template" workflow uploads the image to Meta and adds
 * example.header_handle before creating the template.
 */
export function buildMetaTemplatePayload(input: NewTemplateInput, prefix: string) {
  const headerType = resolveHeaderType(input);
  const header = (input.header ?? '').trim();
  const body = input.body.trim();
  const footer = (input.footer ?? '').trim();
  const buttons = (input.buttons ?? []).map((b) => b.trim()).filter(Boolean);
  const variables = extractVariables(body);

  const components: Record<string, unknown>[] = [];
  if (headerType === 'TEXT' && header) components.push({ type: 'HEADER', format: 'TEXT', text: header });
  if (headerType === 'IMAGE') components.push({ type: 'HEADER', format: 'IMAGE' });
  components.push({
    type: 'BODY',
    text: body,
    ...(variables.length > 0 && {
      example: {
        body_text_named_params: variables.map((name) => ({
          param_name: name,
          example: (input.examples?.[name] ?? '').trim(),
        })),
      },
    }),
  });
  if (footer) components.push({ type: 'FOOTER', text: footer });
  if (buttons.length > 0) {
    components.push({
      type: 'BUTTONS',
      buttons: buttons.map((text) => ({ type: 'QUICK_REPLY', text })),
    });
  }

  // If the user already typed the prefix (e.g. "oos_offer"), don't add it twice.
  const slug = slugifyTemplateName(input.name);
  const baseName = prefix && slug.startsWith(prefix) ? slug.slice(prefix.length) || slug : slug;

  return {
    name: `${prefix}${baseName}`,
    language: TEMPLATE_LANGUAGE,
    category: input.category as TemplateCategory,
    parameter_format: 'NAMED',
    components,
  };
}
