/* =========================================================
   Minstagram — Interactive Logic
   Firebase Auth + Live Shared Feed + View Any Profile
   + Real-time Direct Messages + Upload Badge + 100x Verify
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
import {
  getFirestore,
  collection,
  addDoc,
  deleteDoc,
  doc,
  setDoc,
  getDoc,
  updateDoc,
  query,
  where,
  orderBy,
  limit,
  onSnapshot,
  serverTimestamp,
  arrayUnion,
  arrayRemove
} from 'https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js';

if (!Object.hasOwn(HTMLElement.prototype, 'popover')) {
  import('https://unpkg.com/@oddbird/popover-polyfill@latest/dist/popover.min.js').catch(() => {});
}

/* ---------- Firebase Initialization ---------- */
const firebaseConfig = {
  apiKey: 'AIzaSyCv9WzO2LODdrwe3HPuwaKQZPCWb2-ksms',
  authDomain: 'minstagram-e5f2d.firebaseapp.com',
  projectId: 'minstagram-e5f2d',
  storageBucket: 'minstagram-e5f2d.firebasestorage.app',
  messagingSenderId: '1006094647737',
  appId: '1:1006094647737:web:b7ea984a9b5b675a6d3668'
};

let auth = null;
let db = null;
let googleProvider = null;
try {
  const firebaseApp = initializeApp(firebaseConfig);
  auth = getAuth(firebaseApp);
  db = getFirestore(firebaseApp);
  googleProvider = new GoogleAuthProvider();
} catch (err) {
  auth = null;
  db = null;
}

/* ---------- Local State ---------- */
const STORAGE_KEY = 'minstagram_state_v2';
const DEFAULT_STATE = {
  totalPostsCount: 0,
  certifiedMinstagrammer: false,
  celebrityCount: 0,
  mintVerified: false,
  likesMap: {},
  savedMap: {},
  bannerDismissed: false
};

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STATE, likesMap: {}, savedMap: {} };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_STATE,
      ...parsed,
      likesMap: parsed.likesMap && typeof parsed.likesMap === 'object' ? parsed.likesMap : {},
      savedMap: parsed.savedMap && typeof parsed.savedMap === 'object' ? parsed.savedMap : {}
    };
  } catch (err) {
    return { ...DEFAULT_STATE, likesMap: {}, savedMap: {} };
  }
}

function saveState() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(state)); } catch (err) {}
}

let state = loadState();
let currentUser = null;
let communityPosts = [];
let directoryProfiles = [];      // all public profiles from Firestore
let followsList = [];            // live follow graph ({ followerUid, targetUid })
let conversations = [];          // currentUser's live conversations
let unsubConversations = null;
let unsubThread = null;
let activeTab = 'feed';
let lastTabBeforeProfile = 'feed';
let viewedProfile = null;        // null = own profile, or { kind: 'user'|'static', ... }
let activeProfileSubTab = 'posts';
let activePeer = null;           // { kind: 'user'|'static', uid?, displayName, handle, photoURL, verified? }
let pendingOpenCreate = false;
let pendingMessagePeer = null;
let pendingFollowTarget = null;
let firestoreReady = false;
let firestoreErrorMsg = '';

/* ---------- Static 10-Photo Feed ---------- */
const STORIES = [
  { user: 'server_bill', letter: 'S', text: 'Cloud budget sent a thank-you card for banning MP4 uploads.' },
  { user: 'touch_grass', letter: 'T', text: 'Reminder: plants exist outside your screen.' },
  { user: 'no_videos', letter: 'N', text: 'We ran out of money for video stories. Enjoy this gradient.' },
  { user: 'celebrity', letter: 'C', text: 'Say "I\'m a celebrity" 100 times in Badges to earn a crooked checkmark.' },
  { user: 'your_mom', letter: 'Y', text: 'Did you eat properly or just scroll 10 photos again?' }
];

const STATIC_POSTS = [
  { id: 'sp-1', handle: 'touch_grass', displayName: 'Touch Grass', bio: 'Official reminder that sunlight exists.', subtitle: 'Outside (rare event) · 14m', avatar: 'T', image: './images/01-tracks.jpg', likes: 412, caption: 'Confirmed: trees are still green and the sun is online. Take notes before post #11.' },
  { id: 'sp-2', handle: 'definitely_coding', displayName: 'Definitely Coding', bio: 'Fixing one CSS margin since 2024.', subtitle: 'Systems Architecture · 1h', avatar: 'D', image: './images/02-arch.jpg', likes: 1204, caption: 'Posting minimalist black-and-white geometry so everyone assumes I read books.' },
  { id: 'sp-3', handle: 'lawn_influencer', displayName: 'Lawn Influencer', bio: 'Strictly do not step on the grass.', subtitle: 'Strictly Do Not Step · 2h', avatar: 'L', image: './images/03-lawn.jpg', likes: 889, caption: 'Found the exact grass you need to touch. Yes, it is better manicured than my sleep schedule.' },
  { id: 'sp-4', handle: 'sleep_schedule', displayName: 'Sleep Schedule', bio: 'Broken since 2022.', subtitle: 'Broken Since 2022 · 3h', avatar: 'Z', image: './images/04-couch.jpg', likes: 5391, caption: 'POV: you actually opened Minstagram to say "I\'m a celebrity" 100 times from the couch.' },
  { id: 'sp-5', handle: 'server_bill', displayName: 'Server Bill', bio: 'Survived thanks to banning video uploads.', subtitle: 'Cloud Free Tier · 4h', avatar: 'S', image: './images/05-mist.jpg', likes: 763, caption: 'Actual photo of our cloud budget evaporating if we ever allow video uploads.' },
  { id: 'sp-6', handle: 'commute_poet', displayName: 'Commute Poet', bio: 'Zero reels. Just quiet rides.', subtitle: 'Zero Reels Zone · 5h', avatar: 'C', image: './images/06-bike.jpg', likes: 215, caption: 'No dramatic slow-mo audio here. Just a quiet ride past an old green window.' },
  { id: 'sp-7', handle: 'no_videos', displayName: 'No Videos', bio: 'MP4 uploads permanently banned.', subtitle: 'Photos Only · 7h', avatar: 'N', image: './images/07-river.jpg', likes: 1490, caption: 'This peaceful river view is brought to you by banning MP4s and saving real money.' },
  { id: 'sp-8', handle: 'pretend_botanist', displayName: 'Pretend Botanist', bio: 'One flower photo = photographer.', subtitle: 'Soft Light Era · 9h', avatar: 'P', image: './images/08-bloom.jpg', likes: 3320, caption: 'One flower photo = legally allowed to put "photographer" in your bio.' },
  { id: 'sp-9', handle: 'minimalist_bro', displayName: 'Minimalist Bro', bio: 'Negative space connoisseur.', subtitle: 'Deep Thoughts · 12h', avatar: 'M', image: './images/09-lily.jpg', likes: 944, caption: 'Negative space because my brain ran out of captions at 2 AM.' },
  { id: 'sp-10', handle: 'main_character', displayName: 'Main Character', bio: 'Walking into the fog.', subtitle: 'Morning Fog · 1d', avatar: 'B', image: './images/10-fog.jpg', likes: 618, caption: 'Ten photos deep. The check-in popup is right below — skip it if you dare.' },
  { id: 'sp-11', handle: 'still_scrolling', displayName: 'Still Scrolling', bio: 'Skipped the 10-photo check-in.', subtitle: 'Post #11 Club · 1d', avatar: 'W', image: './images/11-falls.jpg', likes: 1842, caption: 'Congrats on skipping the popup. Here is a waterfall for your bravery.' },
  { id: 'sp-12', handle: 'yosemite_tab', displayName: 'Yosemite Tab', bio: 'Living vicariously through JPEGs.', subtitle: 'Valley View · 2d', avatar: 'Y', image: './images/12-valley.jpg', likes: 2491, caption: 'Definitely cheaper than flights. Still zero videos.' },
  { id: 'sp-13', handle: 'coast_line', displayName: 'Coast Line', bio: 'Salty air, compressed pixels.', subtitle: 'Sea Stacks · 2d', avatar: 'K', image: './images/13-cliffs.jpg', likes: 974, caption: 'Okay maybe scrolling past 10 was worth it for this view.' },
  { id: 'sp-14', handle: 'skyline_5am', displayName: 'Skyline 5AM', bio: 'Always awake for sunrise.', subtitle: 'Golden Hour · 3d', avatar: 'A', image: './images/14-dawn.jpg', likes: 3108, caption: 'If it looks like this outside your window right now, seriously go to bed.' },
  { id: 'sp-15', handle: 'final_boss', displayName: 'Final Boss', bio: 'Watching you scroll past 15 photos.', subtitle: 'Quiet Judgment · 4d', avatar: 'F', image: './images/15-wild.jpg', likes: 7420, caption: 'You reached photo #15. She is not angry, just disappointed.' }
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
const mainTopBar = document.getElementById('main-top-bar');
const storiesStrip = document.getElementById('stories-strip');
const communityPostsList = document.getElementById('community-posts-list');
const staticPostsList = document.getElementById('static-posts-list');
const exploreSearch = document.getElementById('explore-search');
const exploreAccountsWrap = document.getElementById('explore-accounts-wrap');
const exploreAccountsList = document.getElementById('explore-accounts-list');
const exploreGrid = document.getElementById('explore-grid');
const feedBlurZone = document.getElementById('feed-blur-zone');

const dmInboxPanel = document.getElementById('dm-inbox-panel');
const dmThreadPanel = document.getElementById('dm-thread-panel');
const dmSignedOut = document.getElementById('dm-signed-out');
const dmSignedIn = document.getElementById('dm-signed-in');
const dmConversationsList = document.getElementById('dm-conversations-list');
const dmNoChats = document.getElementById('dm-no-chats');
const dmPeopleList = document.getElementById('dm-people-list');
const dmMessagesList = document.getElementById('dm-messages-list');
const dmMessagesScroll = document.getElementById('dm-messages-scroll');
const dmInput = document.getElementById('dm-input');
const dmSendBtn = document.getElementById('dm-send-btn');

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

function showToast(msg, duration = 3000) {
  if (!toastEl) return;
  toastEl.textContent = msg;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { toastEl.hidden = true; }, duration);
}

