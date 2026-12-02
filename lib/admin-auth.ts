import { createSupabaseServerClient } from './supabase-server';

export async function requireAdmin(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) {
    return { response: Response.json({ error: 'Please sign in as an admin.' }, { status: 401 }) };
  }

  let supabase: ReturnType<typeof createSupabaseServerClient>;
  try {
    supabase = createSupabaseServerClient(token);
  } catch (error) {
    console.error('Admin database configuration error:', error);
    return { response: Response.json({ error: 'The admin dashboard is not configured.' }, { status: 503 }) };
  }

  const { data, error } = await supabase.auth.getUser(token);
  if (error || !data.user) {
    return { response: Response.json({ error: 'Your admin session has expired.' }, { status: 401 }) };
  }

  const { data: membership, error: membershipError } = await supabase
    .from('admin_users')
    .select('user_id')
    .eq('user_id', data.user.id)
    .maybeSingle();

  if (membershipError) {
    console.error('Admin access check failed:', membershipError);
    return { response: Response.json({ error: 'Could not verify admin access.' }, { status: 503 }) };
  }
  if (!membership) {
    return { response: Response.json({ error: 'Admin access is required.' }, { status: 403 }) };
  }

  return { supabase, userId: data.user.id };
}
