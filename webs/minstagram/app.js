/* =========================================================
   Minstagram — Fully Real Firestore-Powered Web App
   Real Google Auth · Real Photo Feed · Following & Feed Filter
   Real Follower/Following Counts & Lists · Real-Time DMs
   Real Comments · Real Saved · Real Profile Editing
   Zero hardcoded accounts, photos, stories, or fake counts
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

/* ---------- Per-Account Local State (UI + Cache Only) ---------- */
const UI_STORAGE_KEY = 'minstagram_ui_v3';
const BADGE_KEY_PREFIX = 'minstagram_badges_v3:';

function loadUiState() {
  try {
    const raw = localStorage.getItem(UI_STORAGE_KEY);
    if (!raw) return { bannerDismissed: false, seenConvsByUid: {}, lastActivitySeenByUid: {} };
    const parsed = JSON.parse(raw);
    return {
      bannerDismissed: Boolean(parsed.bannerDismissed),
      seenConvsByUid: parsed.seenConvsByUid && typeof parsed.seenConvsByUid === 'object' ? parsed.seenConvsByUid : {},
      lastActivitySeenByUid: parsed.lastActivitySeenByUid && typeof parsed.lastActivitySeenByUid === 'object' ? parsed.lastActivitySeenByUid : {}
    };
  } catch (err) {
    return { bannerDismissed: false, seenConvsByUid: {}, lastActivitySeenByUid: {} };
  }
}

function saveUiState() {
  try { localStorage.setItem(UI_STORAGE_KEY, JSON.stringify(uiState)); } catch (err) {}
}

function emptyBadgeState() {
  return {
    totalPostsCount: 0,
    certifiedMinstagrammer: false,
    celebrityCount: 0,
    mintVerified: false
  };
}

function loadBadgeCache(uid) {
  if (!uid) return emptyBadgeState();
  try {
    const raw = localStorage.getItem(BADGE_KEY_PREFIX + uid);
    if (!raw) return emptyBadgeState();
    const parsed = JSON.parse(raw);
    return {
      totalPostsCount: Math.max(0, Math.min(10000, Math.floor(Number(parsed.totalPostsCount) || 0))),
      certifiedMinstagrammer: Boolean(parsed.certifiedMinstagrammer),
      celebrityCount: Math.max(0, Math.min(100, Math.floor(Number(parsed.celebrityCount) || 0))),
      mintVerified: Boolean(parsed.mintVerified)
    };
  } catch (err) {
    return emptyBadgeState();
  }
}

function saveBadgeCache(uid, badges) {
  if (!uid) return;
  try { localStorage.setItem(BADGE_KEY_PREFIX + uid, JSON.stringify(badges)); } catch (err) {}
}

let uiState = loadUiState();
let currentUser = null;
let ownProfileData = null;        // Firestore profiles/{uid} for signed-in user
let badgeState = emptyBadgeState();

/* ---------- Live Firestore Collections ---------- */
let communityPosts = [];
let directoryProfiles = [];
let globalFollows = [];           // fallback global edges (up to 500)
let ownFollowingEdges = [];       // exact edges where followerUid == currentUser.uid
let ownFollowerEdges = [];        // exact edges where targetUid == currentUser.uid
let viewedFollowersEdges = [];    // exact edges where targetUid == viewedProfileUid
let viewedFollowingEdges = [];    // exact edges where followerUid == viewedProfileUid
let viewedEdgesUid = '';
let savedPostIds = new Set();     // private profiles/{uid}/saved
let conversations = [];
let commentCountCache = new Map();

let postsLoaded = false;
let profilesLoaded = false;
let postsErrorMsg = '';
let profilesErrorMsg = '';
let followsErrorMsg = '';
let dmErrorMsg = '';

let unsubOwnProfile = null;
let unsubOwnSaved = null;
let unsubOwnFollowing = null;
let unsubOwnFollowers = null;
let unsubViewedFollowers = null;
let unsubViewedFollowing = null;
let unsubConversations = null;
let unsubConvDoc = null;
let unsubThread = null;
let unsubComments = null;

/* ---------- Navigation & UI State ---------- */
let activeTab = 'feed';
let feedFilter = 'all';           // 'all' | 'following'
let lastTabBeforeProfile = 'feed';
let viewedProfileUid = null;      // null = own profile, string = real user UID
let activeProfileSubTab = 'posts';
let activePeer = null;            // { uid, displayName, handle, photoURL, mintVerified }
let activeCommentsPost = null;
let pendingDeletePost = null;
let pendingEditCaptionPost = null;

let pendingOpenCreate = false;
let pendingMessagePeer = null;
let pendingFollowUid = null;
let pendingSavePostId = null;
let pendingCommentPost = null;

const inFlightFollows = new Set();
const inFlightLikes = new Set();
const inFlightSaves = new Set();
let isSendingDm = false;
let isSendingComment = false;
let deepLinkHandled = false;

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
const feedStatusBox = document.getElementById('feed-status-box');
const feedEndNote = document.getElementById('feed-end-note');
const feedBlurZone = document.getElementById('feed-blur-zone');

const exploreSearch = document.getElementById('explore-search');
const exploreAccountsWrap = document.getElementById('explore-accounts-wrap');
const exploreAccountsList = document.getElementById('explore-accounts-list');
const exploreAccountsEmpty = document.getElementById('explore-accounts-empty');
const exploreGrid = document.getElementById('explore-grid');
const explorePhotosEmpty = document.getElementById('explore-photos-empty');

const dmInboxPanel = document.getElementById('dm-inbox-panel');
const dmThreadPanel = document.getElementById('dm-thread-panel');
const dmDesktopEmpty = document.getElementById('dm-desktop-empty');
const dmSplitMq = window.matchMedia('(min-width: 960px)');
const dmSignedOut = document.getElementById('dm-signed-out');
const dmSignedIn = document.getElementById('dm-signed-in');
const dmSearchInput = document.getElementById('dm-search-input');
const dmStatusNote = document.getElementById('dm-status-note');
const dmConversationsList = document.getElementById('dm-conversations-list');
const dmNoChats = document.getElementById('dm-no-chats');
const dmPeopleList = document.getElementById('dm-people-list');
const dmNoPeople = document.getElementById('dm-no-people');
const dmMessagesList = document.getElementById('dm-messages-list');
const dmMessagesScroll = document.getElementById('dm-messages-scroll');
const dmInput = document.getElementById('dm-input');
const dmSendBtn = document.getElementById('dm-send-btn');

const navDmDot = document.getElementById('nav-dm-dot');
const openNotifsBtn = document.getElementById('open-notifs-btn');

const authDialog = document.getElementById('auth-dialog');
const createDialog = document.getElementById('create-dialog');
const celebrationDialog = document.getElementById('celebration-dialog');
const verifyDialog = document.getElementById('verify-dialog');
const lockDialog = document.getElementById('lock-dialog');
const infoDialog = document.getElementById('info-dialog');
const commentsDialog = document.getElementById('comments-dialog');
const editProfileDialog = document.getElementById('edit-profile-dialog');
const editCaptionDialog = document.getElementById('edit-caption-dialog');
const confirmDeleteDialog = document.getElementById('confirm-delete-dialog');

const toastEl = document.getElementById('toast');
let toastTimer = null;

/* ---------- Core Helpers ---------- */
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
  const ms = toMillis(ts);
  if (!ms) return 'Just now';
  const diffSec = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diffSec < 60) return 'Just now';
  if (diffSec < 3600) return Math.floor(diffSec / 60) + 'm';
  if (diffSec < 86400) return Math.floor(diffSec / 3600) + 'h';
  if (diffSec < 604800) return Math.floor(diffSec / 86400) + 'd';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function formatMessageTime(ts) {
  const ms = toMillis(ts);
  if (!ms) return '';
  const date = new Date(ms);
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  return date.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' ' +
    date.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

function isValidHttpsUrl(url) {
  return typeof url === 'string' && /^https:\/\/[^\s<>"]+$/i.test(url) && url.length <= 500;
}

function normalizeHandle(raw, fallback = 'member') {
  const stripped = String(raw || '').trim().replace(/@+/g, '').replace(/[^a-zA-Z0-9._-]/g, '_');
  const cleaned = stripped.slice(0, 48);
  const safeFallback = String(fallback || 'member').replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 48) || 'member';
  return '@' + (cleaned.length >= 1 ? cleaned : safeFallback);
}

function isStrictValidHandle(handle) {
  return typeof handle === 'string' &&
    handle.length >= 2 &&
    handle.length <= 50 &&
    /^@?[a-zA-Z0-9._-]+$/.test(handle);
}

function sanitizeMeta(rawMeta = {}) {
  const rawName = String(rawMeta.displayName || '').trim();
  const displayName = (rawName || 'Member').slice(0, 80);
  const handle = normalizeHandle(rawMeta.handle || 'member');
  const rawUrl = String(rawMeta.photoURL || '').trim();
  const photoURL = isValidHttpsUrl(rawUrl) ? rawUrl : '';
  return { displayName, handle, photoURL };
}

function getOwnProfile() {
  if (!currentUser) {
    return {
      uid: '',
      displayName: 'Sign in to post',
      handle: '@not_signed_in',
      bio: '',
      photoURL: '',
      initial: '?',
      signedIn: false,
      postCount: 0,
      certifiedMinstagrammer: false,
      celebrityCount: 0,
      mintVerified: false
    };
  }
  const googleName = (currentUser.displayName || (currentUser.email ? currentUser.email.split('@')[0] : '')).trim();
  const defaultHandle = normalizeHandle(currentUser.email ? currentUser.email.split('@')[0] : 'member');
  const rawAvatar = (ownProfileData && ownProfileData.photoURL) || currentUser.photoURL || '';
  const photoURL = isValidHttpsUrl(rawAvatar) ? rawAvatar : '';
  const displayName = String((ownProfileData && ownProfileData.displayName) || googleName || 'Member').trim().slice(0, 80) || 'Member';
  const handle = isStrictValidHandle(ownProfileData && ownProfileData.handle)
    ? ownProfileData.handle
    : defaultHandle;
  const bio = typeof (ownProfileData && ownProfileData.bio) === 'string' ? ownProfileData.bio.slice(0, 160) : '';
  const initial = displayName.charAt(0).toUpperCase() || 'M';
  return {
    uid: currentUser.uid,
    displayName,
    handle,
    bio,
    photoURL,
    initial,
    signedIn: true,
    postCount: badgeState.totalPostsCount,
    certifiedMinstagrammer: badgeState.certifiedMinstagrammer,
    celebrityCount: badgeState.celebrityCount,
    mintVerified: badgeState.mintVerified
  };
}

function getConvId(uidA, uidB) {
  return [uidA, uidB].sort().join('__');
}

function getFollowDocId(followerUid, targetUid) {
  return `${followerUid}__${targetUid}`;
}

function getSeenConvsForUser(uid) {
  if (!uid) return {};
  const map = uiState.seenConvsByUid[uid];
  return map && typeof map === 'object' ? map : {};
}

function markConvSeen(convId, tsMs = Date.now()) {
  if (!currentUser || !convId) return;
  const uid = currentUser.uid;
  if (!uiState.seenConvsByUid[uid]) uiState.seenConvsByUid[uid] = {};
  const prev = Number(uiState.seenConvsByUid[uid][convId] || 0);
  if (tsMs >= prev) {
    uiState.seenConvsByUid[uid][convId] = tsMs;
    saveUiState();
    updateNotificationIndicators();
  }
}

function isConvUnread(conv) {
  if (!currentUser || !conv) return false;
  if (conv.lastSenderUid === currentUser.uid) return false;
  const updatedMs = toMillis(conv.updatedAt);
  if (!updatedMs) return false;
  const seenMap = getSeenConvsForUser(currentUser.uid);
  return updatedMs > Number(seenMap[conv.id] || 0);
}

function getPostUrl(postId) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('post', postId);
  return url.toString();
}

function getProfileUrl(uid) {
  const url = new URL(window.location.href);
  url.search = '';
  url.searchParams.set('u', uid);
  return url.toString();
}

async function copyOrShareLink(title, text, url) {
  try {
    if (navigator.share) {
      await navigator.share({ title, text, url });
      return;
    }
  } catch (err) {
    if (err && err.name === 'AbortError') return;
  }
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(url);
      showToast('Link copied to clipboard.');
      return;
    }
  } catch (err) {}
  showToast(url, 4500);
}

function ruleErrorToast(featureName, err) {
  const code = err && err.code ? err.code : '';
  if (code === 'permission-denied') {
    return `Publish the updated firestore.rules in Firebase Console to enable ${featureName}.`;
  }
  return `Could not complete ${featureName} (${code || 'network error'}).`;
}