function toMillis(ts) {
  if (ts && typeof ts.toMillis === 'function') return ts.toMillis();
  if (typeof ts === 'number') return ts;
  return 0;
}

function formatRelativeTime(ts) {
  const ms = toMillis(ts) || Date.now();
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm';
  if (diffSec < 86400) return Math.floor(diffSec / 3600) + 'h';
  return Math.floor(diffSec / 86400) + 'd';
}

function getOwnProfile() {
  if (currentUser) {
    const rawName = (currentUser.displayName || (currentUser.email ? currentUser.email.split('@')[0] : '')).trim();
    const displayName = rawName || 'Google User';
    const emailPrefix = currentUser.email ? currentUser.email.split('@')[0] : 'minstagrammer';
    const cleaned = emailPrefix.toLowerCase().replace(/[^a-z0-9._-]/g, '_') || 'member';
    const handle = '@' + cleaned.slice(0, 48);
    const rawAvatar = currentUser.photoURL || '';
    const photoURL = /^https:\/\//i.test(rawAvatar) && rawAvatar.length <= 500 ? rawAvatar : '';
    const initial = displayName.charAt(0).toUpperCase() || 'M';
    return {
      uid: currentUser.uid,
      displayName,
      handle,
      photoURL,
      initial,
      signedIn: true,
      postCount: state.totalPostsCount,
      certifiedMinstagrammer: state.certifiedMinstagrammer,
      celebrityCount: state.celebrityCount,
      mintVerified: state.mintVerified
    };
  }
  return {
    uid: '',
    displayName: 'Sign in to post',
    handle: '@not_signed_in',
    photoURL: '',
    initial: '?',
    signedIn: false,
    postCount: 0,
    certifiedMinstagrammer: false,
    celebrityCount: state.celebrityCount,
    mintVerified: state.mintVerified
  };
}

function getConvId(uidA, uidB) {
  return [uidA, uidB].sort().join('__');
}

function createVerifiedBadge(large) {
  const span = el('span', 'ig-verified' + (large ? ' is-lg' : ''));
  span.title = 'Verified (Said "I\'m a celebrity" 100 times)';
  span.setAttribute('aria-label', 'Verified');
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

function fillAvatarNode(node, avatarUrl, initial, altText) {
  node.textContent = '';
  if (avatarUrl && /^https:\/\//i.test(avatarUrl)) {
    const img = document.createElement('img');
    img.src = avatarUrl;
    img.alt = altText || 'Profile avatar';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => { node.textContent = initial || '?'; });
    node.appendChild(img);
  } else {
    node.textContent = initial || '?';
  }
}

function openDialog(dlg) { if (dlg && !dlg.open) dlg.showModal(); }
function closeDialog(dlg) { if (dlg && dlg.open) dlg.close(); }

function openAuthPrompt(subText) {
  document.getElementById('auth-dialog-sub').textContent =
    subText || 'Sign in with Google to upload photos, message people, and earn badges.';
  openDialog(authDialog);
}

function requireSignInThenCreate() {
  if (!currentUser) {
    pendingOpenCreate = true;
    openAuthPrompt('Sign in with Google first to upload photos and share them with everyone.');
    return;
  }
  const own = getOwnProfile();
  fillAvatarNode(document.getElementById('create-author-avatar'), own.photoURL, own.initial, own.displayName);
  document.getElementById('create-author-handle').textContent = own.handle.replace(/^@/, '');
  document.getElementById('create-progress-copy').textContent = own.certifiedMinstagrammer
    ? 'Photos only · Certified Minstagrammer ✦'
    : `Photos only · ${Math.min(own.postCount, 3)}/3 to badge`;
  openDialog(createDialog);
}

/* ---------- Dialog Light-Dismiss Fallback (Safari) ---------- */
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
    pendingOpenCreate = false;
    pendingMessagePeer = null;
    pendingFollowTarget = null;
    closeDialog(document.getElementById(btn.dataset.closeDialog));
  });
});

/* ---------- Navigation & Tab Views ---------- */
const views = {
  feed: document.getElementById('view-feed'),
  explore: document.getElementById('view-explore'),
  reels: document.getElementById('view-reels'),
  messages: document.getElementById('view-messages'),
  profile: document.getElementById('view-profile')
};

function switchTab(target, opts = {}) {
  activeTab = target;
  Object.entries(views).forEach(([key, section]) => {
    if (!section) return;
    section.hidden = key !== target;
    section.classList.toggle('is-active', key === target);
  });

  // Hide global brand header inside Profile & Messages so they look like native IG screens!
  if (mainTopBar) {
    mainTopBar.hidden = (target === 'profile' || target === 'messages');
  }

  document.querySelectorAll('.nav-tab').forEach((btn) => {
    const active = btn.dataset.tab === target;
    btn.classList.toggle('is-active', active);
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
  });

  if (target === 'profile' && !opts.keepViewedProfile) {
    viewedProfile = null;
    activeProfileSubTab = 'posts';
    renderProfile();
  }
  if (target === 'messages' && !opts.keepThread) {
    closeThread();
    renderMessagesInbox();
  }
  if (target === 'explore') {
    renderExplore();
  }

  window.scrollTo({ top: 0, behavior: 'instant' });
}

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-switch-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.switchTab));
});

/* ---------- View Any Account (User or Static Seed Account) ---------- */
function findUserProfileData(uid, fallback = {}) {
  const fromDir = directoryProfiles.find((p) => p.uid === uid);
  if (fromDir) return fromDir;
  const fromPosts = communityPosts.find((p) => p.uid === uid);
  return {
    uid,
    displayName: fallback.displayName || (fromPosts && fromPosts.authorName) || 'Member',
    handle: fallback.handle || (fromPosts && fromPosts.authorHandle) || '@member',
    photoURL: fallback.photoURL || (fromPosts && fromPosts.authorAvatar) || '',
    certifiedMinstagrammer: Boolean(fromPosts && fromPosts.isCertifiedPost),
    mintVerified: Boolean(fromPosts && fromPosts.verified),
    celebrityCount: fromPosts && fromPosts.verified ? 100 : 0,
    postCount: communityPosts.filter((p) => p.uid === uid).length
  };
}

function openUserProfile(uid, fallback = {}) {
  if (activeTab !== 'profile') lastTabBeforeProfile = activeTab;
  if (currentUser && uid === currentUser.uid) {
    viewedProfile = null;
  } else {
    viewedProfile = { kind: 'user', ...findUserProfileData(uid, fallback) };
  }
  activeProfileSubTab = 'posts';
  renderProfile();
  switchTab('profile', { keepViewedProfile: true });
}

function openStaticProfile(staticPost) {
  if (activeTab !== 'profile') lastTabBeforeProfile = activeTab;
  viewedProfile = {
    kind: 'static',
    handle: '@' + staticPost.handle,
    rawHandle: staticPost.handle,
    displayName: staticPost.displayName || staticPost.handle,
    avatar: staticPost.avatar,
    bio: staticPost.bio || 'Archive account · photos only.'
  };
  activeProfileSubTab = 'posts';
  renderProfile();
  switchTab('profile', { keepViewedProfile: true });
}

document.getElementById('profile-back-btn').addEventListener('click', () => {
  viewedProfile = null;
  switchTab(lastTabBeforeProfile || 'feed', { keepViewedProfile: false });
});

document.getElementById('profile-create-top-btn').addEventListener('click', requireSignInThenCreate);

/* ---------- Profile Sub-Tabs (Posts | Saved | Badges) ---------- */
function setProfileSubTab(name) {
  activeProfileSubTab = name;
  document.querySelectorAll('.profile-tab').forEach((btn) => {
    btn.setAttribute('aria-selected', String(btn.dataset.profileTab === name));
  });
  document.getElementById('profile-panel-posts').hidden = name !== 'posts';
  document.getElementById('profile-panel-saved').hidden = name !== 'saved';
  document.getElementById('profile-panel-badges').hidden = name !== 'badges';
}

document.querySelectorAll('.profile-tab').forEach((btn) => {
  btn.addEventListener('click', () => setProfileSubTab(btn.dataset.profileTab));
});

