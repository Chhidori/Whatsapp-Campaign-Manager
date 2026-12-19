import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseForApiRoute } from '@/lib/supabase';
import { HistoryRow, buildRecipients, summarize } from '@/lib/campaign-history';

// GET /api/campaigns/:id/history
// One row per recipient: the campaign message they were sent, its WhatsApp
// delivery status (updated by the n8n status branch) and whether they replied.

const PAGE = 1000; // PostgREST returns at most 1000 rows per request
const MAX_ROWS = 20000;

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params;
    const campaignId = Number(id);
    if (!Number.isInteger(campaignId) || campaignId <= 0) {
      return NextResponse.json({ error: 'Invalid campaign id' }, { status: 400 });
    }

    const supabase = createSupabaseForApiRoute(request);
    const { data: auth } = await supabase.auth.getUser();
    if (!auth?.user) return NextResponse.json({ error: 'User not authenticated' }, { status: 401 });

    const { data: campaign, error: campaignError } = await supabase
      .from('wa_campaigns')
      .select('id, name, description, template_name, status, auto_reply, scheduled_at, created_date')
      .eq('id', campaignId)
      .maybeSingle();
    if (campaignError) throw campaignError;
    if (!campaign) return NextResponse.json({ error: 'Campaign not found' }, { status: 404 });

    // All messages linked to this campaign, oldest first.
    const rows: HistoryRow[] = [];
    for (let from = 0; from < MAX_ROWS; from += PAGE) {
      const { data, error } = await supabase
        .from('wa_message_history')
        .select('lead_id, message_type, status, created_date, message_text, to_number, from_number')
        .eq('campaign_id', campaignId)
        .order('created_date', { ascending: true })
        .range(from, from + PAGE - 1);
      if (error) throw error;
      rows.push(...((data || []) as HistoryRow[]));
      if (!data || data.length < PAGE) break;
    }

    const recipients = buildRecipients(rows);

    // Names (and numbers for rows saved without one) from wa_contacts.
    const leadIds = recipients.map((r) => r.lead_id);
    const names = new Map<string, { name: string | null; phone_number: string | null }>();
    for (let i = 0; i < leadIds.length; i += 200) {
      const { data } = await supabase
        .from('wa_contacts')
        .select('lead_id, name, phone_number')
        .in('lead_id', leadIds.slice(i, i + 200));
      for (const c of data || []) names.set(c.lead_id, { name: c.name, phone_number: c.phone_number });
    }

    const list = recipients.map((r) => ({
      ...r,
      name: names.get(r.lead_id)?.name || '',
      phone: r.phone || names.get(r.lead_id)?.phone_number || '',
    }));

    const stats = summarize(list);

    return NextResponse.json(
      { campaign, stats, recipients: list },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (error) {
    console.error('Error in GET /api/campaigns/[id]/history:', error);
    return NextResponse.json(
      { error: 'Failed to load campaign history', details: error instanceof Error ? error.message : String(error) },
      { status: 500 },
    );
  }
}