/* ---------- UI Primitives ---------- */
function createVerifiedBadge(large) {
  const span = el('span', 'ig-verified' + (large ? ' is-lg' : ''));
  span.title = 'Verified (Said "I\'m a celebrity" 100 times)';
  span.setAttribute('aria-label', 'Verified');
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 40 40');
  svg.setAttribute('aria-hidden', 'true');

  const seal = document.createElementNS(svgNS, 'path');
  seal.setAttribute(
    'd',
    'M18.22 2.70Q20.00 1.00 21.78 2.70Q23.56 4.40 25.90 3.64Q28.24 2.88 29.11 5.19Q29.98 7.49 32.42 7.82Q34.85 8.15 34.64 10.61Q34.42 13.06 36.47 14.41Q38.52 15.77 37.26 17.89Q36.00 20.00 37.26 22.11Q38.52 24.23 36.47 25.59Q34.42 26.94 34.64 29.39Q34.85 31.85 32.42 32.18Q29.98 32.51 29.11 34.81Q28.24 37.12 25.90 36.36Q23.56 35.60 21.78 37.30Q20.00 39.00 18.22 37.30Q16.44 35.60 14.10 36.36Q11.76 37.12 10.89 34.81Q10.02 32.51 7.58 32.18Q5.15 31.85 5.36 29.39Q5.58 26.94 3.53 25.59Q1.48 24.23 2.74 22.11Q4.00 20.00 2.74 17.89Q1.48 15.77 3.53 14.41Q5.58 13.06 5.36 10.61Q5.15 8.15 7.58 7.82Q10.02 7.49 10.89 5.19Q11.76 2.88 14.10 3.64Q16.44 4.40 18.22 2.70Z'
  );
  seal.setAttribute('fill', '#00a8ff');
  svg.appendChild(seal);

  const check = document.createElementNS(svgNS, 'path');
  check.setAttribute('d', 'M12.5 20.5L17.5 25.5L28 14.5');
  check.setAttribute('fill', 'none');
  check.setAttribute('stroke', '#ffffff');
  check.setAttribute('stroke-width', '4.4');
  check.setAttribute('stroke-linecap', 'round');
  check.setAttribute('stroke-linejoin', 'round');
  svg.appendChild(check);

  span.appendChild(svg);
  return span;
}

function createCertBadge() {
  return el('span', 'cert-badge', '✦ Certified Minstagrammer');
}

function fillAvatarNode(node, avatarUrl, initial, altText) {
  node.textContent = '';
  if (isValidHttpsUrl(avatarUrl)) {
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
    subText || 'Sign in with Google to upload photos, follow accounts, comment, and send direct messages.';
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
    pendingFollowUid = null;
    pendingSavePostId = null;
    pendingCommentPost = null;
    closeDialog(document.getElementById(btn.dataset.closeDialog));
  });
});

/* ---------- Profile Lookup ---------- */
function findUserProfileData(uid, fallback = {}) {
  if (!uid) return { uid: '', displayName: 'Member', handle: '@member', photoURL: '', bio: '', certifiedMinstagrammer: false, mintVerified: false, celebrityCount: 0, postCount: 0 };
  if (currentUser && uid === currentUser.uid) {
    const own = getOwnProfile();
    return {
      uid: own.uid,
      displayName: own.displayName,
      handle: own.handle,
      photoURL: own.photoURL,
      bio: own.bio,
      certifiedMinstagrammer: own.certifiedMinstagrammer,
      mintVerified: own.mintVerified,
      celebrityCount: own.celebrityCount,
      postCount: own.postCount
    };
  }
  const fromDir = directoryProfiles.find((p) => p.uid === uid);
  if (fromDir) {
    return {
      uid,
      displayName: fromDir.displayName || fallback.displayName || 'Member',
      handle: fromDir.handle || fallback.handle || '@member',
      photoURL: fromDir.photoURL || fallback.photoURL || '',
      bio: typeof fromDir.bio === 'string' ? fromDir.bio : '',
      certifiedMinstagrammer: Boolean(fromDir.certifiedMinstagrammer),
      mintVerified: Boolean(fromDir.mintVerified),
      celebrityCount: Number(fromDir.celebrityCount || 0),
      postCount: Number(fromDir.postCount || 0)
    };
  }
  const fromPosts = communityPosts.find((p) => p.uid === uid);
  return {
    uid,
    displayName: fallback.displayName || (fromPosts && fromPosts.authorName) || 'Member',
    handle: fallback.handle || (fromPosts && fromPosts.authorHandle) || '@member',
    photoURL: fallback.photoURL || (fromPosts && fromPosts.authorAvatar) || '',
    bio: '',
    certifiedMinstagrammer: Boolean(fromPosts && fromPosts.isCertifiedPost),
    mintVerified: Boolean(fromPosts && fromPosts.verified),
    celebrityCount: fromPosts && fromPosts.verified ? 100 : 0,
    postCount: communityPosts.filter((p) => p.uid === uid).length
  };
}

/* ---------- Follow Graph Helpers ---------- */
function isFollowingUser(targetUid) {
  if (!currentUser || !targetUid || targetUid === currentUser.uid) return false;
  if (ownFollowingEdges.some((f) => f.targetUid === targetUid)) return true;
  return globalFollows.some((f) => f.followerUid === currentUser.uid && f.targetUid === targetUid);
}

function getFollowerUidsFor(uid) {
  if (!uid) return [];
  let edges = [];
  if (currentUser && uid === currentUser.uid) {
    edges = ownFollowerEdges;
  } else if (viewedEdgesUid === uid) {
    edges = viewedFollowersEdges;
  } else {
    edges = globalFollows.filter((f) => f.targetUid === uid);
  }
  const seen = new Set();
  const list = [];
  edges.forEach((f) => {
    if (f && f.followerUid && !seen.has(f.followerUid)) {
      seen.add(f.followerUid);
      list.push(f.followerUid);
    }
  });
  return list;
}

function getFollowingUidsFor(uid) {
  if (!uid) return [];
  let edges = [];
  if (currentUser && uid === currentUser.uid) {
    edges = ownFollowingEdges;
  } else if (viewedEdgesUid === uid) {
    edges = viewedFollowingEdges;
  } else {
    edges = globalFollows.filter((f) => f.followerUid === uid);
  }
  const seen = new Set();
  const list = [];
  edges.forEach((f) => {
    if (f && f.targetUid && !seen.has(f.targetUid)) {
      seen.add(f.targetUid);
      list.push(f.targetUid);
    }
  });
  return list;
}

function getFollowCounts(uid) {
  return {
    followers: getFollowerUidsFor(uid).length,
    following: getFollowingUidsFor(uid).length
  };
}

function subscribeViewedProfileEdges(uid) {
  if (unsubViewedFollowers) { unsubViewedFollowers(); unsubViewedFollowers = null; }
  if (unsubViewedFollowing) { unsubViewedFollowing(); unsubViewedFollowing = null; }
  viewedFollowersEdges = [];
  viewedFollowingEdges = [];
  viewedEdgesUid = '';

  if (!db || !uid || (currentUser && uid === currentUser.uid)) return;
  viewedEdgesUid = uid;

  try {
    unsubViewedFollowers = onSnapshot(
      query(collection(db, 'follows'), where('targetUid', '==', uid)),
      (snapshot) => {
        if (viewedEdgesUid !== uid) return;
        viewedFollowersEdges = snapshot.docs.map((d) => d.data());
        if (activeTab === 'profile') renderProfile();
      },
      (err) => {
        followsErrorMsg = err && err.code ? err.code : 'follows-error';
      }
    );
    unsubViewedFollowing = onSnapshot(
      query(collection(db, 'follows'), where('followerUid', '==', uid)),
      (snapshot) => {
        if (viewedEdgesUid !== uid) return;
        viewedFollowingEdges = snapshot.docs.map((d) => d.data());
        if (activeTab === 'profile') renderProfile();
      },
      (err) => {
        followsErrorMsg = err && err.code ? err.code : 'follows-error';
      }
    );
  } catch (err) {}
}

async function toggleFollow(targetUid, displayLabel) {
  if (!targetUid) return;
  if (!currentUser) {
    pendingFollowUid = targetUid;
    const p = findUserProfileData(targetUid);
    openAuthPrompt(`Sign in with Google to follow ${displayLabel || p.handle || p.displayName}.`);
    return;
  }
  if (targetUid === currentUser.uid || !db) return;
  if (inFlightFollows.has(targetUid)) return;

  const followRef = doc(db, 'follows', getFollowDocId(currentUser.uid, targetUid));
  const already = isFollowingUser(targetUid);
  const label = displayLabel || findUserProfileData(targetUid).handle || 'user';

  inFlightFollows.add(targetUid);
  renderPosts();
  if (activeTab === 'explore') renderExplore();
  if (activeTab === 'profile') renderProfile();

  try {
    if (already) {
      await deleteDoc(followRef);
      showToast(`Unfollowed ${label}`);
    } else {
      await setDoc(followRef, {
        followerUid: currentUser.uid,
        targetUid,
        createdAt: serverTimestamp()
      });
      showToast(`Following ${label}`);
    }
  } catch (err) {
    showToast(ruleErrorToast('Follow', err));
  } finally {
    inFlightFollows.delete(targetUid);
    renderPosts();
    if (activeTab === 'explore') renderExplore();
    if (activeTab === 'profile') renderProfile();
  }
}

function openFollowListModal(mode, targetUid) {
  if (!targetUid) return;
  const title = mode === 'followers' ? 'Followers' : 'Following';
  document.getElementById('info-dialog-title').textContent = title;
  const body = document.getElementById('info-dialog-body');
  body.textContent = '';

  const renderFollowRows = () => {
    body.textContent = '';
    const uids = mode === 'followers' ? getFollowerUidsFor(targetUid) : getFollowingUidsFor(targetUid);
    if (uids.length === 0) {
      body.appendChild(el('p', 'muted-small', mode === 'followers' ? 'No followers yet.' : 'Not following anyone yet.'));
      return;
    }

    uids.forEach((uid) => {
      const u = findUserProfileData(uid);
      const wrap = el('div', 'account-row-wrap');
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
        openUserProfile(uid);
      });
      wrap.appendChild(row);

      if (!currentUser || uid !== currentUser.uid) {
        const following = isFollowingUser(uid);
        const fBtn = el('button', 'inline-follow-btn' + (following ? ' is-following' : ''), following ? 'Following' : 'Follow');
        fBtn.type = 'button';
        fBtn.disabled = inFlightFollows.has(uid);
        fBtn.addEventListener('click', async () => {
          await toggleFollow(uid, u.handle);
          renderFollowRows();
        });
        wrap.appendChild(fBtn);
      }
      body.appendChild(wrap);
    });
  };

  renderFollowRows();
  openDialog(infoDialog);
}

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
    viewedProfileUid = null;
    subscribeViewedProfileEdges('');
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
  if (target === 'feed') {
    renderPosts();
  }

  window.scrollTo({ top: 0, behavior: 'instant' });
}

document.querySelectorAll('.nav-tab').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

document.querySelectorAll('[data-switch-tab]').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.switchTab));
});

/* ---------- Feed Filter Tabs (All / Following) ---------- */
document.querySelectorAll('[data-feed-filter]').forEach((btn) => {
  btn.addEventListener('click', () => {
    feedFilter = btn.dataset.feedFilter;
    document.querySelectorAll('[data-feed-filter]').forEach((tab) => {
      tab.setAttribute('aria-selected', String(tab.dataset.feedFilter === feedFilter));
    });
    highestPostSeen = 0;
    scrollLockDismissed = false;
    feedBlurZone.classList.remove('is-locked');
    renderPosts();
  });
});

/* ---------- View Any Real User Profile ---------- */
function openUserProfile(uid) {
  if (!uid) return;
  if (activeTab !== 'profile') lastTabBeforeProfile = activeTab;
  if (currentUser && uid === currentUser.uid) {
    viewedProfileUid = null;
    subscribeViewedProfileEdges('');
  } else {
    viewedProfileUid = uid;
    subscribeViewedProfileEdges(uid);
  }
  activeProfileSubTab = 'posts';
  renderProfile();
  switchTab('profile', { keepViewedProfile: true });
}

document.getElementById('profile-back-btn').addEventListener('click', () => {
  viewedProfileUid = null;
  subscribeViewedProfileEdges('');
  switchTab(lastTabBeforeProfile || 'feed', { keepViewedProfile: false });
});

document.getElementById('profile-create-top-btn').addEventListener('click', requireSignInThenCreate);

document.getElementById('profile-share-top-btn').addEventListener('click', () => {
  const targetUid = viewedProfileUid || (currentUser ? currentUser.uid : '');
  if (!targetUid) return;
  const p = findUserProfileData(targetUid);
  copyOrShareLink(`${p.displayName} on Minstagram`, `Check out ${p.handle} on Minstagram`, getProfileUrl(targetUid));
});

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

