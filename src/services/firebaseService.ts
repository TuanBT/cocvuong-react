/**
 * Firebase Service Layer
 * Cung cấp các hàm tiện ích để tương tác với Firebase
 */

import { 
  ref, 
  set, 
  get, 
  update, 
  remove, 
  child, 
  onValue,
  off,
  Database,
  DatabaseReference,
  DataSnapshot,
  onDisconnect,
  push,
  serverTimestamp
} from "../firebaseDb";
import { database } from '../firebase';
import { Tournament, TournamentSetting, CombatMatch, CombatArena, RefereeScore, TournamentId } from '../types';

/**
 * DB duy nhất của app — lấy từ `src/firebase.ts`, KHÔNG tự `initializeApp` lại.
 *
 * Bản cũ khởi tạo lần hai với `authDomain` đọc thẳng từ .env. Mở app ở
 * `.web.app` / `.firebaseapp.com` thì hai cấu hình lệch nhau và SDK ném
 * `duplicate-app`: giám định vẫn chấm được mà đèn kết nối không bao giờ sáng.
 */
export const getFirebaseDb = (): Database => database;

/**
 * Đọc dữ liệu một lần từ Firebase
 */
export const getData = async <T = any>(path: string): Promise<T | null> => {
  const db = getFirebaseDb();
  const snapshot = await get(child(ref(db), path));
  return snapshot.val() as T | null;
};

/**
 * Ghi dữ liệu vào Firebase
 */
export const setData = async <T>(path: string, data: T): Promise<void> => {
  const db = getFirebaseDb();
  return set(ref(db, path), data);
};

/**
 * Cập nhật dữ liệu trong Firebase
 */
export const updateData = async (path: string, data: Record<string, any>): Promise<void> => {
  const db = getFirebaseDb();
  return update(ref(db, path), data);
};

/**
 * Xóa dữ liệu từ Firebase
 */
export const removeData = async (path: string): Promise<void> => {
  const db = getFirebaseDb();
  return remove(ref(db, path));
};

/**
 * Lắng nghe thay đổi dữ liệu realtime
 */
export const subscribeToData = <T = any>(
  path: string, 
  callback: (data: T | null, snapshot: DataSnapshot) => void
): () => void => {
  const db = getFirebaseDb();
  const dataRef = ref(db, path);
  
  onValue(dataRef, (snapshot) => {
    callback(snapshot.val() as T | null, snapshot);
  });

  // Trả về hàm unsubscribe
  return () => {
    off(dataRef);
  };
};

/**
 * Kiểm tra kết nối internet qua Firebase
 */
export const subscribeToConnectionStatus = (callback: (connected: boolean) => void): () => void => {
  const db = getFirebaseDb();
  const connectedRef = ref(db, '.info/connected');
  
  onValue(connectedRef, (snapshot) => {
    callback(snapshot.val() === true);
  });

  return () => {
    off(connectedRef);
  };
};

/**
 * Lấy cài đặt giải đấu
 */
export const getTournamentSetting = async (tournamentIndex: TournamentId = '0'): Promise<TournamentSetting | null> => {
  return getData<TournamentSetting>(`tournament/${tournamentIndex}/setting`);
};

/**
 * Lấy thông tin trận đấu đối kháng
 */
export const getCombatMatch = async (tournamentIndex: TournamentId, combatIndex: number): Promise<CombatMatch | null> => {
  return getData<CombatMatch>(`tournament/${tournamentIndex}/combat/${combatIndex}`);
};

/**
 * Cập nhật thông tin trận đấu
 */
export const updateCombatMatch = async (
  tournamentIndex: TournamentId, 
  combatIndex: number, 
  matchData: Partial<CombatMatch>
): Promise<void> => {
  return updateData(`tournament/${tournamentIndex}/combat/${combatIndex}`, matchData);
};

/**
 * Lấy thông tin sân thi đấu
 */
export const getCombatArena = async (tournamentIndex: TournamentId, arenaIndex: number): Promise<CombatArena | null> => {
  return getData<CombatArena>(`tournament/${tournamentIndex}/combatArena/${arenaIndex}`);
};