/* ---------- Confetti & Fanfare ---------- */
function fireConfetti() {
  if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  const canvas = document.getElementById('confetti-canvas');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;

  const colors = ['#feda75', '#fa7e1e', '#d62976', '#962fbf', '#4f5bd5', '#0095f6', '#ffffff'];
  const particles = Array.from({ length: 220 }, (_, i) => {
    const fromLeft = i % 2 === 0;
    return {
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
    };
  });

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
    [523.25, 659.25, 783.99, 1046.5].forEach((freq, i) => {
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
  } catch (err) {}
}

/* ---------- Firestore Subscriptions ---------- */
async function syncUserProfileToFirestore() {
  if (!db || !currentUser) return;
  const p = getOwnProfile();
  try {
    await setDoc(doc(db, 'profiles', currentUser.uid), {
      displayName: p.displayName.slice(0, 80),
      handle: p.handle.slice(0, 50),
      photoURL: p.photoURL.slice(0, 500),
      postCount: Math.max(0, Math.min(10000, Math.floor(state.totalPostsCount))),
      certifiedMinstagrammer: Boolean(state.certifiedMinstagrammer),
      celebrityCount: Math.max(0, Math.min(100, Math.floor(state.celebrityCount))),
      mintVerified: Boolean(state.mintVerified),
      updatedAt: serverTimestamp()
    });
  } catch (err) {}
}

async function loadOwnProfileFromFirestore(uid) {
  if (!db || !uid) return;
  try {
    const snap = await getDoc(doc(db, 'profiles', uid));
    if (snap.exists()) {
      const data = snap.data();
      state.totalPostsCount = Math.max(state.totalPostsCount, Number(data.postCount || 0));
      state.certifiedMinstagrammer = Boolean(state.certifiedMinstagrammer || data.certifiedMinstagrammer);
      state.celebrityCount = Math.max(state.celebrityCount, Number(data.celebrityCount || 0));
      state.mintVerified = Boolean(state.mintVerified || data.mintVerified);
      saveState();
      updateVerifyUI();
      renderProfile();
    } else {
      await syncUserProfileToFirestore();
    }
  } catch (err) {}
}

function subscribeCommunityData() {
  if (!db) return;
  try {
    onSnapshot(
      query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(40)),
      (snapshot) => {
        firestoreReady = true;
        firestoreErrorMsg = '';
        communityPosts = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderPosts();
      },
      (err) => {
        firestoreReady = false;
        firestoreErrorMsg = err && err.code ? err.code : 'firestore-unavailable';
      }
    );

    onSnapshot(
      query(collection(db, 'profiles'), limit(50)),
      (snapshot) => {
        directoryProfiles = snapshot.docs.map((d) => ({ uid: d.id, ...d.data() }));
        if (activeTab === 'explore') renderExplore();
        if (activeTab === 'messages') renderMessagesInbox();
        if (viewedProfile && viewedProfile.kind === 'user') {
          viewedProfile = { kind: 'user', ...findUserProfileData(viewedProfile.uid, viewedProfile) };
          renderProfile();
        }
      },
      () => {}
    );

    onSnapshot(
      query(collection(db, 'follows'), limit(500)),
      (snapshot) => {
        followsList = snapshot.docs.map((d) => d.data());
        if (activeTab === 'profile') renderProfile();
      },
      () => {}
    );
  } catch (err) {
    firestoreReady = false;
  }
}

function subscribeConversations() {
  if (unsubConversations) {
    unsubConversations();
    unsubConversations = null;
  }
  conversations = [];
  if (!db || !currentUser) return;

  try {
    const convQ = query(
      collection(db, 'conversations'),
      where('participants', 'array-contains', currentUser.uid)
    );
    unsubConversations = onSnapshot(
      convQ,
      (snapshot) => {
        conversations = snapshot.docs
          .map((d) => ({ id: d.id, ...d.data() }))
          .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
        if (activeTab === 'messages' && !activePeer) renderMessagesInbox();
      },
      () => {}
    );
  } catch (err) {}
}

/* ---------- Stories ---------- */
function renderStories() {
  if (!storiesStrip) return;
  storiesStrip.textContent = '';
  const own = getOwnProfile();

  const selfBtn = el('button', 'story-item');
  selfBtn.type = 'button';
  const selfRing = el('div', 'story-ring is-self');
  const selfAvatar = el('div', 'story-avatar');
  fillAvatarNode(selfAvatar, own.photoURL, own.initial, own.displayName);
  selfRing.appendChild(selfAvatar);
  selfRing.appendChild(el('span', 'story-plus', '+'));
  selfBtn.appendChild(selfRing);
  selfBtn.appendChild(el('span', 'story-label', 'Your story'));
  selfBtn.addEventListener('click', requireSignInThenCreate);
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

/* ---------- Post Icon Helper ---------- */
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

/* ---------- Build Post Card (Clickable Authors -> Profile!) ---------- */
function buildPostElement(post, options) {
  const isCommunity = Boolean(options.isCommunity);
  const article = el('article', 'post-card');
  article.dataset.postIndex = String(options.feedPosition);

  const openAuthor = () => {
    if (isCommunity) {
      openUserProfile(post.uid, {
        displayName: post.authorName,
        handle: post.authorHandle,
        photoURL: post.authorAvatar
      });
    } else {
      openStaticProfile(post);
    }
  };

  const header = el('div', 'post-header');
  const userBtn = el('button', 'post-user-btn');
  userBtn.type = 'button';
  userBtn.addEventListener('click', openAuthor);

  const avatar = el('div', 'post-avatar');
  if (isCommunity) {
    const init = (post.authorName || post.authorHandle || 'M').replace(/^@/, '').charAt(0).toUpperCase();
    fillAvatarNode(avatar, post.authorAvatar || '', init, post.authorName || post.authorHandle);
  } else {
    avatar.textContent = post.avatar;
  }
  userBtn.appendChild(avatar);

  const meta = el('div', 'post-meta');
  const authorRow = el('div', 'post-author-row');
  const handleText = isCommunity ? String(post.authorHandle || 'member').replace(/^@/, '') : post.handle;
  authorRow.appendChild(el('span', 'post-author', handleText));

  const isOwnPost = isCommunity && currentUser && post.uid === currentUser.uid;
  const authorProfile = isCommunity ? directoryProfiles.find((p) => p.uid === post.uid) : null;
  const showVerified = isCommunity ? Boolean(post.verified || (authorProfile && authorProfile.mintVerified) || (isOwnPost && state.mintVerified)) : false;
  const showCert = isCommunity ? Boolean(post.isCertifiedPost) : false;

  if (showVerified) authorRow.appendChild(createVerifiedBadge(false));
  if (showCert) authorRow.appendChild(createCertBadge());

  meta.appendChild(authorRow);
  meta.appendChild(el('span', 'post-sub', isCommunity ? formatRelativeTime(post.createdAt) : post.subtitle));
  userBtn.appendChild(meta);
  header.appendChild(userBtn);

  const right = el('div', 'post-header-right');
  if (isOwnPost) {
    const delBtn = el('button', 'delete-post-btn', 'Delete');
    delBtn.type = 'button';
    delBtn.addEventListener('click', async () => {
      try {
        await deleteDoc(doc(db, 'posts', post.id));
        showToast('Post deleted.');
      } catch (err) {
        showToast('Could not delete post right now.');
      }
    });
    right.appendChild(delBtn);
  }
  if (options.feedPosition) {
    right.appendChild(el('span', 'post-index-tag', `#${options.feedPosition}`));
  }
  header.appendChild(right);
  article.appendChild(header);

  const mediaWrap = el('div', 'post-media-wrap');
  const img = document.createElement('img');
  img.src = isCommunity ? post.imageData : post.image;
  img.alt = post.caption || 'Minstagram photo';
  img.loading = isCommunity ? 'eager' : 'lazy';
  mediaWrap.appendChild(img);
  if (isCommunity && post.isCertifiedPost) {
    mediaWrap.appendChild(el('span', 'cert-badge post-stamp', '✦ Certified'));
  }
  article.appendChild(mediaWrap);

  const likedBy = isCommunity && Array.isArray(post.likedBy) ? post.likedBy : [];
  const isLiked = isCommunity
    ? Boolean(currentUser && likedBy.includes(currentUser.uid))
    : Boolean(state.likesMap[post.id]);
  const isSaved = Boolean(state.savedMap[post.id]);
  const displayLikes = isCommunity ? likedBy.length : post.likes + (isLiked ? 1 : 0);

  const actions = el('div', 'post-actions');
  const leftActions = el('div', 'post-actions-left');

  const likeBtn = el('button', 'action-btn' + (isLiked ? ' is-liked' : ''));
  likeBtn.type = 'button';
  likeBtn.setAttribute('aria-label', isLiked ? 'Unlike' : 'Like');
  likeBtn.appendChild(makeActionIcon(isLiked ? 'heart-filled' : 'heart'));
  likeBtn.addEventListener('click', async () => {
    if (isCommunity) {
      if (!currentUser) {
        openAuthPrompt('Sign in with Google to like posts.');
        return;
      }
      try {
        await updateDoc(doc(db, 'posts', post.id), {
          likedBy: isLiked ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid)
        });
      } catch (err) {
        showToast('Could not update like right now.');
      }
    } else {
      state.likesMap[post.id] = !state.likesMap[post.id];
      saveState();
      renderPosts();
    }
  });
  leftActions.appendChild(likeBtn);

  const commentBtn = el('button', 'action-btn');
  commentBtn.type = 'button';
  commentBtn.setAttribute('aria-label', 'Message author');
  commentBtn.appendChild(makeActionIcon('comment'));
  commentBtn.addEventListener('click', () => {
    if (isCommunity) {
      if (isOwnPost) showToast('You cannot message yourself (yet).');
      else startDirectMessage({ kind: 'user', ...findUserProfileData(post.uid, { displayName: post.authorName, handle: post.authorHandle, photoURL: post.authorAvatar }) });
    } else {
      startDirectMessage({ kind: 'static', handle: '@' + post.handle, displayName: post.displayName, avatar: post.avatar });
    }
  });
  leftActions.appendChild(commentBtn);

  const shareBtn = el('button', 'action-btn');
  shareBtn.type = 'button';
  shareBtn.setAttribute('aria-label', 'Send message');
  shareBtn.appendChild(makeActionIcon('share'));
  shareBtn.addEventListener('click', () => {
    if (isCommunity && !isOwnPost) {
      startDirectMessage({ kind: 'user', ...findUserProfileData(post.uid, { displayName: post.authorName, handle: post.authorHandle, photoURL: post.authorAvatar }) });
    } else {
      showToast('Open Messages to send a DM.');
    }
  });
  leftActions.appendChild(shareBtn);
  actions.appendChild(leftActions);

  const saveBtn = el('button', 'action-btn' + (isSaved ? ' is-saved' : ''));
  saveBtn.type = 'button';
  saveBtn.setAttribute('aria-label', isSaved ? 'Unsave' : 'Save');
  saveBtn.appendChild(makeActionIcon(isSaved ? 'bookmark-filled' : 'bookmark'));
  saveBtn.addEventListener('click', () => {
    state.savedMap[post.id] = !state.savedMap[post.id];
    saveState();
    renderPosts();
    showToast(state.savedMap[post.id] ? 'Saved to your profile.' : 'Removed from saved.');
  });
  actions.appendChild(saveBtn);
  article.appendChild(actions);

  const footer = el('div', 'post-footer');
  footer.appendChild(el('span', 'post-likes', `${displayLikes.toLocaleString()} ${displayLikes === 1 ? 'like' : 'likes'}`));
  if (post.caption) {
    const cap = el('p', 'post-caption');
    const authorCapBtn = el('button', 'post-caption-author', handleText);
    authorCapBtn.type = 'button';
    authorCapBtn.addEventListener('click', openAuthor);
    cap.appendChild(authorCapBtn);
    cap.appendChild(document.createTextNode(post.caption));
    footer.appendChild(cap);
  }
  footer.appendChild(el('span', 'post-time', isCommunity ? formatRelativeTime(post.createdAt) : 'Static photo · zero video'));
  article.appendChild(footer);

  return article;
}