/* ---------- Firestore Sync & Subscriptions ---------- */
async function syncUserProfileToFirestore(overrides = null) {
  if (!db || !currentUser) return false;
  const p = getOwnProfile();
  const displayName = String(overrides && overrides.displayName !== undefined ? overrides.displayName : p.displayName).trim().slice(0, 80);
  const handle = normalizeHandle(overrides && overrides.handle !== undefined ? overrides.handle : p.handle);
  const bioRaw = overrides && overrides.bio !== undefined ? overrides.bio : p.bio;
  const bio = typeof bioRaw === 'string' ? bioRaw.trim().slice(0, 160) : '';
  const photoURL = isValidHttpsUrl(p.photoURL) ? p.photoURL : '';

  const payload = {
    displayName: displayName || 'Member',
    handle: handle.slice(0, 50),
    photoURL: photoURL.slice(0, 500),
    postCount: Math.max(0, Math.min(10000, Math.floor(badgeState.totalPostsCount))),
    certifiedMinstagrammer: Boolean(badgeState.certifiedMinstagrammer),
    celebrityCount: Math.max(0, Math.min(100, Math.floor(badgeState.celebrityCount))),
    mintVerified: Boolean(badgeState.mintVerified),
    updatedAt: serverTimestamp()
  };

  if (bio || (overrides && overrides.bio !== undefined) || (ownProfileData && 'bio' in ownProfileData)) {
    payload.bio = bio;
  }

  await setDoc(doc(db, 'profiles', currentUser.uid), payload);
  ownProfileData = { ...payload, updatedAt: Date.now() };
  return true;
}

function clearUserSubscriptions() {
  if (unsubOwnProfile) { unsubOwnProfile(); unsubOwnProfile = null; }
  if (unsubOwnSaved) { unsubOwnSaved(); unsubOwnSaved = null; }
  if (unsubOwnFollowing) { unsubOwnFollowing(); unsubOwnFollowing = null; }
  if (unsubOwnFollowers) { unsubOwnFollowers(); unsubOwnFollowers = null; }
  if (unsubConversations) { unsubConversations(); unsubConversations = null; }
  ownProfileData = null;
  ownFollowingEdges = [];
  ownFollowerEdges = [];
  savedPostIds = new Set();
  conversations = [];
  dmErrorMsg = '';
}

function subscribeUserScopedData(uid) {
  clearUserSubscriptions();
  if (!db || !uid) return;

  // Live own profile
  unsubOwnProfile = onSnapshot(
    doc(db, 'profiles', uid),
    async (snap) => {
      if (!currentUser || currentUser.uid !== uid) return;
      if (snap.exists()) {
        const data = snap.data();
        ownProfileData = data;
        badgeState = {
          totalPostsCount: Math.max(badgeState.totalPostsCount, Number(data.postCount || 0)),
          certifiedMinstagrammer: Boolean(badgeState.certifiedMinstagrammer || data.certifiedMinstagrammer),
          celebrityCount: Math.max(badgeState.celebrityCount, Number(data.celebrityCount || 0)),
          mintVerified: Boolean(badgeState.mintVerified || data.mintVerified)
        };
        saveBadgeCache(uid, badgeState);
        renderStories();
        renderProfile();
        updateVerifyUI();
        updateNotificationIndicators();
      } else {
        try {
          await syncUserProfileToFirestore();
        } catch (err) {}
      }
    },
    () => {}
  );

  // Live private saved posts
  unsubOwnSaved = onSnapshot(
    collection(db, 'profiles', uid, 'saved'),
    (snapshot) => {
      if (!currentUser || currentUser.uid !== uid) return;
      savedPostIds = new Set(snapshot.docs.map((d) => d.id));
      renderPosts();
      renderProfile();
    },
    () => {}
  );

  // Exact own following edges
  unsubOwnFollowing = onSnapshot(
    query(collection(db, 'follows'), where('followerUid', '==', uid)),
    (snapshot) => {
      if (!currentUser || currentUser.uid !== uid) return;
      followsErrorMsg = '';
      ownFollowingEdges = snapshot.docs.map((d) => d.data());
      renderPosts();
      if (activeTab === 'explore') renderExplore();
      if (activeTab === 'profile') renderProfile();
    },
    (err) => {
      followsErrorMsg = err && err.code ? err.code : 'follows-unavailable';
    }
  );

  // Exact own follower edges
  unsubOwnFollowers = onSnapshot(
    query(collection(db, 'follows'), where('targetUid', '==', uid)),
    (snapshot) => {
      if (!currentUser || currentUser.uid !== uid) return;
      ownFollowerEdges = snapshot.docs.map((d) => d.data());
      if (activeTab === 'profile') renderProfile();
      updateNotificationIndicators();
    },
    (err) => {
      followsErrorMsg = err && err.code ? err.code : 'follows-unavailable';
    }
  );

  // Live conversations
  unsubConversations = onSnapshot(
    query(
      collection(db, 'conversations'),
      where('participants', 'array-contains', uid)
    ),
    (snapshot) => {
      if (!currentUser || currentUser.uid !== uid) return;
      dmErrorMsg = '';
      conversations = snapshot.docs
        .map((d) => ({ id: d.id, ...d.data() }))
        .sort((a, b) => toMillis(b.updatedAt) - toMillis(a.updatedAt));
      updateNotificationIndicators();
      if (activeTab === 'messages' && !activePeer) renderMessagesInbox();
    },
    (err) => {
      dmErrorMsg = err && err.code ? err.code : 'dm-unavailable';
      if (activeTab === 'messages' && !activePeer) renderMessagesInbox();
    }
  );
}

function subscribePublicData() {
  if (!db) {
    postsLoaded = true;
    profilesLoaded = true;
    postsErrorMsg = 'firebase-init-failed';
    renderPosts();
    return;
  }

  try {
    onSnapshot(
      query(collection(db, 'posts'), orderBy('createdAt', 'desc'), limit(50)),
      (snapshot) => {
        postsLoaded = true;
        postsErrorMsg = '';
        communityPosts = snapshot.docs.map((d) => ({ id: d.id, ...d.data() }));
        renderStories();
        renderPosts();
        renderExplore();
        updateNotificationIndicators();
        handleDeepLinks();
      },
      (err) => {
        postsLoaded = true;
        postsErrorMsg = err && err.code ? err.code : 'firestore-unavailable';
        renderPosts();
      }
    );

    onSnapshot(
      query(collection(db, 'profiles'), limit(100)),
      (snapshot) => {
        profilesLoaded = true;
        profilesErrorMsg = '';
        directoryProfiles = snapshot.docs.map((d) => ({ uid: d.id, ...d.data() }));
        renderStories();
        if (activeTab === 'explore') renderExplore();
        if (activeTab === 'messages' && !activePeer) renderMessagesInbox();
        if (activePeer) refreshActiveThreadHeader();
        if (activeTab === 'profile') renderProfile();
        updateNotificationIndicators();
        handleDeepLinks();
      },
      (err) => {
        profilesLoaded = true;
        profilesErrorMsg = err && err.code ? err.code : 'profiles-unavailable';
        if (activeTab === 'explore') renderExplore();
      }
    );

    onSnapshot(
      query(collection(db, 'follows'), limit(500)),
      (snapshot) => {
        followsErrorMsg = '';
        globalFollows = snapshot.docs.map((d) => d.data());
        if (activeTab === 'profile') renderProfile();
        if (activeTab === 'explore') renderExplore();
      },
      (err) => {
        followsErrorMsg = err && err.code ? err.code : 'follows-unavailable';
      }
    );
  } catch (err) {
    postsLoaded = true;
    profilesLoaded = true;
    renderPosts();
  }
}

/* ---------- Deep Links (?u=uid, ?post=postId) ---------- */
function handleDeepLinks() {
  if (deepLinkHandled) return;
  const params = new URLSearchParams(window.location.search);
  const targetPostId = params.get('post');
  const targetUid = params.get('u');

  if (targetPostId) {
    if (!postsLoaded) return;
    const found = communityPosts.find((p) => p.id === targetPostId);
    deepLinkHandled = true;
    if (found) showPostPreview(found);
    else showToast('That post could not be found.');
    return;
  }

  if (targetUid) {
    if (!profilesLoaded && !postsLoaded) return;
    deepLinkHandled = true;
    openUserProfile(targetUid);
  }
}

/* ---------- Real Stories Strip (Only Real Posters) ---------- */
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

  // Group real posts by author UID (most recent poster first)
  const seenUids = new Set();
  const realStoryAuthors = [];
  communityPosts.forEach((post) => {
    if (!post.uid || seenUids.has(post.uid)) return;
    seenUids.add(post.uid);
    const authorPosts = communityPosts.filter((p) => p.uid === post.uid).slice(0, 5);
    const profile = findUserProfileData(post.uid, {
      displayName: post.authorName,
      handle: post.authorHandle,
      photoURL: post.authorAvatar
    });
    realStoryAuthors.push({ profile, posts: authorPosts });
  });

  realStoryAuthors.slice(0, 20).forEach((entry) => {
    const btn = el('button', 'story-item');
    btn.type = 'button';
    const ring = el('div', 'story-ring');
    const av = el('div', 'story-avatar');
    fillAvatarNode(av, entry.profile.photoURL, (entry.profile.displayName || 'M').charAt(0).toUpperCase(), entry.profile.displayName);
    ring.appendChild(av);
    btn.appendChild(ring);
    btn.appendChild(el('span', 'story-label', String(entry.profile.handle).replace(/^@/, '')));
    btn.addEventListener('click', () => openStoryViewer(entry.profile, entry.posts));
    storiesStrip.appendChild(btn);
  });
}

function openStoryViewer(profile, posts) {
  if (!posts || posts.length === 0) return;
  let idx = 0;

  const renderSlide = () => {
    const post = posts[idx];
    document.getElementById('info-dialog-title').textContent = '@' + String(profile.handle).replace(/^@/, '');
    const body = document.getElementById('info-dialog-body');
    body.textContent = '';

    const head = el('div', 'story-viewer-head');
    const authorBtn = el('button', 'post-preview-author');
    authorBtn.type = 'button';
    const av = el('div', 'post-avatar');
    fillAvatarNode(av, profile.photoURL, (profile.displayName || 'M').charAt(0).toUpperCase(), profile.displayName);
    authorBtn.appendChild(av);
    const meta = el('div', 'post-meta');
    const row = el('div', 'post-author-row');
    row.appendChild(el('span', 'post-author', profile.displayName));
    if (profile.mintVerified) row.appendChild(createVerifiedBadge(false));
    meta.appendChild(row);
    meta.appendChild(el('span', 'post-sub', `${formatRelativeTime(post.createdAt)} · ${idx + 1}/${posts.length}`));
    authorBtn.appendChild(meta);
    authorBtn.addEventListener('click', () => {
      closeDialog(infoDialog);
      openUserProfile(profile.uid);
    });
    head.appendChild(authorBtn);
    body.appendChild(head);

    const media = el('div', 'story-viewer-media');
    const img = document.createElement('img');
    img.src = post.imageData;
    img.alt = post.caption || `${profile.displayName}'s photo`;
    media.appendChild(img);
    body.appendChild(media);

    if (post.caption) body.appendChild(el('p', '', post.caption));

    const nav = el('div', 'story-nav-row');
    if (posts.length > 1) {
      const prevBtn = el('button', 'btn-outline', '← Prev');
      prevBtn.type = 'button';
      prevBtn.disabled = idx === 0;
      prevBtn.addEventListener('click', () => { idx = Math.max(0, idx - 1); renderSlide(); });
      nav.appendChild(prevBtn);

      const nextBtn = el('button', 'btn-outline', 'Next →');
      nextBtn.type = 'button';
      nextBtn.disabled = idx >= posts.length - 1;
      nextBtn.addEventListener('click', () => { idx = Math.min(posts.length - 1, idx + 1); renderSlide(); });
      nav.appendChild(nextBtn);
    }
    const viewProfileBtn = el('button', 'btn-ig', 'View profile');
    viewProfileBtn.type = 'button';
    viewProfileBtn.addEventListener('click', () => {
      closeDialog(infoDialog);
      openUserProfile(profile.uid);
    });
    nav.appendChild(viewProfileBtn);
    body.appendChild(nav);
  };

  renderSlide();
  openDialog(infoDialog);
}