/**
 * Subscribe vào trận đấu hiện tại
 */
export const subscribeToLastMatch = (
  tournamentIndex: TournamentId, 
  arenaIndex: number, 
  callback: (data: { no: number } | null, snapshot: DataSnapshot) => void
): () => void => {
  return subscribeToData(
    `tournament/${tournamentIndex}/combatArena/${arenaIndex}/lastMatch`,
    callback
  );
};

/**
 * Subscribe vào điểm của giám định
 */
export const subscribeToRefereeScores = (
  tournamentIndex: TournamentId, 
  arenaIndex: number, 
  callback: (data: RefereeScore[] | null, snapshot: DataSnapshot) => void
): () => void => {
  return subscribeToData(
    `tournament/${tournamentIndex}/combatArena/${arenaIndex}/referee`,
    callback
  );
};

/**
 * Cập nhật điểm giám định
 */
export const updateRefereeScore = async (
  tournamentIndex: TournamentId, 
  arenaIndex: number, 
  refereeIndex: number, 
  scores: RefereeScore
): Promise<void> => {
  return updateData(
    `tournament/${tournamentIndex}/combatArena/${arenaIndex}/referee/${refereeIndex}`,
    scores
  );
};

// ==================== PRESENCE SYSTEM ====================

export interface PresenceData {
  online: boolean;
  name: string;
  arena: string;
  tournament: TournamentId;
  refereeIndex: number;
  lastSeen: number;
}

/**
 * Thiết lập presence cho Giám Định (online status)
 * Sử dụng onDisconnect để tự động xóa khi client disconnect
 */
export const setGiamDinhPresence = async (
  arena: string,
  tournament: TournamentId,
  refereeIndex: number,
  name: string
): Promise<() => void> => {
  const db = getFirebaseDb();
  const presencePath = `presence/giam_dinh/${arena}_${tournament}_${refereeIndex}`;
  const presenceRef = ref(db, presencePath);
  
  // Import onDisconnect từ firebase/database
  const { onDisconnect, serverTimestamp } = await import('firebase/database');
  
  // Ghi trạng thái online
  await set(presenceRef, {
    online: true,
    name: name,
    arena: arena,
    tournament: tournament,
    refereeIndex: refereeIndex,
    lastSeen: serverTimestamp()
  });
  
  // Đăng ký lệnh xóa khi disconnect (server sẽ thực hiện)
  await onDisconnect(presenceRef).remove();
  
  // Return cleanup function để gọi khi component unmount (nếu muốn xóa ngay)
  return async () => {
    await remove(presenceRef);
  };
};

/**
 * Xóa presence (khi logout hoặc rời trang)
 */
export const removeGiamDinhPresence = async (
  arena: string,
  tournament: TournamentId,
  refereeIndex: number
): Promise<void> => {
  const db = getFirebaseDb();
  const presencePath = `presence/giam_dinh/${arena}_${tournament}_${refereeIndex}`;
  await remove(ref(db, presencePath));
};

/**
 * Subscribe presence của các Giám Định (dùng cho Giám Sát)
 */
export const subscribeToGiamDinhPresence = (
  arena: string,
  tournament: TournamentId,
  callback: (presenceList: PresenceData[]) => void
): () => void => {
  const db = getFirebaseDb();
  const presenceRef = ref(db, 'presence/giam_dinh');
  
  const unsubscribe = onValue(presenceRef, (snapshot) => {
    const data = snapshot.val();
    if (!data) {
      callback([]);
      return;
    }
    
    // Lọc theo arena và tournament
    const presenceList: PresenceData[] = Object.values(data)
      .filter((p: any) => p.arena === arena && p.tournament === tournament && p.online)
      .map((p: any) => ({
        online: p.online,
        name: p.name,
        arena: p.arena,
        tournament: p.tournament,
        refereeIndex: p.refereeIndex,
        lastSeen: p.lastSeen
      }));
    
    callback(presenceList);
  });
  
  return () => {
    off(presenceRef);
  };
};

