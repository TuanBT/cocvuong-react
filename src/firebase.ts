import { initializeApp, FirebaseApp } from 'firebase/app';
import { getDatabase, Database } from 'firebase/database';
import { getAuth, Auth, setPersistence, browserLocalPersistence } from 'firebase/auth';
import { assertDbPrefix } from './firebaseDb';

// Dev và prod dùng chung một DB, tách bằng tiền tố đường dẫn (src/firebaseDb.ts).
// Cấu hình sai (dev thiếu tiền tố / prod có tiền tố) thì dừng ngay tại đây,
// trước khi có bất kỳ lần đọc/ghi nào.
assertDbPrefix();

/**
 * authDomain phai la CHINH ten mien dang mo.
 *
 * Site chay tren nhieu dia chi (ten mien rieng, `.web.app`, `.firebaseapp.com`).
 * Dien thoai dang nhap bang redirect; authDomain khac ten mien dang mo thi trinh
 * duyet phan vung storage, ket qua mat tren duong ve va nguoi dung bi nem lai
 * man dang nhap mai. Firebase Hosting phuc vu `/__/auth/**` o ca ba dia chi, va
 * ca ba da co trong redirect URI cua OAuth client.
 *
 * Chi nhan dung hai dia chi mac dinh cua project: preview channel
 * (`…--dev-xxxx.web.app`) chua khai voi Google nen van dung gia tri trong .env.
 */
function resolveAuthDomain(): string | undefined {
  const fallback = process.env.REACT_APP_FIREBASE_AUTH_DOMAIN;
  if (typeof window === 'undefined' || !window.location) return fallback;
  const project = process.env.REACT_APP_FIREBASE_PROJECT_ID;
  const host = window.location.hostname;
  return host === `${project}.web.app` || host === `${project}.firebaseapp.com` ? host : fallback;
}

// Firebase configuration
const firebaseConfig = {
  apiKey: process.env.REACT_APP_FIREBASE_API_KEY,
  authDomain: resolveAuthDomain(),
  databaseURL: process.env.REACT_APP_FIREBASE_DATABASE_URL,
  projectId: process.env.REACT_APP_FIREBASE_PROJECT_ID,
  storageBucket: process.env.REACT_APP_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: process.env.REACT_APP_FIREBASE_MESSAGING_SENDER_ID,
  appId: process.env.REACT_APP_FIREBASE_APP_ID
};

// Initialize Firebase
const app: FirebaseApp = initializeApp(firebaseConfig);
const database: Database = getDatabase(app);
const auth: Auth = getAuth(app);

/**
 * Phien dang nhap phai song qua reload VA qua lan mo app sau.
 *
 * Quan trong voi hai nhom: giam sat dung laptop dung chung (mo lai la vao
 * thang dung san), va giam dinh ky an danh ngam - mat phien la uid doi, ma
 * da claim se bao "da co nguoi dung".
 *
 * Trinh duyet chan storage (che do rieng tu, cookie bi khoa) thi lenh nay
 * that bai; khong chan duong chay tiep - app van dung duoc trong mot phien.
 */
setPersistence(auth, browserLocalPersistence).catch(() => {
  /* trinh duyet khong cho luu - chap nhan phien tam thoi */
});

export { database, auth };
export default app;
