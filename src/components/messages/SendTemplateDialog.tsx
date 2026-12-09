'use client';

import { useEffect, useMemo, useState } from 'react';
import { Loader2, X } from 'lucide-react';
import {
  SendableTemplate,
  getTemplateExampleValues,
  getTemplateHeaderImage,
  getTemplateVariables,
  hasUnsupportedHeader,
  missingTemplateValues,
  renderTemplateText,
} from '@/lib/template-message';

interface SendTemplateDialogProps {
  contactName?: string;
  windowOpen: boolean;
  onClose: () => void;
  /** Sends the template; resolves to an error message, or null on success. */
  onSend: (templateName: string, values: Record<string, string>) => Promise<string | null>;
}

// Approved templates are the same for every chat, so load them once per page.
let templatesCache: SendableTemplate[] | null = null;

const label = (t: SendableTemplate) => (t.display_name || t.name).replace(/_/g, ' ');

export default function SendTemplateDialog({ contactName, windowOpen, onClose, onSend }: SendTemplateDialogProps) {
  const [templates, setTemplates] = useState<SendableTemplate[] | null>(templatesCache);
  const [loadError, setLoadError] = useState('');
  const [selectedName, setSelectedName] = useState('');
  const [values, setValues] = useState<Record<string, string>>({});
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState('');

  useEffect(() => {
    if (templatesCache) return;
    fetch('/api/templates')
      .then(async (res) => {
        const json = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(json.error || `Could not load templates (${res.status})`);
        const approved = (json.data || []).filter(
          (t: SendableTemplate) => t.status === 'APPROVED' && !hasUnsupportedHeader(t),
        );
        templatesCache = approved;
        setTemplates(approved);
      })
      .catch((e) => setLoadError(e instanceof Error ? e.message : 'Could not load templates'));
  }, []);

  const selected = useMemo(
    () => templates?.find((t) => t.name === selectedName) || null,
    [templates, selectedName],
  );
  const variables = useMemo(() => {
    if (!selected) return [];
    const { header, body } = getTemplateVariables(selected);
    return [...header, ...body.filter((v) => !header.includes(v))];
  }, [selected]);

  const chooseTemplate = (name: string) => {
    setSelectedName(name);
    setSendError('');
    const template = templates?.find((t) => t.name === name);
    if (!template) return setValues({});
    // Start from the template's samples, with the contact's name where it fits.
    const initial = getTemplateExampleValues(template);
    const { header, body } = getTemplateVariables(template);
    for (const v of [...header, ...body]) {
      if (contactName && /name/i.test(v)) initial[v] = contactName;
    }
    setValues(initial);
  };

  const missing = selected ? missingTemplateValues(selected, values) : [];
  const image = selected ? getTemplateHeaderImage(selected) : null;

  const handleSend = async () => {
    if (!selected || missing.length || sending) return;
    setSending(true);
    setSendError('');
    const error = await onSend(selected.name, values);
    setSending(false);
    if (error) setSendError(error);
    else onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/40" onClick={onClose}>
      <div
        className="bg-white w-full sm:max-w-lg max-h-[90dvh] flex flex-col rounded-t-2xl sm:rounded-2xl shadow-xl pb-[env(safe-area-inset-bottom)]"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="send-template-title"
      >
        <div className="flex items-center justify-between px-4 py-3 border-b">
          <h3 id="send-template-title" className="font-semibold text-gray-900">Send a template</h3>
          <button type="button" onClick={onClose} className="p-2 -mr-2 rounded-full hover:bg-gray-100" aria-label="Close">
            <X className="h-5 w-5 text-gray-600" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-4 py-3 space-y-4">
          {!windowOpen && (
            <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded-lg p-3">
              {contactName || 'This contact'} has not messaged you in the last 24 hours, so WhatsApp only allows an
              approved template. Once they reply, you can chat normally for 24 hours.
            </p>
          )}

          {loadError ? (
            <p className="text-sm text-red-600">{loadError}</p>
          ) : !templates ? (
            <div className="flex items-center gap-2 text-sm text-gray-500">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading templates…
            </div>
          ) : templates.length === 0 ? (
            <p className="text-sm text-gray-600">
              No approved templates yet. Create one under Templates → New Template and wait for WhatsApp to approve it.
            </p>
          ) : (
            <>
              <label className="block">
                <span className="text-sm font-medium text-gray-700">Template</span>
                <select
                  value={selectedName}
                  onChange={(e) => chooseTemplate(e.target.value)}
                  className="mt-1 w-full p-2.5 text-base sm:text-sm border border-gray-300 rounded-lg bg-white"
                >
                  <option value="">Choose a template…</option>
                  {templates.map((t) => (
                    <option key={t.name} value={t.name}>
                      {label(t)} {t.category ? `(${t.category.toLowerCase()})` : ''}
                    </option>
                  ))}
                </select>
              </label>

              {selected && variables.length > 0 && (
                <div className="space-y-3">
                  {variables.map((v) => (
                    <label key={v} className="block">
                      <span className="text-sm font-medium text-gray-700">{`{{${v}}}`}</span>
                      <input
                        type="text"
                        value={values[v] ?? ''}
                        onChange={(e) => setValues((prev) => ({ ...prev, [v]: e.target.value }))}
                        className="mt-1 w-full p-2.5 text-base sm:text-sm border border-gray-300 rounded-lg"
                      />
                    </label>
                  ))}
                </div>
              )}

              {selected && (
                <div>
                  <span className="text-sm font-medium text-gray-700">Preview</span>
                  <div className="mt-1 bg-[#e5ddd5] rounded-lg p-3">
                    <div className="bg-white rounded-lg p-2 shadow-sm max-w-[85%]">
                      {image && (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={image} alt="Header image" className="rounded-md w-full max-h-56 object-cover mb-2" />
                      )}
                      <pre className="text-sm whitespace-pre-wrap font-sans text-gray-900">
                        {renderTemplateText(selected, values)}
                      </pre>
                    </div>
                  </div>
                  {selected.category === 'MARKETING' && (
                    <p className="mt-2 text-xs text-gray-500">Marketing template — charged by WhatsApp per message.</p>
                  )}
                </div>
              )}
            </>
          )}

          {sendError && <p className="text-sm text-red-600">{sendError}</p>}
        </div>

        <div className="flex gap-2 px-4 py-3 border-t">
          <button type="button" onClick={onClose} className="flex-1 py-3 rounded-lg border border-gray-300 font-medium text-gray-700">
            Cancel
          </button>
          <button
            type="button"
            onClick={handleSend}
            disabled={!selected || missing.length > 0 || sending}
            className="flex-1 py-3 rounded-lg bg-green-600 text-white font-medium hover:bg-green-700 disabled:opacity-50"
          >
            {sending ? 'Sending…' : 'Send template'}
          </button>
        </div>
      </div>
    </div>
  );
}
