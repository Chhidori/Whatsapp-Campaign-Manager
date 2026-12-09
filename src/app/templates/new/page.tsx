'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronDown,
  ImageIcon,
  Info,
  Loader2,
  Plus,
  Send,
  Trash2,
  Upload,
} from 'lucide-react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  HEADER_IMAGE_TYPES,
  HeaderType,
  TEMPLATE_LIMITS,
  TemplateCategory,
  TemplateErrors,
  extractVariables,
  slugifyTemplateName,
  validateHeaderImage,
  validateTemplateInput,
} from '@/lib/template-builder';
import { CATEGORY_INFO, PRICING_AS_OF, PRICING_NOTES, formatPrice } from '@/lib/whatsapp-pricing';

const textareaClass =
  'flex min-h-[140px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50';

interface CreatedTemplate {
  name: string;
  display_name: string;
  status: string;
}

function FieldError({ message }: { message?: string }) {
  if (!message) return null;
  return <p className="text-sm text-red-600 mt-1">{message}</p>;
}

function Help({ children }: { children: React.ReactNode }) {
  return <p className="text-xs text-muted-foreground mt-1">{children}</p>;
}

function Counter({ value, max }: { value: string; max: number }) {
  return (
    <span className={`text-xs ${value.length > max ? 'text-red-600' : 'text-muted-foreground'}`}>
      {value.length}/{max}
    </span>
  );
}

function FieldLabel({ children, optional }: { children: React.ReactNode; optional?: boolean }) {
  return (
    <span className="text-sm font-medium">
      {children}
      {optional ? <span className="font-normal text-muted-foreground"> (optional)</span> : <span> *</span>}
    </span>
  );
}

// Renders body text with {{variables}} replaced by their sample value (or shown as a chip).
function PreviewText({ text, examples }: { text: string; examples: Record<string, string> }) {
  const parts = text.split(/(\{\{\s*[^{}]*?\s*\}\})/g);
  return (
    <>
      {parts.map((part, i) => {
        const match = part.match(/^\{\{\s*([^{}]*?)\s*\}\}$/);
        if (!match) return <span key={i}>{part}</span>;
        const example = examples[match[1]]?.trim();
        return example ? (
          <span key={i} className="font-medium">{example}</span>
        ) : (
          <span key={i} className="rounded bg-emerald-100 px-1 text-emerald-800">{part}</span>
        );
      })}
    </>
  );
}

const HEADER_OPTIONS: { value: HeaderType; label: string; help: string }[] = [
  { value: 'NONE', label: 'None', help: 'No header. The message starts with the body.' },
  { value: 'TEXT', label: 'Text', help: 'A short bold title above the message.' },
  { value: 'IMAGE', label: 'Image', help: 'A picture above the message, e.g. a course poster.' },
];