/* ---------- Icons Helper ---------- */
function makeActionIcon(pathType) {
  const svgNS = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('aria-hidden', 'true');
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

/* ---------- Post Actions (Like, Save, Share, Edit Caption, Delete) ---------- */
async function togglePostLike(post, forceLike = false) {
  if (!post || !post.id) return;
  if (!currentUser) {
    openAuthPrompt('Sign in with Google to like photos.');
    return;
  }
  if (!db || inFlightLikes.has(post.id)) return;
  const likedBy = Array.isArray(post.likedBy) ? post.likedBy : [];
  const isLiked = likedBy.includes(currentUser.uid);
  if (forceLike && isLiked) return;

  inFlightLikes.add(post.id);
  try {
    await updateDoc(doc(db, 'posts', post.id), {
      likedBy: isLiked ? arrayRemove(currentUser.uid) : arrayUnion(currentUser.uid)
    });
  } catch (err) {
    showToast(ruleErrorToast('Likes', err));
  } finally {
    inFlightLikes.delete(post.id);
  }
}

async function togglePostSave(postId) {
  if (!postId) return;
  if (!currentUser) {
    pendingSavePostId = postId;
    openAuthPrompt('Sign in with Google to save photos privately to your account.');
    return;
  }
  if (!db || inFlightSaves.has(postId)) return;

  const isSaved = savedPostIds.has(postId);
  const saveRef = doc(db, 'profiles', currentUser.uid, 'saved', postId);
  inFlightSaves.add(postId);
  try {
    if (isSaved) {
      await deleteDoc(saveRef);
      showToast('Removed from saved.');
    } else {
      await setDoc(saveRef, {
        postId,
        savedAt: serverTimestamp()
      });
      showToast('Saved privately to your profile.');
    }
  } catch (err) {
    showToast(ruleErrorToast('Saved posts', err));
  } finally {
    inFlightSaves.delete(postId);
  }
}

function openSharePostDialog(post) {
  if (!post) return;
  const postUrl = getPostUrl(post.id);
  document.getElementById('info-dialog-title').textContent = 'Share post';
  const body = document.getElementById('info-dialog-body');
  body.textContent = '';

  const copyBtn = el('button', 'btn-ig full-btn', 'Copy / Share link');
  copyBtn.type = 'button';
  copyBtn.addEventListener('click', () => {
    copyOrShareLink(
      `Photo by ${post.authorHandle || 'member'} on Minstagram`,
      post.caption || 'View on Minstagram',
      postUrl
    );
  });
  body.appendChild(copyBtn);

  if (currentUser) {
    const others = directoryProfiles.filter((p) => p.uid !== currentUser.uid);
    if (others.length > 0) {
      body.appendChild(el('div', 'section-mini-label', 'Send via DM'));
      others.slice(0, 15).forEach((person) => {
        const row = el('button', 'account-row');
        row.type = 'button';
        const left = el('div', 'account-row-left');
        const av = el('div', 'account-row-avatar');
        fillAvatarNode(av, person.photoURL || '', (person.displayName || 'M').charAt(0).toUpperCase(), person.displayName);
        left.appendChild(av);
        const meta = el('div', 'account-row-meta');
        meta.appendChild(el('span', 'account-row-handle-line', String(person.handle || '@member').replace(/^@/, '')));
        meta.appendChild(el('span', 'account-row-sub', person.displayName || 'Member'));
        left.appendChild(meta);
        row.appendChild(left);
        row.appendChild(el('span', 'account-row-tag', 'Send'));
        row.addEventListener('click', async () => {
          closeDialog(infoDialog);
          const peer = findUserProfileData(person.uid, person);
          const snippet = post.caption ? `Shared a photo: "${post.caption.slice(0, 80)}"\n${postUrl}` : `Shared a photo:\n${postUrl}`;
          try {
            await sendDmText(peer, snippet);
            startDirectMessage(peer);
          } catch (err) {
            showToast(ruleErrorToast('direct messages', err));
          }
        });
        body.appendChild(row);
      });
    }
  } else {
    body.appendChild(el('p', 'muted-small', 'Sign in with Google to send this photo directly in a DM.'));
  }

  openDialog(infoDialog);
}

/* ---------- Build Post Card (100% Real Firestore Post) ---------- */
function buildPostElement(post, feedPosition) {
  const article = el('article', 'post-card');
  article.dataset.postIndex = String(feedPosition);

  const authorProfile = findUserProfileData(post.uid, {
    displayName: post.authorName,
    handle: post.authorHandle,
    photoURL: post.authorAvatar
  });
  const isOwnPost = Boolean(currentUser && post.uid === currentUser.uid);
  const handleText = String(authorProfile.handle || post.authorHandle || 'member').replace(/^@/, '');

  const openAuthor = () => openUserProfile(post.uid);

  const header = el('div', 'post-header');
  const userBtn = el('button', 'post-user-btn');
  userBtn.type = 'button';
  userBtn.addEventListener('click', openAuthor);

  const avatar = el('div', 'post-avatar');
  const init = (authorProfile.displayName || handleText || 'M').charAt(0).toUpperCase();
  fillAvatarNode(avatar, authorProfile.photoURL || '', init, authorProfile.displayName);
  userBtn.appendChild(avatar);

  const meta = el('div', 'post-meta');
  const authorRow = el('div', 'post-author-row');
  authorRow.appendChild(el('span', 'post-author', handleText));
  if (post.verified || authorProfile.mintVerified) authorRow.appendChild(createVerifiedBadge(false));
  if (post.isCertifiedPost) authorRow.appendChild(createCertBadge());
  meta.appendChild(authorRow);
  meta.appendChild(el('span', 'post-sub', formatRelativeTime(post.createdAt)));
  userBtn.appendChild(meta);
  header.appendChild(userBtn);

  const right = el('div', 'post-header-right');
  if (isOwnPost) {
    const editBtn = el('button', 'post-owner-btn', 'Edit');
    editBtn.type = 'button';
    editBtn.setAttribute('aria-label', 'Edit caption');
    editBtn.addEventListener('click', () => openEditCaptionDialog(post));
    right.appendChild(editBtn);

    const delBtn = el('button', 'delete-post-btn', 'Delete');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', 'Delete post');
    delBtn.addEventListener('click', () => openDeleteConfirm(post));
    right.appendChild(delBtn);
  } else {
    const following = isFollowingUser(post.uid);
    const followBtn = el('button', 'post-follow-btn' + (following ? ' is-following' : ''), following ? 'Following' : 'Follow');
    followBtn.type = 'button';
    followBtn.disabled = inFlightFollows.has(post.uid);
    followBtn.addEventListener('click', () => toggleFollow(post.uid, '@' + handleText));
    right.appendChild(followBtn);
  }
  header.appendChild(right);
  article.appendChild(header);

  const mediaWrap = el('div', 'post-media-wrap');
  const img = document.createElement('img');
  img.src = post.imageData;
  img.alt = post.caption || `Photo by ${handleText}`;
  img.loading = feedPosition <= 2 ? 'eager' : 'lazy';
  mediaWrap.appendChild(img);

  if (post.isCertifiedPost) {
    mediaWrap.appendChild(el('span', 'cert-badge post-stamp', '✦ Certified'));
  }

  // Double-tap to like with heart burst
  let lastTapMs = 0;
  mediaWrap.addEventListener('pointerup', () => {
    const now = Date.now();
    if (now - lastTapMs < 320 && now - lastTapMs > 40) {
      lastTapMs = 0;
      const burst = makeActionIcon('heart-filled');
      burst.setAttribute('class', 'heart-burst');
      mediaWrap.appendChild(burst);
      setTimeout(() => burst.remove(), 700);
      togglePostLike(post, true);
    } else {
      lastTapMs = now;
    }
  });

  article.appendChild(mediaWrap);

  const likedBy = Array.isArray(post.likedBy) ? post.likedBy : [];
  const isLiked = Boolean(currentUser && likedBy.includes(currentUser.uid));
  const isSaved = savedPostIds.has(post.id);

  const actions = el('div', 'post-actions');
  const leftActions = el('div', 'post-actions-left');

  const likeBtn = el('button', 'action-btn' + (isLiked ? ' is-liked' : ''));
  likeBtn.type = 'button';
  likeBtn.disabled = inFlightLikes.has(post.id);
  likeBtn.setAttribute('aria-label', isLiked ? 'Unlike' : 'Like');
  likeBtn.setAttribute('aria-pressed', String(isLiked));
  likeBtn.appendChild(makeActionIcon(isLiked ? 'heart-filled' : 'heart'));
  likeBtn.addEventListener('click', () => togglePostLike(post));
  leftActions.appendChild(likeBtn);

  const commentBtn = el('button', 'action-btn');
  commentBtn.type = 'button';
  commentBtn.setAttribute('aria-label', 'Comments');
  commentBtn.appendChild(makeActionIcon('comment'));
  commentBtn.addEventListener('click', () => openCommentsDialog(post));
  leftActions.appendChild(commentBtn);

  const shareBtn = el('button', 'action-btn');
  shareBtn.type = 'button';
  shareBtn.setAttribute('aria-label', 'Share post');
  shareBtn.appendChild(makeActionIcon('share'));
  shareBtn.addEventListener('click', () => openSharePostDialog(post));
  leftActions.appendChild(shareBtn);
  actions.appendChild(leftActions);

  const saveBtn = el('button', 'action-btn' + (isSaved ? ' is-saved' : ''));
  saveBtn.type = 'button';
  saveBtn.disabled = inFlightSaves.has(post.id);
  saveBtn.setAttribute('aria-label', isSaved ? 'Unsave' : 'Save');
  saveBtn.setAttribute('aria-pressed', String(isSaved));
  saveBtn.appendChild(makeActionIcon(isSaved ? 'bookmark-filled' : 'bookmark'));
  saveBtn.addEventListener('click', () => togglePostSave(post.id));
  actions.appendChild(saveBtn);
  article.appendChild(actions);

  const footer = el('div', 'post-footer');
  footer.appendChild(el('span', 'post-likes', `${likedBy.length.toLocaleString()} ${likedBy.length === 1 ? 'like' : 'likes'}`));

  if (post.caption) {
    const cap = el('p', 'post-caption');
    const authorCapBtn = el('button', 'post-caption-author', handleText);
    authorCapBtn.type = 'button';
    authorCapBtn.addEventListener('click', openAuthor);
    cap.appendChild(authorCapBtn);
    cap.appendChild(document.createTextNode(post.caption));
    footer.appendChild(cap);
  }

  const cachedCount = commentCountCache.get(post.id);
  const commentsLinkText = cachedCount > 0
    ? `View all ${cachedCount} ${cachedCount === 1 ? 'comment' : 'comments'}`
    : 'View or add comments';
  const commentsLink = el('button', 'post-comments-link', commentsLinkText);
  commentsLink.type = 'button';
  commentsLink.dataset.commentsFor = post.id;
  commentsLink.addEventListener('click', () => openCommentsDialog(post));
  footer.appendChild(commentsLink);

  footer.appendChild(el('span', 'post-time', formatRelativeTime(post.createdAt)));
  article.appendChild(footer);

  return article;
}

/* ---------- Scroll Observers (10-Photo Check-In Only On Real Feed) ---------- */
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
function getVisibleFeedPosts() {
  if (feedFilter !== 'following') return communityPosts;
  if (!currentUser) return [];
  return communityPosts.filter((post) => post.uid === currentUser.uid || isFollowingUser(post.uid));
}

function renderPosts() {
  communityPostsList.textContent = '';
  feedStatusBox.textContent = '';

  const visiblePosts = getVisibleFeedPosts();

  if (!postsLoaded) {
    feedStatusBox.hidden = false;
    feedEndNote.hidden = true;
    feedStatusBox.appendChild(el('h3', '', 'Loading feed…'));
    feedStatusBox.appendChild(el('p', '', 'Fetching real photos from Minstagram.'));
    setupObservers();
    updateHud();
    return;
  }

  if (postsErrorMsg) {
    feedStatusBox.hidden = false;
    feedEndNote.hidden = true;
    feedStatusBox.appendChild(el('h3', '', 'Could not load feed'));
    feedStatusBox.appendChild(el('p', '', postsErrorMsg === 'permission-denied'
      ? 'Publish firestore.rules in Firebase Console → Firestore Database → Rules.'
      : `Database error: ${postsErrorMsg}`));
    setupObservers();
    updateHud();
    return;
  }

  if (visiblePosts.length === 0) {
    feedStatusBox.hidden = false;
    feedEndNote.hidden = true;
    if (feedFilter === 'following' && !currentUser) {
      feedStatusBox.appendChild(el('h3', '', 'Your Following feed'));
      feedStatusBox.appendChild(el('p', '', 'Sign in with Google to follow accounts and see their photos here.'));
      const btn = el('button', 'btn-ig', 'Sign in with Google');
      btn.type = 'button';
      btn.addEventListener('click', () => openAuthPrompt());
      feedStatusBox.appendChild(btn);
    } else if (feedFilter === 'following') {
      feedStatusBox.appendChild(el('h3', '', 'Nothing here yet'));
      feedStatusBox.appendChild(el('p', '', 'Follow real accounts in Explore to see their latest photos here.'));
      const btn = el('button', 'btn-ig', 'Find accounts');
      btn.type = 'button';
      btn.addEventListener('click', () => switchTab('explore'));
      feedStatusBox.appendChild(btn);
    } else {
      feedStatusBox.appendChild(el('h3', '', 'No photos yet'));
      feedStatusBox.appendChild(el('p', '', 'Be the first real account to share a photo on Minstagram.'));
      const btn = el('button', 'btn-ig', 'Share first photo');
      btn.type = 'button';
      btn.addEventListener('click', requireSignInThenCreate);
      feedStatusBox.appendChild(btn);
    }
    setupObservers();
    updateHud();
    return;
  }

  feedStatusBox.hidden = true;
  feedEndNote.hidden = false;

  visiblePosts.forEach((post, i) => {
    const pos = i + 1;
    communityPostsList.appendChild(buildPostElement(post, pos));
    if (pos === 10) {
      const sentinel = el('div', 'scroll-break-sentinel');
      sentinel.id = 'scroll-break-sentinel';
      sentinel.setAttribute('aria-hidden', 'true');
      communityPostsList.appendChild(sentinel);
    }
  });

  setupObservers();
  updateHud();
  renderProfile();
}

function renderExplore() {
  if (!exploreGrid || !exploreAccountsList) return;
  const q = (exploreSearch ? exploreSearch.value : '').trim().toLowerCase();

  // Real accounts only
  exploreAccountsList.textContent = '';
  const accounts = directoryProfiles.filter((p) => {
    const handle = String(p.handle || '').toLowerCase();
    const name = String(p.displayName || '').toLowerCase();
    return !q || handle.includes(q) || name.includes(q);
  });

  exploreAccountsEmpty.hidden = accounts.length > 0;
  exploreAccountsEmpty.textContent = !profilesLoaded
    ? 'Loading accounts…'
    : (profilesErrorMsg ? `Could not load accounts (${profilesErrorMsg}).` : (q ? 'No matching accounts found.' : 'No registered accounts yet.'));

  accounts.forEach((acc) => {
    const wrap = el('div', 'account-row-wrap');
    const row = el('button', 'account-row');
    row.type = 'button';
    const left = el('div', 'account-row-left');
    const av = el('div', 'account-row-avatar');
    fillAvatarNode(av, acc.photoURL || '', (acc.displayName || 'M').charAt(0).toUpperCase(), acc.displayName);
    left.appendChild(av);

    const meta = el('div', 'account-row-meta');
    const line = el('span', 'account-row-handle-line');
    line.appendChild(document.createTextNode(String(acc.handle || '@member').replace(/^@/, '')));
    if (acc.mintVerified) line.appendChild(createVerifiedBadge(false));
    meta.appendChild(line);
    const counts = getFollowCounts(acc.uid);
    const subParts = [acc.displayName || 'Member'];
    if (counts.followers > 0) subParts.push(`${counts.followers} ${counts.followers === 1 ? 'follower' : 'followers'}`);
    meta.appendChild(el('span', 'account-row-sub', subParts.join(' · ')));
    left.appendChild(meta);
    row.appendChild(left);
    row.addEventListener('click', () => openUserProfile(acc.uid));
    wrap.appendChild(row);

    if (!currentUser || acc.uid !== currentUser.uid) {
      const following = isFollowingUser(acc.uid);
      const fBtn = el('button', 'inline-follow-btn' + (following ? ' is-following' : ''), following ? 'Following' : 'Follow');
      fBtn.type = 'button';
      fBtn.disabled = inFlightFollows.has(acc.uid);
      fBtn.addEventListener('click', () => toggleFollow(acc.uid, acc.handle));
      wrap.appendChild(fBtn);
    } else {
      wrap.appendChild(el('span', 'account-row-tag', 'You'));
    }

    exploreAccountsList.appendChild(wrap);
  });

  // Real photos only
  exploreGrid.textContent = '';
  const photos = communityPosts.filter((p) => {
    const cap = String(p.caption || '').toLowerCase();
    const handle = String(p.authorHandle || '').toLowerCase();
    return !q || cap.includes(q) || handle.includes(q);
  });

  explorePhotosEmpty.hidden = photos.length > 0;
  explorePhotosEmpty.textContent = !postsLoaded
    ? 'Loading photos…'
    : (q ? 'No matching photos found.' : 'No photos shared yet.');

  photos.forEach((p) => {
    const tile = el('button', 'grid-tile');
    tile.type = 'button';
    tile.setAttribute('aria-label', `${String(p.authorHandle || 'member')}: ${p.caption || 'photo'}`);
    const img = document.createElement('img');
    img.src = p.imageData;
    img.alt = p.caption || 'Minstagram photo';
    img.loading = 'lazy';
    tile.appendChild(img);
    if (p.isCertifiedPost) tile.appendChild(el('span', 'grid-tile-badge', '✦'));
    tile.addEventListener('click', () => showPostPreview(p));
    exploreGrid.appendChild(tile);
  });
}

if (exploreSearch) exploreSearch.addEventListener('input', renderExplore);

function showPostPreview(post) {
  if (!post) return;
  const author = findUserProfileData(post.uid, {
    displayName: post.authorName,
    handle: post.authorHandle,
    photoURL: post.authorAvatar
  });
  const handleText = String(author.handle || post.authorHandle || '@member').replace(/^@/, '');
  document.getElementById('info-dialog-title').textContent = '@' + handleText;
  const body = document.getElementById('info-dialog-body');
  body.textContent = '';

  const authorBtn = el('button', 'post-preview-author');
  authorBtn.type = 'button';
  const av = el('div', 'post-avatar');
  fillAvatarNode(av, author.photoURL || '', (author.displayName || 'M').charAt(0).toUpperCase(), author.displayName);
  authorBtn.appendChild(av);
  const meta = el('div', 'post-meta');
  const row = el('div', 'post-author-row');
  row.appendChild(el('span', 'post-author', author.displayName));
  if (post.verified || author.mintVerified) row.appendChild(createVerifiedBadge(false));
  meta.appendChild(row);
  meta.appendChild(el('span', 'post-sub', formatRelativeTime(post.createdAt)));
  authorBtn.appendChild(meta);
  authorBtn.addEventListener('click', () => {
    closeDialog(infoDialog);
    openUserProfile(post.uid);
  });
  body.appendChild(authorBtn);

  const preview = document.createElement('img');
  preview.src = post.imageData;
  preview.alt = post.caption || handleText;
  preview.style.borderRadius = '10px';
  body.appendChild(preview);

  if (post.isCertifiedPost) body.appendChild(createCertBadge());
  const likesCount = Array.isArray(post.likedBy) ? post.likedBy.length : 0;
  body.appendChild(el('strong', '', `${likesCount.toLocaleString()} ${likesCount === 1 ? 'like' : 'likes'}`));
  if (post.caption) body.appendChild(el('p', '', post.caption));

  const actions = el('div', 'post-preview-actions');
  const isLiked = Boolean(currentUser && Array.isArray(post.likedBy) && post.likedBy.includes(currentUser.uid));
  const likeBtn = el('button', isLiked ? 'btn-ig' : 'btn-outline', isLiked ? 'Liked ♥' : 'Like');
  likeBtn.type = 'button';
  likeBtn.addEventListener('click', async () => {
    await togglePostLike(post);
    const refreshed = communityPosts.find((p) => p.id === post.id);
    if (refreshed) showPostPreview(refreshed);
  });
  actions.appendChild(likeBtn);

  const cBtn = el('button', 'btn-outline', 'Comments');
  cBtn.type = 'button';
  cBtn.addEventListener('click', () => {
    closeDialog(infoDialog);
    openCommentsDialog(post);
  });
  actions.appendChild(cBtn);

  const sBtn = el('button', 'btn-outline', 'Share');
  sBtn.type = 'button';
  sBtn.addEventListener('click', () => openSharePostDialog(post));
  actions.appendChild(sBtn);

  if (currentUser && post.uid === currentUser.uid) {
    const editBtn = el('button', 'btn-outline', 'Edit caption');
    editBtn.type = 'button';
    editBtn.addEventListener('click', () => {
      closeDialog(infoDialog);
      openEditCaptionDialog(post);
    });
    actions.appendChild(editBtn);

    const delBtn = el('button', 'btn-danger', 'Delete');
    delBtn.type = 'button';
    delBtn.addEventListener('click', () => {
      closeDialog(infoDialog);
      openDeleteConfirm(post);
    });
    actions.appendChild(delBtn);
  }

  body.appendChild(actions);
  openDialog(infoDialog);
}

function updateHud() {
  const hudPosts = document.getElementById('hud-posts');
  if (hudPosts) {
    hudPosts.textContent = '';
    hudPosts.appendChild(document.createTextNode('Posts: '));
    hudPosts.appendChild(el('strong', '', badgeState.certifiedMinstagrammer ? 'CERTIFIED ✦' : `${Math.min(badgeState.totalPostsCount, 3)}/3`));
    hudPosts.classList.toggle('is-done', badgeState.certifiedMinstagrammer);
  }
  const hudVerify = document.getElementById('hud-verify');
  if (hudVerify) {
    hudVerify.textContent = '';
    hudVerify.appendChild(document.createTextNode('Verified: '));
    hudVerify.appendChild(el('strong', '', badgeState.mintVerified ? '✓' : `${badgeState.celebrityCount}/100`));
    hudVerify.classList.toggle('is-done', badgeState.mintVerified);
  }
  const hudScroll = document.getElementById('hud-scroll');
  if (hudScroll) {
    hudScroll.textContent = '';
    hudScroll.appendChild(document.createTextNode('Scroll: '));
    hudScroll.appendChild(el('strong', '', highestPostSeen > 10 ? String(highestPostSeen) : `${highestPostSeen}/10`));
    hudScroll.classList.toggle('is-done', highestPostSeen >= 10);
  }
  const popoverVerifyTag = document.getElementById('popover-verify-tag');
  if (popoverVerifyTag) popoverVerifyTag.textContent = badgeState.mintVerified ? '✓' : `${badgeState.celebrityCount}/100`;
}

function renderProfile() {
  const own = getOwnProfile();

  const topAuthBtn = document.getElementById('top-auth-btn');
  if (topAuthBtn) {
    topAuthBtn.classList.toggle('is-signed-in', own.signedIn);
    if (own.signedIn) fillAvatarNode(topAuthBtn, own.photoURL, own.initial, own.displayName);
    else topAuthBtn.textContent = 'Sign in';
  }
  fillAvatarNode(document.getElementById('nav-avatar'), own.photoURL, own.initial, own.displayName);

  const isOwn = !viewedProfileUid || (currentUser && viewedProfileUid === currentUser.uid);
  const backBtn = document.getElementById('profile-back-btn');
  const shareTopBtn = document.getElementById('profile-share-top-btn');
  const createTopBtn = document.getElementById('profile-create-top-btn');
  const savedTab = document.getElementById('profile-tab-saved');
  const accountFooter = document.getElementById('profile-account-footer');

  backBtn.hidden = isOwn;
  shareTopBtn.hidden = isOwn ? !own.signedIn : false;
  createTopBtn.hidden = !isOwn;
  savedTab.hidden = !isOwn;
  accountFooter.hidden = !isOwn;

  const avatarEl = document.getElementById('profile-avatar');
  let displayName = '';
  let handle = '';
  let bio = '';
  let verified = false;
  let certified = false;
  let postsForGrid = [];
  let activeUidForStats = '';
  let badgePostCount = 0;
  let badgeVerCount = 0;

  if (isOwn) {
    displayName = own.displayName;
    handle = own.handle;
    bio = own.bio;
    verified = own.mintVerified;
    certified = own.certifiedMinstagrammer;
    postsForGrid = currentUser ? communityPosts.filter((p) => p.uid === currentUser.uid) : [];
    activeUidForStats = own.uid;
    badgePostCount = badgeState.totalPostsCount;
    badgeVerCount = badgeState.celebrityCount;
    fillAvatarNode(avatarEl, own.photoURL, own.initial, own.displayName);
  } else {
    const u = findUserProfileData(viewedProfileUid);
    displayName = u.displayName;
    handle = u.handle;
    bio = u.bio;
    verified = Boolean(u.mintVerified);
    certified = Boolean(u.certifiedMinstagrammer);
    postsForGrid = communityPosts.filter((p) => p.uid === viewedProfileUid);
    activeUidForStats = viewedProfileUid;
    badgePostCount = Math.max(Number(u.postCount || 0), postsForGrid.length);
    badgeVerCount = verified ? 100 : Number(u.celebrityCount || 0);
    fillAvatarNode(avatarEl, u.photoURL || '', (displayName || 'M').charAt(0).toUpperCase(), displayName);
  }

  const followCounts = getFollowCounts(activeUidForStats);
  avatarEl.classList.toggle('has-ring', postsForGrid.length > 0);
  document.getElementById('profile-top-handle').textContent = isOwn && !own.signedIn ? 'profile' : String(handle).replace(/^@/, '');

  const topVer = document.getElementById('profile-top-verified');
  const bodyVer = document.getElementById('profile-verified-slot');
  topVer.textContent = '';
  bodyVer.textContent = '';
  if (verified) {
    topVer.appendChild(createVerifiedBadge(false));
    bodyVer.appendChild(createVerifiedBadge(true));
  }

  document.getElementById('stat-posts').textContent = String(postsForGrid.length);
  document.getElementById('stat-followers').textContent = String(followCounts.followers);
  document.getElementById('stat-following').textContent = String(followCounts.following);
  document.getElementById('stat-followers-btn').onclick = () => {
    if (activeUidForStats) openFollowListModal('followers', activeUidForStats);
  };
  document.getElementById('stat-following-btn').onclick = () => {
    if (activeUidForStats) openFollowListModal('following', activeUidForStats);
  };
  document.getElementById('profile-name').textContent = displayName;

  const bioEl = document.getElementById('profile-bio');
  bioEl.textContent = bio;
  bioEl.hidden = !bio;

  const badgesRow = document.getElementById('profile-badges-row');
  badgesRow.textContent = '';
  if (certified) badgesRow.appendChild(createCertBadge());
  if (verified) badgesRow.appendChild(el('span', 'cert-badge', '✓ Celebrity (100×)'));

  const actionsRow = document.getElementById('profile-actions-row');
  const pBtn = document.getElementById('profile-primary-btn');
  const sBtn = document.getElementById('profile-secondary-btn');
  actionsRow.classList.remove('is-single');

  if (isOwn) {
    if (own.signedIn) {
      pBtn.textContent = 'Edit profile';
      pBtn.className = 'btn-ig-flat';
      pBtn.disabled = false;
      pBtn.onclick = openEditProfileDialog;
      sBtn.hidden = false;
      sBtn.textContent = 'Share photo';
      sBtn.className = 'btn-ig-flat is-blue';
      sBtn.disabled = false;
      sBtn.onclick = requireSignInThenCreate;
    } else {
      actionsRow.classList.add('is-single');
      pBtn.textContent = 'Sign in with Google';
      pBtn.className = 'btn-ig-flat is-blue';
      pBtn.disabled = false;
      pBtn.onclick = () => openAuthPrompt();
      sBtn.hidden = true;
    }
  } else {
    const following = isFollowingUser(viewedProfileUid);
    pBtn.textContent = following ? 'Following' : 'Follow';
    pBtn.className = following ? 'btn-ig-flat' : 'btn-ig-flat is-blue';
    pBtn.disabled = inFlightFollows.has(viewedProfileUid);
    pBtn.onclick = () => toggleFollow(viewedProfileUid, handle);
    sBtn.hidden = false;
    sBtn.textContent = 'Message';
    sBtn.className = 'btn-ig-flat';
    sBtn.disabled = false;
    sBtn.onclick = () => startDirectMessage(findUserProfileData(viewedProfileUid));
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
    tile.setAttribute('aria-label', post.caption || 'View photo');
    const img = document.createElement('img');
    img.src = post.imageData;
    img.alt = post.caption || 'Post';
    tile.appendChild(img);
    if (post.isCertifiedPost) tile.appendChild(el('span', 'grid-tile-badge', '✦ #3'));
    tile.addEventListener('click', () => showPostPreview(post));
    postsGrid.appendChild(tile);
  });

  // Saved grid (own profile, private Firestore saved subcollection)
  const savedGrid = document.getElementById('profile-saved-grid');
  const savedEmpty = document.getElementById('profile-saved-empty');
  savedGrid.textContent = '';
  const savedPosts = communityPosts.filter((p) => savedPostIds.has(p.id));
  savedEmpty.hidden = savedPosts.length > 0;
  savedPosts.forEach((p) => {
    const tile = el('button', 'grid-tile');
    tile.type = 'button';
    tile.setAttribute('aria-label', p.caption || 'Saved photo');
    const img = document.createElement('img');
    img.src = p.imageData;
    img.alt = p.caption || 'Saved photo';
    tile.appendChild(img);
    tile.addEventListener('click', () => showPostPreview(p));
    savedGrid.appendChild(tile);
  });

  // Badges tab
  const progress = Math.min(badgePostCount, 3);
  document.getElementById('minstagrammer-counter').textContent = certified ? '3 / 3 ★' : `${progress} / 3`;
  document.getElementById('minstagrammer-bar').style.inlineSize = `${(progress / 3) * 100}%`;
  document.getElementById('minstagrammer-bar-wrap').setAttribute('aria-valuenow', String(progress));
  document.getElementById('minstagrammer-note').textContent = certified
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
    profileAuthStatus.textContent = 'Sign in required to post';
    if (popoverAuthLabel) popoverAuthLabel.textContent = 'Sign in with Google';
  }

  if (!isOwn && activeProfileSubTab === 'saved') setProfileSubTab('posts');
  else setProfileSubTab(activeProfileSubTab);

  updateHud();
}

