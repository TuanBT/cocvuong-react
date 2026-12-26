/**
 * Score Sync Utility
 * 
 * Utility để đồng bộ điểm giữa Giám Định và Giám Sát qua Firebase
 */

import { ref, update, onValue, off } from '../firebaseDb';
import type { RefereeScore, TournamentId } from '../types';

export interface ScoreSyncConfig {
  db: any; // Firebase Database
  tournamentNoIndex: TournamentId;
  combatArenaNoIndex: number;
  refereeIndex: number;
  arena: string;
}

export interface ScoreSubscribeConfig {
  db: any; // Firebase Database
  tournamentNoIndex: TournamentId;
  combatArenaNoIndex: number;
  arena?: string;
}

/**
 * Gửi điểm từ Giám Định lên Firebase.
 *
 * Trả về promise để màn giám định BIẾT khi ghi hỏng. Trước đây lỗi bị nuốt
 * hoàn toàn: rules từ chối (mã bị mở khoá, giải đã đóng) thì giám định vẫn
 * thấy toast "+1 điểm" và máy vẫn rung, còn giám sát thì không nhận gì —
 * giữa trận không có cách nào biết mình đang bấm vào hư không.
 */
export function sendScoreFromGiamDinh(
  config: ScoreSyncConfig,
  color: 'red' | 'blue',
  score: number
): Promise<void> {
  const { db, tournamentNoIndex, combatArenaNoIndex, refereeIndex } = config;
  const path = `tournament/${tournamentNoIndex}/combatArena/${combatArenaNoIndex}/referee/${refereeIndex}`;

  const updateData = color === 'red' ? { redScore: score } : { blueScore: score };
  return update(ref(db, path), updateData);
}

/**
 * Đăng ký nhận điểm cho Giám Sát từ Firebase
 *
 * @param onTableUpdate callback nhận NGUYÊN bảng giám định, đúng `numReferee` ô,
 *   mỗi snapshot một lần (bao gồm cả lúc bảng reset về 0)
 *
 * ⚠️ Đừng tách lại thành callback cho từng ô. Phiên chấm có thể chốt ngay trong
 * callback, và lệnh xoá bảng bắn `onValue` LỒNG vào giữa vòng lặp đang chạy:
 *   · ô đầu vừa về 0 mà ô 2, 3 còn điểm cũ → tưởng đủ quá bán, cộng điểm lần nữa
 *   · vòng lặp ngoài chạy tiếp bằng snapshot cũ → dựng lại phiếu đã chốt, đèn
 *     chỉ còn sáng một giám định và phiếu ma đó cộng dồn vào phiên sau
 */
export function subscribeScoreForGiamSat(
  config: ScoreSubscribeConfig,
  numReferee: number,
  onTableUpdate: (referees: RefereeScore[]) => void
): () => void {
  const { db, tournamentNoIndex, combatArenaNoIndex } = config;

  const refereePath = `tournament/${tournamentNoIndex}/combatArena/${combatArenaNoIndex}/referee`;
  const refereeRef = ref(db, refereePath);

  onValue(refereeRef, (snapshot) => {
    const refereeData = snapshot.val();
    if (!refereeData) return;

    onTableUpdate(
      Array.from({ length: numReferee }, (_, i) => ({
        redScore: refereeData[i]?.redScore || 0,
        blueScore: refereeData[i]?.blueScore || 0,
      }))
    );
  });

  // Return cleanup function
  return () => off(refereeRef);
}