export default function NewTemplatePage() {
  const router = useRouter();
  const bodyRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const [configLoading, setConfigLoading] = useState(true);
  const [configured, setConfigured] = useState(false);
  const [showGuide, setShowGuide] = useState(true);

  const [name, setName] = useState('');
  const [category, setCategory] = useState<TemplateCategory>('UTILITY');
  const [headerType, setHeaderType] = useState<HeaderType>('NONE');
  const [header, setHeader] = useState('');
  const [headerImage, setHeaderImage] = useState<File | null>(null);
  const [headerImageUrl, setHeaderImageUrl] = useState<string | null>(null);
  const [body, setBody] = useState('');
  const [footer, setFooter] = useState('');
  const [buttons, setButtons] = useState<string[]>([]);
  const [examples, setExamples] = useState<Record<string, string>>({});
  const [newVariable, setNewVariable] = useState('');

  const [submitted, setSubmitted] = useState(false);
  const [saving, setSaving] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  const [serverErrors, setServerErrors] = useState<TemplateErrors>({});
  const [created, setCreated] = useState<CreatedTemplate | null>(null);

  // Creation is only allowed once the account has a template prefix and WABA set up.
  useEffect(() => {
    const loadConfig = async () => {
      try {
        const response = await fetch('/api/user-schema/custom-settings');
        if (!response.ok) throw new Error('Failed to load account settings');
        const json = await response.json();
        const settings = json.custom_settings || {};
        const prefix = typeof settings.template_prefix === 'string' ? settings.template_prefix : '';
        setConfigured(/^[a-z0-9_]+$/.test(prefix) && /^\d+$/.test(String(settings.waba_id ?? '')));
      } catch {
        setConfigured(false);
      } finally {
        setConfigLoading(false);
      }
    };
    loadConfig();
  }, []);

  // Local preview URL for the chosen image.
  useEffect(() => {
    if (!headerImage) {
      setHeaderImageUrl(null);
      return;
    }
    const url = URL.createObjectURL(headerImage);
    setHeaderImageUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [headerImage]);

  const variables = useMemo(() => extractVariables(body), [body]);
  const headerImageInfo = headerImage ? { type: headerImage.type, size: headerImage.size } : null;
  const clientErrors = useMemo(
    () =>
      validateTemplateInput({
        name,
        category,
        headerType,
        header,
        headerImage: headerImageInfo,
        body,
        footer,
        buttons,
        examples,
      }),
    // headerImageInfo is derived from headerImage
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [name, category, headerType, header, headerImage, body, footer, buttons, examples]
  );
  const errors: TemplateErrors = submitted ? { ...serverErrors, ...clientErrors } : {};
  const selectedCategory = CATEGORY_INFO.find((c) => c.value === category);

  const insertVariable = () => {
    const varName = slugifyTemplateName(newVariable).replace(/^[0-9_]+/, '');
    if (!varName) return;
    const token = `{{${varName}}}`;
    const el = bodyRef.current;
    const start = el?.selectionStart ?? body.length;
    const end = el?.selectionEnd ?? body.length;
    setBody(body.slice(0, start) + token + body.slice(end));
    setNewVariable('');
    requestAnimationFrame(() => {
      el?.focus();
      el?.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const handleImageChange = (file: File | null) => {
    setHeaderImage(file);
    if (file) {
      const problem = validateHeaderImage({ type: file.type, size: file.size });
      if (problem) setSubmitted(true); // show the error straight away
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitted(true);
    setServerError(null);
    setServerErrors({});
    if (Object.keys(clientErrors).length > 0) return;

    setSaving(true);
    try {
      const payload = {
        name,
        category,
        headerType,
        header: headerType === 'TEXT' ? header : '',
        body,
        footer,
        buttons,
        examples: Object.fromEntries(variables.map((v) => [v, examples[v] ?? ''])),
      };
      const formData = new FormData();
      formData.append('payload', JSON.stringify(payload));
      if (headerType === 'IMAGE' && headerImage) formData.append('header_image', headerImage);

      const response = await fetch('/api/templates', { method: 'POST', body: formData });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        setServerErrors(result.errors || {});
        setServerError(result.error || 'Failed to create template');
        return;
      }
      setCreated(result.template);
    } catch {
      setServerError('Network error. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  const resetForm = () => {
    setName('');
    setCategory('UTILITY');
    setHeaderType('NONE');
    setHeader('');
    setHeaderImage(null);
    setBody('');
    setFooter('');
    setButtons([]);
    setExamples({});
    setSubmitted(false);
    setServerError(null);
    setServerErrors({});
    setCreated(null);
  };

  if (created) {
    return (
      <div className="container mx-auto py-6 sm:py-8 px-4 max-w-2xl">
        <div className="rounded-lg border p-8 text-center space-y-4">
          <CheckCircle2 className="h-12 w-12 text-green-600 mx-auto" />
          <h1 className="text-2xl font-bold">Template submitted for review</h1>
          <p className="text-muted-foreground">
            <span className="font-medium text-foreground">{created.display_name.replace(/_/g, ' ')}</span> was sent to
            WhatsApp for approval. Review usually takes a few minutes and can take up to 24 hours.
          </p>
          <Badge variant="warning">{created.status}</Badge>
          <p className="text-sm text-muted-foreground">
            You can use it in campaigns once its status is <strong>APPROVED</strong>. Use
            <strong> Refresh Templates</strong> on the Templates page to check.
          </p>
          <div className="flex justify-center gap-2 pt-2">
            <Button variant="outline" onClick={resetForm}>Create another</Button>
            <Button onClick={() => router.push('/')}>Back to templates</Button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container mx-auto py-6 sm:py-8 px-4">
      <div className="flex items-start sm:items-center gap-3 sm:gap-4 mb-6">
        <Link href="/">
          <Button variant="ghost" size="sm" className="gap-2">
            <ArrowLeft className="h-4 w-4" />
            Back
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight">New Template</h1>
          <p className="text-muted-foreground mt-2">Create a WhatsApp message template and send it for approval</p>
        </div>
      </div>

      {configLoading ? (
        <div className="flex items-center gap-2 text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" /> Loading…
        </div>
      ) : !configured ? (
        <Alert variant="destructive" className="max-w-2xl">
          <AlertDescription>
            Template creation is not set up for your account yet. Please contact your administrator.
          </AlertDescription>
        </Alert>
      ) : (
        <>
          {/* How it works */}
          <div className="mb-8 rounded-lg border bg-muted/30">
            <button
              type="button"
              className="flex w-full items-center justify-between px-4 py-3 text-left"
              onClick={() => setShowGuide((v) => !v)}
              aria-expanded={showGuide}
            >
              <span className="flex items-center gap-2 font-medium">
                <Info className="h-4 w-4" /> How WhatsApp templates work
              </span>
              <ChevronDown className={`h-4 w-4 transition-transform ${showGuide ? 'rotate-180' : ''}`} />
            </button>
            {showGuide && (
              <div className="grid gap-6 border-t px-4 py-4 text-sm md:grid-cols-2">
                <div className="space-y-2">
                  <p className="font-medium">What is a template?</p>
                  <p className="text-muted-foreground">
                    WhatsApp lets businesses start a conversation only with a message that WhatsApp has approved in
                    advance. That pre-approved message is a <strong>template</strong>. You write it once with blanks
                    like <code>{'{{customer_name}}'}</code>, and each campaign fills the blanks from your contact list.
                  </p>
                  <p className="font-medium pt-2">Steps</p>
                  <ol className="list-decimal pl-5 text-muted-foreground space-y-1">
                    <li>Fill in the form. The preview on the right shows what customers will see.</li>
                    <li>Submit. WhatsApp reviews it (a few minutes, up to 24 hours).</li>
                    <li>When the status is <strong>APPROVED</strong>, choose it in a new campaign.</li>
                  </ol>
                  <p className="font-medium pt-2">Common reasons for rejection</p>
                  <ul className="list-disc pl-5 text-muted-foreground space-y-1">
                    <li>Offers or discounts in a Utility template</li>
                    <li>Message that is mostly variables with little fixed text</li>
                    <li>Spelling mistakes, all-caps text or misleading content</li>
                  </ul>
                </div>
                <div className="space-y-2">
                  <p className="font-medium">Pricing (charged by WhatsApp, India, as of {PRICING_AS_OF})</p>
                  <div className="overflow-hidden rounded-md border bg-background">
                    <table className="w-full text-sm">
                      <thead className="bg-muted/50 text-left">
                        <tr>
                          <th className="px-3 py-2 font-medium">Category</th>
                          <th className="px-3 py-2 font-medium">Per delivered message</th>
                          <th className="px-3 py-2 font-medium">1,000 messages</th>
                        </tr>
                      </thead>
                      <tbody>
                        {CATEGORY_INFO.map((c) => (
                          <tr key={c.value} className="border-t">
                            <td className="px-3 py-2">{c.label}</td>
                            <td className="px-3 py-2">{formatPrice(c.pricePerMessage)}</td>
                            <td className="px-3 py-2">{formatPrice(c.pricePerMessage * 1000)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  <ul className="list-disc pl-5 text-muted-foreground space-y-1">
                    {PRICING_NOTES.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              </div>
            )}
          </div>

          <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_360px]">
            <form onSubmit={handleSubmit} className="space-y-8">
              {serverError && (
                <Alert variant="destructive">
                  <AlertDescription>{serverError}</AlertDescription>
                </Alert>
              )}

              {/* Name */}
              <div>
                <FieldLabel>Template name</FieldLabel>
                <Input
                  className="mt-2"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g. Course enquiry follow up"
                />
                <Help>
                  For you to find it later. Customers never see it.
                  {slugifyTemplateName(name) && (
                    <> Saved as <code>{slugifyTemplateName(name)}</code>.</>
                  )}
                </Help>
                <FieldError message={errors.name} />
              </div>

              {/* Category */}
              <div>
                <FieldLabel>Category</FieldLabel>
                <Help>Pick what the message is for. It decides the price and how WhatsApp reviews it.</Help>
                <div className="mt-3 grid gap-3 sm:grid-cols-2" role="radiogroup" aria-label="Category">
                  {CATEGORY_INFO.map((c) => {
                    const active = category === c.value;
                    return (
                      <button
                        key={c.value}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        onClick={() => setCategory(c.value)}
                        className={`rounded-lg border p-4 text-left transition-colors ${
                          active ? 'border-primary ring-2 ring-primary/30 bg-primary/5' : 'hover:bg-muted/50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{c.label}</span>
                          <Badge variant="outline">{formatPrice(c.pricePerMessage)} / message</Badge>
                        </div>
                        <p className="mt-2 text-sm text-muted-foreground">{c.summary}</p>
                        <ul className="mt-2 list-disc pl-5 text-xs text-muted-foreground space-y-0.5">
                          {c.useFor.map((u) => (
                            <li key={u}>{u}</li>
                          ))}
                        </ul>
                        <p className="mt-2 text-xs text-amber-700">{c.avoid}</p>
                      </button>
                    );
                  })}
                </div>
                <FieldError message={errors.category} />
              </div>

              {/* Header */}
              <div>
                <FieldLabel optional>Header</FieldLabel>
                <Help>Shown at the top of the message, above the body.</Help>
                <div className="mt-3 flex flex-wrap gap-2" role="radiogroup" aria-label="Header type">
                  {HEADER_OPTIONS.map((o) => (
                    <Button
                      key={o.value}
                      type="button"
                      role="radio"
                      aria-checked={headerType === o.value}
                      variant={headerType === o.value ? 'default' : 'outline'}
                      size="sm"
                      onClick={() => setHeaderType(o.value)}
                    >
                      {o.value === 'IMAGE' && <ImageIcon className="h-4 w-4" />}
                      {o.label}
                    </Button>
                  ))}
                </div>
                <Help>{HEADER_OPTIONS.find((o) => o.value === headerType)?.help}</Help>

                {headerType === 'TEXT' && (
                  <div className="mt-3">
                    <div className="flex justify-end mb-1">
                      <Counter value={header} max={TEMPLATE_LIMITS.header} />
                    </div>
                    <Input value={header} onChange={(e) => setHeader(e.target.value)} placeholder="e.g. Ocean of Skills" />
                    <Help>Plain text only. Variables like {'{{name}}'} are not allowed here.</Help>
                    <FieldError message={errors.header} />
                  </div>
                )}

                {headerType === 'IMAGE' && (
                  <div className="mt-3 space-y-2">
                    <input
                      ref={fileRef}
                      type="file"
                      accept={HEADER_IMAGE_TYPES.join(',')}
                      className="hidden"
                      onChange={(e) => handleImageChange(e.target.files?.[0] ?? null)}
                    />
                    <div className="flex items-center gap-3">
                      <Button type="button" variant="outline" className="gap-2" onClick={() => fileRef.current?.click()}>
                        <Upload className="h-4 w-4" />
                        {headerImage ? 'Change image' : 'Choose image'}
                      </Button>
                      {headerImage && (
                        <span className="text-sm text-muted-foreground truncate">
                          {headerImage.name} ({(headerImage.size / 1024 / 1024).toFixed(2)} MB)
                        </span>
                      )}
                    </div>
                    <Help>
                      JPG or PNG, up to 5 MB. A wide image (about 1.91:1, e.g. 800×418) looks best. This exact image
                      is sent with every message that uses this template. To use a different image later, create a
                      new template.
                    </Help>
                    <FieldError message={errors.headerImage} />
                  </div>
                )}
              </div>

              {/* Body */}
              <div>
                <div className="flex items-center justify-between">
                  <FieldLabel>Message body</FieldLabel>
                  <Counter value={body} max={TEMPLATE_LIMITS.body} />
                </div>
                <textarea
                  ref={bodyRef}
                  className={`${textareaClass} mt-2`}
                  value={body}
                  onChange={(e) => setBody(e.target.value)}
                  placeholder={'Hi {{customer_name}}, thanks for your interest in {{course_name}}. Reply YES to get the course details.'}
                />
                <Help>
                  The main message. Use <code>*bold*</code> or <code>_italic_</code> for formatting. Add a
                  <strong> variable</strong> for anything that changes per customer (their name, course, date). When
                  you send a campaign, you choose which contact-list column fills each variable.
                </Help>
                <div className="flex flex-wrap gap-2 mt-3">
                  <Input
                    value={newVariable}
                    onChange={(e) => setNewVariable(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        insertVariable();
                      }
                    }}
                    placeholder="Variable name, e.g. customer_name"
                    className="max-w-xs"
                  />
                  <Button type="button" variant="outline" className="gap-2" onClick={insertVariable} disabled={!newVariable.trim()}>
                    <Plus className="h-4 w-4" /> Insert variable
                  </Button>
                </div>
                <Help>Inserted at the cursor. The message cannot start or end with a variable.</Help>
                <FieldError message={errors.body} />
              </div>

              {variables.length > 0 && (
                <div className="rounded-md border p-4 space-y-3">
                  <div>
                    <p className="text-sm font-medium">Sample values</p>
                    <Help>
                      Example text for each variable. WhatsApp reviewers see these to understand the message.
                      Customers never see them. Real values come from your contact list.
                    </Help>
                  </div>
                  {variables.map((v) => (
                    <div key={v} className="grid gap-2 sm:grid-cols-[180px_minmax(0,1fr)] sm:items-center">
                      <code className="text-sm">{`{{${v}}}`}</code>
                      <div>
                        <Input
                          value={examples[v] ?? ''}
                          onChange={(e) => setExamples((prev) => ({ ...prev, [v]: e.target.value }))}
                          placeholder="Example value, e.g. Ravi"
                        />
                        <FieldError message={errors[`examples.${v}`]} />
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Footer */}
              <div>
                <div className="flex items-center justify-between">
                  <FieldLabel optional>Footer</FieldLabel>
                  <Counter value={footer} max={TEMPLATE_LIMITS.footer} />
                </div>
                <Input
                  className="mt-2"
                  value={footer}
                  onChange={(e) => setFooter(e.target.value)}
                  placeholder="e.g. Ocean of Skills · Reply STOP to opt out"
                />
                <Help>Small grey text at the bottom, such as your business name. No variables.</Help>
                <FieldError message={errors.footer} />
              </div>

              {/* Buttons */}
              <div>
                <div className="flex items-center justify-between">
                  <FieldLabel optional>Quick reply buttons</FieldLabel>
                  <span className="text-xs text-muted-foreground">{buttons.length}/{TEMPLATE_LIMITS.buttons}</span>
                </div>
                <Help>
                  Up to 3 tap-to-reply buttons. When a customer taps one, that text comes back to you as their reply
                  and shows on the Messages page. Max {TEMPLATE_LIMITS.buttonText} characters each.
                </Help>
                <div className="space-y-2 mt-3">
                  {buttons.map((text, i) => (
                    <div key={i} className="flex gap-2">
                      <Input
                        value={text}
                        maxLength={TEMPLATE_LIMITS.buttonText}
                        onChange={(e) => setButtons((prev) => prev.map((b, j) => (j === i ? e.target.value : b)))}
                        placeholder={i === 0 ? 'e.g. Yes, interested' : i === 1 ? 'e.g. Call me later' : 'e.g. Not now'}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={`Remove button ${i + 1}`}
                        onClick={() => setButtons((prev) => prev.filter((_, j) => j !== i))}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </div>
                  ))}
                  {buttons.length < TEMPLATE_LIMITS.buttons && (
                    <Button type="button" variant="outline" size="sm" className="gap-2" onClick={() => setButtons((prev) => [...prev, ''])}>
                      <Plus className="h-4 w-4" /> Add button
                    </Button>
                  )}
                </div>
                <FieldError message={errors.buttons} />
              </div>

              <Alert>
                <Info className="h-4 w-4" />
                <AlertDescription>
                  Language is <strong>English</strong>. Category: <strong>{selectedCategory?.label}</strong>, about{' '}
                  <strong>{selectedCategory ? formatPrice(selectedCategory.pricePerMessage) : ''}</strong> per delivered
                  message.
                </AlertDescription>
              </Alert>

              <div className="flex justify-end gap-2">
                <Button type="button" variant="outline" onClick={() => router.push('/')}>Cancel</Button>
                <Button type="submit" disabled={saving} className="gap-2">
                  {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {saving ? 'Submitting…' : 'Submit for approval'}
                </Button>
              </div>
            </form>

            {/* Live preview */}
            <div className="lg:sticky lg:top-8 h-fit">
              <p className="text-sm font-medium mb-2">Preview</p>
              <div className="rounded-lg bg-[#e5ddd5] p-4 min-h-[200px]">
                <div className="max-w-[300px] rounded-lg bg-white shadow-sm overflow-hidden">
                  {headerType === 'IMAGE' && (
                    headerImageUrl ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={headerImageUrl} alt="Header preview" className="w-full max-h-48 object-cover" />
                    ) : (
                      <div className="flex h-32 items-center justify-center bg-gray-100 text-gray-400">
                        <ImageIcon className="h-8 w-8" />
                      </div>
                    )
                  )}
                  <div className="p-3 space-y-1 text-sm">
                    {headerType === 'TEXT' && header.trim() && <p className="font-semibold">{header}</p>}
                    <p className="whitespace-pre-wrap break-words">
                      {body.trim() ? (
                        <PreviewText text={body} examples={examples} />
                      ) : (
                        <span className="text-muted-foreground">Your message will appear here</span>
                      )}
                    </p>
                    {footer.trim() && <p className="text-xs text-gray-500">{footer}</p>}
                    <p className="text-[10px] text-gray-400 text-right">12:00</p>
                  </div>
                  {buttons.filter((b) => b.trim()).map((b, i) => (
                    <div key={i} className="border-t text-center py-2 text-sm text-sky-600">{b}</div>
                  ))}
                </div>
              </div>
              <p className="text-xs text-muted-foreground mt-2">
                Variables show your sample values. Real messages use each contact&apos;s data.
              </p>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
