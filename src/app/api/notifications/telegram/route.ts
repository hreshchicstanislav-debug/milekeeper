import { createAdminClient } from '@/lib/supabase/adminClient';
import { hash, live, matches } from '@/lib/notifications/server';

export async function POST(req: Request) {
  if (!live() || !matches(process.env.MK_WEBHOOK_SECRET, req.headers.get('x-telegram-bot-api-secret-token')))
    return new Response(null, { status: 403 });
  const update = await req.json().catch(() => null);
  const msg = update?.message,
    chat = msg?.chat;
  const token = /^\/start ([\w-]{43})$/.exec(msg?.text)?.[1];
  if (
    token &&
    chat?.type === 'private' &&
    chat.id === msg.from?.id &&
    Number.isSafeInteger(chat.id) &&
    Number.isSafeInteger(update.update_id)
  ) {
    // One UPDATE both checks and consumes the challenge. No outbound reply.
    const { error } = await createAdminClient()
      .from('mk_telegram')
      .update({
        pending_id: chat.id,
        pending_name: String(chat.first_name ?? '').slice(0, 50),
        update_id: update.update_id,
        token_hash: null,
      })
      .eq('token_hash', hash(token))
      .gt('expires', new Date().toISOString())
      .is('pending_id', null);
    if (error && error.code !== '23505') return new Response(null, { status: 503 });
  }
  return new Response(null, { status: 204 });
}
