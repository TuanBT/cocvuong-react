/**
 * Lớp bọc quanh `firebase/database` — tách "luồng dev" khỏi "luồng prod" trên
 * CÙNG MỘT Realtime Database.
 *
 *   · Prod (REACT_APP_DB_PREFIX rỗng): mọi đường dẫn giữ nguyên như cũ, dữ liệu
 *     thật nằm ở gốc DB (`tournament/…`, `users/…`).
 *   · Dev  (REACT_APP_DB_PREFIX=dev): mọi đường dẫn tự thêm tiền tố `dev/`, nên
 *     dữ liệu dev nằm ở `dev/tournament/…`, hoàn toàn tách khỏi prod.
 *
 * QUY TẮC: không import `ref` thẳng từ 'firebase/database' — import từ file này.
 * Import thẳng thì ghi lên GỐC DB, tức là đè lên dữ liệu thật. Mọi thứ khác của
 * SDK (get, set, update, onValue, child, push, runTransaction, kiểu…) được
 * re-export nguyên vẹn, nên chỉ cần đổi dòng import.
 *
 * Rules của nhánh `dev` được sinh từ `database.rules.base.json` bằng
 * `npm run rules:build` (xem build-rules.mjs).
 */
import { ref as sdkRef, Database, DatabaseReference } from 'firebase/database';

export * from 'firebase/database';

/** Tiền tố đang dùng ('' = prod, 'dev' = dev). Đọc lúc gọi để test đổi được. */
export function dbPrefix(): string {
  return (process.env.REACT_APP_DB_PREFIX || '').replace(/^\/+|\/+$/g, '');
}

/**
 * Chặn cấu hình sai TRƯỚC khi chạm vào dữ liệu:
 *   · build Development mà thiếu tiền tố  -> sẽ ghi đè dữ liệu thật
 *   · build Production mà có tiền tố      -> app thật đọc nhầm nhánh dev
 */
export function assertDbPrefix(): void {
  const env = process.env.REACT_APP_FIREBASE_ENV;
  const prefix = dbPrefix();
  if (env === 'Development' && !prefix) {
    throw new Error(
      'REACT_APP_DB_PREFIX trống trong build Development — sẽ ghi lên dữ liệu THẬT. ' +
        'Đặt REACT_APP_DB_PREFIX=dev trong .env.development.'
    );
  }
  if (env === 'Production' && prefix) {
    throw new Error(
      `REACT_APP_DB_PREFIX="${prefix}" không được đặt trong build Production.`
    );
  }
}

/** Giống `ref` của SDK nhưng thêm tiền tố môi trường vào đường dẫn. */
export function ref(db: Database, path?: string): DatabaseReference {
  // `.info/*` là node ảo của SDK (vd .info/connected) — không nằm trong dữ liệu.
  if (path && path.startsWith('.info/')) return sdkRef(db, path);

  const prefix = dbPrefix();
  if (!prefix) return sdkRef(db, path);

  const rest = (path || '').replace(/^\/+/, '');
  return sdkRef(db, rest ? `${prefix}/${rest}` : prefix);
}