/* ---------- Edit Profile Dialog ---------- */
const editDisplayNameInput = document.getElementById('edit-display-name');
const editHandleInput = document.getElementById('edit-handle');
const editBioInput = document.getElementById('edit-bio');
const editBioCount = document.getElementById('edit-bio-count');
const editProfileError = document.getElementById('edit-profile-error');
const editProfileSaveBtn = document.getElementById('edit-profile-save-btn');

editBioInput.addEventListener('input', () => {
  editBioCount.textContent = `${editBioInput.value.length}/160`;
});

function openEditProfileDialog() {
  if (!currentUser) { openAuthPrompt(); return; }
  const own = getOwnProfile();
  editDisplayNameInput.value = own.displayName;
  editHandleInput.value = own.handle.replace(/^@/, '');
  editBioInput.value = own.bio;
  editBioCount.textContent = `${own.bio.length}/160`;
  editProfileError.hidden = true;
  openDialog(editProfileDialog);
}

document.getElementById('edit-profile-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!currentUser || !db) return;
  editProfileError.hidden = true;

  const displayName = editDisplayNameInput.value.trim();
  const handleBody = editHandleInput.value.trim().replace(/^@+/, '');
  const bio = editBioInput.value.trim();

  if (!displayName) {
    editProfileError.textContent = 'Display name cannot be empty.';
    editProfileError.hidden = false;
    editDisplayNameInput.focus();
    return;
  }
  if (!/^[a-zA-Z0-9._-]{1,48}$/.test(handleBody)) {
    editProfileError.textContent = 'Username can only contain letters, numbers, dots, underscores, or dashes (1–48 chars).';
    editProfileError.hidden = false;
    editHandleInput.focus();
    return;
  }

  editProfileSaveBtn.disabled = true;
  editProfileSaveBtn.textContent = 'Saving...';
  try {
    await syncUserProfileToFirestore({
      displayName,
      handle: '@' + handleBody,
      bio
    });
    closeDialog(editProfileDialog);
    renderStories();
    renderPosts();
    renderProfile();
    showToast('Profile updated.');
  } catch (err) {
    editProfileError.textContent = ruleErrorToast('profile editing', err);
    editProfileError.hidden = false;
  } finally {
    editProfileSaveBtn.disabled = false;
    editProfileSaveBtn.textContent = 'Save changes';
  }
});

