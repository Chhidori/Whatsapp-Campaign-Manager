// Builds per-recipient results for campaigns from wa_message_history rows.
// The first outgoing message per lead is the campaign send; later outgoing
// rows with the same campaign_id are chat follow-ups.

export type RecipientStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

export interface HistoryRow {
  campaign_id?: number | null;
  lead_id: string | null;
  message_type: string | null;
  status: string | null;
  created_date: string;
  message_text?: string | null;
  to_number?: string | null;
}

export interface CampaignRecipient {
  lead_id: string;
  phone: string;
  sent_at: string;
  status: RecipientStatus;
  failure: string;
  replied: boolean;
  replied_at: string | null;
  follow_ups: number;
}

export interface CampaignStats {
  total: number;
  accepted: number;
  delivered: number;
  read: number;
  failed: number;
  replied: number;
}

const FAILURE_MARKER = '\n\n⚠️ Not sent: ';

export function normalizeStatus(status: string | null): RecipientStatus {
  const s = String(status || '').toLowerCase();
  if (s === 'delivered' || s === 'read' || s === 'failed') return s;
  if (s === 'sent' || s === 'draft') return 'sent'; // older rows were saved as 'Draft' once WhatsApp accepted them
  return 'pending';
}

/** Rows must be sorted by created_date ascending. */
export function buildRecipients(rows: HistoryRow[]): CampaignRecipient[] {
  const recipients = new Map<string, CampaignRecipient>();
  for (const row of rows) {
    if (!row.lead_id) continue;
    const existing = recipients.get(row.lead_id);
    if (row.message_type === 'Outgoing') {
      if (existing) {
        existing.follow_ups += 1;
        continue;
      }
      const text = row.message_text || '';
      const at = text.indexOf(FAILURE_MARKER);
      recipients.set(row.lead_id, {
        lead_id: row.lead_id,
        phone: row.to_number || '',
        sent_at: row.created_date,
        status: normalizeStatus(row.status),
        failure: at === -1 ? '' : text.slice(at + FAILURE_MARKER.length),
        replied: false,
        replied_at: null,
        follow_ups: 0,
      });
    } else if (row.message_type === 'Incoming' && existing && !existing.replied) {
      existing.replied = true;
      existing.replied_at = row.created_date;
    }
  }
  return [...recipients.values()];
}

export function summarize(list: Pick<CampaignRecipient, 'status' | 'replied'>[]): CampaignStats {
  const count = (fn: (r: Pick<CampaignRecipient, 'status' | 'replied'>) => boolean) => list.filter(fn).length;
  return {
    total: list.length,
    accepted: count((r) => r.status !== 'failed' && r.status !== 'pending'),
    delivered: count((r) => r.status === 'delivered' || r.status === 'read'),
    read: count((r) => r.status === 'read'),
    failed: count((r) => r.status === 'failed'),
    replied: count((r) => r.replied),
  };
}
