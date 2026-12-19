'use client';

import { use, useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { ArrowLeft, Check, CheckCheck, AlertCircle, Clock, MessageCircle, RefreshCw, Search } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useAuth } from '@/contexts/AuthContext';
import { formatPhoneNumber } from '@/lib/phone-format';

type RecipientStatus = 'pending' | 'sent' | 'delivered' | 'read' | 'failed';

interface Recipient {
  lead_id: string;
  name: string;
  phone: string;
  sent_at: string;
  status: RecipientStatus;
  failure: string;
  replied: boolean;
  replied_at: string | null;
  follow_ups: number;
}

interface HistoryResponse {
  campaign: {
    id: number;
    name: string;
    description?: string | null;
    template_name: string;
    status: string;
    auto_reply?: boolean;
    created_date: string;
  };
  stats: { total: number; accepted: number; delivered: number; read: number; failed: number; replied: number };
  recipients: Recipient[];
}

type Filter = 'all' | 'delivered' | 'read' | 'replied' | 'failed' | 'not_delivered';

const STATUS_UI: Record<RecipientStatus, { label: string; className: string; Icon: typeof Check }> = {
  pending: { label: 'Sending', className: 'bg-gray-100 text-gray-700', Icon: Clock },
  sent: { label: 'Sent', className: 'bg-gray-100 text-gray-700', Icon: Check },
  delivered: { label: 'Delivered', className: 'bg-blue-50 text-blue-700', Icon: CheckCheck },
  read: { label: 'Read', className: 'bg-green-50 text-green-700', Icon: CheckCheck },
  failed: { label: 'Failed', className: 'bg-red-50 text-red-700', Icon: AlertCircle },
};

const formatDate = (date: string) =>
  new Date(date + (date.includes('Z') || date.includes('+') ? '' : 'Z')).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  });

const pct = (part: number, total: number) => (total ? Math.round((part / total) * 100) : 0);

function StatusBadge({ status }: { status: RecipientStatus }) {
  const { label, className, Icon } = STATUS_UI[status];
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>
      <Icon className="h-3.5 w-3.5" />
      {label}
    </span>
  );
}

