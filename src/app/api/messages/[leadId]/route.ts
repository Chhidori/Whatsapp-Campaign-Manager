import { NextResponse } from 'next/server';
import { MessageService } from '@/lib/message-service';
import { createSupabaseAuthClient, createSupabaseForApiRoute } from '@/lib/supabase';
import { fetchUserTemplates, getUserTemplateConfig } from '@/lib/templates-server';

// "[Image] " (campaign sends) or "[Image:<template>] " (template sent from the chat).
const IMAGE_MARKER = /^\[Image(?::([a-z0-9_]+))?\]\s*/;

// The chat view polls this route, so cache each user's template-name -> header
// image URL map for a while instead of asking Meta on every poll.
const HEADER_IMAGE_TTL_MS = 10 * 60 * 1000;
const headerImageCache = new Map<string, { at: number; images: Map<string, string> }>();

async function getHeaderImages(request: Request): Promise<Map<string, string>> {
  const auth = createSupabaseAuthClient(request);
  const { userId, config } = await getUserTemplateConfig(auth);
  if (!config) return new Map();

  const cached = headerImageCache.get(userId);
  if (cached && Date.now() - cached.at < HEADER_IMAGE_TTL_MS) return cached.images;

  const templates = await fetchUserTemplates(userId, config.wabaId);
  const images = new Map<string, string>();
  for (const t of templates) {
    const header = (t.components as Array<{ type?: string; format?: string; example?: { header_handle?: string[] } }> | undefined)
      ?.find((c) => c.type === 'HEADER' && c.format === 'IMAGE');
    const url = header?.example?.header_handle?.[0];
    if (typeof url === 'string' && url.startsWith('https://')) images.set(t.name, url);
  }
  headerImageCache.set(userId, { at: Date.now(), images });
  return images;
}

export async function GET(
  request: Request,
  { params }: { params: Promise<{ leadId: string }> }
) {
  try {
    const { leadId } = await params;

    if (!leadId) {
      return NextResponse.json({ error: 'Lead ID is required' }, { status: 400 });
    }

    // Create Supabase client for this API route
    const supabase = createSupabaseForApiRoute(request);

    // Fetch real data from the database
    const messages = await MessageService.getMessages(supabase, leadId);

    // Image-header campaign messages are stored as "[Image] <text>". Attach the
    // template's header image so the chat can show it. The image itself lives
    // only in Meta; a failure here just leaves the text as it is.
    const imageMessages = messages.filter((m) => {
      const marker = IMAGE_MARKER.exec(m.message_text || '');
      return marker && (marker[1] || m.campaign_id != null);
    });
    if (imageMessages.length > 0) {
      try {
        const campaignIds = [...new Set(imageMessages.filter((m) => m.campaign_id != null).map((m) => m.campaign_id))];
        const { data: campaigns } = campaignIds.length
          ? await supabase.from('wa_campaigns').select('id, template_name').in('id', campaignIds)
          : { data: [] };
        const templateByCampaign = new Map<string, string>(
          (campaigns || []).map((c: { id: number | string; template_name: string }) => [String(c.id), c.template_name])
        );
        const images = await getHeaderImages(request);
        for (const m of imageMessages) {
          const templateName = IMAGE_MARKER.exec(m.message_text)?.[1] || templateByCampaign.get(String(m.campaign_id));
          const url = templateName ? images.get(templateName) : undefined;
          m.message_text = m.message_text.replace(IMAGE_MARKER, url ? '' : '[Image] ');
          if (url) m.header_image_url = url;
        }
      } catch (imageError) {
        console.warn('Could not attach template header images:', imageError);
      }
    }

    return NextResponse.json(messages);
  } catch (error) {
    console.error('Error in messages API:', error);
    return NextResponse.json({ error: 'Internal server error' }, { status: 500 });
  }
}
