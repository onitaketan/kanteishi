import { cookies } from 'next/headers';
import { createServerClient, type CookieOptions } from '@supabase/ssr';
import type { SupabaseClient, User } from '@supabase/supabase-js';

type CookieToSet = { name: string; value: string; options: CookieOptions };

/**
 * ユーザーセッション(cookie)を持つサーバー用クライアント。
 * /v1 APIの所有者操作はこのクライアント経由 = RLS(§17.2)がDBレベルで強制される。
 * service_role が必要な管理操作のみ admin.ts を使う。
 */
export function supabaseServer(): SupabaseClient {
  const cookieStore = cookies();
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => cookieStore.getAll(),
        setAll: (cookiesToSet: CookieToSet[]) => {
          try {
            cookiesToSet.forEach(({ name, value, options }) => cookieStore.set(name, value, options));
          } catch {
            // Server Component からの呼び出しでは set 不可(middlewareがリフレッシュを担う)
          }
        },
      },
    },
  );
}

/** 認証必須APIの共通ヘルパー。未認証なら null。 */
export async function getAuthedUser(db: SupabaseClient): Promise<User | null> {
  const {
    data: { user },
  } = await db.auth.getUser();
  return user;
}