/* ---------- Scroll Observers (Skippable 10-Photo Check-In) ---------- */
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
  }, { threshold: 0.35 });

  document.querySelectorAll('#feed-blur-zone [data-post-index]').forEach((node) => postObserver.observe(node));

  const sentinel = document.getElementById('scroll-break-sentinel');
  if (sentinel) {
    lockObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting && !scrollLockDismissed && activeTab === 'feed') {
          highestPostSeen = Math.max(highestPostSeen, 10);
          updateHud();
          triggerScrollLock();
        }
      });
    }, { threshold: 0.1 });
    lockObserver.observe(sentinel);
  }
}

/* ---------- Render Feed, Explore, Profile & HUD ---------- */
function renderPosts() {
  let feedIdx = 0;
  let insertedSentinel = false;

  const insertSentinelIfTenth = (parent) => {
    if (feedIdx === 10 && !insertedSentinel) {
      const sentinel = el('div', 'scroll-break-sentinel');
      sentinel.id = 'scroll-break-sentinel';
      sentinel.setAttribute('aria-hidden', 'true');
      parent.appendChild(sentinel);
      insertedSentinel = true;
    }
  };

  communityPostsList.textContent = '';
  communityPosts.forEach((post) => {
    feedIdx++;
    communityPostsList.appendChild(buildPostElement(post, { isCommunity: true, feedPosition: feedIdx }));
    insertSentinelIfTenth(communityPostsList);
  });

  staticPostsList.textContent = '';
  STATIC_POSTS.forEach((post) => {
    feedIdx++;
    staticPostsList.appendChild(buildPostElement(post, { isCommunity: false, feedPosition: feedIdx }));
    insertSentinelIfTenth(staticPostsList);
  });

  renderExplore();
  renderProfile();
  setupObservers();
}

function renderExplore() {
  if (!exploreGrid || !exploreAccountsList) return;
  const q = (exploreSearch ? exploreSearch.value : '').trim().toLowerCase();

  // Accounts list (real Firestore profiles + static accounts)
  exploreAccountsList.textContent = '';
  const realAccounts = directoryProfiles.map((p) => ({
    kind: 'user',
    uid: p.uid,
    displayName: p.displayName || 'Member',
    handle: p.handle || '@member',
    photoURL: p.photoURL || '',
    verified: Boolean(p.mintVerified)
  }));
  const seedAccounts = STATIC_POSTS.map((p) => ({
    kind: 'static',
    rawPost: p,
    displayName: p.displayName,
    handle: '@' + p.handle,
    avatar: p.avatar,
    verified: false
  }));
  const matchedAccounts = realAccounts.concat(seedAccounts).filter((acc) => {
    return !q || acc.handle.toLowerCase().includes(q) || acc.displayName.toLowerCase().includes(q);
  }).slice(0, q ? 15 : 6);

  exploreAccountsWrap.hidden = matchedAccounts.length === 0;
  matchedAccounts.forEach((acc) => {
    const row = el('button', 'account-row');
    row.type = 'button';
    const left = el('div', 'account-row-left');
    const av = el('div', 'account-row-avatar');
    if (acc.kind === 'user') {
      fillAvatarNode(av, acc.photoURL, (acc.displayName || 'M').charAt(0).toUpperCase(), acc.displayName);
    } else {
      av.textContent = acc.avatar;
    }
    left.appendChild(av);

    const meta = el('div', 'account-row-meta');
    const line = el('span', 'account-row-handle-line');
    line.appendChild(document.createTextNode(acc.handle.replace(/^@/, '')));
    if (acc.verified) line.appendChild(createVerifiedBadge(false));
    meta.appendChild(line);
    meta.appendChild(el('span', 'account-row-sub', acc.displayName));
    left.appendChild(meta);
    row.appendChild(left);
    if (acc.kind === 'user') row.appendChild(el('span', 'account-row-tag', 'View'));

    row.addEventListener('click', () => {
      if (acc.kind === 'user') openUserProfile(acc.uid, acc);
      else openStaticProfile(acc.rawPost);
    });
    exploreAccountsList.appendChild(row);
  });

  // Photo grid
  exploreGrid.textContent = '';
  const combined = [
    ...communityPosts.map((p) => ({
      kind: 'user',
      uid: p.uid,
      image: p.imageData,
      handle: String(p.authorHandle || 'member').replace(/^@/, ''),
      displayName: p.authorName,
      photoURL: p.authorAvatar,
      caption: p.caption || '',
      certified: Boolean(p.isCertifiedPost)
    })),
    ...STATIC_POSTS.map((p) => ({
      kind: 'static',
      rawPost: p,
      image: p.image,
      handle: p.handle,
      caption: p.caption,
      certified: false
    }))
  ].filter((p) => !q || p.caption.toLowerCase().includes(q) || p.handle.toLowerCase().includes(q));

  combined.forEach((p) => {
    const tile = el('button', 'grid-tile');
    tile.type = 'button';
    tile.setAttribute('aria-label', p.handle + ': ' + p.caption);
    const img = document.createElement('img');
    img.src = p.image;
    img.alt = p.caption || p.handle;
    img.loading = 'lazy';
    tile.appendChild(img);
    if (p.certified) tile.appendChild(el('span', 'grid-tile-badge', '✦'));
    tile.addEventListener('click', () => showPostPreview(p));
    exploreGrid.appendChild(tile);
  });
}

if (exploreSearch) exploreSearch.addEventListener('input', renderExplore);

function showPostPreview(p) {
  document.getElementById('info-dialog-title').textContent = '@' + String(p.handle).replace(/^@/, '');
  const body = document.getElementById('info-dialog-body');
  body.textContent = '';
  const preview = document.createElement('img');
  preview.src = p.image || p.imageData;
  preview.alt = p.caption || p.handle;
  preview.style.borderRadius = '10px';
  body.appendChild(preview);
  if (p.certified || p.isCertifiedPost) body.appendChild(createCertBadge());
  if (p.caption) body.appendChild(el('p', '', p.caption));
  openDialog(infoDialog);
}

function updateHud() {
  const hudPosts = document.getElementById('hud-posts');
  if (hudPosts) {
    hudPosts.textContent = '';
    hudPosts.appendChild(document.createTextNode('Posts: '));
    hudPosts.appendChild(el('strong', '', state.certifiedMinstagrammer ? 'CERTIFIED ✦' : `${Math.min(state.totalPostsCount, 3)}/3`));
    hudPosts.classList.toggle('is-done', state.certifiedMinstagrammer);
  }
  const hudVerify = document.getElementById('hud-verify');
  if (hudVerify) {
    hudVerify.textContent = '';
    hudVerify.appendChild(document.createTextNode('Verified: '));
    hudVerify.appendChild(el('strong', '', state.mintVerified ? '✓' : `${state.celebrityCount}/100`));
    hudVerify.classList.toggle('is-done', state.mintVerified);
  }
  const hudScroll = document.getElementById('hud-scroll');
  if (hudScroll) {
    hudScroll.textContent = '';
    hudScroll.appendChild(document.createTextNode('Scroll: '));
    hudScroll.appendChild(el('strong', '', highestPostSeen > 10 ? String(highestPostSeen) : `${highestPostSeen}/10`));
    hudScroll.classList.toggle('is-done', highestPostSeen >= 10);
  }
  const popoverVerifyTag = document.getElementById('popover-verify-tag');
  if (popoverVerifyTag) popoverVerifyTag.textContent = state.mintVerified ? '✓' : `${state.celebrityCount}/100`;
}

