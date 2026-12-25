import { NextRequest, NextResponse } from 'next/server';
import { createManifest } from '@/lib/i18n/manifest';
import { callbackLocale } from '@/lib/i18n/routing';
export function GET(request: NextRequest) {
  const params = request.nextUrl.searchParams;
  return NextResponse.json(createManifest(callbackLocale(params.get('lang')), params.get('theme') === 'dark'), {
    headers: { 'Content-Type': 'application/manifest+json', 'Cache-Control': 'public, max-age=3600' },
  });
}
