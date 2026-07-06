import { createClient, type SupabaseClient } from '@supabase/supabase-js';

/**
 * サーバー専用クライアント(service_role)。
 * 台帳RPC・調査状態遷移・catalog書き込みはこのクライアント経由のみ。
 * クライアントサイドへは絶対に露出しないこと。
 */
let admin: SupabaseClient | null = null;

export function supabaseAdmin(): SupabaseClient {
  if (admin) return admin;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) {
    throw new Error('NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY が未設定です');
  }
  admin = createClient(url, key, { auth: { persistSession: false } });
  return admin;
}
