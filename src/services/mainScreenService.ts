/**
 * Màn chính — mỗi sân chỉ MỘT màn giám sát được chấm.
 *
 * Hai màn cùng sân đọc chung một bảng phiếu và xoá phiếu đã xử lý, nên một màn
 * nghẽn mạng có thể xoá phiếu của chuỗi mới trước khi màn kia kịp đếm.
 *
 *   · Sân chưa có màn nào đang mở: màn vừa mở là màn chính, không hỏi gì.
 *   · Đang có màn chính: màn mở sau bị chặn. Chỉ chủ giải (hoặc admin) đổi được.
 *   · Màn chính đóng hay mất mạng: nó VẪN là màn chính, quay lại là chấm tiếp.
 *     Màn đang bị chặn được mời bấm nhận sân, không tự nhận: một tab bỏ quên
 *     mà tự nhận thì màn chính rớt mạng một lúc là bị khoá ngay giữa trận.
 *
 * ⚠️ Chỉ chặn khi máy chủ nói RÕ có màn khác đang giữ sân. Chưa biết, mất mạng,
 * rules từ chối: cho chấm. Hỏng ở đây không được làm sân đứng hình.
 *
 * Dữ liệu: `presence/giam_sat/{giải}/{sân}/{màn}/{lần nối mạng}` = màn nào đang mở;
 * `mainScreen/{giải}/{sân}` = màn nào là chính. Rules canh nhánh sau.
 */
import {
  Database, child, onDisconnect, onValue, push, ref, remove, serverTimestamp, set,
} from '../firebaseDb';
import { database } from '../firebase';
import { shortId } from '../utils/helpers';
import { PRESENCE_GRACE_MS } from './firebaseService';
import type { ArenaAssignmentKey } from './staffService';
import type { TournamentId } from '../types';

export interface ArenaScreen {
  id: string;
  uid: string;
  /** "Chrome · Mac" — nhánh presence ai cũng đọc được nên không ghi tên người */
  device: string;
  openedAt: number;
}

export interface MainScreen {
  screen: string;
  uid: string;
  /** Ai quyết định: chính người mở màn, hoặc chủ giải */
  by: string;
  at: number;
}

/** `free` = từng bị chặn, giờ màn chính không còn mở: bấm là nhận sân */
export type ScreenRole = 'checking' | 'main' | 'blocked' | 'free';

export interface ArenaStatus {
  role: ScreenRole;
  main: MainScreen | null;
  /** Màn chính, nếu đang mở */
  holder: ArenaScreen | null;
}

/** Hỏi máy chủ quá ngần này chưa xong thì cứ cho chấm */
const ASK_MS = 4000;

const mainPath = (t: TournamentId, arena: string) => `mainScreen/${t}/${arena}`;
const screensPath = (t: TournamentId, arena = '') => `presence/giam_sat/${t}${arena && `/${arena}`}`;

// ==================== Tên của màn này ====================

const TAB_KEY = 'cocvuong_man';
let pageScreen = '';

/**
 * Tải lại trang thì vẫn là màn cũ. Tên chỉ nằm trong sessionStorage lúc trang
 * đang đóng: để đó suốt thì "nhân đôi tab" chép theo, thành hai màn cùng tên.
 */
export function thisScreen(): string {
  if (pageScreen) return pageScreen;
  try {
    pageScreen = sessionStorage.getItem(TAB_KEY) || '';
    sessionStorage.removeItem(TAB_KEY);
    window.addEventListener('pagehide', () => {
      try { sessionStorage.setItem(TAB_KEY, pageScreen); } catch { /* bị chặn cookie: tải lại là màn mới */ }
    });
    window.addEventListener('pageshow', (e) => { if (e.persisted) sessionStorage.removeItem(TAB_KEY); });
  } catch { /* như trên */ }
  pageScreen = pageScreen || shortId() + shortId();
  return pageScreen;
}

function thisDevice(): string {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome|CriOS/.test(ua) ? 'Chrome' : /Safari/.test(ua) ? 'Safari' : 'Trình duyệt';
  const os = /iPhone/.test(ua) ? 'iPhone' : /iPad/.test(ua) ? 'iPad' : /Android/.test(ua) ? 'Android'
    : /Mac/.test(ua) ? 'Mac' : /Windows/.test(ua) ? 'Windows' : /CrOS/.test(ua) ? 'Chromebook' : 'máy khác';
  return `${browser} · ${os}`;
}

// ==================== Đọc / ghi ====================

/** Một màn có thể có vài bản ghi (kết nối cũ máy chủ chưa kịp dọn) — gộp làm một */
function toScreens(raw: Record<string, Record<string, any>> | null): ArenaScreen[] {
  return Object.entries(raw || {}).map(([id, links]) => {
    const all = Object.values(links || {});
    const last = all[all.length - 1] || {};
    return {
      id,
      uid: String(last.uid || ''),
      device: String(last.device || ''),
      openedAt: Math.min(...all.map((x) => Number(x?.openedAt) || Infinity)),
    };
  }).sort((a, b) => a.openedAt - b.openedAt);
}

/** Chọn màn chính của một sân. Rules chỉ nhận từ chủ giải / admin, hoặc khi màn chính cũ không còn mở. */
export function setMainScreen(
  t: TournamentId, arena: ArenaAssignmentKey, screen: Pick<ArenaScreen, 'id' | 'uid'>, by: string,
  db: Database = database
): Promise<void> {
  return set(ref(db, mainPath(t, arena)), { screen: screen.id, uid: screen.uid, by, at: serverTimestamp() });
}

