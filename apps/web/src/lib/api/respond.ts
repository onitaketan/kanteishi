import { NextResponse } from 'next/server';

/** /v1 API 共通エラー形(§12.1)。 */
export function apiError(status: number, error: string, message?: string) {
  return NextResponse.json({ error, ...(message ? { message } : {}) }, { status });
}

export const unauthorized = () => apiError(401, 'unauthorized', 'ログインが必要です');
export const notFound = () => apiError(404, 'not_found');
