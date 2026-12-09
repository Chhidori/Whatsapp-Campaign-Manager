import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAuthClient } from '@/lib/supabase';
import {
  TemplateAccessError,
  createWabaTemplate,
  fetchUserTemplates,
  filterTemplatesForPrefix,
  getUserTemplateConfig,
} from '@/lib/templates-server';
import {
  NewTemplateInput,
  buildMetaTemplatePayload,
  resolveHeaderType,
  validateTemplateInput,
} from '@/lib/template-builder';

const NO_STORE = { 'Cache-Control': 'no-store' };

function errorResponse(error: unknown) {
  if (error instanceof TemplateAccessError) {
    return NextResponse.json({ error: error.message }, { status: error.status, headers: NO_STORE });
  }
  console.error('Templates API error:', error);
  return NextResponse.json({ error: 'Internal server error' }, { status: 500, headers: NO_STORE });
}

// Only the login session and public.user_schema are needed here, so this does
// not depend on the user_schema cookie.
function getSupabase(request: NextRequest) {
  return createSupabaseAuthClient(request);
}

// GET /api/templates -> { data: [...only this account's templates...], configured }
export async function GET(request: NextRequest) {
  try {
    const supabase = getSupabase(request);
    const { userId, config } = await getUserTemplateConfig(supabase);

    // No prefix configured: show nothing rather than the whole shared WABA.
    if (!config) {
      return NextResponse.json({ data: [], configured: false }, { headers: NO_STORE });
    }

    const all = await fetchUserTemplates(userId, config.wabaId);
    const data = filterTemplatesForPrefix(all, config.prefix);
    return NextResponse.json({ data, configured: true }, { headers: NO_STORE });
  } catch (error) {
    return errorResponse(error);
  }
}

// POST /api/templates -> creates "<prefix><name>" in the account's WABA
export async function POST(request: NextRequest) {
  try {
    const supabase = getSupabase(request);
    const { config } = await getUserTemplateConfig(supabase);
    if (!config || !config.wabaId) {
      return NextResponse.json(
        { error: 'Template creation is not set up for this account. Please contact your administrator.' },
        { status: 403, headers: NO_STORE },
      );
    }

    // Accepts JSON, or multipart form data with a JSON `payload` field and an optional
    // `header_image` file (used for IMAGE headers).
    let raw: Record<string, unknown>;
    let imageFile: File | null = null;
    try {
      const contentType = request.headers.get('content-type') || '';
      if (contentType.includes('multipart/form-data')) {
        const form = await request.formData();
        raw = JSON.parse(String(form.get('payload') ?? '{}'));
        const file = form.get('header_image');
        imageFile = file instanceof File ? file : null;
      } else {
        raw = await request.json();
      }
      if (!raw || typeof raw !== 'object') throw new Error('Invalid body');
    } catch {
      return NextResponse.json({ error: 'Invalid request body' }, { status: 400, headers: NO_STORE });
    }

    const str = (v: unknown) => (typeof v === 'string' ? v : '');
    const examples: Record<string, string> = {};
    if (raw.examples && typeof raw.examples === 'object') {
      for (const [key, value] of Object.entries(raw.examples as Record<string, unknown>)) {
        examples[key] = str(value);
      }
    }
    const input: NewTemplateInput = {
      name: str(raw.name),
      category: str(raw.category),
      headerType: str(raw.headerType) || undefined,
      header: str(raw.header),
      headerImage: imageFile ? { type: imageFile.type, size: imageFile.size } : null,
      body: str(raw.body),
      footer: str(raw.footer),
      buttons: Array.isArray(raw.buttons) ? raw.buttons.map(str) : [],
      examples,
    };

    const errors = validateTemplateInput(input);
    if (Object.keys(errors).length > 0) {
      return NextResponse.json({ error: 'Please fix the highlighted fields', errors }, { status: 400, headers: NO_STORE });
    }

    const template = buildMetaTemplatePayload(input, config.prefix);
    const headerImage = resolveHeaderType(input) === 'IMAGE' && imageFile
      ? {
          base64: Buffer.from(await imageFile.arrayBuffer()).toString('base64'),
          type: imageFile.type,
          size: imageFile.size,
          name: `${template.name}.${imageFile.type === 'image/png' ? 'png' : 'jpg'}`,
        }
      : null;
    const result = await createWabaTemplate(config.wabaId, template, headerImage);
    if (!result.ok) {
      console.error('Template creation failed:', result.status, result.data);
      return NextResponse.json(
        { error: result.message, details: result.data?.error ?? null },
        { status: result.data?.error ? 400 : 502, headers: NO_STORE },
      );
    }

    return NextResponse.json(
      {
        success: true,
        template: {
          id: result.data?.id,
          name: template.name,
          display_name: template.name.slice(config.prefix.length),
          status: (result.data?.status as string) || 'PENDING',
          category: (result.data?.category as string) || template.category,
        },
      },
      { status: 201, headers: NO_STORE },
    );
  } catch (error) {
    return errorResponse(error);
  }
}
