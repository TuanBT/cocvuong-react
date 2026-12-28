/**
 * Combat Score Session — luật tính MỘT CHUỖI ĐÒN từ các cú bấm của giám định
 *
 * Màn Giám Sát và bộ test e2e gọi CHUNG lớp này; đừng dựng bản chép tay thứ hai.
 *
 * Luật thi cho điểm theo CHUỖI động tác: đấm liền 4–5 cái cũng chỉ một lần điểm.
 * Đỏ và xanh tính RIÊNG, mỗi màu một đồng hồ:
 *   · Cú bấm ĐẦU TIÊN mở một chuỗi dài `windowSec` giây, hết chuỗi thì đèn tắt.
 *   · Đủ quá bán là lên điểm ngay, không chờ hết giờ. Mỗi chuỗi lên điểm MỘT lần.
 *   · Lên điểm rồi mà còn trong chuỗi: ai bấm nữa cũng thuộc chuỗi này — sáng
 *     đèn, không cộng thêm. Người bấm trễ nhờ vậy không rơi sang chuỗi sau.
 *   · Hết giờ mà chưa đủ quá bán thì bỏ.
 *
 * ⚠️ Đừng nhận chuỗi mới sớm khi mọi giám định đã bấm. Đã thử: cả ba bấm theo
 * từng cú đấm thì một chuỗi 5 cú lên 5 điểm.
 *
 * Lớp này chỉ tính, không đụng Firebase: `receive`/`tick` trả về việc phải ghi,
 * và trạng thái đã đổi xong TRƯỚC khi nơi gọi ghi. Thứ tự đó quan trọng — lệnh
 * ghi bắn `onValue` lồng ngay trong nhịp đang chạy, còn trạng thái cũ là cộng
 * điểm hai lần.
 */
import { getModes } from '../utils/helpers';
import type { RefereeScore } from '../types';

/** Nhịp kiểm tra đồng hồ — mịn hơn 1 giây để đèn tắt sát mốc hết chuỗi */
export const SCORE_TICK_MS = 200;

/**
 * Đủ quá bán sát lúc hết chuỗi thì đèn vẫn sáng ít nhất ngần này, kẻo người bấm
 * sau cùng chỉ nháy một cái. Chỉ là hiển thị: hết giờ là đã nhận chuỗi mới.
 */
const LAMP_MIN_MS = 500;

type ScoreKey = 'redScore' | 'blueScore';
const SCORE_KEYS: ScoreKey[] = ['redScore', 'blueScore'];

interface Hit {
  /** Mức điểm từng giám định đã bấm, 0 = chưa bấm */
  votes: number[];
  /** Lúc giám định đầu tiên bấm */
  openedAt: number;
  deadline: number;
  scored: boolean;
  lampUntil: number;
}

/** Việc nơi gọi phải làm sau một nhịp */
export interface ScoreStep {
  /** Điểm cộng vào trận */
  tally: { red: number; blue: number };
  /** Lúc mở chuỗi vừa lên điểm, 0 = màu đó không lên điểm. Nhiều màn dựa vào đây để nhận ra cùng một chuỗi */
  openedAt: { red: number; blue: number };
  /** Phiếu đã xử lý xong — PHẢI xoá trên Firebase, kẻo bị đếm lại ở chuỗi sau */
  done: RefereeScore[];
  /** Đèn có đổi không */
  changed: boolean;
}

export class CombatScoreSession {
  private hits: Record<ScoreKey, Hit | null> = { redScore: null, blueScore: null };

  constructor(private readonly windowSec: number) {}

  /** Còn chuỗi nào đang chờ đủ quá bán không */
  get isOpen(): boolean {
    return SCORE_KEYS.some((key) => this.hits[key] && !this.hits[key]!.scored);
  }

  /** Bỏ hết chuỗi đang dở, tắt đèn (chuyển trận) */
  reset(): void {
    this.hits = { redScore: null, blueScore: null };
  }

  /** Nhận NGUYÊN bảng giám định — xem subscribeScoreForGiamSat */
  receive(table: RefereeScore[], now: number = Date.now()): ScoreStep {
    const step = emptyStep(table.length);
    for (const key of SCORE_KEYS) this.receiveColor(key, table.map((r) => r[key]), step, now);
    return step;
  }

  private receiveColor(key: ScoreKey, incoming: number[], step: ScoreStep, now: number): void {
    const pressed = incoming.some(Boolean);
    let hit = this.hits[key];

    if (hit?.scored) {
      if (!pressed) return;
      if (now < hit.deadline) {
        // Vẫn là chuỗi vừa lên điểm: chỉ sáng thêm đèn
        hit.votes = hit.votes.map((v, i) => v || incoming[i]);
        markDone(step, key, incoming);
        return;
      }
      hit = null; // chuỗi mới, bỏ đèn của chuỗi cũ
    }

    if (!pressed) {
      // Bảng bị xoá bởi đường khác (chuyển trận) — đừng để đồng hồ cũ treo lại
      if (this.hits[key]) step.changed = true;
      this.hits[key] = null;
      return;
    }

    // Đồng hồ đếm từ cú bấm ĐẦU TIÊN, không phải từ số lần callback chạy
    if (!hit) hit = { votes: incoming, openedAt: now, deadline: now + this.windowSec * 1000, scored: false, lampUntil: 0 };
    hit.votes = incoming;
    this.hits[key] = hit;
    step.changed = true;

    // Quá bán đã bấm nhưng lệch mức (+1/+2) thì mode = 0: chờ tiếp người phân định
    const count = incoming.filter(Boolean).length;
    const score = count > incoming.length / 2 ? getModes(incoming) : 0;
    if (!score) return;

    hit.scored = true;
    hit.lampUntil = Math.max(hit.deadline, now + LAMP_MIN_MS);
    const color = key === 'redScore' ? 'red' : 'blue';
    step.tally[color] = score;
    step.openedAt[color] = hit.openedAt;
    markDone(step, key, incoming);
  }

  /** Nhịp đồng hồ: tắt đèn chuỗi đã xong, bỏ chuỗi hết giờ mà chưa đủ quá bán */
  tick(now: number = Date.now()): ScoreStep {
    const step = emptyStep(Math.max(0, ...SCORE_KEYS.map((key) => this.hits[key]?.votes.length ?? 0)));
    for (const key of SCORE_KEYS) {
      const hit = this.hits[key];
      if (!hit || now < (hit.scored ? hit.lampUntil : hit.deadline)) continue;
      if (!hit.scored) markDone(step, key, hit.votes);
      this.hits[key] = null;
      step.changed = true;
    }
    return step;
  }

  /** Bảng để vẽ đèn, đúng `numReferee` ô */
  lamps(numReferee: number): RefereeScore[] {
    return Array.from({ length: numReferee }, (_, i) => ({
      redScore: this.hits.redScore?.votes[i] || 0,
      blueScore: this.hits.blueScore?.votes[i] || 0,
    }));
  }
}

function emptyStep(numReferee: number): ScoreStep {
  return {
    tally: { red: 0, blue: 0 },
    openedAt: { red: 0, blue: 0 },
    done: Array.from({ length: numReferee }, () => ({ redScore: 0, blueScore: 0 })),
    changed: false,
  };
}

function markDone(step: ScoreStep, key: ScoreKey, votes: number[]): void {
  votes.forEach((v, i) => { if (v) step.done[i][key] = v; });
  step.changed = true;
}
