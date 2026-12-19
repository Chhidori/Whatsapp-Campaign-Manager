import { NextResponse } from 'next/server';
import { CampaignService } from '@/lib/campaign-service';
import { createSupabaseForApiRoute } from '@/lib/supabase';
import { HistoryRow, buildRecipients, summarize } from '@/lib/campaign-history';

export async function GET(request: Request) {
  try {
    // Create Supabase client for this API route
    const supabase = createSupabaseForApiRoute(request);
    
    // Parse query parameters
    const url = new URL(request.url);
    const page = parseInt(url.searchParams.get('page') || '1');
    const limit = parseInt(url.searchParams.get('limit') || '10');
    
    // Fetch campaigns from the database with pagination
    const { data, total, error } = await CampaignService.getCampaignsPaginated(supabase, page, limit);
    
    if (error) {
      console.error('Error fetching campaigns:', error);
      return NextResponse.json({ 
        error: 'Failed to fetch campaigns',
        details: error.message
      }, { status: 500 });
    }
    
    // Sent / delivered / read / failed / replied counts for the campaigns on this page.
    const ids = (data || []).map((c: { id: string | number }) => Number(c.id));
    const statsById: Record<string, ReturnType<typeof summarize>> = {};
    if (ids.length) {
      const rows: HistoryRow[] = [];
      for (let from = 0; from < 50000; from += 1000) {
        const { data: chunk, error: rowsError } = await supabase
          .from('wa_message_history')
          .select('campaign_id, lead_id, message_type, status, created_date')
          .in('campaign_id', ids)
          .order('created_date', { ascending: true })
          .range(from, from + 999);
        if (rowsError) {
          console.error('Error loading campaign stats:', rowsError);
          break;
        }
        rows.push(...((chunk || []) as HistoryRow[]));
        if (!chunk || chunk.length < 1000) break;
      }
      for (const id of ids) {
        statsById[id] = summarize(buildRecipients(rows.filter((r) => Number(r.campaign_id) === id)));
      }
    }

    return NextResponse.json({
      data: (data || []).map((c: { id: string | number }) => ({ ...c, stats: statsById[Number(c.id)] ?? null })),
      total,
      page,
      limit,
      totalPages: Math.ceil((total || 0) / limit)
    });
  } catch (error) {
    console.error('Error in campaigns API:', error);
    return NextResponse.json({ 
      error: 'Failed to fetch campaigns',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}