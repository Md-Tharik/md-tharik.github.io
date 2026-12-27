import { createClient } from 'npm:@supabase/supabase-js@2.49.4';
import { createRemoteJWKSet, jwtVerify } from 'npm:jose@5.9.6';

const FIREBASE_PROJECT_ID = 'minstagram-e5f2d';
const FIREBASE_ISSUER = `https://securetoken.google.com/${FIREBASE_PROJECT_ID}`;
const FIREBASE_JWKS = createRemoteJWKSet(
  new URL('https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com'),
);

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const SUPABASE_SERVICE_ROLE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const STORAGE_BUCKET = 'posts';
const MAX_IMAGE_BYTES = 5 * 1024 * 1024; // 5 MB binary max

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_UID_RE = /^[A-Za-z0-9:_-]{1,128}$/;
const HANDLE_RE = /^@?[a-zA-Z0-9._-]{1,48}$/;
const HTTPS_URL_RE = /^https:\/\/[^\s<>"]+$/i;

const ALLOWED_ORIGINS = new Set([
  'https://mohamedtharik.in',
  'https://www.mohamedtharik.in',
  'https://md-tharik.github.io',
]);

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') ?? '';
  const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin);
  const allowOrigin = ALLOWED_ORIGINS.has(origin) || isLocal ? origin : 'https://mohamedtharik.in';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  };
}

function jsonRes(req: Request, body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...corsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

function errRes(req: Request, message: string, status = 400): Response {
  return jsonRes(req, { error: message }, status);
}

function isValidUid(uid: unknown): uid is string {
  return typeof uid === 'string' && SAFE_UID_RE.test(uid) && !uid.includes('__') && !uid.includes('/');
}

function normalizeHandle(raw: unknown, fallback = 'member'): string {
  const stripped = String(raw ?? '').trim().replace(/@+/g, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  const safeFallback = String(fallback).replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48) || 'member';
  const body = (stripped.length >= 1 ? stripped : safeFallback).slice(0, 48);
  return '@' + body;
}

function safePhotoUrl(raw: unknown): string {
  const s = String(raw ?? '').trim();
  return s && s.length <= 500 && HTTPS_URL_RE.test(s) ? s : '';
}

function safeDisplayName(raw: unknown, fallback = 'Member'): string {
  const s = String(raw ?? '').trim().slice(0, 80);
  return s || fallback.slice(0, 80) || 'Member';
}

function detectImageType(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

interface VerifiedFirebaseUser {
  uid: string;
  name: string;
  handleSeed: string;
  picture: string;
}

async function verifyFirebaseToken(req: Request): Promise<VerifiedFirebaseUser | null> {
  const header = req.headers.get('authorization') ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header.trim());
  if (!match) return null;
  const token = match[1].trim();
  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, FIREBASE_JWKS, {
      issuer: FIREBASE_ISSUER,
      audience: FIREBASE_PROJECT_ID,
      algorithms: ['RS256'],
    });
    const uid = payload.sub;
    if (!isValidUid(uid)) return null;
    const rawEmail = typeof payload.email === 'string' ? payload.email : '';
    const emailPrefix = rawEmail.includes('@') ? rawEmail.split('@')[0] : '';
    const name = safeDisplayName(payload.name ?? emailPrefix, 'Member');
    const handleSeed = emailPrefix || name.toLowerCase() || 'member';
    const picture = safePhotoUrl(payload.picture);
    return { uid, name, handleSeed, picture };
  } catch {
    return null;
  }
}

const admin = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

async function getOrCreateProfile(fbUser: VerifiedFirebaseUser) {
  const { data: existing, error } = await admin
    .from('profiles')
    .select('*')
    .eq('uid', fbUser.uid)
    .maybeSingle();

  if (error) throw error;
  if (existing) return existing;

  const initial = {
    uid: fbUser.uid,
    display_name: fbUser.name,
    handle: normalizeHandle(fbUser.handleSeed),
    photo_url: fbUser.picture,
    bio: '',
    post_count: 0,
    certified_minstagrammer: false,
    celebrity_count: 0,
    mint_verified: false,
  };
  const { data: inserted, error: insertErr } = await admin
    .from('profiles')
    .insert(initial)
    .select('*')
    .single();
  if (insertErr) throw insertErr;
  return inserted;
}