// Export các hàm Firebase gốc để sử dụng khi cần
export { ref, set, get, update, remove, child, onValue, off };

// Giữ backward compatibility với code cũ
export default getFirebaseDb;

// ==================== PRESENCE THEO SLOT (ma giam dinh) ====================

/**
 * Bao "may nay dang ngoi o `slot`" (`3:combat:gd:0:1`) cho den ben giam sat.
 * Tra ve ham tat den.
 *
 * MOI LAN NOI MANG mot ban ghi rieng, `slot` nam trong gia tri. Dung chung mot
 * ban ghi cho ca o thi tab cu, may cu, hay ket noi cu ma ca phut sau server moi
 * biet da chet — cai nao dong sau cung xoa luon den cua may dang cham that.
 */
export const setSlotPresence = (
  slot: string,
  label: string,
  db: Database = getFirebaseDb()
): (() => void) => {
  const board = ref(db, 'presence/giam_dinh');
  let turn = 0;
  let lit: string | null = null;

  const stop = onValue(ref(db, '.info/connected'), (snap) => {
    if (snap.val() !== true) return;
    const mine = ++turn;
    const key = `${slot}:${push(board).key}`;
    // Dat lenh xoa TRUOC roi moi bao online — rot dung giua hai lenh thi
    // khong de lai mot cai den xanh ma
    onDisconnect(child(board, key)).remove()
      .then(() => {
        if (mine !== turn) return undefined;
        const old = lit;
        lit = key;
        // Go luon ban ghi lan truoc: lenh ghi do dang duoc SDK gui lai tren ket
        // noi MOI, noi khong co lenh xoa nao cho no — sot lai la den xanh ma
        return update(board, {
          [key]: { online: true, slot, label, lastSeen: serverTimestamp() },
          ...(old ? { [old]: null } : {}),
        });
      })
      .catch(() => undefined);
  });

  return () => {
    stop();
    turn++;
    if (lit) remove(child(board, lit)).catch(() => undefined);
  };
};

/**
 * Mat ket noi lien tuc qua ngan nay moi bao len man hinh.
 *
 * Man giam sat chieu cho ca san xem: mang chap chon mot nhip hay giam dinh tai
 * lai trang ma den cu bat tat thi ai cung tuong he thong dang hong.
 */
export const PRESENCE_GRACE_MS = 10000;

/**
 * Tap hop cac `slot` dang online — dung ve den tren man giam sat va bang ma.
 * Co ket noi thi bao ngay, mat ket noi thi cho het `graceMs` moi bao.
 */
export const subscribeSlotPresence = (
  callback: (onlineSlots: Set<string>) => void,
  db: Database = getFirebaseDb(),
  graceMs: number = PRESENCE_GRACE_MS
): (() => void) => {
  const shown = new Set<string>();
  const leaving = new Map<string, ReturnType<typeof setTimeout>>();

  // Huy bang ham `onValue` tra ve, KHONG dung `off(presenceRef)`: cai do go het
  // moi nguoi nghe cua nhanh nay — dong bang ma la den tren man giam sat dung im
  const stop = onValue(ref(db, 'presence/giam_dinh'), (snapshot) => {
    const data = snapshot.val() || {};
    const online = new Set<string>();
    for (const key of Object.keys(data)) {
      if (data[key]?.online && data[key]?.slot) online.add(String(data[key].slot));
    }

    let joined = false;
    online.forEach((slot) => {
      clearTimeout(leaving.get(slot));
      leaving.delete(slot);
      if (!shown.has(slot)) {
        shown.add(slot);
        joined = true;
      }
    });
    shown.forEach((slot) => {
      if (online.has(slot) || leaving.has(slot)) return;
      leaving.set(slot, setTimeout(() => {
        leaving.delete(slot);
        shown.delete(slot);
        callback(new Set(shown));
      }, graceMs));
    });
    if (joined) callback(new Set(shown));
  });

  return () => {
    stop();
    leaving.forEach((timer) => clearTimeout(timer));
  };
};
