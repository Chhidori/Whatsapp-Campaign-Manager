import { NextRequest, NextResponse } from 'next/server';
import { getUserSchemaFromServerCookies } from '@/lib/server-user-schema';
import { n8nHeaders } from '@/lib/templates-server';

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
    
    const { lead_id, message_content, phone_number, name, campaign_id } = body;
    console.log('Extracted data:', { lead_id, message_content, phone_number, name, campaign_id });

    // Validate required fields
    if (!lead_id || !message_content) {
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
      message_content: message_content, // This is the extra field - the message user typed
      schema_name: userSchema,
      auth_user_id: authUserId
      // Exclude template_id and template_name for individual messages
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