/** Mọi màn đang mở của một giải và màn chính từng sân — cho chuông của chủ giải */
export function subscribeArenaScreens(
  t: TournamentId,
  cb: (arenas: { arena: ArenaAssignmentKey; screens: ArenaScreen[]; main: MainScreen | null }[]) => void,
  db: Database = database
): () => void {
  let screens: Record<string, any> = {};
  let mains: Record<string, any> = {};
  const emit = () => cb(Object.keys(screens).map((arena) => ({
    arena: arena as ArenaAssignmentKey, screens: toScreens(screens[arena]), main: mains[arena] || null,
  })));
  const stops = [
    onValue(ref(db, screensPath(t)), (s) => { screens = s.val() || {}; emit(); }, () => undefined),
    onValue(ref(db, `mainScreen/${t}`), (s) => { mains = s.val() || {}; emit(); }, () => undefined),
  ];
  return () => stops.forEach((stop) => stop());
}

export interface JoinOptions {
  db?: Database;
  screen?: string;
  graceMs?: number;
  askMs?: number;
}

/** Mở màn giám sát ở một sân. `cb` chỉ chạy khi có gì đổi. */
export function joinArena(
  t: TournamentId,
  arena: ArenaAssignmentKey,
  uid: string,
  cb: (status: ArenaStatus) => void,
  o: JoinOptions = {}
): { takeOver: () => Promise<void>; leave: () => void } {
  const { db = database, screen = thisScreen(), graceMs = PRESENCE_GRACE_MS, askMs = ASK_MS } = o;
  const me = { id: screen, uid };
  const mine = ref(db, `${screensPath(t, arena)}/${screen}`);

  let role: ScreenRole = 'checking';
  /** undefined = máy chủ chưa trả lời */
  let main: MainScreen | null | undefined;
  let screens: ArenaScreen[] | undefined;
  let announced = false;
  let claiming = false;
  let left = false;
  let link: string | null = null;
  let turn = 0;
  let sent = '';
  let freeTimer: ReturnType<typeof setTimeout> | undefined;

  const emit = (next: ScreenRole) => {
    role = next;
    if (next !== 'blocked') { clearTimeout(freeTimer); freeTimer = undefined; }
    const status: ArenaStatus = {
      role, main: main || null, holder: screens?.find((s) => s.id === main?.screen) || null,
    };
    // Đang chấm thì ai mở, ai đóng màn khác cũng không được làm màn này vẽ lại
    const key = role === 'main' ? 'main' : JSON.stringify(status);
    if (left || key === sent) return;
    sent = key;
    cb(status);
  };

  const claim = async (): Promise<void> => {
    if (claiming || left) return;
    claiming = true;
    try {
      await setMainScreen(t, arena, me, uid, db);
    } finally {
      // Có người nhanh tay hơn thì rules từ chối, và bản mới nhất nói ai giữ sân
      claiming = false;
    }
  };

  /** Màn khác là màn chính và đang mở */
  const heldByOther = () =>
    !!main && main.screen !== screen && !!screens?.some((s) => s.id === main!.screen);

  const decide = () => {
    if (left || claiming || main === undefined) return;
    if (main?.screen === screen) { emit('main'); return; }
    if (screens === undefined) return;

    if (heldByOther()) {
      clearTimeout(freeTimer);
      freeTimer = undefined;
      emit('blocked');
      return;
    }

    // Không màn nào giữ sân. Phải báo có mặt xong mới nhận, để màn mở cùng lúc thấy mình
    if (role === 'checking' || role === 'main') {
      if (announced) {
        claim().then(decide, () => { if (role === 'checking' || heldByOther()) setTimeout(decide, 500); });
      }
      return;
    }
    if (role === 'blocked' && !freeTimer) {
      // Màn chính tải lại trang cũng tắt một nhịp, đừng mời nhận sân ngay
      freeTimer = setTimeout(() => emit('free'), graceMs);
    }
  };

  const giveUp = setTimeout(() => { if (role === 'checking') emit('main'); }, askMs);

  const stops = [
    onValue(ref(db, mainPath(t, arena)), (s) => { main = s.val(); decide(); }, () => undefined),
    onValue(ref(db, screensPath(t, arena)), (s) => { screens = toScreens(s.val()); decide(); }, () => undefined),
    onValue(ref(db, '.info/connected'), (s) => {
      if (s.val() !== true) return;
      const now = ++turn;
      const fresh = push(mine).key!;
      const old = link;
      link = fresh;
      // Lệnh xoá đi trước lệnh báo trên cùng một kết nối: rớt mạng ở giữa cũng không sót màn ma
      onDisconnect(child(mine, fresh)).remove().catch(() => undefined);
      set(child(mine, fresh), { uid, device: thisDevice(), openedAt: serverTimestamp() }).then(() => {
        if (now === turn) { announced = true; decide(); }
      }, () => undefined);
      if (old) remove(child(mine, old)).catch(() => undefined);
    }),
  ];

  return {
    takeOver: () => claim().then(decide),
    leave: () => {
      left = true;
      turn++;
      clearTimeout(giveUp);
      clearTimeout(freeTimer);
      stops.forEach((stop) => stop());
      if (link) remove(child(mine, link)).catch(() => undefined);
    },
  };
}