/* ---------- Edit Caption & Delete Confirmation ---------- */
const editCaptionInput = document.getElementById('edit-caption-input');
const editCaptionCount = document.getElementById('edit-caption-count');
const editCaptionError = document.getElementById('edit-caption-error');
const editCaptionSaveBtn = document.getElementById('edit-caption-save-btn');

editCaptionInput.addEventListener('input', () => {
  editCaptionCount.textContent = `${editCaptionInput.value.length}/220`;
});

function openEditCaptionDialog(post) {
  pendingEditCaptionPost = post;
  editCaptionInput.value = post.caption || '';
  editCaptionCount.textContent = `${editCaptionInput.value.length}/220`;
  editCaptionError.hidden = true;
  openDialog(editCaptionDialog);
}

document.getElementById('edit-caption-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!pendingEditCaptionPost || !currentUser || !db) return;
  editCaptionError.hidden = true;
  editCaptionSaveBtn.disabled = true;
  editCaptionSaveBtn.textContent = 'Saving...';
  try {
    await updateDoc(doc(db, 'posts', pendingEditCaptionPost.id), {
      caption: editCaptionInput.value.trim().slice(0, 220)
    });
    closeDialog(editCaptionDialog);
    pendingEditCaptionPost = null;
    showToast('Caption updated.');
  } catch (err) {
    editCaptionError.textContent = ruleErrorToast('caption editing', err);
    editCaptionError.hidden = false;
  } finally {
    editCaptionSaveBtn.disabled = false;
    editCaptionSaveBtn.textContent = 'Save caption';
  }
});

function openDeleteConfirm(post) {
  pendingDeletePost = post;
  openDialog(confirmDeleteDialog);
}

document.getElementById('confirm-delete-btn').addEventListener('click', async () => {
  if (!pendingDeletePost || !currentUser || !db) return;
  const btn = document.getElementById('confirm-delete-btn');
  btn.disabled = true;
  btn.textContent = 'Deleting...';
  try {
    await deleteDoc(doc(db, 'posts', pendingDeletePost.id));
    pendingDeletePost = null;
    closeDialog(confirmDeleteDialog);
    showToast('Post deleted.');
  } catch (err) {
    showToast(ruleErrorToast('delete post', err));
  } finally {
    btn.disabled = false;
    btn.textContent = 'Delete';
  }
});

/* ---------- Real-Time Post Comments ---------- */
const commentsListEl = document.getElementById('comments-list');
const commentsErrorEl = document.getElementById('comments-error');
const commentInput = document.getElementById('comment-input');
const commentSendBtn = document.getElementById('comment-send-btn');

commentsDialog.addEventListener('close', () => {
  if (unsubComments) { unsubComments(); unsubComments = null; }
  activeCommentsPost = null;
});

function openCommentsDialog(post) {
  if (!post || !db) return;
  if (unsubComments) { unsubComments(); unsubComments = null; }
  activeCommentsPost = post;
  commentsErrorEl.hidden = true;
  commentsListEl.textContent = '';
  commentsListEl.appendChild(el('p', 'muted-small', 'Loading comments…'));
  commentInput.value = '';
  commentInput.disabled = !currentUser;
  commentSendBtn.disabled = false;
  commentSendBtn.textContent = currentUser ? 'Post' : 'Sign in';
  commentInput.placeholder = currentUser ? 'Add a comment...' : 'Sign in to comment';
  openDialog(commentsDialog);

  unsubComments = onSnapshot(
    query(collection(db, 'posts', post.id, 'comments'), orderBy('createdAt', 'asc'), limit(100)),
    (snapshot) => {
      commentCountCache.set(post.id, snapshot.size);
      document.querySelectorAll('[data-comments-for]').forEach((btn) => {
        if (btn.dataset.commentsFor !== post.id) return;
        btn.textContent = snapshot.size > 0
          ? `View all ${snapshot.size} ${snapshot.size === 1 ? 'comment' : 'comments'}`
          : 'View or add comments';
      });
      commentsErrorEl.hidden = true;
      commentsListEl.textContent = '';

      if (snapshot.empty) {
        commentsListEl.appendChild(el('p', 'muted-small', 'No comments yet. Start the conversation.'));
        return;
      }

      snapshot.docs.forEach((snapDoc) => {
        const c = snapDoc.data();
        const author = findUserProfileData(c.uid, {
          displayName: c.authorName,
          handle: c.authorHandle,
          photoURL: c.authorAvatar
        });
        const handleText = String(author.handle || c.authorHandle || '@member').replace(/^@/, '');

        const row = el('div', 'comment-row');
        const avBtn = el('button', 'comment-avatar-btn');
        avBtn.type = 'button';
        avBtn.setAttribute('aria-label', `View ${handleText}'s profile`);
        fillAvatarNode(avBtn, author.photoURL || '', (author.displayName || 'M').charAt(0).toUpperCase(), author.displayName);
        avBtn.addEventListener('click', () => {
          closeDialog(commentsDialog);
          openUserProfile(c.uid);
        });
        row.appendChild(avBtn);

        const body = el('div', 'comment-body');
        const line = el('p', 'comment-line');
        const authorBtn = el('button', 'comment-author-btn', handleText);
        authorBtn.type = 'button';
        authorBtn.addEventListener('click', () => {
          closeDialog(commentsDialog);
          openUserProfile(c.uid);
        });
        line.appendChild(authorBtn);
        line.appendChild(document.createTextNode(c.text));
        body.appendChild(line);

        const meta = el('div', 'comment-meta');
        meta.appendChild(el('span', '', formatRelativeTime(c.createdAt)));
        const canDelete = currentUser && (c.uid === currentUser.uid || post.uid === currentUser.uid);
        if (canDelete) {
          const delBtn = el('button', 'comment-del-btn', 'Delete');
          delBtn.type = 'button';
          delBtn.addEventListener('click', async () => {
            try {
              await deleteDoc(doc(db, 'posts', post.id, 'comments', snapDoc.id));
            } catch (err) {
              commentsErrorEl.textContent = ruleErrorToast('deleting comments', err);
              commentsErrorEl.hidden = false;
            }
          });
          meta.appendChild(delBtn);
        }
        body.appendChild(meta);
        row.appendChild(body);
        commentsListEl.appendChild(row);
      });
      commentsListEl.scrollTop = commentsListEl.scrollHeight;
    },
    (err) => {
      commentsListEl.textContent = '';
      commentsErrorEl.textContent = ruleErrorToast('comments', err);
      commentsErrorEl.hidden = false;
    }
  );
}

commentInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.isComposing) e.preventDefault();
});

document.getElementById('comment-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activeCommentsPost || !db) return;
  if (!currentUser) {
    pendingCommentPost = activeCommentsPost;
    closeDialog(commentsDialog);
    openAuthPrompt('Sign in with Google to post comments.');
    return;
  }
  const text = commentInput.value.trim();
  if (!text || isSendingComment) return;

  const own = getOwnProfile();
  isSendingComment = true;
  commentSendBtn.disabled = true;
  commentInput.value = '';
  commentsErrorEl.hidden = true;

  try {
    await addDoc(collection(db, 'posts', activeCommentsPost.id, 'comments'), {
      uid: currentUser.uid,
      authorName: own.displayName.slice(0, 80),
      authorHandle: own.handle.slice(0, 50),
      authorAvatar: own.photoURL.slice(0, 500),
      text: text.slice(0, 300),
      createdAt: serverTimestamp()
    });
  } catch (err) {
    commentsErrorEl.textContent = ruleErrorToast('comments', err);
    commentsErrorEl.hidden = false;
    commentInput.value = text;
  } finally {
    isSendingComment = false;
    commentSendBtn.disabled = false;
    commentInput.focus();
  }
});

/* ---------- Real-Time Direct Messages ---------- */
function renderMessagesInbox() {
  const own = getOwnProfile();
  document.getElementById('dm-inbox-handle').textContent = own.signedIn ? own.handle.replace(/^@/, '') : 'Messages';
  dmSignedOut.hidden = own.signedIn;
  dmSignedIn.hidden = !own.signedIn;
  syncDmSplitLayout();
  if (!own.signedIn) return;

  dmStatusNote.hidden = !dmErrorMsg;
  if (dmErrorMsg) {
    dmStatusNote.textContent = dmErrorMsg === 'permission-denied'
      ? 'Publish the updated firestore.rules in Firebase Console to enable real-time DMs.'
      : `Could not load messages (${dmErrorMsg}).`;
  }

  const q = (dmSearchInput ? dmSearchInput.value : '').trim().toLowerCase();

  dmConversationsList.textContent = '';
  const visibleConvs = conversations.filter((conv) => {
    const otherUid = (conv.participants || []).find((id) => id !== currentUser.uid);
    if (!otherUid) return false;
    const meta = (conv.participantMeta && conv.participantMeta[otherUid]) || {};
    const peerData = findUserProfileData(otherUid, meta);
    if (!q) return true;
    return String(peerData.displayName || '').toLowerCase().includes(q) ||
      String(peerData.handle || '').toLowerCase().includes(q) ||
      String(conv.lastMessage || '').toLowerCase().includes(q);
  });

  dmNoChats.hidden = visibleConvs.length > 0;
  dmNoChats.textContent = q ? 'No matching chats.' : 'No chats yet — pick someone below to start a conversation.';

  visibleConvs.forEach((conv) => {
    const otherUid = (conv.participants || []).find((id) => id !== currentUser.uid);
    if (!otherUid) return;
    const meta = (conv.participantMeta && conv.participantMeta[otherUid]) || {};
    const peerData = findUserProfileData(otherUid, meta);
    const unread = isConvUnread(conv);

    const row = el('button', 'dm-row' + (unread ? ' is-unread' : ''));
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

    const prefix = conv.lastSenderUid === currentUser.uid ? 'You: ' : '';
    body.appendChild(el('p', 'dm-preview', conv.lastMessage ? (prefix + conv.lastMessage) : 'Start chatting...'));
    row.appendChild(body);
    if (unread) row.appendChild(el('span', 'dm-unread-dot'));

    row.addEventListener('click', () => openThread(peerData));
    dmConversationsList.appendChild(row);
  });

  dmPeopleList.textContent = '';
  const others = directoryProfiles.filter((p) => {
    if (p.uid === currentUser.uid) return false;
    if (!q) return true;
    return String(p.displayName || '').toLowerCase().includes(q) || String(p.handle || '').toLowerCase().includes(q);
  });
  document.getElementById('dm-people-heading').textContent = 'People on Minstagram';
  dmNoPeople.hidden = others.length > 0;
  dmNoPeople.textContent = !profilesLoaded ? 'Loading accounts…' : (q ? 'No matching accounts.' : 'No other signed-in users yet.');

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
    row.addEventListener('click', () => openThread(findUserProfileData(person.uid, person)));
    dmPeopleList.appendChild(row);
  });
}

if (dmSearchInput) dmSearchInput.addEventListener('input', renderMessagesInbox);

function refreshActiveThreadHeader() {
  if (!activePeer) return;
  const latest = findUserProfileData(activePeer.uid, activePeer);
  activePeer = latest;
  const peerAv = document.getElementById('dm-peer-avatar');
  fillAvatarNode(peerAv, latest.photoURL || '', (latest.displayName || 'M').charAt(0).toUpperCase(), latest.displayName);
  document.getElementById('dm-peer-name').textContent = latest.displayName || latest.handle;
  document.getElementById('dm-peer-handle').textContent = latest.handle || '';
  const verSlot = document.getElementById('dm-peer-verified');
  verSlot.textContent = '';
  if (latest.mintVerified) verSlot.appendChild(createVerifiedBadge(false));
}

function startDirectMessage(peer) {
  if (!peer || !peer.uid) return;
  if (!currentUser) {
    pendingMessagePeer = peer;
    openAuthPrompt(`Sign in with Google to message ${peer.handle || peer.displayName}.`);
    return;
  }
  if (peer.uid === currentUser.uid) {
    showToast('Open another account to send a message.');
    return;
  }
  switchTab('messages', { keepThread: true });
  openThread(findUserProfileData(peer.uid, peer));
}

function detachThreadMessages() {
  if (unsubThread) { unsubThread(); unsubThread = null; }
}

function syncDmSplitLayout() {
  const isDesktop = dmSplitMq.matches;
  const hasThread = Boolean(activePeer);
  if (isDesktop) {
    dmInboxPanel.hidden = false;
    dmThreadPanel.hidden = !hasThread;
    if (dmDesktopEmpty) dmDesktopEmpty.hidden = hasThread || !currentUser;
  } else {
    dmInboxPanel.hidden = hasThread;
    dmThreadPanel.hidden = !hasThread;
    if (dmDesktopEmpty) dmDesktopEmpty.hidden = true;
  }
}

if (typeof dmSplitMq.addEventListener === 'function') {
  dmSplitMq.addEventListener('change', syncDmSplitLayout);
} else if (typeof dmSplitMq.addListener === 'function') {
  dmSplitMq.addListener(syncDmSplitLayout);
}

function closeThread() {
  if (unsubConvDoc) { unsubConvDoc(); unsubConvDoc = null; }
  detachThreadMessages();
  activePeer = null;
  syncDmSplitLayout();
}

function attachThreadMessages(convId, peer) {
  if (unsubThread || !db || !currentUser) return;
  const msgsQ = query(collection(db, 'conversations', convId, 'messages'), orderBy('createdAt', 'asc'), limit(150));
  unsubThread = onSnapshot(
    msgsQ,
    (snapshot) => {
      if (!activePeer || activePeer.uid !== peer.uid) return;
      dmMessagesList.textContent = '';
      if (snapshot.empty) {
        dmMessagesList.appendChild(el('div', 'dm-empty-thread', `Say hi to ${peer.handle || peer.displayName}.`));
        return;
      }
      let latestMs = 0;
      snapshot.docs.forEach((d) => {
        const msg = d.data();
        latestMs = Math.max(latestMs, toMillis(msg.createdAt));
        const isMe = msg.senderUid === currentUser.uid;
        const row = el('div', 'msg-row' + (isMe ? ' is-me' : ''));
        if (!isMe) {
          const av = el('div', 'msg-avatar');
          fillAvatarNode(av, activePeer.photoURL || '', (activePeer.displayName || 'M').charAt(0).toUpperCase(), activePeer.displayName);
          row.appendChild(av);
        }
        const col = el('div', 'msg-col');
        col.appendChild(el('div', 'msg-bubble', msg.text));
        const timeStr = formatMessageTime(msg.createdAt);
        if (timeStr) col.appendChild(el('span', 'msg-time', timeStr));
        row.appendChild(col);
        dmMessagesList.appendChild(row);
      });
      if (latestMs > 0) markConvSeen(convId, latestMs);
      dmMessagesScroll.scrollTop = dmMessagesScroll.scrollHeight;
    },
    (err) => {
      dmMessagesList.textContent = '';
      dmMessagesList.appendChild(el('div', 'dm-empty-thread', ruleErrorToast('direct messages', err)));
    }
  );
}

function openThread(peer) {
  if (!peer || !peer.uid || !currentUser || !db) return;
  if (unsubConvDoc) { unsubConvDoc(); unsubConvDoc = null; }
  detachThreadMessages();

  activePeer = findUserProfileData(peer.uid, peer);
  syncDmSplitLayout();
  refreshActiveThreadHeader();

  dmInput.disabled = false;
  dmSendBtn.disabled = false;
  dmInput.placeholder = 'Message...';
  dmMessagesList.textContent = '';
  dmMessagesList.appendChild(el('div', 'dm-empty-thread', 'Loading conversation…'));

  const convId = getConvId(currentUser.uid, activePeer.uid);
  const convRef = doc(db, 'conversations', convId);

  // Watch parent conversation doc FIRST so opening a brand-new DM never hits
  // permission-denied on the messages subcollection before the first message exists!
  unsubConvDoc = onSnapshot(
    convRef,
    (convSnap) => {
      if (!activePeer || activePeer.uid !== peer.uid) return;
      if (!convSnap.exists()) {
        detachThreadMessages();
        dmMessagesList.textContent = '';
        dmMessagesList.appendChild(el('div', 'dm-empty-thread', `Say hi to ${activePeer.handle || activePeer.displayName}.`));
        return;
      }
      const data = convSnap.data();
      const updatedMs = toMillis(data.updatedAt);
      if (updatedMs > 0) markConvSeen(convId, updatedMs);
      attachThreadMessages(convId, activePeer);
    },
    (err) => {
      detachThreadMessages();
      dmMessagesList.textContent = '';
      dmMessagesList.appendChild(el('div', 'dm-empty-thread', ruleErrorToast('direct messages', err)));
    }
  );
}

async function sendDmText(peer, rawText) {
  const text = String(rawText || '').trim().slice(0, 500);
  if (!text || !peer || !peer.uid || !currentUser || !db) return false;
  const own = getOwnProfile();
  const convId = getConvId(currentUser.uid, peer.uid);
  const convRef = doc(db, 'conversations', convId);
  const participants = [currentUser.uid, peer.uid].sort();
  const cleanOwnMeta = sanitizeMeta(own);
  const cleanPeerMeta = sanitizeMeta(peer);
  const participantMeta = {
    [currentUser.uid]: cleanOwnMeta,
    [peer.uid]: cleanPeerMeta
  };

  const existing = await getDoc(convRef);
  if (!existing.exists()) {
    await setDoc(convRef, {
      participants,
      participantMeta,
      lastMessage: text,
      lastSenderUid: currentUser.uid,
      updatedAt: serverTimestamp()
    });
  } else {
    await updateDoc(convRef, {
      [`participantMeta.${currentUser.uid}`]: cleanOwnMeta,
      lastMessage: text,
      lastSenderUid: currentUser.uid,
      updatedAt: serverTimestamp()
    });
  }
  await addDoc(collection(db, 'conversations', convId, 'messages'), {
    senderUid: currentUser.uid,
    text,
    createdAt: serverTimestamp()
  });
  markConvSeen(convId, Date.now());
  return true;
}