function getFollowDocId(followerUid, targetUid) {
  return `${followerUid}__${targetUid}`;
}

function isFollowingUser(targetUid) {
  if (!currentUser || !targetUid) return false;
  return followsList.some((f) => f.followerUid === currentUser.uid && f.targetUid === targetUid);
}

function getFollowCounts(uid) {
  if (!uid) return { followers: 0, following: 0 };
  let followers = 0;
  let following = 0;
  followsList.forEach((f) => {
    if (f.targetUid === uid) followers++;
    if (f.followerUid === uid) following++;
  });
  return { followers, following };
}

async function toggleFollow(targetProfile) {
  if (!targetProfile || targetProfile.kind !== 'user' || !targetProfile.uid) return;
  if (!currentUser) {
    pendingFollowTarget = targetProfile;
    openAuthPrompt(`Sign in with Google to follow ${targetProfile.handle || targetProfile.displayName}.`);
    return;
  }
  if (targetProfile.uid === currentUser.uid || !db) return;

  const followRef = doc(db, 'follows', getFollowDocId(currentUser.uid, targetProfile.uid));
  const already = isFollowingUser(targetProfile.uid);
  try {
    if (already) {
      await deleteDoc(followRef);
      showToast(`Unfollowed ${targetProfile.handle || targetProfile.displayName}`);
    } else {
      await setDoc(followRef, {
        followerUid: currentUser.uid,
        targetUid: targetProfile.uid,
        createdAt: serverTimestamp()
      });
      showToast(`Following ${targetProfile.handle || targetProfile.displayName}`);
    }
  } catch (err) {
    const code = err && err.code ? err.code : '';
    showToast(code === 'permission-denied'
      ? 'Publish the updated firestore.rules in Firebase Console to enable Follow.'
      : `Could not update follow (${code || 'error'}).`);
  }
}

