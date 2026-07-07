'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { supabaseBrowser } from '@/lib/supabase/browser';

/**
 * A-03 ログイン/登録 — メール+パスワード / Google / ゲスト(匿名)。
 * ゲスト引継ぎ: 匿名セッション中にメール登録すると同一user_idのまま本登録に昇格し、
 * 撮影済みデータ(artifacts/media)はそのまま引き継がれる(§設計計画 Issue#6)。
 */
function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const next = params.get('next') ?? '/';

  const [mode, setMode] = useState<'signin' | 'signup'>('signin');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(
    params.get('error') === 'auth_callback_failed' ? 'ログインに失敗しました。もう一度お試しください。' : null,
  );
  const [isGuestSession, setIsGuestSession] = useState(false);

  useEffect(() => {
    void supabaseBrowser()
      .auth.getUser()
      .then(({ data }) => setIsGuestSession(Boolean(data.user?.is_anonymous)));
  }, []);

  const withBusy = useCallback(async (fn: () => Promise<string | null>) => {
    setBusy(true);
    setMessage(null);
    try {
      const err = await fn();
      if (err) setMessage(err);
      return err === null;
    } finally {
      setBusy(false);
    }
  }, []);

  const onEmailSubmit = async () => {
    const db = supabaseBrowser();
    const ok = await withBusy(async () => {
      if (isGuestSession) {
        // ゲスト→本登録: 同一ユーザーIDのままemail/passwordを付与(データ引継ぎ)
        const { error: emailErr } = await db.auth.updateUser({ email });
        if (emailErr) return emailErr.message;
        const { error: passErr } = await db.auth.updateUser({ password });
        if (passErr) return passErr.message;
        setMessage('確認メールを送信しました。メール内のリンクで本登録が完了します(データは引き継がれます)。');
        return null;
      }
      if (mode === 'signup') {
        const { data, error } = await db.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
        });
        if (error) return error.message;
        if (!data.session) {
          setMessage('確認メールを送信しました。メール内のリンクから登録を完了してください。');
          return null;
        }
      } else {
        const { error } = await db.auth.signInWithPassword({ email, password });
        if (error) return error.message === 'Invalid login credentials' ? 'メールアドレスまたはパスワードが違います' : error.message;
      }
      router.push(next);
      router.refresh();
      return null;
    });
    return ok;
  };

  const onGoogle = () =>
    withBusy(async () => {
      const { error } = await supabaseBrowser().auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: `${location.origin}/auth/callback?next=${encodeURIComponent(next)}` },
      });
      return error ? error.message : null;
    });

  const onGuest = () =>
    withBusy(async () => {
      const { error } = await supabaseBrowser().auth.signInAnonymously();
      if (error) {
        return error.message.includes('disabled')
          ? 'ゲスト利用は現在準備中です。メールで登録してください。'
          : error.message;
      }
      router.push(next);
      router.refresh();
      return null;
    });

  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col px-6 py-10">
      <header className="mb-8">
        <h1 className="text-2xl font-bold tracking-wide">鑑定士</h1>
        <p className="mt-1 text-sm opacity-70">
          {isGuestSession ? 'ゲストデータを引き継いで本登録' : 'ログイン / 新規登録'}
        </p>
      </header>

      {!isGuestSession && (
        <div className="mb-6 flex rounded-xl bg-white/60 p-1 text-sm">
          {(['signin', 'signup'] as const).map((m) => (
            <button
              key={m}
              onClick={() => setMode(m)}
              className={`flex-1 rounded-lg py-2 transition ${mode === m ? 'bg-ink text-parchment' : 'opacity-60'}`}
            >
              {m === 'signin' ? 'ログイン' : '新規登録'}
            </button>
          ))}
        </div>
      )}

      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void onEmailSubmit();
        }}
      >
        <input
          type="email"
          required
          autoComplete="email"
          placeholder="メールアドレス"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          className="rounded-xl border border-ink/20 bg-white/80 px-4 py-3 text-sm"
        />
        <input
          type="password"
          required
          minLength={8}
          autoComplete={mode === 'signup' || isGuestSession ? 'new-password' : 'current-password'}
          placeholder="パスワード(8文字以上)"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          className="rounded-xl border border-ink/20 bg-white/80 px-4 py-3 text-sm"
        />
        <button
          type="submit"
          disabled={busy}
          className="rounded-xl bg-ink py-3 text-sm font-semibold text-parchment disabled:opacity-50"
        >
          {busy ? '処理中…' : isGuestSession ? 'メールを登録して引き継ぐ' : mode === 'signin' ? 'ログイン' : '登録する'}
        </button>
      </form>

      <div className="my-6 flex items-center gap-3 text-xs opacity-40">
        <span className="h-px flex-1 bg-ink/30" />
        または
        <span className="h-px flex-1 bg-ink/30" />
      </div>

      <button
        onClick={() => void onGoogle()}
        disabled={busy}
        className="rounded-xl border border-ink/20 bg-white/80 py-3 text-sm font-semibold disabled:opacity-50"
      >
        Googleで続ける
      </button>

      {!isGuestSession && (
        <button onClick={() => void onGuest()} disabled={busy} className="mt-3 py-2 text-sm underline opacity-70">
          登録せずゲストで試す
        </button>
      )}

      {message && <p className="mt-6 rounded-xl bg-white/60 p-4 text-sm">{message}</p>}

      <footer className="mt-auto pt-10 text-center text-[11px] leading-relaxed opacity-40">
        調査は中立的な情報整理であり、査定額・真贋を保証するものではありません
      </footer>
    </main>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
