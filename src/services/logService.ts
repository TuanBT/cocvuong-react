/**
 * Nhật ký giải — để admin soi lại sau giải (đọc bằng `node read-log.mjs`).
 * Không màn hình nào hiện nó, nên nó KHÔNG BAO GIỜ được cản việc chấm:
 *
 *   · `logEvent` chỉ đẩy một dòng vào mảng trong bộ nhớ: không chờ mạng, không
 *     ném lỗi. Nơi gọi không cần `await` hay `catch`.
 *   · Khoảng 10 giây mới gửi MỘT lệnh ghi, vào nhánh riêng `tournamentLog` mà
 *     không màn nào nghe. Mất mạng thì giữ lại, có trần.
 *   · Ghi hỏng (kể cả bị rules từ chối) thì bỏ, và tắt nhật ký tới lần mở màn sau.
 *
 * Chưa gọi `startLog` thì mọi hàm ở đây không làm gì — bộ e2e chạy trên Node và
 * bản chấm nhanh nằm ở trường hợp này.
 *
 * Dữ liệu: `tournamentLog/{giải}/{lần mở màn}` = `may` (máy nào, vai gì) cộng
 * các mẻ `0000`, `0001`… Mỗi mẻ là một chuỗi JSON `[[mốc ms, loại, chi tiết]…]`,
 * mốc đã chỉnh theo giờ máy chủ để ghép được nhiều máy với nhau.
 */
import { Database, onValue, push, ref, update } from '../firebaseDb';
import type { TournamentId } from '../types';

const FLUSH_MS = 10000;
/** Mỗi lệnh ghi cỡ 10 KB là cùng, để không chen lâu trên đường truyền */
const MAX_ROWS_PER_WRITE = 150;
/** Mất mạng lâu thì bỏ dòng cũ nhất */
const MAX_WAITING_ROWS = 1000;
/** Trần cho một lần mở màn, phòng một lỗi lặp vô tận làm đầy kho */
const MAX_CHARS = 1000000;
const MAX_ERRORS = 20;
/** Dòng chưa gửi được lúc đóng trang — rớt mạng thì ai cũng tải lại trang */
const STASH_PREFIX = 'cocvuong_log_';

type LogData = Record<string, unknown>;
type LogRow = [number, string, LogData];

export interface LogWho {
  vai: string;
  /** 0 = Sân A, 1 = Sân B */
  san?: number;
  /** Số ghế giám định, đếm từ 1 */
  ghe?: number;
  uid?: string;
}

interface LogSession {
  db: Database;
  path: string;
  /** Gửi kèm mẻ đầu tiên */
  who: LogData | null;
  rows: LogRow[];
  /** Mẻ đã gửi mà máy chủ chưa báo nhận */
  unacked: LogData;
  seq: number;
  chars: number;
  dropped: number;
  errors: number;
  seats: string;
  connected: boolean;
  offset: number;
  timer?: ReturnType<typeof setTimeout>;
  cleanups: (() => void)[];
}

let current: LogSession | null = null;

/** Nhật ký hỏng kiểu gì cũng không được lan ra màn chấm */
function quietly<T>(fn: () => T): T | undefined {
  try {
    return fn();
  } catch {
    return undefined;
  }
}

/** Mở nhật ký cho màn đang chạy. Trả về hàm đóng, gọi lúc rời màn. */
export function startLog(db: Database, t: TournamentId, who: LogWho): () => void {
  if (typeof window === 'undefined') return () => undefined;
  if (current) stopLog(current);

  const s = quietly(() => openSession(db, t, who));
  if (!s) return () => undefined;
  current = s;
  logEvent('mo-man');
  return () => stopLog(s);
}

/** Ghi một việc vừa xảy ra. `data` phải là bản chụp, đừng đưa object còn bị sửa tiếp. */
export function logEvent(type: string, data: LogData = {}): void {
  addRow(type, data);
}

/**
 * Ghi một lệnh gửi lên máy chủ, kèm `ms` = bao lâu thì máy chủ nhận, hoặc `loi`.
 * Không có cả hai nghĩa là chưa bao giờ nhận được trả lời.
 */
export function logSend<T>(
  type: string,
  data: LogData,
  sent: Promise<T>,
  describe?: (result: T) => LogData
): void {
  const row = addRow(type, data);
  if (!row) return;

  const from = Date.now();
  const finish = (extra: LogData) => {
    // Trả lời về sau khi dòng đã gửi đi thì ghi thêm một dòng nối tiếp
    if (current?.rows.includes(row)) Object.assign(row[2], extra);
    else addRow(`${type}-xong`, { ...data, ...extra });
  };
  sent.then(
    (result) => finish({ ms: Date.now() - from, ...describe?.(result) }),
    (err) => finish({ ms: Date.now() - from, loi: errorText(err) })
  );
}

export function logError(err: unknown): void {
  if (!current || current.errors >= MAX_ERRORS) return;
  current.errors++;
  addRow('loi', { loi: errorText(err) });
}

/** Ghế nào của sân đang sáng đèn; chỉ ghi khi có thay đổi */
export function logSeats(onlineSlots: Set<string>, seatPrefix: string): void {
  if (!current) return;
  const seats = Array.from(onlineSlots)
    .filter((slot) => slot.startsWith(seatPrefix))
    .map((slot) => Number(slot.slice(seatPrefix.length)) + 1)
    .sort();
  if (seats.join() === current.seats) return;
  current.seats = seats.join();
  addRow('ghe-sang', { ghe: seats });
}

/** Ghi một việc làm ngoài màn chấm (đóng giải, nạp Excel…): mở, ghi một dòng, đóng */
export function logOnce(
  db: Database, t: TournamentId, who: LogWho, type: string, data?: LogData
): void {
  const stop = startLog(db, t, who);
  logEvent(type, data);
  stop();
}

