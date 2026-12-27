-- =========================================================
-- Minstagram — Supabase Postgres Schema, RLS & Storage Bucket
-- Firebase ONLY handles Google Sign-In Auth.
-- All images live in Supabase Storage (`posts` bucket, binary files).
-- All writes & private reads go through verified Edge Function `minstagram-api`.
-- =========================================================

-- 1. Storage bucket for real binary photo uploads (public CDN read, no blanket listing)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'posts',
  'posts',
  true,
  5242880,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- 2. Public non-PII profiles (never store email!)
CREATE TABLE IF NOT EXISTS public.profiles (
  uid text PRIMARY KEY CHECK (char_length(uid) BETWEEN 1 AND 128 AND uid !~ '(__|/)'),
  display_name text NOT NULL CHECK (char_length(btrim(display_name)) BETWEEN 1 AND 80),
  handle text NOT NULL CHECK (char_length(handle) BETWEEN 2 AND 50 AND handle ~ '^@?[a-zA-Z0-9._-]+$'),
  photo_url text NOT NULL DEFAULT '' CHECK (photo_url = '' OR (char_length(photo_url) <= 500 AND photo_url ~ '^https://[^\s<>"]+$')),
  bio text NOT NULL DEFAULT '' CHECK (char_length(bio) <= 160),
  post_count integer NOT NULL DEFAULT 0 CHECK (post_count BETWEEN 0 AND 10000),
  certified_minstagrammer boolean NOT NULL DEFAULT false,
  celebrity_count integer NOT NULL DEFAULT 0 CHECK (celebrity_count BETWEEN 0 AND 100),
  mint_verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 3. Public photo posts (binary image stored in Supabase Storage `posts` bucket)
CREATE TABLE IF NOT EXISTS public.posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  image_path text NOT NULL CHECK (char_length(image_path) BETWEEN 1 AND 300),
  image_url text NOT NULL CHECK (char_length(image_url) <= 600 AND image_url ~ '^https://[^\s<>"]+$'),
  caption text NOT NULL DEFAULT '' CHECK (char_length(caption) <= 220),
  is_certified_post boolean NOT NULL DEFAULT false,
  verified boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS posts_created_at_idx ON public.posts (created_at DESC);
CREATE INDEX IF NOT EXISTS posts_uid_created_at_idx ON public.posts (uid, created_at DESC);

-- 4. Public post likes
CREATE TABLE IF NOT EXISTS public.post_likes (
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (post_id, uid)
);

CREATE INDEX IF NOT EXISTS post_likes_uid_idx ON public.post_likes (uid);

-- 5. Public post comments
CREATE TABLE IF NOT EXISTS public.comments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 300),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS comments_post_created_idx ON public.comments (post_id, created_at ASC);
CREATE INDEX IF NOT EXISTS comments_uid_idx ON public.comments (uid);

-- 6. Public follow graph edges
CREATE TABLE IF NOT EXISTS public.follows (
  follower_uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  target_uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (follower_uid, target_uid),
  CHECK (follower_uid <> target_uid)
);

CREATE INDEX IF NOT EXISTS follows_target_uid_idx ON public.follows (target_uid);

-- 7. PRIVATE saved bookmarks (strictly Edge-Function-only via verified Firebase JWT)
CREATE TABLE IF NOT EXISTS public.saved_posts (
  uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  post_id uuid NOT NULL REFERENCES public.posts(id) ON DELETE CASCADE,
  saved_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (uid, post_id)
);

CREATE INDEX IF NOT EXISTS saved_posts_post_id_idx ON public.saved_posts (post_id);

-- 8. PRIVATE 1-on-1 conversations (strictly Edge-Function-only)
CREATE TABLE IF NOT EXISTS public.conversations (
  id text PRIMARY KEY,
  participant_a text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  participant_b text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  last_message text NOT NULL DEFAULT '' CHECK (char_length(last_message) <= 500),
  last_sender_uid text NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK (participant_a < participant_b),
  CHECK (id = participant_a || '__' || participant_b),
  CHECK (last_sender_uid = participant_a OR last_sender_uid = participant_b)
);

CREATE INDEX IF NOT EXISTS conversations_pa_updated_idx ON public.conversations (participant_a, updated_at DESC);
CREATE INDEX IF NOT EXISTS conversations_pb_updated_idx ON public.conversations (participant_b, updated_at DESC);

-- 9. PRIVATE DM messages (strictly Edge-Function-only)
CREATE TABLE IF NOT EXISTS public.messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id text NOT NULL REFERENCES public.conversations(id) ON DELETE CASCADE,
  sender_uid text NOT NULL REFERENCES public.profiles(uid) ON DELETE CASCADE,
  text text NOT NULL CHECK (char_length(btrim(text)) BETWEEN 1 AND 500),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS messages_conv_created_idx ON public.messages (conversation_id, created_at ASC);
CREATE INDEX IF NOT EXISTS messages_sender_idx ON public.messages (sender_uid);

-- =========================================================
-- Row Level Security (enabled on EVERY table in public)
-- =========================================================
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.post_likes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.comments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.follows ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.saved_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.conversations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.messages ENABLE ROW LEVEL SECURITY;

-- Revoke all direct writes from client roles; grant SELECT only on public non-PII tables
REVOKE ALL ON public.profiles, public.posts, public.post_likes, public.comments, public.follows,
              public.saved_posts, public.conversations, public.messages
  FROM anon, authenticated;

GRANT SELECT ON public.profiles, public.posts, public.post_likes, public.comments, public.follows
  TO anon, authenticated;

-- Explicitly grant full DML access to service_role for the verified Edge Function `minstagram-api`
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.profiles, public.posts, public.post_likes, public.comments, public.follows,
  public.saved_posts, public.conversations, public.messages
  TO service_role;

-- Explicit public SELECT policies
DROP POLICY IF EXISTS "Public read profiles" ON public.profiles;
CREATE POLICY "Public read profiles" ON public.profiles
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read posts" ON public.posts;
CREATE POLICY "Public read posts" ON public.posts
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read post_likes" ON public.post_likes;
CREATE POLICY "Public read post_likes" ON public.post_likes
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read comments" ON public.comments;
CREATE POLICY "Public read comments" ON public.comments
  FOR SELECT TO anon, authenticated USING (true);

DROP POLICY IF EXISTS "Public read follows" ON public.follows;
CREATE POLICY "Public read follows" ON public.follows
  FOR SELECT TO anon, authenticated USING (true);

-- Explicitly deny all direct client access on private tables (saved_posts, conversations, messages)
-- (Zero permissive policies + revoked privileges = strictly denied except service_role inside Edge Function.)

-- =========================================================
-- Realtime Publication (PUBLIC tables ONLY — never DMs or saved!)
-- =========================================================
DO $$
DECLARE
  tbl text;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['profiles', 'posts', 'post_likes', 'comments', 'follows']
  LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM pg_publication_tables
      WHERE pubname = 'supabase_realtime'
        AND schemaname = 'public'
        AND tablename = tbl
    ) THEN
      EXECUTE format('ALTER PUBLICATION supabase_realtime ADD TABLE public.%I', tbl);
    END IF;
  END LOOP;
END $$;
