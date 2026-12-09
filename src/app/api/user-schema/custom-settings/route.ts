import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAuthClient } from '@/lib/supabase';

// Returns the logged-in user's custom_settings from public.user_schema.
// Uses the user's session (not an anonymous client) because RLS on
// public.user_schema only lets a user read their own row.
// The old `?userId=` query param is accepted but ignored.
export async function GET(request: NextRequest) {
  try {
    const supabase = createSupabaseAuthClient(request);

    const { data: { user }, error: authError } = await supabase.auth.getUser();
    if (authError || !user) {
      return NextResponse.json({
        error: `User not authenticated (${authError?.message || 'no session cookie'}). Please log out and log in again.`
      }, { status: 401 });
    }

    const { data, error } = await supabase
      .schema('public')
      .from('user_schema')
      .select('schema_name, custom_settings')
      .eq('auth_user_id', user.id)
      .single();

    if (error || !data) {
      console.error('Error fetching user custom settings:', error);
      return NextResponse.json({
        error: 'Custom settings not found for user',
        details: error?.message
      }, { status: 404 });
    }

    return NextResponse.json({
      userId: user.id,
      schema_name: data.schema_name,
      custom_settings: data.custom_settings || {}
    });
  } catch (error) {
    console.error('Error in user-schema custom-settings API:', error);
    return NextResponse.json({
      error: 'Internal server error',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}