export default function CampaignHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const { user, loading: authLoading } = useAuth();
  const [data, setData] = useState<HistoryResponse | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<Filter>('all');
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(`/api/campaigns/${id}/history`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || 'Failed to load campaign history');
      setData(json);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load campaign history');
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    if (!authLoading && user) load();
  }, [authLoading, user, load]);

  const rows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const digits = q.replace(/\D/g, '');
    return (data?.recipients || [])
      .filter((r) => {
        switch (filter) {
          case 'delivered': return r.status === 'delivered' || r.status === 'read';
          case 'read': return r.status === 'read';
          case 'replied': return r.replied;
          case 'failed': return r.status === 'failed';
          case 'not_delivered': return r.status !== 'delivered' && r.status !== 'read';
          default: return true;
        }
      })
      .filter((r) => !q || r.name.toLowerCase().includes(q) || (digits && r.phone.includes(digits)))
      .sort((a, b) => a.sent_at.localeCompare(b.sent_at));
  }, [data, filter, search]);

  const stats = data?.stats;
  const noReceiptsYet = !!stats && stats.total > 0 && stats.delivered === 0 && stats.failed === 0;

  const filters: { key: Filter; label: string; count?: number }[] = [
    { key: 'all', label: 'All', count: stats?.total },
    { key: 'delivered', label: 'Delivered', count: stats?.delivered },
    { key: 'read', label: 'Read', count: stats?.read },
    { key: 'replied', label: 'Replied', count: stats?.replied },
    { key: 'failed', label: 'Failed', count: stats?.failed },
    { key: 'not_delivered', label: 'Not delivered yet' },
  ];

  return (
    <div className="container mx-auto py-6 sm:py-8 px-4">
      <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground mb-4">
        <ArrowLeft className="h-4 w-4" /> Campaigns
      </Link>

      {error ? (
        <div className="border border-red-200 bg-red-50 text-red-700 rounded-lg p-4 text-sm">{error}</div>
      ) : !data ? (
        <div className="flex items-center justify-center py-12">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary" />
        </div>
      ) : (
        <>
          {/* Header */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between mb-6">
            <div className="min-w-0">
              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight break-words">{data.campaign.name}</h1>
              {data.campaign.description && <p className="text-muted-foreground mt-1">{data.campaign.description}</p>}
              <p className="text-sm text-muted-foreground mt-2">
                Template <span className="font-medium text-foreground">{data.campaign.template_name}</span>
                {' · '}Created {formatDate(data.campaign.created_date)}
                {' · '}Status <span className="font-medium text-foreground capitalize">{data.campaign.status}</span>
              </p>
            </div>
            <Button variant="outline" onClick={load} disabled={loading} className="gap-2 shrink-0">
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} /> Refresh
            </Button>
          </div>

          {/* Stats */}
          {stats && (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-4">
              {[
                { label: 'Recipients', value: stats.total, sub: '' },
                { label: 'Sent', value: stats.accepted, sub: `${pct(stats.accepted, stats.total)}%` },
                { label: 'Delivered', value: stats.delivered, sub: `${pct(stats.delivered, stats.total)}%` },
                { label: 'Read', value: stats.read, sub: `${pct(stats.read, stats.total)}%` },
                { label: 'Replied', value: stats.replied, sub: `${pct(stats.replied, stats.total)}%` },
                { label: 'Failed', value: stats.failed, sub: `${pct(stats.failed, stats.total)}%`, danger: true },
              ].map((s) => (
                <div key={s.label} className="border rounded-lg p-3 bg-white">
                  <p className="text-xs text-muted-foreground">{s.label}</p>
                  <p className={`text-2xl font-semibold tabular-nums ${'danger' in s && s.danger && s.value ? 'text-red-600' : ''}`}>
                    {s.value}
                  </p>
                  {s.sub && <p className="text-xs text-muted-foreground tabular-nums">{s.sub}</p>}
                </div>
              ))}
            </div>
          )}

          {noReceiptsYet && (
            <p className="text-xs text-muted-foreground mb-4">
              Delivered / Read counts come from WhatsApp delivery receipts. Messages sent before the receipt update was
              set up in n8n stay as &quot;Sent&quot;.
            </p>
          )}

          {/* Filters + search */}
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between mb-3">
            <div className="flex gap-2 overflow-x-auto -mx-1 px-1 pb-1">
              {filters.map((f) => (
                <button
                  key={f.key}
                  type="button"
                  onClick={() => setFilter(f.key)}
                  className={`shrink-0 rounded-full border px-3 py-1.5 text-sm ${
                    filter === f.key ? 'bg-primary text-primary-foreground border-primary' : 'bg-white hover:bg-gray-50'
                  }`}
                >
                  {f.label}
                  {f.count !== undefined && <span className="ml-1 tabular-nums opacity-80">{f.count}</span>}
                </button>
              ))}
            </div>
            <label className="relative lg:w-72">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search name or number"
                className="w-full pl-9 pr-3 py-2 text-base sm:text-sm border rounded-lg"
              />
            </label>
          </div>

          {/* Recipients */}
          {rows.length === 0 ? (
            <div className="border rounded-lg py-10 text-center text-sm text-muted-foreground">
              {data.recipients.length === 0 ? 'No messages have been sent for this campaign yet.' : 'No recipients match this filter.'}
            </div>
          ) : (
            <div className="border rounded-lg divide-y bg-white">
              <div className="hidden md:grid grid-cols-[1.5fr_1fr_1fr_1fr_auto] gap-4 px-4 py-2 text-xs font-medium text-muted-foreground">
                <span>Contact</span>
                <span>Sent</span>
                <span>Status</span>
                <span>Reply</span>
                <span />
              </div>
              {rows.map((r) => (
                <div
                  key={r.lead_id}
                  className="grid grid-cols-[1fr_auto] md:grid-cols-[1.5fr_1fr_1fr_1fr_auto] gap-x-4 gap-y-1 px-4 py-3 items-center"
                >
                  <div className="min-w-0">
                    <p className="font-medium truncate">{r.name || 'Unknown'}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">{formatPhoneNumber(r.phone)}</p>
                  </div>
                  <span className="hidden md:block text-sm tabular-nums">{formatDate(r.sent_at)}</span>
                  <div className="justify-self-end md:justify-self-start">
                    <StatusBadge status={r.status} />
                  </div>
                  <span className="hidden md:block text-sm">
                    {r.replied && r.replied_at ? (
                      <span className="text-green-700">Replied · {formatDate(r.replied_at)}</span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </span>
                  <Link
                    href={`/messages?lead=${encodeURIComponent(r.lead_id)}&name=${encodeURIComponent(r.name)}`}
                    className="hidden md:inline-flex items-center gap-1 text-sm text-blue-600 hover:underline"
                  >
                    <MessageCircle className="h-4 w-4" /> Chat
                  </Link>

                  {/* Phone layout: second line */}
                  <div className="md:hidden col-span-2 flex items-center justify-between text-xs text-muted-foreground">
                    <span className="tabular-nums">
                      {formatDate(r.sent_at)}
                      {r.replied && <span className="text-green-700"> · Replied</span>}
                    </span>
                    <Link href={`/messages?lead=${encodeURIComponent(r.lead_id)}&name=${encodeURIComponent(r.name)}`} className="inline-flex items-center gap-1 text-blue-600">
                      <MessageCircle className="h-4 w-4" /> Chat
                    </Link>
                  </div>

                  {r.status === 'failed' && (
                    <p className="col-span-2 md:col-span-5 text-xs text-red-600 flex items-start gap-1">
                      <AlertCircle className="h-3.5 w-3.5 mt-px shrink-0" />
                      {r.failure || 'WhatsApp could not deliver this message.'}
                    </p>
                  )}
                </div>
              ))}
            </div>
          )}
        </>
      )}
    </div>
  );
}
