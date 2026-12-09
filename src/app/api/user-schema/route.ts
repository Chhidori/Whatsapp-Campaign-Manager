import { NextRequest, NextResponse } from 'next/server';
import { createSupabaseAuthClient } from '@/lib/supabase';

// Returns the logged-in user's schema from public.user_schema.
// Uses the user's session: RLS on public.user_schema only lets a user read
// their own row. The old `?userId=` query param is accepted but ignored, so
// one user can no longer look up another user's schema.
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
      .from('user_schema')
      .select('schema_name')
      .eq('auth_user_id', user.id)
      .single();

    if (error || !data) {
      console.error('Error fetching user schema:', error);
      return NextResponse.json({
        error: 'Schema not found for user',
        details: error?.message
      }, { status: 404 });
    }

    return NextResponse.json({
      userId: user.id,
      schema_name: data.schema_name
    });
  } catch (error) {
    console.error('Error in user-schema API:', error);
    return NextResponse.json({
      error: 'Failed to fetch user schema',
      details: error instanceof Error ? error.message : 'Unknown error'
    }, { status: 500 });
  }
}
