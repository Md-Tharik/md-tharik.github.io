/* =========================================================
   Minstagram — Interactive Logic
   Firebase Google Auth + 3-Post Celebration + 100x Speech Gate
   + 10-Photo Scroll Lock
   ========================================================= */
import { initializeApp } from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  onAuthStateChanged
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js';

// Feature-detect Popover API; load polyfill only when missing.
if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
}

/* ---------- Firebase Auth (public web config) ---------- */
const firebaseConfig = {
  apiKey: 'AIzaSyCv9WzO2LODdrwe3HPuwaKQZPCWb2-ksms',
  authDomain: 'minstagram-e5f2d.firebaseapp.com',
  projectId: 'minstagram-e5f2d',
  storageBucket: 'minstagram-e5f2d.firebasestorage.app',
  messagingSenderId: '1006094647737',
  appId: '1:1006094647737:web:b7ea984a9b5b675a6d3668'
};

let auth = null;
let googleProvider = null;
try {
  const firebaseApp = initializeApp(firebaseConfig);
  auth = getAuth(firebaseApp);
  googleProvider = new GoogleAuthProvider();
} catch (err) {
  auth = null;
}

  /* ---------- Local Storage State ---------- */
  const STORAGE_KEY = 'minstagram_state_v1';
  const DEFAULT_STATE = {
    posts: [],               // { id, imageData, caption, createdAt, isCertifiedPost, likes, liked, saved }
    totalPostsCount: 0,      // monotonic count for badge trigger
    certifiedMinstagrammer: false,
    celebrityCount: 0,       // 0..100
    mintVerified: false,
    guestDismissedAuth: false,
    likesMap: {},            // static post id -> boolean
    savedMap: {},            // static post id -> boolean
    bannerDismissed: false
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return { ...DEFAULT_STATE, likesMap: {}, savedMap: {}, posts: [] };
      const parsed = JSON.parse(raw);
      return {
        ...DEFAULT_STATE,
        ...parsed,
        posts: Array.isArray(parsed.posts) ? parsed.posts : [],
        likesMap: parsed.likesMap && typeof parsed.likesMap === 'object' ? parsed.likesMap : {},
        savedMap: parsed.savedMap && typeof parsed.savedMap === 'object' ? parsed.savedMap : {}
      };
    } catch (err) {
      return { ...DEFAULT_STATE, likesMap: {}, savedMap: {}, posts: [] };
    }
  }

  let state = loadState();
  let memoryFallbackPosts = []; // used only if localStorage quota fills up
  let currentUser = null;       // Firebase auth user or null

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
      return true;
    } catch (err) {
      return false;
    }
  }

  /* ---------- Static 10-Photo Spoof Feed (ZERO videos) ---------- */
  const STORIES = [
    { user: 'server_bill', letter: 'S', text: 'AWS sent a thank-you card for banning MP4 uploads. Balance: $0.04.' },
    { user: 'touch_grass', letter: 'T', text: 'Reminder: plants exist outside your screen.' },
    { user: 'no_videos', letter: 'N', text: 'We ran out of money for video stories. Enjoy this gradient.' },
    { user: 'celebrity', letter: 'C', text: 'Say "I\'m a celebrity" 100 times in Profile to earn a crooked checkmark.' },
    { user: 'your_mom', letter: 'Y', text: 'Did you eat properly or just scroll 10 photos again?' }
  ];

  const STATIC_POSTS = [
    {
      id: 'sp-1',
      handle: 'touch_grass',
      subtitle: 'Outside (rare event) · 14m',
      avatar: 'T',
      image: './images/01-tracks.jpg',
      likes: 412,
      caption: 'Confirmed: trees are still green and the sun is online. Take notes before post #11.'
    },
    {
      id: 'sp-2',
      handle: 'definitely_coding',
      subtitle: 'Systems Architecture · 1h',
      avatar: 'D',
      image: './images/02-arch.jpg',
      likes: 1204,
      caption: 'Posting minimalist black-and-white geometry so everyone assumes I read books.'
    },
    {
      id: 'sp-3',
      handle: 'lawn_influencer',
      subtitle: 'Strictly Do Not Step · 2h',
      avatar: 'L',
      image: './images/03-lawn.jpg',
      likes: 889,
      caption: 'Found the exact grass you need to touch. Yes, it is better manicured than my sleep schedule.'
    },
    {
      id: 'sp-4',
      handle: 'sleep_schedule',
      subtitle: 'Broken Since 2022 · 3h',
      avatar: 'Z',
      image: './images/04-couch.jpg',
      likes: 5391,
      caption: 'POV: you actually opened Minstagram to say "I\'m a celebrity" 100 times from the couch.'
    },
    {
      id: 'sp-5',
      handle: 'server_bill',
      subtitle: 'Cloud Free Tier · 4h',
      avatar: 'S',
      image: './images/05-mist.jpg',
      likes: 763,
      caption: 'Actual photo of our cloud budget evaporating if we ever allow video uploads.'
    },
    {
      id: 'sp-6',
      handle: 'commute_poet',
      subtitle: 'Zero Reels Zone · 5h',
      avatar: 'C',
      image: './images/06-bike.jpg',
      likes: 215,
      caption: 'No dramatic slow-mo audio here. Just a guy biking past a mint-green window.'
    },
    {
      id: 'sp-7',
      handle: 'no_videos',
      subtitle: '4K JPEG Only · 7h',
      avatar: 'N',
      image: './images/07-river.jpg',
      likes: 1490,
      caption: 'This peaceful river view is brought to you by banning MP4s and saving real money.'
    },
    {
      id: 'sp-8',
      handle: 'pretend_botanist',
      subtitle: 'Soft Light Era · 9h',
      avatar: 'P',
      image: './images/08-bloom.jpg',
      likes: 3320,
      caption: 'One flower photo = legally allowed to put "photographer" in your bio.'
    },
    {
      id: 'sp-9',
      handle: 'minimalist_bro',
      subtitle: 'Deep Thoughts · 12h',
      avatar: 'M',
      image: './images/09-lily.jpg',
      likes: 944,
      caption: 'Negative space because my brain ran out of captions at 2 AM.'
    },
    {
      id: 'sp-10',
      handle: 'main_character',
      subtitle: 'Photo #10 of 10 · 1d',
      avatar: 'B',
      image: './images/10-fog.jpg',
      likes: 618,
      caption: 'Final photo before the Scroll Lock kicks in. Put the phone down and breathe.'
    }
  ];

  const LOCK_ROASTS = [
    'Go touch grass bro.',
    "We banned videos to save server costs. You're welcome.",
    '10 photos is enough for today. Call your mom.',
    'Even Instagram wants you to sleep right now.'
  ];

  let roastIndex = 0;
  let scrollLockDismissed = false;
  let highestPostSeen = 0;

  /* ---------- DOM References ---------- */
  const storiesStrip = document.getElementById('stories-strip');
  const userPostsList = document.getElementById('user-posts-list');
  const staticPostsList = document.getElementById('static-posts-list');
  const exploreGrid = document.getElementById('explore-grid');
  const exploreSearch = document.getElementById('explore-search');
  const profilePostsGrid = document.getElementById('profile-posts-grid');
  const profileEmpty = document.getElementById('profile-empty');
  const feedBlurZone = document.getElementById('feed-blur-zone');

  const authDialog = document.getElementById('auth-dialog');
  const createDialog = document.getElementById('create-dialog');
  const celebrationDialog = document.getElementById('celebration-dialog');
  const verifyDialog = document.getElementById('verify-dialog');
  const lockDialog = document.getElementById('lock-dialog');
  const infoDialog = document.getElementById('info-dialog');

  const toastEl = document.getElementById('toast');
  let toastTimer = null;

  /* ---------- Helpers ---------- */
  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = String(text);
    return node;
  }

  function showToast(msg, duration = 2800) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.hidden = true; }, duration);
  }

  function getDisplayProfile() {
    if (currentUser) {
      const name = currentUser.displayName || (currentUser.email ? currentUser.email.split('@')[0] : 'Google User');
      const emailPrefix = currentUser.email ? currentUser.email.split('@')[0] : 'minstagrammer';
      const handle = '@' + emailPrefix.toLowerCase().replace(/[^a-z0-9_.]/g, '_');
      const avatarUrl = currentUser.photoURL || '';
      const initial = name.trim().charAt(0).toUpperCase() || 'M';
      return { name, handle, avatarUrl, initial, signedIn: true };
    }
    return {
      name: 'Guest User',
      handle: '@definitely_not_famous',
      avatarUrl: '',
      initial: 'G',
      signedIn: false
    };
  }

  function createVerifiedBadge(large) {
    const span = el('span', 'mint-verified' + (large ? ' is-lg' : ''));
    span.title = 'Verified (Said "I\'m a celebrity" 100 times)';
    span.setAttribute('aria-label', 'Mint-Green Verified');
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '3.4');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    const path = document.createElementNS(svgNS, 'polyline');
    path.setAttribute('points', '20 6 9 17 4 12');
    svg.appendChild(path);
    span.appendChild(svg);
    return span;
  }

  function createCertBadge() {
    return el('span', 'cert-badge', '✦ Certified Minstagrammer');
  }

  function fillAvatarNode(node, profile) {
    node.textContent = '';
    if (profile.avatarUrl && /^https?:\/\//i.test(profile.avatarUrl)) {
      const img = document.createElement('img');
      img.src = profile.avatarUrl;
      img.alt = profile.name;
      img.referrerPolicy = 'no-referrer';
      img.addEventListener('error', () => {
        node.textContent = profile.initial;
      });
      node.appendChild(img);
    } else {
      node.textContent = profile.initial;
    }
  }

  function openDialog(dlg) {
    if (!dlg || dlg.open) return;
    dlg.showModal();
  }

  function closeDialog(dlg) {
    if (!dlg || !dlg.open) return;
    dlg.close();
  }

  /* ---------- Dialog Light-Dismiss Fallback (for Safari lacking closedby) ---------- */
  if (!('closedBy' in HTMLDialogElement.prototype)) {
    const isOutside = (e, dialog) => {
      const r = dialog.getBoundingClientRect();
      return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
    };
    document.querySelectorAll('dialog[closedby="any"]').forEach((dialog) => {
      let pressedOutside = false;
      dialog.addEventListener('pointerdown', (e) => { pressedOutside = isOutside(e, dialog); });
      dialog.addEventListener('pointerup', (e) => {
        if (pressedOutside && isOutside(e, dialog)) closeDialog(dialog);
      });
    });
  }

  document.querySelectorAll('dialog').forEach((dlg) => {
    dlg.addEventListener('close', () => { dlg.returnValue = ''; });
  });

  document.querySelectorAll('[data-close-dialog]').forEach((btn) => {
    btn.addEventListener('click', () => {
      closeDialog(document.getElementById(btn.dataset.closeDialog));
    });
  });

  /* ---------- Tab Switching ---------- */
  const views = {
    feed: document.getElementById('view-feed'),
    explore: document.getElementById('view-explore'),
    reels: document.getElementById('view-reels'),
    messages: document.getElementById('view-messages'),
    profile: document.getElementById('view-profile')
  };

  function switchTab(target) {
    Object.entries(views).forEach(([key, section]) => {
      if (!section) return;
      section.hidden = key !== target;
      section.classList.toggle('is-active', key === target);
    });
    document.querySelectorAll('.nav-tab').forEach((btn) => {
      const active = btn.dataset.tab === target;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.tab));
  });

  document.querySelectorAll('[data-switch-tab]').forEach((btn) => {
    btn.addEventListener('click', () => switchTab(btn.dataset.switchTab));
  });

  /* ---------- Confetti Engine + Tiny Web Audio Fanfare ---------- */
  function fireConfetti() {
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const colors = ['#34d399', '#10b981', '#a7f3d0', '#fde047', '#ffffff', '#fb7185', '#38bdf8'];
    const particles = [];
    const total = 220;

    for (let i = 0; i < total; i++) {
      const fromLeft = i % 2 === 0;
      particles.push({
        x: fromLeft ? Math.random() * canvas.width * 0.25 : canvas.width * (0.75 + Math.random() * 0.25),
        y: -20 - Math.random() * canvas.height * 0.3,
        vx: (fromLeft ? 1 : -1) * (1.5 + Math.random() * 6) + (Math.random() - 0.5) * 3,
        vy: 3 + Math.random() * 6,
        w: 6 + Math.random() * 8,
        h: 4 + Math.random() * 10,
        color: colors[Math.floor(Math.random() * colors.length)],
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.22,
        life: 1
      });
    }

    let frame = 0;
    const maxFrames = 210;
    function tick() {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.09;
        p.vx *= 0.99;
        p.rot += p.vr;
        if (frame > maxFrames - 50) p.life = Math.max(0, (maxFrames - frame) / 50);

        ctx.save();
        ctx.globalAlpha = p.life;
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot);
        ctx.fillStyle = p.color;
        ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h);
        ctx.restore();
      });
      frame++;
      if (frame < maxFrames) requestAnimationFrame(tick);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    }
    requestAnimationFrame(tick);
  }

  function playFanfare() {
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const notes = [523.25, 659.25, 783.99, 1046.5];
      notes.forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.value = freq;
        const start = ctx.currentTime + i * 0.09;
        gain.gain.setValueAtTime(0.001, start);
        gain.gain.exponentialRampToValueAtTime(0.14, start + 0.03);
        gain.gain.exponentialRampToValueAtTime(0.001, start + 0.55);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(start);
        osc.stop(start + 0.6);
      });
    } catch (err) {
      // AudioContext blocked or unavailable — silent fallback.
    }
  }

  /* ---------- Render Stories ---------- */
  function renderStories() {
    if (!storiesStrip) return;
    storiesStrip.textContent = '';
    const profile = getDisplayProfile();

    // Your story (+)
    const selfBtn = el('button', 'story-item');
    selfBtn.type = 'button';
    const selfRing = el('div', 'story-ring is-self');
    const selfAvatar = el('div', 'story-avatar');
    fillAvatarNode(selfAvatar, profile);
    selfRing.appendChild(selfAvatar);
    selfRing.appendChild(el('span', 'story-plus', '+'));
    selfBtn.appendChild(selfRing);
    selfBtn.appendChild(el('span', 'story-label', 'Your story'));
    selfBtn.addEventListener('click', () => openDialog(createDialog));
    storiesStrip.appendChild(selfBtn);

    STORIES.forEach((s) => {
      const btn = el('button', 'story-item');
      btn.type = 'button';
      const ring = el('div', 'story-ring');
      ring.appendChild(el('div', 'story-avatar', s.letter));
      btn.appendChild(ring);
      btn.appendChild(el('span', 'story-label', s.user));
      btn.addEventListener('click', () => {
        document.getElementById('info-dialog-title').textContent = '@' + s.user;
        const body = document.getElementById('info-dialog-body');
        body.textContent = '';
        body.appendChild(el('div', 'story-splash', s.text));
        openDialog(infoDialog);
      });
      storiesStrip.appendChild(btn);
    });
  }

  /* ---------- Render Post Card Helper ---------- */
  function makeActionIcon(pathType) {
    const svgNS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(svgNS, 'svg');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', pathType === 'heart-filled' || pathType === 'bookmark-filled' ? 'currentColor' : 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.9');
    svg.setAttribute('stroke-linejoin', 'round');

    if (pathType === 'heart' || pathType === 'heart-filled') {
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute('d', 'M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z');
      svg.appendChild(p);
    } else if (pathType === 'comment') {
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute('d', 'M21 11.5a8.38 8.38 0 0 1-.9 3.8 8.5 8.5 0 0 1-7.6 4.7 8.38 8.38 0 0 1-3.8-.9L3 21l1.9-5.7a8.38 8.38 0 0 1-.9-3.8 8.5 8.5 0 0 1 4.7-7.6 8.38 8.38 0 0 1 3.8-.9h.5a8.48 8.48 0 0 1 8 8v.5z');
      svg.appendChild(p);
    } else if (pathType === 'share') {
      const l = document.createElementNS(svgNS, 'line');
      l.setAttribute('x1', '22'); l.setAttribute('y1', '2'); l.setAttribute('x2', '11'); l.setAttribute('y2', '13');
      const poly = document.createElementNS(svgNS, 'polygon');
      poly.setAttribute('points', '22 2 15 22 11 13 2 9 22 2');
      svg.appendChild(l);
      svg.appendChild(poly);
    } else if (pathType === 'bookmark' || pathType === 'bookmark-filled') {
      const p = document.createElementNS(svgNS, 'path');
      p.setAttribute('d', 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z');
      svg.appendChild(p);
    }
    return svg;
  }

  function buildPostElement(post, options) {
    const isUser = Boolean(options.isUser);
    const article = el('article', 'post-card');
    if (options.staticIndex !== undefined) {
      article.dataset.postIndex = String(options.staticIndex + 1);
    }

    const header = el('div', 'post-header');
    const userDiv = el('div', 'post-user');
    const avatar = el('div', 'post-avatar');
    if (isUser) {
      fillAvatarNode(avatar, options.profile);
    } else {
      avatar.textContent = post.avatar;
    }
    userDiv.appendChild(avatar);

    const meta = el('div', 'post-meta');
    const authorRow = el('div', 'post-author-row');
    const handleText = isUser ? options.profile.handle.replace(/^@/, '') : post.handle;
    authorRow.appendChild(el('span', 'post-author', handleText));
    if (isUser && state.mintVerified) {
      authorRow.appendChild(createVerifiedBadge(false));
    }
    if (isUser && (post.isCertifiedPost || state.certifiedMinstagrammer)) {
      authorRow.appendChild(createCertBadge());
    }
    meta.appendChild(authorRow);
    meta.appendChild(el('span', 'post-sub', isUser ? 'Local photo · zero server cost' : post.subtitle));
    userDiv.appendChild(meta);
    header.appendChild(userDiv);

    if (options.staticIndex !== undefined) {
      header.appendChild(el('span', 'post-index-tag', `${options.staticIndex + 1} / 10`));
    } else if (isUser) {
      header.appendChild(el('span', 'post-index-tag', 'YOU'));
    }
    article.appendChild(header);

    const mediaWrap = el('div', 'post-media-wrap');
    const img = document.createElement('img');
    img.src = isUser ? post.imageData : post.image;
    img.alt = post.caption || 'Minstagram photo';
    img.loading = isUser ? 'eager' : 'lazy';
    mediaWrap.appendChild(img);

    if (isUser && post.isCertifiedPost) {
      const stamp = el('span', 'cert-badge post-stamp', '✦ Certified');
      mediaWrap.appendChild(stamp);
    }
    article.appendChild(mediaWrap);

    const isLiked = isUser ? Boolean(post.liked) : Boolean(state.likesMap[post.id]);
    const isSaved = isUser ? Boolean(post.saved) : Boolean(state.savedMap[post.id]);
    const baseLikes = isUser ? (post.likes || 0) : post.likes;
    const displayLikes = baseLikes + (isLiked ? 1 : 0);

    const actions = el('div', 'post-actions');
    const leftActions = el('div', 'post-actions-left');

    const likeBtn = el('button', 'action-btn' + (isLiked ? ' is-liked' : ''));
    likeBtn.type = 'button';
    likeBtn.setAttribute('aria-label', isLiked ? 'Unlike' : 'Like');
    likeBtn.appendChild(makeActionIcon(isLiked ? 'heart-filled' : 'heart'));
    likeBtn.addEventListener('click', () => {
      if (isUser) {
        post.liked = !post.liked;
      } else {
        state.likesMap[post.id] = !state.likesMap[post.id];
      }
      saveState();
      renderPosts();
    });
    leftActions.appendChild(likeBtn);

    const commentBtn = el('button', 'action-btn');
    commentBtn.type = 'button';
    commentBtn.setAttribute('aria-label', 'Comments');
    commentBtn.appendChild(makeActionIcon('comment'));
    commentBtn.addEventListener('click', () => showToast('Comments disabled. Talk to a real human.'));
    leftActions.appendChild(commentBtn);

    const shareBtn = el('button', 'action-btn');
    shareBtn.type = 'button';
    shareBtn.setAttribute('aria-label', 'Share');
    shareBtn.appendChild(makeActionIcon('share'));
    shareBtn.addEventListener('click', () => showToast('Sent straight to your group chat (jk).'));
    leftActions.appendChild(shareBtn);
    actions.appendChild(leftActions);

    const saveBtn = el('button', 'action-btn' + (isSaved ? ' is-saved' : ''));
    saveBtn.type = 'button';
    saveBtn.setAttribute('aria-label', isSaved ? 'Unsave' : 'Save');
    saveBtn.appendChild(makeActionIcon(isSaved ? 'bookmark-filled' : 'bookmark'));
    saveBtn.addEventListener('click', () => {
      if (isUser) {
        post.saved = !post.saved;
      } else {
        state.savedMap[post.id] = !state.savedMap[post.id];
      }
      saveState();
      renderPosts();
    });
    actions.appendChild(saveBtn);
    article.appendChild(actions);

    const footer = el('div', 'post-footer');
    footer.appendChild(el('span', 'post-likes', `${displayLikes.toLocaleString()} likes`));
    if (post.caption) {
      const cap = el('p', 'post-caption');
      cap.appendChild(el('strong', '', handleText));
      cap.appendChild(document.createTextNode(post.caption));
      footer.appendChild(cap);
    }
    footer.appendChild(el('span', 'post-time', isUser ? 'Just now · stored locally' : 'Static photo · zero video'));
    article.appendChild(footer);

    return article;
  }

  function getAllUserPosts() {
    return memoryFallbackPosts.concat(state.posts);
  }

  let postObserver = null;
  let lockObserver = null;

  function setupObservers() {
    if (postObserver) postObserver.disconnect();
    if (lockObserver) lockObserver.disconnect();
    if (!('IntersectionObserver' in window)) return;

    postObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (!entry.isIntersecting) return;
        const idx = Number(entry.target.dataset.postIndex || 0);
        if (idx > highestPostSeen) {
          highestPostSeen = idx;
          updateHud();
        }
      });
    }, { threshold: 0.4 });

    staticPostsList.querySelectorAll('[data-post-index]').forEach((node) => {
      postObserver.observe(node);
    });

    const sentinel = document.getElementById('scroll-lock-sentinel');
    if (sentinel) {
      lockObserver = new IntersectionObserver((entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting && !scrollLockDismissed && views.feed && !views.feed.hidden) {
            highestPostSeen = 10;
            updateHud();
            triggerScrollLock();
          }
        });
      }, { threshold: 0.18 });
      lockObserver.observe(sentinel);
    }
  }

  function renderPosts() {
    const profile = getDisplayProfile();
    const userPosts = getAllUserPosts();

    if (userPostsList) {
      userPostsList.textContent = '';
      userPosts.forEach((post) => {
        userPostsList.appendChild(buildPostElement(post, { isUser: true, profile }));
      });
    }

    if (staticPostsList) {
      staticPostsList.textContent = '';
      STATIC_POSTS.forEach((post, i) => {
        staticPostsList.appendChild(buildPostElement(post, { isUser: false, staticIndex: i }));
      });
    }

    renderExploreGrid(exploreSearch ? exploreSearch.value : '');
    renderProfile();
    setupObservers();
  }

  function renderExploreGrid(query) {
    if (!exploreGrid) return;
    exploreGrid.textContent = '';
    const q = (query || '').trim().toLowerCase();
    const list = STATIC_POSTS.filter((p) => {
      return !q || p.caption.toLowerCase().includes(q) || p.handle.toLowerCase().includes(q);
    });
    list.forEach((p, i) => {
      const tile = el('button', 'grid-tile');
      tile.type = 'button';
      tile.setAttribute('aria-label', p.handle + ': ' + p.caption);
      const img = document.createElement('img');
      img.src = p.image;
      img.alt = p.caption;
      img.loading = 'lazy';
      tile.appendChild(img);
      tile.addEventListener('click', () => {
        document.getElementById('info-dialog-title').textContent = '@' + p.handle;
        const body = document.getElementById('info-dialog-body');
        body.textContent = '';
        const preview = document.createElement('img');
        preview.src = p.image;
        preview.alt = p.caption;
        preview.style.borderRadius = '10px';
        body.appendChild(preview);
        body.appendChild(el('p', '', p.caption));
        openDialog(infoDialog);
      });
      exploreGrid.appendChild(tile);
    });
  }

  if (exploreSearch) {
    exploreSearch.addEventListener('input', () => renderExploreGrid(exploreSearch.value));
  }

  function updateHud() {
    const postCount = state.totalPostsCount;
    const hudPosts = document.getElementById('hud-posts');
    if (hudPosts) {
      hudPosts.textContent = '';
      hudPosts.appendChild(document.createTextNode('Posts: '));
      hudPosts.appendChild(el('strong', '', state.certifiedMinstagrammer ? 'CERTIFIED ✦' : `${Math.min(postCount, 3)}/3`));
      hudPosts.classList.toggle('is-done', state.certifiedMinstagrammer);
    }

    const hudVerify = document.getElementById('hud-verify');
    if (hudVerify) {
      hudVerify.textContent = '';
      hudVerify.appendChild(document.createTextNode('Verified: '));
      hudVerify.appendChild(el('strong', '', state.mintVerified ? 'MINT ✓' : `${state.celebrityCount}/100`));
      hudVerify.classList.toggle('is-done', state.mintVerified);
    }

    const hudScroll = document.getElementById('hud-scroll');
    if (hudScroll) {
      hudScroll.textContent = '';
      hudScroll.appendChild(document.createTextNode('Scroll: '));
      hudScroll.appendChild(el('strong', '', `${Math.min(highestPostSeen, 10)}/10`));
      hudScroll.classList.toggle('is-done', highestPostSeen >= 10);
    }

    const popoverVerifyTag = document.getElementById('popover-verify-tag');
    if (popoverVerifyTag) {
      popoverVerifyTag.textContent = state.mintVerified ? 'MINT ✓' : `${state.celebrityCount}/100`;
    }
  }

  function renderProfile() {
    const profile = getDisplayProfile();
    const userPosts = getAllUserPosts();

    // Header auth button
    const topAuthBtn = document.getElementById('top-auth-btn');
    if (topAuthBtn) {
      topAuthBtn.classList.toggle('is-signed-in', profile.signedIn);
      if (profile.signedIn) {
        fillAvatarNode(topAuthBtn, profile);
      } else {
        topAuthBtn.textContent = 'Sign in';
      }
    }

    const navAvatar = document.getElementById('nav-avatar');
    if (navAvatar) fillAvatarNode(navAvatar, profile);

    const profileAvatar = document.getElementById('profile-avatar');
    if (profileAvatar) fillAvatarNode(profileAvatar, profile);

    document.getElementById('profile-name').textContent = profile.name;
    document.getElementById('profile-handle').textContent = profile.handle;
    document.getElementById('stat-posts').textContent = String(userPosts.length);
    document.getElementById('stat-followers').textContent = state.mintVerified ? '100k*' : (state.certifiedMinstagrammer ? '4' : '1');

    const verifiedSlot = document.getElementById('profile-verified-slot');
    verifiedSlot.textContent = '';
    if (state.mintVerified) verifiedSlot.appendChild(createVerifiedBadge(true));

    const badgesRow = document.getElementById('profile-badges-row');
    badgesRow.textContent = '';
    if (state.certifiedMinstagrammer) badgesRow.appendChild(createCertBadge());
    if (state.mintVerified) {
      const mPill = el('span', 'cert-badge', '✓ Mint Celebrity (100×)');
      badgesRow.appendChild(mPill);
    }

    const verifyCountEl = document.getElementById('profile-verify-count');
    if (verifyCountEl) verifyCountEl.textContent = String(state.celebrityCount);

    const profileVerifyBtn = document.getElementById('profile-verify-btn');
    if (profileVerifyBtn) {
      profileVerifyBtn.textContent = state.mintVerified
        ? 'Mint Verified ✓'
        : `Mint Verify (${state.celebrityCount}/100)`;
    }

    const profileAuthBtn = document.getElementById('profile-auth-btn');
    const profileAuthStatus = document.getElementById('profile-auth-status');
    const popoverAuthLabel = document.getElementById('popover-auth-label');
    if (profile.signedIn) {
      profileAuthBtn.textContent = 'Sign out';
      profileAuthStatus.textContent = 'Connected via Google';
      if (popoverAuthLabel) popoverAuthLabel.textContent = 'Sign out (' + profile.handle + ')';
    } else {
      profileAuthBtn.textContent = 'Sign in with Google';
      profileAuthStatus.textContent = 'Guest spoof mode';
      if (popoverAuthLabel) popoverAuthLabel.textContent = 'Sign in with Google';
    }

    // 3-post progress bar
    const progress = Math.min(state.totalPostsCount, 3);
    document.getElementById('minstagrammer-counter').textContent = state.certifiedMinstagrammer ? '3 / 3 ★' : `${progress} / 3`;
    document.getElementById('minstagrammer-bar').style.inlineSize = `${(progress / 3) * 100}%`;
    document.getElementById('minstagrammer-bar-wrap').setAttribute('aria-valuenow', String(progress));
    document.getElementById('minstagrammer-note').textContent = state.certifiedMinstagrammer
      ? 'Unlocked! You posted 3 photos and survived the confetti storm.'
      : `Post ${3 - progress} more photo${3 - progress === 1 ? '' : 's'} to unlock an absurdly unnecessary confetti parade.`;

    // Profile grid
    profilePostsGrid.textContent = '';
    profileEmpty.hidden = userPosts.length > 0;
    userPosts.forEach((post) => {
      const tile = el('button', 'grid-tile');
      tile.type = 'button';
      const img = document.createElement('img');
      img.src = post.imageData;
      img.alt = post.caption || 'Your post';
      tile.appendChild(img);
      if (post.isCertifiedPost) {
        tile.appendChild(el('span', 'grid-tile-badge', '✦ #3'));
      }
      tile.addEventListener('click', () => {
        document.getElementById('info-dialog-title').textContent = profile.handle;
        const body = document.getElementById('info-dialog-body');
        body.textContent = '';
        const preview = document.createElement('img');
        preview.src = post.imageData;
        preview.alt = post.caption || 'Your post';
        preview.style.borderRadius = '10px';
        body.appendChild(preview);
        if (post.isCertifiedPost) body.appendChild(createCertBadge());
        if (post.caption) body.appendChild(el('p', '', post.caption));
        openDialog(infoDialog);
      });
      profilePostsGrid.appendChild(tile);
    });

    updateHud();
  }

  /* ---------- Feature #1: Create Post + Image Compression + 3-Post Celebration ---------- */
  let selectedCompressedData = '';
  const postFileInput = document.getElementById('post-file-input');
  const postPreviewImg = document.getElementById('post-preview-img');
  const uploadPlaceholder = document.getElementById('upload-placeholder');
  const postCaptionInput = document.getElementById('post-caption-input');
  const createError = document.getElementById('create-error');

  function compressImageToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read image file.'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image file.'));
        img.onload = () => {
          const maxDim = 900;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.72));
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  postFileInput.addEventListener('change', async () => {
    createError.hidden = true;
    const file = postFileInput.files && postFileInput.files[0];
    if (!file) return;
    if (file.type && file.type.startsWith('video/')) {
      postFileInput.value = '';
      selectedCompressedData = '';
      postPreviewImg.hidden = true;
      uploadPlaceholder.hidden = false;
      createError.textContent = 'Nice try. Videos are illegal here. Upload a photo.';
      createError.hidden = false;
      return;
    }
    try {
      selectedCompressedData = await compressImageToDataUrl(file);
      postPreviewImg.src = selectedCompressedData;
      postPreviewImg.hidden = false;
      uploadPlaceholder.hidden = true;
    } catch (err) {
      createError.textContent = err.message || 'Could not process that image.';
      createError.hidden = false;
    }
  });

  document.getElementById('create-post-form').addEventListener('submit', (e) => {
    e.preventDefault();
    createError.hidden = true;
    if (!selectedCompressedData) {
      createError.textContent = 'Pick a photo first so we can over-celebrate it.';
      createError.hidden = false;
      return;
    }

    const nextCount = state.totalPostsCount + 1;
    const isThirdPost = nextCount === 3 && !state.certifiedMinstagrammer;
    const newPost = {
      id: 'up-' + Date.now(),
      imageData: selectedCompressedData,
      caption: postCaptionInput.value.trim(),
      createdAt: Date.now(),
      isCertifiedPost: isThirdPost,
      likes: 0,
      liked: false,
      saved: false
    };

    state.totalPostsCount = nextCount;
    if (isThirdPost) state.certifiedMinstagrammer = true;
    state.posts.unshift(newPost);

    const savedOk = saveState();
    if (!savedOk) {
      // Fall back to in-memory post list if localStorage quota exceeded
      state.posts.shift();
      memoryFallbackPosts.unshift(newPost);
      saveState();
      showToast('localStorage full — kept this photo in memory for now.');
    }

    // Reset form
    postFileInput.value = '';
    selectedCompressedData = '';
    postCaptionInput.value = '';
    postPreviewImg.hidden = true;
    uploadPlaceholder.hidden = false;
    closeDialog(createDialog);
    switchTab('feed');
    renderPosts();

    if (isThirdPost) {
      playFanfare();
      fireConfetti();
      setTimeout(() => fireConfetti(), 900);
      openDialog(celebrationDialog);
    } else if (nextCount === 1) {
      showToast('1/3 posted. Calm down, nobody\'s clapping yet.');
    } else if (nextCount === 2) {
      showToast('2/3 posted. One more photo and the server hamsters throw a parade.');
    } else {
      showToast('Already Certified. Stop flexing.');
    }
  });

  document.getElementById('celebration-profile-btn').addEventListener('click', () => {
    closeDialog(celebrationDialog);
    switchTab('profile');
  });

  /* ---------- Feature #2: "I'm a Celebrity" 100x Speech Verification Gate ---------- */
  const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  let recognition = null;
  let isListening = false;
  const processedCounts = new Map(); // resultIndex -> matched occurrences already counted
  const RING_CIRCUMFERENCE = 326.72;

  function getCelebrityRoast(n) {
    if (n >= 100) return "Fine. Here's your completely meaningless mint verification.";
    if (n === 99) return 'One more... wait, did you mumble?';
    if (n >= 75) return `${n}/100. Your throat hurts. Do it for the mint check.`;
    if (n === 50) return 'Your neighbors are definitely judging you right now.';
    if (n >= 25) return `That's ${n} times. Your ego is buffering.`;
    if (n === 10) return 'Nice try, keep going.';
    if (n >= 1) return "Oh, you're actually doing this. Respect.";
    return 'Tap start and say "I\'m a celebrity" out loud. Yes, right now.';
  }

  function updateVerifyUI() {
    const count = Math.min(state.celebrityCount, 100);
    document.getElementById('verify-big-count').textContent = String(count);
    const offset = RING_CIRCUMFERENCE * (1 - count / 100);
    document.getElementById('verify-ring').style.strokeDashoffset = String(offset);
    document.getElementById('verify-roast').textContent = getCelebrityRoast(count);
    updateHud();
  }

  function incrementCelebrity(amount) {
    if (state.mintVerified) return;
    const prev = state.celebrityCount;
    state.celebrityCount = Math.min(100, prev + amount);
    if (state.celebrityCount >= 100 && !state.mintVerified) {
      state.mintVerified = true;
      stopMic();
      saveState();
      updateVerifyUI();
      renderPosts();
      playFanfare();
      fireConfetti();
      showToast('Unlocked: Slightly crooked Mint-Green Verified Badge ✓', 4000);
      return;
    }
    saveState();
    updateVerifyUI();
  }

  function countPhraseOccurrences(text) {
    const matches = text.match(/\b(?:i'?m|i\s+am|im)\s+(?:a\s+)?celebrity\b/gi);
    return matches ? matches.length : 0;
  }

  function stopMic() {
    isListening = false;
    const btn = document.getElementById('toggle-mic-btn');
    const lbl = document.getElementById('toggle-mic-label');
    if (btn) btn.classList.remove('is-listening');
    if (lbl) lbl.textContent = state.mintVerified ? 'Verified! (Already Mint)' : 'Start Microphone';
    if (recognition) {
      try { recognition.stop(); } catch (err) {}
    }
  }

  function startMic() {
    const browserNote = document.getElementById('verify-browser-note');
    const transcriptBox = document.getElementById('verify-transcript');
    if (state.mintVerified) {
      showToast('You are already Mint-Verified. Go hydrate.');
      return;
    }
    if (!SpeechRecognition) {
      browserNote.textContent = 'Web Speech API works best in Chrome or Edge. Use the fallback disclosure below.';
      browserNote.hidden = false;
      return;
    }

    browserNote.hidden = true;
    processedCounts.clear();
    recognition = new SpeechRecognition();
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.lang = 'en-US';

    recognition.onresult = (event) => {
      let latest = '';
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const transcript = event.results[i][0].transcript || '';
        latest = transcript;
        const found = countPhraseOccurrences(transcript);
        const alreadyCounted = processedCounts.get(i) || 0;
        if (found > alreadyCounted) {
          const delta = found - alreadyCounted;
          processedCounts.set(i, found);
          incrementCelebrity(delta);
        }
      }
      transcriptBox.textContent = latest ? `Heard: "${latest.trim()}"` : 'Listening...';
    };

    recognition.onerror = (event) => {
      if (event.error === 'not-allowed' || event.error === 'service-not-allowed') {
        browserNote.textContent = 'Microphone permission denied. Enable mic access or use the fallback below.';
        browserNote.hidden = false;
        stopMic();
      } else if (event.error === 'no-speech') {
        transcriptBox.textContent = 'Silence detected. Speak up, celebrity.';
      }
    };

    recognition.onend = () => {
      if (isListening && !state.mintVerified) {
        processedCounts.clear();
        try { recognition.start(); } catch (err) { stopMic(); }
      }
    };

    try {
      isListening = true;
      document.getElementById('toggle-mic-btn').classList.add('is-listening');
      document.getElementById('toggle-mic-label').textContent = 'Listening... (Tap to stop)';
      transcriptBox.textContent = 'Listening for "I\'m a celebrity"...';
      recognition.start();
    } catch (err) {
      stopMic();
    }
  }

  document.getElementById('toggle-mic-btn').addEventListener('click', () => {
    if (isListening) stopMic();
    else startMic();
  });

  verifyDialog.addEventListener('close', () => stopMic());
  document.getElementById('cheat-plus-1').addEventListener('click', () => incrementCelebrity(1));
  document.getElementById('cheat-plus-10').addEventListener('click', () => incrementCelebrity(10));

  /* ---------- Feature #3: 10-Post Scroll Lock ---------- */
  function showNextRoast() {
    document.getElementById('lock-title').textContent = LOCK_ROASTS[roastIndex % LOCK_ROASTS.length];
    roastIndex++;
  }

  function triggerScrollLock() {
    feedBlurZone.classList.add('is-locked');
    showNextRoast();
    openDialog(lockDialog);
  }

  document.getElementById('trigger-lock-btn').addEventListener('click', () => {
    scrollLockDismissed = false;
    triggerScrollLock();
  });

  document.getElementById('lock-next-roast-btn').addEventListener('click', showNextRoast);

  document.getElementById('lock-top-btn').addEventListener('click', () => {
    feedBlurZone.classList.remove('is-locked');
    closeDialog(lockDialog);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  });

  document.getElementById('lock-unlock-btn').addEventListener('click', () => {
    scrollLockDismissed = true;
    feedBlurZone.classList.remove('is-locked');
    closeDialog(lockDialog);
    showToast('Unlocked. Remember: your mom misses you.');
  });

  lockDialog.addEventListener('cancel', () => {
    feedBlurZone.classList.remove('is-locked');
    scrollLockDismissed = true;
  });

  /* ---------- Firebase Google Sign-In ---------- */
  async function handleGoogleSignIn() {
    const feedback = document.getElementById('auth-feedback');
    feedback.hidden = true;
    if (!auth || !googleProvider) {
      feedback.textContent = 'Firebase Auth failed to initialize. Check your connection or continue as Guest.';
      feedback.hidden = false;
      return;
    }
    try {
      await signInWithPopup(auth, googleProvider);
      closeDialog(authDialog);
      showToast('Signed in with Google. Welcome, future celebrity.');
    } catch (err) {
      const code = err && err.code ? err.code : '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        feedback.textContent = 'Popup closed before signing in. Try again or continue as Guest.';
      } else if (code === 'auth/unauthorized-domain') {
        feedback.textContent = `Add "${window.location.hostname}" to Firebase Console → Authentication → Settings → Authorized domains.`;
      } else if (code === 'auth/operation-not-allowed') {
        feedback.textContent = 'Enable Google in Firebase Console → Authentication → Sign-in method.';
      } else if (code === 'auth/popup-blocked') {
        feedback.textContent = 'Popup was blocked by your browser. Allow popups for this site and try again.';
      } else {
        feedback.textContent = `Google Sign-In failed (${code || 'unknown error'}). You can still continue as Guest.`;
      }
      feedback.hidden = false;
    }
  }

  async function handleSignOut() {
    if (auth) {
      await signOut(auth);
    }
    currentUser = null;
    renderStories();
    renderPosts();
    showToast('Signed out. Back to Guest spoof mode.');
  }

  document.getElementById('google-signin-btn').addEventListener('click', handleGoogleSignIn);
  document.getElementById('guest-continue-btn').addEventListener('click', () => {
    state.guestDismissedAuth = true;
    saveState();
    closeDialog(authDialog);
    showToast('Welcome, Guest. Your ego is ready.');
  });

  /* ---------- Wire Up Triggers ---------- */
  document.getElementById('open-create-btn').addEventListener('click', () => openDialog(createDialog));
  document.getElementById('profile-create-btn').addEventListener('click', () => openDialog(createDialog));
  document.getElementById('empty-upload-btn').addEventListener('click', () => openDialog(createDialog));

  document.getElementById('profile-verify-btn').addEventListener('click', () => {
    updateVerifyUI();
    openDialog(verifyDialog);
  });

  document.querySelectorAll('[data-open-verify]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pop = document.getElementById('brand-popover');
      if (pop && typeof pop.hidePopover === 'function') { try { pop.hidePopover(); } catch (err) {} }
      updateVerifyUI();
      openDialog(verifyDialog);
    });
  });

  document.querySelectorAll('[data-open-auth]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const pop = document.getElementById('brand-popover');
      if (pop && typeof pop.hidePopover === 'function') { try { pop.hidePopover(); } catch (err) {} }
      if (currentUser) handleSignOut();
      else openDialog(authDialog);
    });
  });

  document.getElementById('top-auth-btn').addEventListener('click', () => {
    if (currentUser) switchTab('profile');
    else openDialog(authDialog);
  });

  document.getElementById('profile-auth-btn').addEventListener('click', () => {
    if (currentUser) handleSignOut();
    else openDialog(authDialog);
  });

  document.getElementById('open-notifs-btn').addEventListener('click', () => {
    document.getElementById('info-dialog-title').textContent = 'Activity';
    const body = document.getElementById('info-dialog-body');
    body.textContent = '';
    const notes = [
      'Algorithm noticed you opened a parody app.',
      'server_bill liked that you did not upload a video.',
      state.certifiedMinstagrammer
        ? 'You unlocked Certified Minstagrammer for literally 3 photos.'
        : `Post ${Math.max(0, 3 - state.totalPostsCount)} more photo(s) to trigger unnecessary confetti.`,
      state.mintVerified
        ? 'Your slightly crooked mint badge is glowing aggressively.'
        : `Say "I'm a celebrity" ${100 - state.celebrityCount} more times to get verified.`
    ];
    notes.forEach((line) => body.appendChild(el('p', '', '• ' + line)));
    openDialog(infoDialog);
  });

  document.getElementById('reset-demo-btn').addEventListener('click', () => {
    const pop = document.getElementById('brand-popover');
    if (pop && typeof pop.hidePopover === 'function') { try { pop.hidePopover(); } catch (err) {} }
    state = { ...DEFAULT_STATE, likesMap: {}, savedMap: {}, posts: [] };
    memoryFallbackPosts = [];
    scrollLockDismissed = false;
    highestPostSeen = 0;
    feedBlurZone.classList.remove('is-locked');
    saveState();
    renderStories();
    renderPosts();
    updateVerifyUI();
    showToast('Reset complete. Ready for another take.');
  });

  const banner = document.getElementById('app-banner');
  if (state.bannerDismissed && banner) banner.hidden = true;
  document.getElementById('dismiss-banner-btn').addEventListener('click', () => {
    state.bannerDismissed = true;
    saveState();
    banner.hidden = true;
  });

  /* ---------- Init Auth + Initial Render ---------- */
  renderStories();
  renderPosts();
  updateVerifyUI();

  if (auth) {
    onAuthStateChanged(auth, (user) => {
      currentUser = user || null;
      renderStories();
      renderPosts();
    });
  }