function openFollowListModal(mode, targetUid) {
  if (!targetUid) return;
  const title = mode === 'followers' ? 'Followers' : 'Following';
  document.getElementById('info-dialog-title').textContent = title;
  const body = document.getElementById('info-dialog-body');
  body.textContent = '';

  const uids = followsList
    .filter((f) => (mode === 'followers' ? f.targetUid === targetUid : f.followerUid === targetUid))
    .map((f) => (mode === 'followers' ? f.followerUid : f.targetUid));

  if (uids.length === 0) {
    body.appendChild(el('p', 'muted-small', mode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'));
    openDialog(infoDialog);
    return;
  }

  uids.forEach((uid) => {
    const u = findUserProfileData(uid);
    const row = el('button', 'account-row');
    row.type = 'button';
    const left = el('div', 'account-row-left');
    const av = el('div', 'account-row-avatar');
    fillAvatarNode(av, u.photoURL || '', (u.displayName || 'M').charAt(0).toUpperCase(), u.displayName);
    left.appendChild(av);
    const meta = el('div', 'account-row-meta');
    const line = el('span', 'account-row-handle-line');
    line.appendChild(document.createTextNode(String(u.handle || '@member').replace(/^@/, '')));
    if (u.mintVerified) line.appendChild(createVerifiedBadge(false));
    meta.appendChild(line);
    meta.appendChild(el('span', 'account-row-sub', u.displayName || 'Member'));
    left.appendChild(meta);
    row.appendChild(left);
    row.addEventListener('click', () => {
      closeDialog(infoDialog);
      openUserProfile(uid, u);
    });
    body.appendChild(row);
  });
  openDialog(infoDialog);
}

function renderProfile() {
  const own = getOwnProfile();

  // Top header auth button & bottom nav avatar
  const topAuthBtn = document.getElementById('top-auth-btn');
  if (topAuthBtn) {
    topAuthBtn.classList.toggle('is-signed-in', own.signedIn);
    if (own.signedIn) fillAvatarNode(topAuthBtn, own.photoURL, own.initial, own.displayName);
    else topAuthBtn.textContent = 'Sign in';
  }
  fillAvatarNode(document.getElementById('nav-avatar'), own.photoURL, own.initial, own.displayName);

  const isOwn = !viewedProfile;
  const backBtn = document.getElementById('profile-back-btn');
  const createTopBtn = document.getElementById('profile-create-top-btn');
  const savedTab = document.getElementById('profile-tab-saved');
  const accountFooter = document.getElementById('profile-account-footer');

  backBtn.hidden = isOwn;
  createTopBtn.hidden = !isOwn;
  savedTab.hidden = !isOwn;
  accountFooter.hidden = !isOwn;

  let displayName = '';
  let handle = '';
  let bio = '';
  let verified = false;
  let certified = false;
  let postsForGrid = [];
  let followersText = '0';
  let followingText = '0';
  let activeUidForStats = '';

  const avatarEl = document.getElementById('profile-avatar');
  if (isOwn) {
    displayName = own.displayName;
    handle = own.handle;
    bio = own.signedIn
      ? 'Photos only. No reels. No excuses.'
      : 'Sign in with Google to upload photos, message people, and unlock badges.';
    verified = own.mintVerified;
    certified = own.certifiedMinstagrammer;
    postsForGrid = currentUser ? communityPosts.filter((p) => p.uid === currentUser.uid) : [];
    activeUidForStats = own.uid;
    const c = getFollowCounts(own.uid);
    followersText = String(c.followers);
    followingText = String(c.following);
    fillAvatarNode(avatarEl, own.photoURL, own.initial, own.displayName);
  } else if (viewedProfile.kind === 'user') {
    displayName = viewedProfile.displayName || 'Member';
    handle = viewedProfile.handle || '@member';
    bio = 'Member on Minstagram · photos only.';
    verified = Boolean(viewedProfile.mintVerified);
    certified = Boolean(viewedProfile.certifiedMinstagrammer);
    postsForGrid = communityPosts.filter((p) => p.uid === viewedProfile.uid);
    activeUidForStats = viewedProfile.uid;
    const c = getFollowCounts(viewedProfile.uid);
    followersText = String(c.followers);
    followingText = String(c.following);
    fillAvatarNode(avatarEl, viewedProfile.photoURL || '', displayName.charAt(0).toUpperCase(), displayName);
  } else {
    displayName = viewedProfile.displayName;
    handle = viewedProfile.handle;
    bio = viewedProfile.bio;
    postsForGrid = STATIC_POSTS.filter((p) => p.handle === viewedProfile.rawHandle);
    followersText = '1.2k';
    followingText = '0';
    avatarEl.textContent = viewedProfile.avatar || 'M';
  }

  avatarEl.classList.toggle('has-ring', postsForGrid.length > 0);
  document.getElementById('profile-top-handle').textContent = handle.replace(/^@/, '');

  const topVer = document.getElementById('profile-top-verified');
  const bodyVer = document.getElementById('profile-verified-slot');
  topVer.textContent = '';
  bodyVer.textContent = '';
  if (verified) {
    topVer.appendChild(createVerifiedBadge(false));
    bodyVer.appendChild(createVerifiedBadge(true));
  }

  document.getElementById('stat-posts').textContent = String(postsForGrid.length);
  document.getElementById('stat-followers').textContent = followersText;
  document.getElementById('stat-following').textContent = followingText;
  document.getElementById('stat-followers-btn').onclick = () => {
    if (activeUidForStats) openFollowListModal('followers', activeUidForStats);
  };
  document.getElementById('stat-following-btn').onclick = () => {
    if (activeUidForStats) openFollowListModal('following', activeUidForStats);
  };
  document.getElementById('profile-name').textContent = displayName;
  document.getElementById('profile-bio').textContent = bio;

  const badgesRow = document.getElementById('profile-badges-row');
  badgesRow.textContent = '';
  if (certified) badgesRow.appendChild(createCertBadge());
  if (verified) badgesRow.appendChild(el('span', 'cert-badge', '✓ Celebrity (100×)'));

  // Action buttons row
  const actionsRow = document.getElementById('profile-actions-row');
  const pBtn = document.getElementById('profile-primary-btn');
  const sBtn = document.getElementById('profile-secondary-btn');
  actionsRow.classList.remove('is-single');

  if (isOwn) {
    if (own.signedIn) {
      pBtn.textContent = 'Share photo';
      pBtn.className = 'btn-ig-flat';
      pBtn.onclick = requireSignInThenCreate;
      sBtn.hidden = false;
      sBtn.textContent = own.mintVerified ? 'Verified ✓' : `Get verified (${own.celebrityCount}/100)`;
      sBtn.className = 'btn-ig-flat';
      sBtn.onclick = () => { updateVerifyUI(); openDialog(verifyDialog); };
    } else {
      actionsRow.classList.add('is-single');
      pBtn.textContent = 'Sign in with Google';
      pBtn.className = 'btn-ig-flat is-blue';
      pBtn.onclick = () => openAuthPrompt();
      sBtn.hidden = true;
    }
  } else if (viewedProfile.kind === 'user') {
    const following = isFollowingUser(viewedProfile.uid);
    pBtn.textContent = following ? 'Following' : 'Follow';
    pBtn.className = following ? 'btn-ig-flat' : 'btn-ig-flat is-blue';
    pBtn.onclick = () => toggleFollow(viewedProfile);
    sBtn.hidden = false;
    sBtn.textContent = 'Message';
    sBtn.className = 'btn-ig-flat';
    sBtn.onclick = () => startDirectMessage(viewedProfile);
  } else {
    pBtn.textContent = 'Message';
    pBtn.className = 'btn-ig-flat is-blue';
    pBtn.onclick = () => startDirectMessage(viewedProfile);
    sBtn.hidden = false;
    sBtn.textContent = 'Share profile';
    sBtn.className = 'btn-ig-flat';
    sBtn.onclick = () => showToast(`Shared ${handle}`);
  }

  // Posts grid
  const postsGrid = document.getElementById('profile-posts-grid');
  const emptyBox = document.getElementById('profile-empty');
  postsGrid.textContent = '';
  emptyBox.hidden = postsForGrid.length > 0;
  document.getElementById('profile-empty-title').textContent = isOwn ? 'Share photos' : 'No posts yet';
  document.getElementById('profile-empty-copy').textContent = isOwn
    ? (own.signedIn ? 'When you share photos, they will appear on your profile.' : 'Sign in with Google to share your first photo.')
    : `${handle} has not uploaded any photos yet.`;
  document.getElementById('empty-upload-btn').hidden = !isOwn;

  postsForGrid.forEach((post) => {
    const tile = el('button', 'grid-tile');
    tile.type = 'button';
    const img = document.createElement('img');
    img.src = post.imageData || post.image;
    img.alt = post.caption || 'Post';
    tile.appendChild(img);
    if (post.isCertifiedPost) tile.appendChild(el('span', 'grid-tile-badge', '✦ #3'));
    tile.addEventListener('click', () => showPostPreview({
      ...post,
      handle: post.authorHandle || post.handle
    }));
    postsGrid.appendChild(tile);
  });

  // Saved grid (own profile only)
  const savedGrid = document.getElementById('profile-saved-grid');
  const savedEmpty = document.getElementById('profile-saved-empty');
  savedGrid.textContent = '';
  const savedPosts = [
    ...communityPosts.filter((p) => state.savedMap[p.id]).map((p) => ({ ...p, handle: p.authorHandle || 'member', image: p.imageData })),
    ...STATIC_POSTS.filter((p) => state.savedMap[p.id])
  ];
  savedEmpty.hidden = savedPosts.length > 0;
  savedPosts.forEach((p) => {
    const tile = el('button', 'grid-tile');
    tile.type = 'button';
    const img = document.createElement('img');
    img.src = p.image;
    img.alt = p.caption || p.handle;
    tile.appendChild(img);
    tile.addEventListener('click', () => showPostPreview(p));
    savedGrid.appendChild(tile);
  });

  // Badges tab counters
  const badgePostCount = isOwn ? state.totalPostsCount : Number(viewedProfile.postCount || postsForGrid.length);
  const badgeCert = isOwn ? state.certifiedMinstagrammer : certified;
  const badgeVerCount = isOwn ? state.celebrityCount : (verified ? 100 : 0);
  const progress = Math.min(badgePostCount, 3);
  document.getElementById('minstagrammer-counter').textContent = badgeCert ? '3 / 3 ★' : `${progress} / 3`;
  document.getElementById('minstagrammer-bar').style.inlineSize = `${(progress / 3) * 100}%`;
  document.getElementById('minstagrammer-bar-wrap').setAttribute('aria-valuenow', String(progress));
  document.getElementById('minstagrammer-note').textContent = badgeCert
    ? 'Unlocked! Certified Minstagrammer badge earned for 3 photos.'
    : `Post ${3 - progress} more photo${3 - progress === 1 ? '' : 's'} to unlock an absurdly unnecessary confetti parade.`;

  document.getElementById('badge-verify-counter').textContent = verified ? '100 / 100 ✓' : `${badgeVerCount} / 100`;
  document.getElementById('badge-verify-bar').style.inlineSize = `${Math.min(100, badgeVerCount)}%`;
  document.getElementById('badge-verify-launch-btn').hidden = !isOwn;

  const profileAuthBtn = document.getElementById('profile-auth-btn');
  const profileAuthStatus = document.getElementById('profile-auth-status');
  const popoverAuthLabel = document.getElementById('popover-auth-label');
  if (own.signedIn) {
    profileAuthBtn.textContent = 'Sign out';
    profileAuthStatus.textContent = 'Signed in with Google';
    if (popoverAuthLabel) popoverAuthLabel.textContent = 'Sign out (' + own.handle + ')';
  } else {
    profileAuthBtn.textContent = 'Sign in with Google';
    profileAuthStatus.textContent = 'Sign in required to upload';
    if (popoverAuthLabel) popoverAuthLabel.textContent = 'Sign in with Google';
  }

  if (!isOwn && activeProfileSubTab === 'saved') setProfileSubTab('posts');
  else setProfileSubTab(activeProfileSubTab);

  updateHud();
}

/* ---------- Direct Messages (Live Firestore Inbox & Chat Thread) ---------- */
function renderMessagesInbox() {
  const own = getOwnProfile();
  document.getElementById('dm-inbox-handle').textContent = own.signedIn ? own.handle.replace(/^@/, '') : 'Messages';
  dmSignedOut.hidden = own.signedIn;
  dmSignedIn.hidden = !own.signedIn;
  if (!own.signedIn) return;

  dmConversationsList.textContent = '';
  dmNoChats.hidden = conversations.length > 0;

  conversations.forEach((conv) => {
    const otherUid = (conv.participants || []).find((id) => id !== currentUser.uid);
    if (!otherUid) return;
    const meta = (conv.participantMeta && conv.participantMeta[otherUid]) || {};
    const peerData = findUserProfileData(otherUid, meta);

    const row = el('button', 'dm-row');
    row.type = 'button';
    const av = el('div', 'dm-avatar');
    fillAvatarNode(av, peerData.photoURL, (peerData.displayName || 'M').charAt(0).toUpperCase(), peerData.displayName);
    row.appendChild(av);

    const body = el('div', 'dm-body');
    const top = el('div', 'dm-top');
    const nameLine = el('span', 'dm-name-line');
    nameLine.appendChild(document.createTextNode(peerData.displayName || peerData.handle));
    if (peerData.mintVerified) nameLine.appendChild(createVerifiedBadge(false));
    top.appendChild(nameLine);
    top.appendChild(el('span', 'dm-time', formatRelativeTime(conv.updatedAt)));
    body.appendChild(top);
    body.appendChild(el('p', 'dm-preview', conv.lastMessage || 'Start chatting...'));
    row.appendChild(body);
    row.addEventListener('click', () => openThread({ kind: 'user', ...peerData }));
    dmConversationsList.appendChild(row);
  });

  // Discoverable accounts to message
  dmPeopleList.textContent = '';
  const others = directoryProfiles.filter((p) => p.uid !== currentUser.uid);
  document.getElementById('dm-people-heading').textContent = others.length ? 'People on Minstagram' : 'No other signed-in users yet';

  others.forEach((person) => {
    const row = el('button', 'dm-row');
    row.type = 'button';
    const av = el('div', 'dm-avatar');
    fillAvatarNode(av, person.photoURL || '', (person.displayName || 'M').charAt(0).toUpperCase(), person.displayName);
    row.appendChild(av);

    const body = el('div', 'dm-body');
    const top = el('div', 'dm-top');
    const nameLine = el('span', 'dm-name-line');
    nameLine.appendChild(document.createTextNode(person.displayName || person.handle));
    if (person.mintVerified) nameLine.appendChild(createVerifiedBadge(false));
    top.appendChild(nameLine);
    top.appendChild(el('span', 'account-row-tag', 'Message'));
    body.appendChild(top);
    body.appendChild(el('p', 'dm-preview', person.handle || '@member'));
    row.appendChild(body);
    row.addEventListener('click', () => openThread({ kind: 'user', ...person }));
    dmPeopleList.appendChild(row);
  });
}

function startDirectMessage(peer) {
  if (!currentUser && peer.kind === 'user') {
    pendingMessagePeer = peer;
    openAuthPrompt(`Sign in with Google to message ${peer.handle || peer.displayName}.`);
    return;
  }
  switchTab('messages', { keepThread: true });
  openThread(peer);
}

function closeThread() {
  if (unsubThread) { unsubThread(); unsubThread = null; }
  activePeer = null;
  dmThreadPanel.hidden = true;
  dmInboxPanel.hidden = false;
}

function openThread(peer) {
  if (unsubThread) { unsubThread(); unsubThread = null; }
  activePeer = peer;
  dmInboxPanel.hidden = true;
  dmThreadPanel.hidden = false;

  const peerAv = document.getElementById('dm-peer-avatar');
  if (peer.kind === 'user') {
    fillAvatarNode(peerAv, peer.photoURL || '', (peer.displayName || 'M').charAt(0).toUpperCase(), peer.displayName);
  } else {
    peerAv.textContent = peer.avatar || 'M';
  }
  document.getElementById('dm-peer-name').textContent = peer.displayName || peer.handle;
  document.getElementById('dm-peer-handle').textContent = peer.handle || '';
  const verSlot = document.getElementById('dm-peer-verified');
  verSlot.textContent = '';
  if (peer.mintVerified) verSlot.appendChild(createVerifiedBadge(false));

  dmMessagesList.textContent = '';
  if (peer.kind === 'static') {
    dmMessagesList.appendChild(el('div', 'msg-bubble is-system', `${peer.handle} is an archive account. Sign in and message real members on Minstagram.`));
    dmInput.disabled = true;
    dmSendBtn.disabled = true;
    dmInput.placeholder = 'Archive account (read-only)';
    return;
  }

  dmInput.disabled = false;
  dmSendBtn.disabled = false;
  dmInput.placeholder = 'Message...';
  if (!db || !currentUser) return;

  const convId = getConvId(currentUser.uid, peer.uid);
  const msgsQ = query(collection(db, 'conversations', convId, 'messages'), orderBy('createdAt', 'asc'), limit(100));
  unsubThread = onSnapshot(
    msgsQ,
    (snapshot) => {
      dmMessagesList.textContent = '';
      if (snapshot.empty) {
        dmMessagesList.appendChild(el('div', 'dm-empty-thread', `Say hi to ${peer.handle || peer.displayName}.`));
        return;
      }
      snapshot.docs.forEach((d) => {
        const msg = d.data();
        const isMe = msg.senderUid === currentUser.uid;
        const row = el('div', 'msg-row' + (isMe ? ' is-me' : ''));
        row.appendChild(el('div', 'msg-bubble', msg.text));
        dmMessagesList.appendChild(row);
      });
      dmMessagesScroll.scrollTop = dmMessagesScroll.scrollHeight;
    },
    () => {
      dmMessagesList.textContent = '';
      dmMessagesList.appendChild(el('div', 'dm-empty-thread', `Send the first message to ${peer.handle || peer.displayName}.`));
    }
  );
}

document.getElementById('dm-back-btn').addEventListener('click', () => {
  closeThread();
  renderMessagesInbox();
});

document.getElementById('dm-new-btn').addEventListener('click', () => switchTab('explore'));

document.getElementById('dm-peer-profile-btn').addEventListener('click', () => {
  if (!activePeer) return;
  if (activePeer.kind === 'user') openUserProfile(activePeer.uid, activePeer);
  else {
    const sp = STATIC_POSTS.find((p) => '@' + p.handle === activePeer.handle);
    if (sp) openStaticProfile(sp);
  }
});

document.getElementById('dm-composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activePeer || activePeer.kind !== 'user' || !currentUser || !db) return;
  const text = dmInput.value.trim();
  if (!text) return;

  const own = getOwnProfile();
  const convId = getConvId(currentUser.uid, activePeer.uid);
  const convRef = doc(db, 'conversations', convId);
  const participants = [currentUser.uid, activePeer.uid].sort();
  const cleanOwnMeta = {
    displayName: own.displayName.slice(0, 80),
    handle: own.handle.slice(0, 50),
    photoURL: own.photoURL.slice(0, 500)
  };
  const peerRawHandle = String(activePeer.handle || '@member').replace(/[^a-zA-Z0-9@._-]/g, '_');
  const peerSafeHandle = (peerRawHandle.length >= 2 ? peerRawHandle : '@member').slice(0, 50);
  const peerRawName = String(activePeer.displayName || '').trim();
  const peerSafeMeta = {
    displayName: (peerRawName || 'Member').slice(0, 80),
    handle: peerSafeHandle,
    photoURL: /^https:\/\//i.test(activePeer.photoURL || '') ? String(activePeer.photoURL).slice(0, 500) : ''
  };
  const participantMeta = {
    [currentUser.uid]: cleanOwnMeta,
    [activePeer.uid]: peerSafeMeta
  };

  dmSendBtn.disabled = true;
  dmInput.value = '';
  try {
    const existing = await getDoc(convRef);
    if (!existing.exists()) {
      await setDoc(convRef, {
        participants,
        participantMeta,
        lastMessage: text.slice(0, 500),
        lastSenderUid: currentUser.uid,
        updatedAt: serverTimestamp()
      });
    } else {
      await updateDoc(convRef, {
        [`participantMeta.${currentUser.uid}`]: cleanOwnMeta,
        lastMessage: text.slice(0, 500),
        lastSenderUid: currentUser.uid,
        updatedAt: serverTimestamp()
      });
    }
    await addDoc(collection(db, 'conversations', convId, 'messages'), {
      senderUid: currentUser.uid,
      text: text.slice(0, 500),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    const code = err && err.code ? err.code : '';
    showToast(code === 'permission-denied'
      ? 'Publish the updated firestore.rules in Firebase Console to enable DMs.'
      : `Could not send message (${code || 'error'}).`);
    dmInput.value = text;
  } finally {
    dmSendBtn.disabled = false;
    dmInput.focus();
  }
});

/* ---------- Feature #1: Create Post ---------- */
let selectedCompressedData = '';
const postFileInput = document.getElementById('post-file-input');
const postPreviewImg = document.getElementById('post-preview-img');
const uploadPlaceholder = document.getElementById('upload-placeholder');
const changePhotoBtn = document.getElementById('change-photo-btn');
const postCaptionInput = document.getElementById('post-caption-input');
const captionCharCount = document.getElementById('caption-char-count');
const createError = document.getElementById('create-error');
const publishPostBtn = document.getElementById('publish-post-btn');

postCaptionInput.addEventListener('input', () => {
  captionCharCount.textContent = `${postCaptionInput.value.length}/220`;
});

changePhotoBtn.addEventListener('click', () => postFileInput.click());

function compressImageToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Could not read image file.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Invalid image file.'));
      img.onload = () => {
        const maxDim = 720;
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          if (width >= height) { height = Math.round((height * maxDim) / width); width = maxDim; }
          else { width = Math.round((width * maxDim) / height); height = maxDim; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        canvas.getContext('2d').drawImage(img, 0, 0, width, height);
        let dataUrl = canvas.toDataURL('image/jpeg', 0.68);
        if (dataUrl.length > 360000) dataUrl = canvas.toDataURL('image/jpeg', 0.5);
        if (dataUrl.length > 395000) {
          const small = document.createElement('canvas');
          small.width = Math.round(width * 0.72);
          small.height = Math.round(height * 0.72);
          small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
          dataUrl = small.toDataURL('image/jpeg', 0.55);
        }
        resolve(dataUrl);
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
    changePhotoBtn.hidden = true;
    uploadPlaceholder.hidden = false;
    publishPostBtn.disabled = true;
    createError.textContent = 'Videos are disabled here. Please select a photo.';
    createError.hidden = false;
    return;
  }
  try {
    selectedCompressedData = await compressImageToDataUrl(file);
    postPreviewImg.src = selectedCompressedData;
    postPreviewImg.hidden = false;
    changePhotoBtn.hidden = false;
    uploadPlaceholder.hidden = true;
    publishPostBtn.disabled = false;
  } catch (err) {
    createError.textContent = err.message || 'Could not process that image.';
    createError.hidden = false;
  }
});

document.getElementById('create-post-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  createError.hidden = true;
  if (!currentUser) { closeDialog(createDialog); requireSignInThenCreate(); return; }
  if (!selectedCompressedData || !db) return;

  const own = getOwnProfile();
  const nextCount = state.totalPostsCount + 1;
  const isThirdPost = nextCount === 3 && !state.certifiedMinstagrammer;

  publishPostBtn.disabled = true;
  publishPostBtn.textContent = 'Sharing...';

  try {
    await addDoc(collection(db, 'posts'), {
      uid: currentUser.uid,
      authorName: own.displayName.slice(0, 80),
      authorHandle: own.handle.slice(0, 50),
      authorAvatar: own.photoURL.slice(0, 500),
      imageData: selectedCompressedData,
      caption: postCaptionInput.value.trim().slice(0, 220),
      createdAt: serverTimestamp(),
      isCertifiedPost: isThirdPost,
      verified: Boolean(state.mintVerified),
      likedBy: []
    });

    state.totalPostsCount = nextCount;
    if (isThirdPost) state.certifiedMinstagrammer = true;
    saveState();
    await syncUserProfileToFirestore();

    postFileInput.value = '';
    selectedCompressedData = '';
    postCaptionInput.value = '';
    captionCharCount.textContent = '0/220';
    postPreviewImg.hidden = true;
    changePhotoBtn.hidden = true;
    uploadPlaceholder.hidden = false;
    closeDialog(createDialog);
    switchTab('feed');
    renderProfile();

    if (isThirdPost) {
      playFanfare();
      fireConfetti();
      setTimeout(() => fireConfetti(), 900);
      openDialog(celebrationDialog);
    } else if (nextCount === 1) {
      showToast('1/3 posted live. Calm down, nobody\'s clapping yet.');
    } else if (nextCount === 2) {
      showToast('2/3 posted live. One more photo and the confetti storm drops.');
    } else {
      showToast('Shared live to the feed.');
    }
  } catch (err) {
    const code = err && err.code ? err.code : '';
    createError.textContent = code === 'permission-denied'
      ? 'Publish firestore.rules in Firebase Console → Firestore Database → Rules.'
      : `Upload failed (${code || 'network error'}).`;
    createError.hidden = false;
    publishPostBtn.disabled = false;
  } finally {
    publishPostBtn.textContent = 'Share';
  }
});

document.getElementById('celebration-profile-btn').addEventListener('click', () => {
  closeDialog(celebrationDialog);
  viewedProfile = null;
  activeProfileSubTab = 'badges';
  switchTab('profile', { keepViewedProfile: true });
  renderProfile();
});

/* ---------- Feature #2: "I'm a Celebrity" 100x Verification Gate ---------- */
const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
let recognition = null;
let isListening = false;
const processedCounts = new Map();
const RING_CIRCUMFERENCE = 326.72;

function getCelebrityRoast(n) {
  if (n >= 100) return "Fine. Here's your completely meaningless verification.";
  if (n === 99) return 'One more... wait, did you mumble?';
  if (n >= 75) return `${n}/100. Your throat hurts. Do it for the blue check.`;
  if (n === 50) return 'Your neighbors are definitely judging you right now.';
  if (n >= 25) return `That's ${n} times. Your ego is buffering.`;
  if (n === 10) return 'Nice try, keep going.';
  if (n >= 1) return "Oh, you're actually doing this. Respect.";
  return 'Tap start and say "I\'m a celebrity" out loud. Yes, right now.';
}

function updateVerifyUI() {
  const count = Math.min(state.celebrityCount, 100);
  document.getElementById('verify-big-count').textContent = String(count);
  document.getElementById('verify-ring').style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - count / 100));
  document.getElementById('verify-roast').textContent = getCelebrityRoast(count);
  updateHud();
}