async function getActualPostCount(uid: string): Promise<number> {
  const { count, error } = await admin
    .from('posts')
    .select('id', { count: 'exact', head: true })
    .eq('uid', uid);
  if (error) throw error;
  return count ?? 0;
}

function getConvId(a: string, b: string): { id: string; participantA: string; participantB: string } {
  const [participantA, participantB] = [a, b].sort();
  return { id: `${participantA}__${participantB}`, participantA, participantB };
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: corsHeaders(req) });
  }
  if (req.method !== 'POST') {
    return errRes(req, 'Method not allowed.', 405);
  }
  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    return errRes(req, 'Server configuration missing.', 500);
  }

  const fbUser = await verifyFirebaseToken(req);
  if (!fbUser) {
    return errRes(req, 'Invalid or missing Firebase ID token.', 401);
  }

  const contentType = req.headers.get('content-type') ?? '';

  try {
    // ---------------------------------------------------------
    // Multipart binary photo upload (NO base64!)
    // ---------------------------------------------------------
    if (contentType.toLowerCase().includes('multipart/form-data')) {
      const form = await req.formData();
      const file = form.get('file');
      if (!(file instanceof File)) {
        return errRes(req, 'Missing image file.', 400);
      }
      if (file.size === 0 || file.size > MAX_IMAGE_BYTES) {
        return errRes(req, 'Photo must be between 1 byte and 5 MB.', 400);
      }
      const bytes = new Uint8Array(await file.arrayBuffer());
      const detected = detectImageType(bytes);
      if (!detected) {
        return errRes(req, 'Only valid JPEG, PNG, or WebP photos are allowed.', 400);
      }
      const caption = String(form.get('caption') ?? '').trim().slice(0, 220);

      const profile = await getOrCreateProfile(fbUser);
      const currentCount = await getActualPostCount(fbUser.uid);
      const nextCount = currentCount + 1;
      const isThirdPost = nextCount === 3 && !profile.certified_minstagrammer;

      const imagePath = `${fbUser.uid}/${crypto.randomUUID()}.${detected.ext}`;
      const { error: uploadErr } = await admin.storage
        .from(STORAGE_BUCKET)
        .upload(imagePath, bytes, {
          contentType: detected.mime,
          cacheControl: '31536000',
          upsert: false,
        });
      if (uploadErr) {
        return errRes(req, `Storage upload failed: ${uploadErr.message}`, 500);
      }

      const { data: pubUrlData } = admin.storage.from(STORAGE_BUCKET).getPublicUrl(imagePath);
      const imageUrl = pubUrlData.publicUrl;

      const { data: post, error: postErr } = await admin
        .from('posts')
        .insert({
          uid: fbUser.uid,
          image_path: imagePath,
          image_url: imageUrl,
          caption,
          is_certified_post: isThirdPost,
          verified: Boolean(profile.mint_verified),
        })
        .select('*')
        .single();

      if (postErr) {
        await admin.storage.from(STORAGE_BUCKET).remove([imagePath]);
        return errRes(req, `Could not save post: ${postErr.message}`, 500);
      }

      const updatedCertified = Boolean(profile.certified_minstagrammer || nextCount >= 3);
      const { data: updatedProfile } = await admin
        .from('profiles')
        .update({
          post_count: Math.min(10000, nextCount),
          certified_minstagrammer: updatedCertified,
          updated_at: new Date().toISOString(),
        })
        .eq('uid', fbUser.uid)
        .select('*')
        .single();

      return jsonRes(req, {
        post,
        profile: updatedProfile ?? profile,
        isThirdPost,
      }, 201);
    }

    // ---------------------------------------------------------
    // JSON actions
    // ---------------------------------------------------------
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return errRes(req, 'Invalid JSON body.', 400);
    }
    const action = String(body.action ?? '');

    if (action === 'sync_profile') {
      const existing = await getOrCreateProfile(fbUser);
      const updates: Record<string, unknown> = {
        updated_at: new Date().toISOString(),
      };

      if (body.displayName !== undefined) {
        const name = String(body.displayName).trim();
        if (!name || name.length > 80) return errRes(req, 'Display name must be 1–80 characters.', 400);
        updates.display_name = name;
      }
      if (body.handle !== undefined) {
        const raw = String(body.handle).trim().replace(/^@+/, '');
        if (!HANDLE_RE.test(raw)) {
          return errRes(req, 'Username may only use letters, numbers, dots, underscores, or dashes (1–48 chars).', 400);
        }
        updates.handle = '@' + raw;
      }
      if (body.bio !== undefined) {
        updates.bio = String(body.bio).trim().slice(0, 160);
      }
      if (body.photoURL !== undefined) {
        updates.photo_url = safePhotoUrl(body.photoURL);
      }
      if (body.celebrityCount !== undefined) {
        const n = Math.max(0, Math.min(100, Math.floor(Number(body.celebrityCount) || 0)));
        const nextCel = Math.max(Number(existing.celebrity_count ?? 0), n);
        updates.celebrity_count = nextCel;
        if (nextCel >= 100) updates.mint_verified = true;
      }
      if (body.mintVerified === true) {
        const cel = Number((updates.celebrity_count ?? existing.celebrity_count) || 0);
        if (cel >= 100 || existing.mint_verified) {
          updates.mint_verified = true;
          updates.celebrity_count = 100;
        }
      }

      const actualCount = await getActualPostCount(fbUser.uid);
      updates.post_count = Math.min(10000, actualCount);
      updates.certified_minstagrammer = Boolean(existing.certified_minstagrammer || actualCount >= 3);

      const { data: profile, error } = await admin
        .from('profiles')
        .update(updates)
        .eq('uid', fbUser.uid)
        .select('*')
        .single();
      if (error) throw error;
      return jsonRes(req, { profile });
    }

    if (action === 'update_caption') {
      const postId = String(body.postId ?? '');
      if (!UUID_RE.test(postId)) return errRes(req, 'Invalid postId.', 400);
      const caption = String(body.caption ?? '').trim().slice(0, 220);

      const { data: post } = await admin.from('posts').select('uid').eq('id', postId).maybeSingle();
      if (!post) return errRes(req, 'Post not found.', 404);
      if (post.uid !== fbUser.uid) return errRes(req, 'Forbidden.', 403);

      const { data: updated, error } = await admin
        .from('posts')
        .update({ caption })
        .eq('id', postId)
        .select('*')
        .single();
      if (error) throw error;
      return jsonRes(req, { post: updated });
    }

    if (action === 'delete_post') {
      const postId = String(body.postId ?? '');
      if (!UUID_RE.test(postId)) return errRes(req, 'Invalid postId.', 400);

      const { data: post } = await admin.from('posts').select('uid, image_path').eq('id', postId).maybeSingle();
      if (!post) return errRes(req, 'Post not found.', 404);
      if (post.uid !== fbUser.uid) return errRes(req, 'Forbidden.', 403);

      const { error: delErr } = await admin.from('posts').delete().eq('id', postId);
      if (delErr) throw delErr;

      if (post.image_path) {
        await admin.storage.from(STORAGE_BUCKET).remove([post.image_path]);
      }

      const actualCount = await getActualPostCount(fbUser.uid);
      await admin
        .from('profiles')
        .update({ post_count: Math.min(10000, actualCount), updated_at: new Date().toISOString() })
        .eq('uid', fbUser.uid);

      return jsonRes(req, { deleted: true, postCount: actualCount });
    }

    if (action === 'toggle_like') {
      const postId = String(body.postId ?? '');
      if (!UUID_RE.test(postId)) return errRes(req, 'Invalid postId.', 400);
      await getOrCreateProfile(fbUser);

      const { data: post } = await admin.from('posts').select('id').eq('id', postId).maybeSingle();
      if (!post) return errRes(req, 'Post not found.', 404);

      if (body.like) {
        const { error } = await admin
          .from('post_likes')
          .upsert({ post_id: postId, uid: fbUser.uid }, { onConflict: 'post_id,uid', ignoreDuplicates: true });
        if (error) throw error;
      } else {
        const { error } = await admin
          .from('post_likes')
          .delete()
          .eq('post_id', postId)
          .eq('uid', fbUser.uid);
        if (error) throw error;
      }
      return jsonRes(req, { ok: true });
    }

    if (action === 'add_comment') {
      const postId = String(body.postId ?? '');
      const text = String(body.text ?? '').trim().slice(0, 300);
      if (!UUID_RE.test(postId)) return errRes(req, 'Invalid postId.', 400);
      if (!text) return errRes(req, 'Comment cannot be empty.', 400);

      await getOrCreateProfile(fbUser);
      const { data: post } = await admin.from('posts').select('id').eq('id', postId).maybeSingle();
      if (!post) return errRes(req, 'Post not found.', 404);

      const { data: comment, error } = await admin
        .from('comments')
        .insert({ post_id: postId, uid: fbUser.uid, text })
        .select('*')
        .single();
      if (error) throw error;
      return jsonRes(req, { comment }, 201);
    }

    if (action === 'delete_comment') {
      const commentId = String(body.commentId ?? '');
      if (!UUID_RE.test(commentId)) return errRes(req, 'Invalid commentId.', 400);

      const { data: comment } = await admin
        .from('comments')
        .select('id, uid, post_id')
        .eq('id', commentId)
        .maybeSingle();
      if (!comment) return errRes(req, 'Comment not found.', 404);

      let allowed = comment.uid === fbUser.uid;
      if (!allowed) {
        const { data: parentPost } = await admin
          .from('posts')
          .select('uid')
          .eq('id', comment.post_id)
          .maybeSingle();
        allowed = Boolean(parentPost && parentPost.uid === fbUser.uid);
      }
      if (!allowed) return errRes(req, 'Forbidden.', 403);

      const { error } = await admin.from('comments').delete().eq('id', commentId);
      if (error) throw error;
      return jsonRes(req, { deleted: true });
    }

    if (action === 'toggle_follow') {
      const targetUid = String(body.targetUid ?? '');
      if (!isValidUid(targetUid)) return errRes(req, 'Invalid targetUid.', 400);
      if (targetUid === fbUser.uid) return errRes(req, 'You cannot follow yourself.', 400);

      await getOrCreateProfile(fbUser);
      const { data: target } = await admin.from('profiles').select('uid').eq('uid', targetUid).maybeSingle();
      if (!target) return errRes(req, 'User not found.', 404);

      if (body.follow) {
        const { error } = await admin
          .from('follows')
          .upsert(
            { follower_uid: fbUser.uid, target_uid: targetUid },
            { onConflict: 'follower_uid,target_uid', ignoreDuplicates: true },
          );
        if (error) throw error;
      } else {
        const { error } = await admin
          .from('follows')
          .delete()
          .eq('follower_uid', fbUser.uid)
          .eq('target_uid', targetUid);
        if (error) throw error;
      }
      return jsonRes(req, { ok: true });
    }

    if (action === 'list_saved') {
      const { data, error } = await admin
        .from('saved_posts')
        .select('post_id')
        .eq('uid', fbUser.uid);
      if (error) throw error;
      return jsonRes(req, { postIds: (data ?? []).map((r) => r.post_id) });
    }

    if (action === 'toggle_save') {
      const postId = String(body.postId ?? '');
      if (!UUID_RE.test(postId)) return errRes(req, 'Invalid postId.', 400);
      await getOrCreateProfile(fbUser);

      if (body.save) {
        const { data: post } = await admin.from('posts').select('id').eq('id', postId).maybeSingle();
        if (!post) return errRes(req, 'Post not found.', 404);
        const { error } = await admin
          .from('saved_posts')
          .upsert({ uid: fbUser.uid, post_id: postId }, { onConflict: 'uid,post_id', ignoreDuplicates: true });
        if (error) throw error;
      } else {
        const { error } = await admin
          .from('saved_posts')
          .delete()
          .eq('uid', fbUser.uid)
          .eq('post_id', postId);
        if (error) throw error;
      }
      return jsonRes(req, { ok: true });
    }

    if (action === 'list_conversations') {
      const { data, error } = await admin
        .from('conversations')
        .select('*')
        .or(`participant_a.eq.${fbUser.uid},participant_b.eq.${fbUser.uid}`)
        .order('updated_at', { ascending: false })
        .limit(100);
      if (error) throw error;
      return jsonRes(req, { conversations: data ?? [] });
    }

    if (action === 'list_messages') {
      const peerUid = String(body.peerUid ?? '');
      if (!isValidUid(peerUid) || peerUid === fbUser.uid) return errRes(req, 'Invalid peerUid.', 400);
      const { id: convId } = getConvId(fbUser.uid, peerUid);

      const { data: conv } = await admin
        .from('conversations')
        .select('id, participant_a, participant_b')
        .eq('id', convId)
        .maybeSingle();
      if (!conv) return jsonRes(req, { messages: [] });
      if (conv.participant_a !== fbUser.uid && conv.participant_b !== fbUser.uid) {
        return errRes(req, 'Forbidden.', 403);
      }

      const { data, error } = await admin
        .from('messages')
        .select('*')
        .eq('conversation_id', convId)
        .order('created_at', { ascending: true })
        .limit(150);
      if (error) throw error;
      return jsonRes(req, { messages: data ?? [] });
    }

    if (action === 'send_message') {
      const peerUid = String(body.peerUid ?? '');
      const text = String(body.text ?? '').trim().slice(0, 500);
      if (!isValidUid(peerUid) || peerUid === fbUser.uid) return errRes(req, 'Invalid peerUid.', 400);
      if (!text) return errRes(req, 'Message cannot be empty.', 400);

      await getOrCreateProfile(fbUser);
      const { data: peer } = await admin.from('profiles').select('uid').eq('uid', peerUid).maybeSingle();
      if (!peer) return errRes(req, 'Recipient not found.', 404);

      const { id: convId, participantA, participantB } = getConvId(fbUser.uid, peerUid);
      const nowIso = new Date().toISOString();

      const { error: convErr } = await admin.from('conversations').upsert({
        id: convId,
        participant_a: participantA,
        participant_b: participantB,
        last_message: text,
        last_sender_uid: fbUser.uid,
        updated_at: nowIso,
      }, { onConflict: 'id' });
      if (convErr) throw convErr;

      const { data: message, error: msgErr } = await admin
        .from('messages')
        .insert({
          conversation_id: convId,
          sender_uid: fbUser.uid,
          text,
        })
        .select('*')
        .single();
      if (msgErr) throw msgErr;

      return jsonRes(req, { conversationId: convId, message }, 201);
    }

    return errRes(req, `Unknown action: ${action}`, 400);
  } catch (err) {
    let msg = 'Unexpected server error.';
    if (err instanceof Error && err.message) {
      msg = err.message;
    } else if (err && typeof err === 'object' && 'message' in err && typeof (err as { message: unknown }).message === 'string') {
      const e = err as { code?: string; message: string; details?: string };
      msg = e.code ? `${e.message} (${e.code})` : e.message;
    }
    console.error('[minstagram-api error]', msg, err);
    return errRes(req, msg, 500);
  }
});