document.getElementById('dm-back-btn').addEventListener('click', () => {
  closeThread();
  renderMessagesInbox();
});

document.getElementById('dm-new-btn').addEventListener('click', () => switchTab('explore'));

document.getElementById('dm-peer-profile-btn').addEventListener('click', () => {
  if (activePeer && activePeer.uid) openUserProfile(activePeer.uid);
});

dmInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && e.isComposing) e.preventDefault();
});

document.getElementById('dm-composer').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!activePeer || !currentUser || !db || isSendingDm) return;
  const text = dmInput.value.trim();
  if (!text) return;

  isSendingDm = true;
  dmSendBtn.disabled = true;
  dmInput.value = '';
  try {
    await sendDmText(activePeer, text);
  } catch (err) {
    showToast(ruleErrorToast('direct messages', err));
    dmInput.value = text;
  } finally {
    isSendingDm = false;
    dmSendBtn.disabled = false;
    dmInput.focus();
  }
});

/* ---------- Real Activity / Notifications ---------- */
function getRealActivityItems() {
  if (!currentUser) return [];
  const items = [];

  // Unread incoming DMs
  conversations.forEach((conv) => {
    if (conv.lastSenderUid === currentUser.uid) return;
    const otherUid = (conv.participants || []).find((id) => id !== currentUser.uid);
    if (!otherUid) return;
    const meta = (conv.participantMeta && conv.participantMeta[otherUid]) || {};
    const peer = findUserProfileData(otherUid, meta);
    const ms = toMillis(conv.updatedAt);
    items.push({
      kind: 'dm',
      ts: ms,
      unread: isConvUnread(conv),
      actor: peer,
      text: `sent you a message: "${String(conv.lastMessage || '').slice(0, 60)}"`,
      onClick: () => {
        closeDialog(infoDialog);
        startDirectMessage(peer);
      }
    });
  });

  // Real followers
  const lastSeenAct = Number(uiState.lastActivitySeenByUid[currentUser.uid] || 0);
  ownFollowerEdges.forEach((edge) => {
    if (!edge || !edge.followerUid || edge.followerUid === currentUser.uid) return;
    const actor = findUserProfileData(edge.followerUid);
    const ms = toMillis(edge.createdAt);
    items.push({
      kind: 'follow',
      ts: ms,
      unread: ms > lastSeenAct,
      actor,
      text: 'started following you.',
      onClick: () => {
        closeDialog(infoDialog);
        openUserProfile(actor.uid);
      }
    });
  });

  // Real likes on your posts
  communityPosts
    .filter((p) => p.uid === currentUser.uid)
    .forEach((post) => {
      const likers = Array.isArray(post.likedBy) ? post.likedBy.filter((uid) => uid !== currentUser.uid) : [];
      if (likers.length === 0) return;
      const latestLiker = findUserProfileData(likers[likers.length - 1]);
      const extra = likers.length > 1 ? ` and ${likers.length - 1} other${likers.length - 1 === 1 ? '' : 's'}` : '';
      items.push({
        kind: 'like',
        ts: toMillis(post.createdAt),
        unread: false,
        actor: latestLiker,
        thumb: post.imageData,
        text: `${extra} liked your photo.`,
        onClick: () => {
          closeDialog(infoDialog);
          showPostPreview(post);
        }
      });
    });

  return items.sort((a, b) => b.ts - a.ts).slice(0, 30);
}

function updateNotificationIndicators() {
  const hasUnreadDm = currentUser ? conversations.some(isConvUnread) : false;
  if (navDmDot) navDmDot.hidden = !hasUnreadDm;

  const hasUnreadActivity = currentUser
    ? getRealActivityItems().some((item) => item.unread)
    : false;
  if (openNotifsBtn) openNotifsBtn.classList.toggle('has-dot', hasUnreadActivity);
}

openNotifsBtn.addEventListener('click', () => {
  document.getElementById('info-dialog-title').textContent = 'Activity';
  const body = document.getElementById('info-dialog-body');
  body.textContent = '';

  if (!currentUser) {
    body.appendChild(el('p', 'muted-small', 'Sign in with Google to see real likes, new followers, and messages.'));
    const btn = el('button', 'btn-ig full-btn', 'Sign in with Google');
    btn.type = 'button';
    btn.addEventListener('click', () => {
      closeDialog(infoDialog);
      openAuthPrompt();
    });
    body.appendChild(btn);
    openDialog(infoDialog);
    return;
  }

  uiState.lastActivitySeenByUid[currentUser.uid] = Date.now();
  saveUiState();
  updateNotificationIndicators();

  const items = getRealActivityItems();
  if (items.length === 0) {
    body.appendChild(el('p', 'muted-small', 'No activity yet. Likes on your photos, new followers, and messages will appear here.'));
  } else {
    items.forEach((item) => {
      const row = el('button', 'activity-row');
      row.type = 'button';
      const main = el('div', 'activity-row-main');
      const av = el('div', 'post-avatar');
      fillAvatarNode(av, item.actor.photoURL || '', (item.actor.displayName || 'M').charAt(0).toUpperCase(), item.actor.displayName);
      main.appendChild(av);
      const txt = el('span', 'activity-text');
      txt.appendChild(el('strong', '', String(item.actor.handle || '@member').replace(/^@/, '') + ' '));
      txt.appendChild(document.createTextNode(item.text));
      main.appendChild(txt);
      row.appendChild(main);

      if (item.thumb) {
        const thumb = document.createElement('img');
        thumb.className = 'activity-thumb';
        thumb.src = item.thumb;
        thumb.alt = '';
        row.appendChild(thumb);
      } else {
        row.appendChild(el('span', 'activity-time', formatRelativeTime(item.ts)));
      }
      row.addEventListener('click', item.onClick);
      body.appendChild(row);
    });
  }

  openDialog(infoDialog);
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
        if (dataUrl.length > 399000) {
          reject(new Error('Image is still too large after compression. Try a smaller photo.'));
          return;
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
  const nextCount = badgeState.totalPostsCount + 1;
  const isThirdPost = nextCount === 3 && !badgeState.certifiedMinstagrammer;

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
      verified: Boolean(badgeState.mintVerified),
      likedBy: []
    });

    badgeState.totalPostsCount = nextCount;
    if (isThirdPost) badgeState.certifiedMinstagrammer = true;
    saveBadgeCache(currentUser.uid, badgeState);
    try { await syncUserProfileToFirestore(); } catch (err) {}

    postFileInput.value = '';
    selectedCompressedData = '';
    postCaptionInput.value = '';
    captionCharCount.textContent = '0/220';
    postPreviewImg.hidden = true;
    changePhotoBtn.hidden = true;
    uploadPlaceholder.hidden = false;
    closeDialog(createDialog);
    feedFilter = 'all';
    document.querySelectorAll('[data-feed-filter]').forEach((tab) => {
      tab.setAttribute('aria-selected', String(tab.dataset.feedFilter === 'all'));
    });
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
    createError.textContent = ruleErrorToast('photo uploads', err);
    createError.hidden = false;
    publishPostBtn.disabled = false;
  } finally {
    publishPostBtn.textContent = 'Share';
  }
});

document.getElementById('celebration-profile-btn').addEventListener('click', () => {
  closeDialog(celebrationDialog);
  viewedProfileUid = null;
  subscribeViewedProfileEdges('');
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
  const count = Math.min(badgeState.celebrityCount, 100);
  document.getElementById('verify-big-count').textContent = String(count);
  document.getElementById('verify-ring').style.strokeDashoffset = String(RING_CIRCUMFERENCE * (1 - count / 100));
  document.getElementById('verify-roast').textContent = getCelebrityRoast(count);
  updateHud();
}

function incrementCelebrity(amount) {
  if (!currentUser) {
    closeDialog(verifyDialog);
    openAuthPrompt('Sign in with Google to track your verification badge on your real account.');
    return;
  }
  if (badgeState.mintVerified) return;
  badgeState.celebrityCount = Math.min(100, badgeState.celebrityCount + amount);
  if (badgeState.celebrityCount >= 100) {
    badgeState.mintVerified = true;
    stopMic();
    saveBadgeCache(currentUser.uid, badgeState);
    syncUserProfileToFirestore().catch(() => {});
    updateVerifyUI();
    renderPosts();
    playFanfare();
    fireConfetti();
    showToast('Unlocked: Slightly crooked Verified Badge ✓', 4000);
    return;
  }
  saveBadgeCache(currentUser.uid, badgeState);
  updateVerifyUI();
  if (badgeState.celebrityCount % 10 === 0) syncUserProfileToFirestore().catch(() => {});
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
  if (lbl) lbl.textContent = badgeState.mintVerified ? 'Verified ✓' : 'Start Microphone';
  if (recognition) { try { recognition.stop(); } catch (err) {} }
}

function startMic() {
  if (!currentUser) {
    closeDialog(verifyDialog);
    openAuthPrompt('Sign in with Google to verify your real account.');
    return;
  }
  const browserNote = document.getElementById('verify-browser-note');
  const transcriptBox = document.getElementById('verify-transcript');
  if (badgeState.mintVerified) { showToast('Already Verified.'); return; }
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
    if (isListening && !badgeState.mintVerified) {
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
  viewedProfileUid = null;
  subscribeViewedProfileEdges('');
  clearUserSubscriptions();
  badgeState = emptyBadgeState();
  closeThread();
  renderStories();
  renderPosts();
  renderExplore();
  renderProfile();
  updateVerifyUI();
  updateNotificationIndicators();
  showToast('Signed out.');
}

function flushPendingAuthActions() {
  if (!currentUser) return;
  if (pendingOpenCreate) {
    pendingOpenCreate = false;
    requireSignInThenCreate();
  } else if (pendingMessagePeer) {
    const target = pendingMessagePeer;
    pendingMessagePeer = null;
    startDirectMessage(target);
  } else if (pendingFollowUid) {
    const target = pendingFollowUid;
    pendingFollowUid = null;
    toggleFollow(target);
  } else if (pendingSavePostId) {
    const target = pendingSavePostId;
    pendingSavePostId = null;
    togglePostSave(target);
  } else if (pendingCommentPost) {
    const target = pendingCommentPost;
    pendingCommentPost = null;
    openCommentsDialog(target);
  }
}

document.getElementById('google-signin-btn').addEventListener('click', handleGoogleSignIn);
document.getElementById('open-create-btn').addEventListener('click', requireSignInThenCreate);
document.getElementById('empty-upload-btn').addEventListener('click', requireSignInThenCreate);
document.getElementById('hud-posts').addEventListener('click', () => {
  viewedProfileUid = null;
  subscribeViewedProfileEdges('');
  activeProfileSubTab = 'badges';
  switchTab('profile', { keepViewedProfile: true });
  renderProfile();
});
document.getElementById('hud-verify').addEventListener('click', () => {
  updateVerifyUI();
  openDialog(verifyDialog);
});
document.getElementById('badge-verify-launch-btn').addEventListener('click', () => {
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

document.getElementById('reset-scroll-btn').addEventListener('click', () => {
  const pop = document.getElementById('brand-popover');
  if (pop && typeof pop.hidePopover === 'function') { try { pop.hidePopover(); } catch (err) {} }
  scrollLockDismissed = false;
  highestPostSeen = 0;
  feedBlurZone.classList.remove('is-locked');
  updateHud();
  showToast('Scroll check-in reset.');
});

const banner = document.getElementById('app-banner');
if (uiState.bannerDismissed && banner) banner.hidden = true;
document.getElementById('dismiss-banner-btn').addEventListener('click', () => {
  uiState.bannerDismissed = true;
  saveUiState();
  banner.hidden = true;
});

/* ---------- Boot ---------- */
renderStories();
renderPosts();
updateVerifyUI();
updateNotificationIndicators();
subscribePublicData();

if (auth) {
  onAuthStateChanged(auth, (user) => {
    currentUser = user || null;
    if (currentUser) {
      badgeState = loadBadgeCache(currentUser.uid);
      subscribeUserScopedData(currentUser.uid);
      flushPendingAuthActions();
    } else {
      clearUserSubscriptions();
      badgeState = emptyBadgeState();
      if (activePeer) closeThread();
    }
    renderStories();
    renderPosts();
    renderExplore();
    renderProfile();
    updateVerifyUI();
    updateNotificationIndicators();
    if (activeTab === 'messages' && !activePeer) renderMessagesInbox();
  });
}