function incrementCelebrity(amount) {
  if (state.mintVerified) return;
  state.celebrityCount = Math.min(100, state.celebrityCount + amount);
  if (state.celebrityCount >= 100) {
    state.mintVerified = true;
    stopMic();
    saveState();
    syncUserProfileToFirestore();
    updateVerifyUI();
    renderPosts();
    playFanfare();
    fireConfetti();
    showToast('Unlocked: Slightly crooked Verified Badge ✓', 4000);
    return;
  }
  saveState();
  updateVerifyUI();
  if (currentUser && state.celebrityCount % 10 === 0) syncUserProfileToFirestore();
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
  if (lbl) lbl.textContent = state.mintVerified ? 'Verified ✓' : 'Start Microphone';
  if (recognition) { try { recognition.stop(); } catch (err) {} }
}

function startMic() {
  const browserNote = document.getElementById('verify-browser-note');
  const transcriptBox = document.getElementById('verify-transcript');
  if (state.mintVerified) { showToast('Already Verified.'); return; }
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
        processedCounts.set(i, found);
        incrementCelebrity(found - alreadyCounted);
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
  } catch (err) { stopMic(); }
}

document.getElementById('toggle-mic-btn').addEventListener('click', () => {
  if (isListening) stopMic();
  else startMic();
});
verifyDialog.addEventListener('close', () => stopMic());
document.getElementById('cheat-plus-1').addEventListener('click', () => incrementCelebrity(1));
document.getElementById('cheat-plus-10').addEventListener('click', () => incrementCelebrity(10));

