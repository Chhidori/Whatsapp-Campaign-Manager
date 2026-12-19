import { NextRequest, NextResponse } from 'next/server';
import { getUserSchemaFromServerCookies } from '@/lib/server-user-schema';
import { createSupabaseAuthClient } from '@/lib/supabase';
import {
  TemplateAccessError,
  fetchUserTemplates,
  filterTemplatesForPrefix,
  getUserTemplateConfig,
  n8nHeaders,
} from '@/lib/templates-server';
import {
  SendableTemplate,
  buildTemplateMessage,
  getTemplateHeaderImage,
  hasUnsupportedHeader,
  missingTemplateValues,
  renderTemplateText,
} from '@/lib/template-message';

export async function POST(request: NextRequest) {
  try {
    console.log('=== INDIVIDUAL MESSAGE SEND STARTED ===');
    
    // Import createSupabaseForApiRoute to get authenticated user
    const { createSupabaseForApiRoute } = await import('@/lib/supabase');
    const supabase = createSupabaseForApiRoute(request);
    
    // Get the authenticated user's session to extract user ID
    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      console.error('Authentication error:', authError);
      return NextResponse.json({
        error: 'User not authenticated',
        details: authError?.message || 'No user session found'
      }, { status: 401 });
    }
    
    const authUserId = user.id;
    console.log('Authenticated user ID for message webhook:', authUserId);
    
    const body = await request.json();
    console.log('Request body received:', JSON.stringify(body, null, 2));
    
    const { lead_id, phone_number, name, campaign_id } = body;
    let message_content: string = typeof body.message_content === 'string' ? body.message_content : '';
    let waMessage: object | undefined;

    // Template send (used when the 24-hour window is closed): only this account's
    // own APPROVED templates, rebuilt here from Meta's copy of the template.
    if (body.template) {
      const templateName = String(body.template.name || '');
      const values: Record<string, string> = {};
      for (const [key, value] of Object.entries(body.template.values || {})) {
        values[key] = String(value ?? '').trim();
      }

      try {
        const { userId, config } = await getUserTemplateConfig(createSupabaseAuthClient(request));
        if (!config) {
          return NextResponse.json({ success: false, error: 'Templates are not set up for this account.' }, { status: 403 });
        }
        if (!templateName.startsWith(config.prefix)) {
          return NextResponse.json({ success: false, error: 'This template is not available for your account.' }, { status: 403 });
        }
        const templates = filterTemplatesForPrefix(await fetchUserTemplates(userId, config.wabaId), config.prefix);
        const template = templates.find((t) => t.name === templateName) as SendableTemplate | undefined;
        if (!template) {
          return NextResponse.json({ success: false, error: 'Template not found.' }, { status: 404 });
        }
        if (template.status !== 'APPROVED') {
          return NextResponse.json({ success: false, error: `Template is ${template.status || 'not approved'} — only APPROVED templates can be sent.` }, { status: 400 });
        }
        if (hasUnsupportedHeader(template)) {
          return NextResponse.json({ success: false, error: 'Templates with video or document headers cannot be sent from the chat.' }, { status: 400 });
        }
        const missing = missingTemplateValues(template, values);
        if (missing.length) {
          return NextResponse.json({ success: false, error: `Please fill: ${missing.join(', ')}` }, { status: 400 });
        }

        waMessage = buildTemplateMessage(template, values);
        // "[Image:<template>]" lets the chat show the header image later.
        message_content = (getTemplateHeaderImage(template) ? `[Image:${template.name}] ` : '') + renderTemplateText(template, values);
      } catch (templateError) {
        if (templateError instanceof TemplateAccessError) {
          return NextResponse.json({ success: false, error: templateError.message }, { status: templateError.status });
        }
        throw templateError;
      }
    }

    console.log('Extracted data:', { lead_id, message_content, phone_number, name, campaign_id, template: body.template?.name });

    // Validate required fields
    if (!lead_id || !message_content.trim()) {
      return NextResponse.json(
        { error: 'Missing required fields: lead_id and message_content are required' },
        { status: 400 }
      );
    }

    // Prepare webhook payload for individual message (same as campaign payload but no template_id or template_name)
    const webhookUrl = process.env.SINGLE_MESSAGE_WEBHOOK_ENDPOINT;
    
    if (!webhookUrl) {
      return NextResponse.json({ 
        error: 'Webhook URL not configured. Please set SINGLE_MESSAGE_WEBHOOK_ENDPOINT environment variable.' 
      }, { status: 500 });
    }
    
    // Get user schema for the webhook request
    const userSchema = await getUserSchemaFromServerCookies();
    console.log('User schema for individual message webhook:', userSchema);
    
    const webhookPayload = {
      name: name || '',
      Phone: phone_number || '',
      campaign_id: campaign_id || null, // Include campaign_id if available
      lead_id: lead_id,
      message_content: message_content, // Typed text, or the filled template text for the history
      schema_name: userSchema,
      auth_user_id: authUserId,
      // Ready-made WhatsApp message for template sends; n8n sends plain text when absent.
      ...(waMessage && { wa_message: waMessage }),
    };

    console.log('Sending individual message webhook to:', webhookUrl);
    console.log('Webhook payload:', JSON.stringify(webhookPayload, null, 2));

    try {
      const webhookResponse = await fetch(webhookUrl, {
        method: 'POST',
        headers: n8nHeaders(), // includes X-App-Secret for the n8n Header Auth
        body: JSON.stringify(webhookPayload)
      });

      // The n8n workflow answers with { success, error } JSON; pass its reason on
      // (e.g. "More than 24 hours since the customer last replied ...").
      const responseText = await webhookResponse.text();
      let webhookResult: { success?: boolean; error?: string; message?: string } | null = null;
      try {
        webhookResult = responseText ? JSON.parse(responseText) : null;
      } catch {
        webhookResult = null;
      }

      if (!webhookResponse.ok || webhookResult?.success === false) {
        console.error('Webhook failed:', webhookResponse.status, responseText);
        const reason =
          webhookResult?.error ||
          webhookResult?.message ||
          (webhookResponse.status === 403 ? 'Message service rejected the request (check N8N_WEBHOOK_SECRET).' : '') ||
          (webhookResponse.status === 404 ? 'Message service is not active in n8n.' : '') ||
          `Message service returned ${webhookResponse.status}`;
        return NextResponse.json({
          success: false,
          error: reason,
          details: responseText
        }, { status: webhookResponse.ok ? 502 : webhookResponse.status >= 500 ? 502 : webhookResponse.status });
      }

      console.log('Message webhook success:', webhookResult);

      return NextResponse.json({
        success: true,
        message: 'Message sent successfully',
        webhookResult
      });

    } catch (webhookError) {
      console.error('Webhook request error:', webhookError);
      return NextResponse.json({
        success: false,
        error: 'Failed to send webhook request',
        details: webhookError instanceof Error ? webhookError.message : String(webhookError)
      }, { status: 500 });
    }

  } catch (error) {
    console.error('=== UNEXPECTED ERROR IN MESSAGE SEND ===');
    console.error('Error message:', error instanceof Error ? error.message : String(error));
    console.error('Error stack:', error instanceof Error ? error.stack : 'No stack trace');
    
    return NextResponse.json(
      { 
        error: 'Failed to send message',
        message: error instanceof Error ? error.message : String(error),
      },
      { status: 500 }
    );
  }
}