// ==================== Bên trong ====================

function errorText(err: any): string {
  return String(err?.code || err?.stack || err?.message || err).slice(0, 400);
}

function addRow(type: string, data: LogData): LogRow | undefined {
  const s = current;
  if (!s) return undefined;

  const row: LogRow = [Date.now(), type, data];
  s.rows.push(row);
  if (s.rows.length > MAX_WAITING_ROWS) {
    s.rows.shift();
    s.dropped++;
  }
  schedule(s);
  return row;
}

function schedule(s: LogSession): void {
  if (s.timer === undefined && s.connected) s.timer = setTimeout(() => flush(s), FLUSH_MS);
}

function openSession(db: Database, t: TournamentId, who: LogWho): LogSession {
  const root = `tournamentLog/${t}`;
  const s: LogSession = {
    db,
    path: `${root}/${push(ref(db, root)).key}`,
    who: {
      ...JSON.parse(JSON.stringify(who)),
      may: navigator.userAgent.slice(0, 200),
      ban: buildId(),
    },
    rows: [],
    unacked: {},
    seq: 0,
    chars: 0,
    dropped: 0,
    errors: 0,
    seats: '',
    connected: false,
    offset: 0,
    cleanups: [],
  };

  let everConnected = false;
  const onHide = () => {
    logEvent(document.visibilityState === 'hidden' ? 'an-man' : 'hien-man');
    // Điện thoại tắt màn thì trình duyệt có thể giết trang mà không báo thêm
    if (document.visibilityState === 'hidden') flush(s);
  };
  const onLeave = () => {
    flush(s);
    stash(s);
  };
  const onError = (e: ErrorEvent) => logError(e.error || e.message);
  const onRejection = (e: PromiseRejectionEvent) => logError(e.reason);

  document.addEventListener('visibilitychange', onHide);
  window.addEventListener('pagehide', onLeave);
  window.addEventListener('error', onError);
  window.addEventListener('unhandledrejection', onRejection);

  s.cleanups.push(
    onValue(ref(db, '.info/serverTimeOffset'), (snap) => { s.offset = Number(snap.val()) || 0; }),
    onValue(ref(db, '.info/connected'), (snap) => {
      const connected = snap.val() === true;
      if (connected === s.connected) return;
      s.connected = connected;
      if (everConnected) logEvent(connected ? 'co-mang' : 'mat-mang');
      else resendStashed(db);
      everConnected = true;
      schedule(s);
    }),
    () => document.removeEventListener('visibilitychange', onHide),
    () => window.removeEventListener('pagehide', onLeave),
    () => window.removeEventListener('error', onError),
    () => window.removeEventListener('unhandledrejection', onRejection)
  );
  return s;
}

function stopLog(s: LogSession): void {
  if (current === s) current = null;
  quietly(() => {
    s.cleanups.forEach((fn) => fn());
    s.cleanups = [];
    while (s.connected && s.rows.length) flush(s);
    if (s.rows.length) stash(s);
    clearTimeout(s.timer);
  });
}

/** Tên file bản web đang chạy — tab mở từ trước lần deploy vẫn chạy code cũ */
function buildId(): string {
  const script = document.querySelector<HTMLScriptElement>('script[src*="/static/js/main"]');
  return script ? script.src.split('/').pop() || '' : '';
}

/** Rút các dòng đang chờ thành một mẻ để ghi */
function pack(s: LogSession): LogData {
  const rows = s.rows.splice(0, MAX_ROWS_PER_WRITE);
  if (s.dropped) {
    rows.unshift([rows[0][0], 'mat-dong', { so: s.dropped }]);
    s.dropped = 0;
  }
  const text = JSON.stringify(rows.map(([at, type, data]) =>
    Object.keys(data).length ? [at + s.offset, type, data] : [at + s.offset, type]
  ));
  s.chars += text.length;

  const batch: LogData = { [String(s.seq++).padStart(4, '0')]: text };
  if (s.who) batch.may = s.who;
  s.who = null;
  return batch;
}

function flush(s: LogSession): void {
  clearTimeout(s.timer);
  s.timer = undefined;
  if (!s.connected || !s.rows.length) return;

  quietly(() => {
    const batch = pack(s);
    Object.assign(s.unacked, batch);
    update(ref(s.db, s.path), batch).then(
      () => { for (const key of Object.keys(batch)) delete s.unacked[key]; },
      () => {
        // Mẻ sau rồi cũng hỏng y vậy: thôi hẳn, đừng gửi thêm gì nữa
        s.unacked = {};
        s.rows = [];
        stopLog(s);
      }
    );
  });
  if (s.chars > MAX_CHARS) stopLog(s);
  else if (s.rows.length) schedule(s);
}

function stash(s: LogSession): void {
  quietly(() => {
    while (s.rows.length) Object.assign(s.unacked, pack(s));
    if (!Object.keys(s.unacked).length) return;
    localStorage.setItem(
      STASH_PREFIX + s.path.split('/').pop(),
      JSON.stringify({ path: s.path, batch: s.unacked })
    );
  });
}

/** Gửi nốt phần lần mở trước để lại. Trùng mẻ đã tới nơi thì chỉ là ghi đè y hệt. */
function resendStashed(db: Database): void {
  quietly(() => {
    const keys = Object.keys(localStorage).filter((key) => key.startsWith(STASH_PREFIX));
    for (const key of keys) {
      const { path, batch } = JSON.parse(localStorage.getItem(key) || '{}');
      localStorage.removeItem(key);
      if (path && batch) update(ref(db, path), batch).catch(() => undefined);
    }
  });
}
