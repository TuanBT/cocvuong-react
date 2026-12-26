import { initializeApp, FirebaseApp } from 'firebase/app';
import { getDatabase, Database } from 'firebase/database';
import {
  getAuth, initializeAuth, Auth, browserLocalPersistence, browserPopupRedirectResolver,
  browserSessionPersistence, indexedDBLocalPersistence,
} from 'firebase/auth';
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

/**
 * Phien dang nhap phai song qua reload VA qua lan mo app sau.
 *
 * Quan trong voi hai nhom: giam sat dung laptop dung chung (mo lai la vao
 * thang dung san), va giam dinh ky an danh ngam - mat phien la uid doi, ma
 * da claim se bao "da co nguoi dung".
 *
 * Phai khai noi luu NGAY LUC KHOI TAO, dung goi `setPersistence` sau `getAuth`:
 * `getAuth` uu tien IndexedDB nen moi lan mo tab no doi phien ra khoi
 * localStorage, cho xong mot luot mang roi `setPersistence` moi doi nguoc lai.
 * Trong khoang do tab dang mo san doc thay "khong con ai dang nhap" va go luon
 * man cham - mo giam sat thi quyen la giam sat doi khang ben kia mat dong ho.
 *
 * localStorage dung dau de phien dang co o may nguoi dung giu nguyen cho. Hai
 * noi sau la duong lui khi trinh duyet khoa localStorage.
 *
 * Bo e2e chay tren Node khong co cac noi luu nay nen dung `getAuth` thuong.
 */
const auth: Auth = typeof window === 'undefined'
  ? getAuth(app)
  : initializeAuth(app, {
    persistence: [browserLocalPersistence, indexedDBLocalPersistence, browserSessionPersistence],
    popupRedirectResolver: browserPopupRedirectResolver,
  });

export { database, auth };
export default app;
