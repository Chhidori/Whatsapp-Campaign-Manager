import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import type { ResponseCookie } from 'next/dist/compiled/@edge-runtime/cookies'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY

if (!supabaseUrl || !supabaseAnonKey) {
  throw new Error('Missing required Supabase environment variables: NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY')
}

/**
 * Get user's schema from cookie with validation - NO FALLBACK, must be set from user_schema table
 */
async function getUserSchemaFromCookie(): Promise<string | null> {
  try {
    const cookieStore = await cookies()
    const userSchema = cookieStore.get('user_schema')?.value
    
    if (!userSchema) {
      console.warn('No user schema found in cookies');
      return null;
    }
    
    // Basic validation of schema name
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(userSchema)) {
      console.warn('Invalid schema name format:', userSchema);
      return null;
    }
    
    return userSchema;
  } catch (error) {
    console.error('Error reading user schema from cookie:', error);
    return null;
  }
}

// Server client for database operations and API routes with retry logic
export const createServerSupabaseClient = async () => {
  const userSchema = await getUserSchemaFromCookie()
  
  if (!userSchema) {
    throw new Error('User schema not found. User must be logged in and have a schema assigned.')
  }
  
  const client = createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        return [] // Will be set by middleware
      },
      setAll(cookiesToSet: Array<{name: string, value: string, options?: Partial<ResponseCookie>}>) {
        try {
          cookiesToSet.forEach(({ name, value, options }) => {
            // Cookie setting will be handled by middleware
            console.log(`Would set cookie: ${name}=${value}`, options)
          })
        } catch (error) {
          console.warn('Error setting cookies in server client:', error)
          // The `setAll` method was called from a Server Component.
          // This can be ignored if you have middleware refreshing
          // user sessions.
        }
      },
    },
    db: {
      schema: userSchema
    }
  })
  
  return client
}

// Export for backward compatibility - creates a new server client instance
// Note: This is async now, so you'll need to await it
export const getSupabaseClient = createServerSupabaseClient

/**
 * Get user's schema from API request cookies with validation - NO FALLBACK
 */
function getUserSchemaFromRequest(request: Request): string | null {
  try {
    const cookieHeader = request.headers.get('cookie')
    if (!cookieHeader) {
      console.warn('No cookie header found in request');
      return null;
    }
    
    const cookies = cookieHeader.split(';')
    const schemaCookie = cookies.find(cookie => cookie.trim().startsWith('user_schema='))
    
    if (!schemaCookie) {
      console.warn('No user_schema cookie found in request');
      return null;
    }
    
    const schemaValue = schemaCookie.split('=')[1]?.trim()
    
    if (!schemaValue) {
      console.warn('Empty user_schema cookie value');
      return null;
    }
    
    // Basic validation of schema name
    if (!/^[a-zA-Z_][a-zA-Z0-9_]*$/.test(schemaValue)) {
      console.warn('Invalid schema name format in request:', schemaValue);
      return null;
    }
    
    return schemaValue;
  } catch (error) {
    console.error('Error parsing user schema from request cookies:', error);
    return null;
  }
}

// For API routes that can handle cookies synchronously
export const createSupabaseForApiRoute = (request: Request) => {
  const userSchema = getUserSchemaFromRequest(request)
  
  if (!userSchema) {
    throw new Error('User schema not found in request. User must be logged in and have a schema assigned.')
  }
  
  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        const cookieHeader = request.headers.get('cookie')
        if (!cookieHeader) return []
        
        return parseCookieHeader(cookieHeader)
      },
      setAll(/* cookiesToSet */) {
        // In API routes, you'll need to handle setting cookies in the response
        // This is typically done in the route handler itself
      },
    },
    db: {
      schema: userSchema
    }
  })
}

/** Split a Cookie header into name/value pairs (values may themselves contain "="). */
function parseCookieHeader(cookieHeader: string): { name: string; value: string }[] {
  return cookieHeader
    .split(';')
    .map(part => part.trim())
    .filter(Boolean)
    .map(part => {
      const i = part.indexOf('=')
      return i === -1 ? { name: part, value: '' } : { name: part.slice(0, i), value: part.slice(i + 1) }
    })
}

/**
 * Session-aware client for routes that only need the logged-in user and the
 * public schema (e.g. public.user_schema). Unlike createSupabaseForApiRoute it
 * does not need the user_schema cookie.
 */
export const createSupabaseAuthClient = (request: Request) => {
  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll() {
        const cookieHeader = request.headers.get('cookie')
        return cookieHeader ? parseCookieHeader(cookieHeader) : []
      },
      setAll() {
        // Session refresh cookies are written by middleware.
      },
    },
    db: {
      schema: 'public'
    }
  })
}

// No default schema export - all schemas must come from user_schema table