/* ---------- Feature #3: Skippable 10-Photo Check-In Popup ---------- */
function showNextRoast() {
  document.getElementById('lock-title').textContent = LOCK_ROASTS[roastIndex % LOCK_ROASTS.length];
  roastIndex++;
}

function triggerScrollLock() {
  feedBlurZone.classList.add('is-locked');
  showNextRoast();
  openDialog(lockDialog);
}

function dismissBreakPopup(showMsg) {
  scrollLockDismissed = true;
  feedBlurZone.classList.remove('is-locked');
  closeDialog(lockDialog);
  if (showMsg) showToast('Skipped. Enjoy the rest of the photos.');
}

document.getElementById('lock-next-roast-btn').addEventListener('click', showNextRoast);
document.getElementById('lock-x-btn').addEventListener('click', () => dismissBreakPopup(true));
document.getElementById('lock-unlock-btn').addEventListener('click', () => dismissBreakPopup(true));
document.getElementById('lock-top-btn').addEventListener('click', () => {
  feedBlurZone.classList.remove('is-locked');
  scrollLockDismissed = true;
  closeDialog(lockDialog);
  window.scrollTo({ top: 0, behavior: 'smooth' });
});
lockDialog.addEventListener('close', () => {
  feedBlurZone.classList.remove('is-locked');
  scrollLockDismissed = true;
});

/* ---------- Auth Actions ---------- */
async function handleGoogleSignIn() {
  const feedback = document.getElementById('auth-feedback');
  feedback.hidden = true;
  if (!auth || !googleProvider) {
    feedback.textContent = 'Firebase Auth failed to initialize.';
    feedback.hidden = false;
    return;
  }
  try {
    await signInWithPopup(auth, googleProvider);
    closeDialog(authDialog);
    showToast('Signed in with Google.');
    if (pendingOpenCreate) {
      pendingOpenCreate = false;
      requireSignInThenCreate();
    } else if (pendingMessagePeer) {
      const target = pendingMessagePeer;
      pendingMessagePeer = null;
      startDirectMessage(target);
    } else if (pendingFollowTarget) {
      const target = pendingFollowTarget;
      pendingFollowTarget = null;
      toggleFollow(target);
    }
  } catch (err) {
    const code = err && err.code ? err.code : '';
    if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') feedback.textContent = 'Popup closed before signing in.';
    else if (code === 'auth/unauthorized-domain') feedback.textContent = `Add "${window.location.hostname}" to Firebase Console → Authentication → Settings → Authorized domains.`;
    else if (code === 'auth/operation-not-allowed') feedback.textContent = 'Enable Google in Firebase Console → Authentication → Sign-in method.';
    else if (code === 'auth/popup-blocked') feedback.textContent = 'Popup blocked. Allow popups for this site and retry.';
    else feedback.textContent = `Google Sign-In failed (${code || 'error'}).`;
    feedback.hidden = false;
  }
}

async function handleSignOut() {
  if (auth) await signOut(auth);
  currentUser = null;
  viewedProfile = null;
  closeThread();
  subscribeConversations();
  renderStories();
  renderPosts();
  showToast('Signed out.');
}

document.getElementById('google-signin-btn').addEventListener('click', handleGoogleSignIn);
document.getElementById('open-create-btn').addEventListener('click', requireSignInThenCreate);
document.getElementById('empty-upload-btn').addEventListener('click', requireSignInThenCreate);
document.getElementById('badge-verify-launch-btn').addEventListener('click', () => { updateVerifyUI(); openDialog(verifyDialog); });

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
    if (currentUser && btn.closest('#brand-popover')) handleSignOut();
    else openAuthPrompt();
  });
});

document.getElementById('top-auth-btn').addEventListener('click', () => {
  if (currentUser) switchTab('profile');
  else openAuthPrompt();
});

document.getElementById('profile-auth-btn').addEventListener('click', () => {
  if (currentUser) handleSignOut();
  else openAuthPrompt();
});

document.getElementById('open-notifs-btn').addEventListener('click', () => {
  document.getElementById('info-dialog-title').textContent = 'Activity';
  const body = document.getElementById('info-dialog-body');
  body.textContent = '';
  [
    `${communityPosts.length} live community ${communityPosts.length === 1 ? 'photo' : 'photos'} on the feed.`,
    `${directoryProfiles.length} registered account${directoryProfiles.length === 1 ? '' : 's'} you can view or message.`,
    state.certifiedMinstagrammer
      ? 'You unlocked Certified Minstagrammer for 3 photos.'
      : `Post ${Math.max(0, 3 - state.totalPostsCount)} more photo(s) to trigger the confetti parade.`,
    state.mintVerified
      ? 'Your slightly crooked verified badge is active.'
      : `Say "I'm a celebrity" ${100 - state.celebrityCount} more times to get verified.`
  ].forEach((line) => body.appendChild(el('p', '', '• ' + line)));
  if (!firestoreReady && firestoreErrorMsg) body.appendChild(el('p', '', `• Database status: ${firestoreErrorMsg}`));
  openDialog(infoDialog);
});

document.getElementById('reset-progress-btn').addEventListener('click', () => {
  const pop = document.getElementById('brand-popover');
  if (pop && typeof pop.hidePopover === 'function') { try { pop.hidePopover(); } catch (err) {} }
  state = { ...DEFAULT_STATE, likesMap: {}, savedMap: {} };
  scrollLockDismissed = false;
  highestPostSeen = 0;
  feedBlurZone.classList.remove('is-locked');
  saveState();
  renderStories();
  renderPosts();
  updateVerifyUI();
  showToast('Local counters reset.');
});

const banner = document.getElementById('app-banner');
if (state.bannerDismissed && banner) banner.hidden = true;
document.getElementById('dismiss-banner-btn').addEventListener('click', () => {
  state.bannerDismissed = true;
  saveState();
  banner.hidden = true;
});

/* ---------- Boot ---------- */
renderStories();
renderPosts();
updateVerifyUI();
subscribeCommunityData();

if (auth) {
  onAuthStateChanged(auth, async (user) => {
    currentUser = user || null;
    subscribeConversations();
    renderStories();
    renderPosts();
    if (activeTab === 'messages' && !activePeer) renderMessagesInbox();
    if (currentUser) await loadOwnProfileFromFirestore(currentUser.uid);
  });
}
