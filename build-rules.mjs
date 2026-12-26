#!/usr/bin/env node
/**
 * Sinh database.rules.json từ database.rules.base.json.
 *
 * Dev và prod dùng CHUNG một Realtime Database; dữ liệu dev nằm dưới nhánh
 * `dev/` (xem src/firebaseDb.ts). Rules không tự áp xuống nhánh con theo kiểu
 * "như gốc", và mọi rule ở đây tham chiếu tuyệt đối qua root.child('…'), nên
 * nhánh `dev` cần MỘT BẢN SAO rules với mọi root.child('X') -> root.child('dev/X').
 *
 * Bản sao được sinh tự động để hai bên không bao giờ lệch nhau:
 *   · phần prod: chép NGUYÊN VĂN từ file base (giữ cả chú thích)
 *   · phần dev:  suy ra từ base, thêm tiền tố vào mọi root.child('…')
 *
 *   node build-rules.mjs          # ghi database.rules.json
 *   node build-rules.mjs --check  # chỉ kiểm tra file đã đồng bộ chưa (exit 1 nếu lệch)
 *
 * SỬA RULES Ở database.rules.base.json, KHÔNG sửa database.rules.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const BASE = path.join(ROOT, 'database.rules.base.json');
const OUT = path.join(ROOT, 'database.rules.json');
const NS = 'dev';

/** Bỏ chú thích kiểu // và kiểu khối, không đụng vào nội dung chuỗi. */
function stripComments(text) {
  let out = '';
  let i = 0;
  let inStr = false;
  while (i < text.length) {
    const c = text[i];
    const n = text[i + 1];
    if (inStr) {
      out += c;
      if (c === '\\') { out += n; i += 2; continue; }
      if (c === '"') inStr = false;
      i++;
      continue;
    }
    if (c === '"') { inStr = true; out += c; i++; continue; }
    if (c === '/' && n === '/') { while (i < text.length && text[i] !== '\n') i++; continue; }
    if (c === '/' && n === '*') {
      i += 2;
      while (i < text.length && !(text[i] === '*' && text[i + 1] === '/')) i++;
      i += 2;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

const parse = (text) => JSON.parse(stripComments(text));

/** Thêm tiền tố vào mọi root.child('…'); từ chối mọi dạng không nhận ra được. */
function prefixExpr(expr) {
  const all = (expr.match(/root\.child\(/g) || []).length;
  const literal = (expr.match(/root\.child\('/g) || []).length;
  assert.equal(all, literal, `root.child() không phải chuỗi nháy đơn, không tự thêm tiền tố được: ${expr.slice(0, 120)}`);
  return expr.replace(/root\.child\('/g, `root.child('${NS}/`);
}

function prefixRules(node) {
  if (typeof node === 'string') return prefixExpr(node);
  if (Array.isArray(node)) return node.map(prefixRules);
  if (node && typeof node === 'object') {
    return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, prefixRules(v)]));
  }
  return node;
}

function build() {
  const text = fs.readFileSync(BASE, 'utf8');
  const base = parse(text);
  assert.ok(base.rules && typeof base.rules === 'object', 'base thiếu node "rules"');
  assert.ok(!(NS in base.rules), `base đã có node "${NS}" ở gốc — trùng tên nhánh dev`);

  const devRules = prefixRules(base.rules);

  // Cắt chuỗi: tìm "}" đóng của "rules" (ngay trước "}" đóng ngoài cùng).
  const rootClose = text.lastIndexOf('}');
  const rulesClose = text.lastIndexOf('}', rootClose - 1);
  assert.ok(rulesClose > 0, 'không tìm được ngoặc đóng của "rules"');
  const beforeClose = text.slice(0, rulesClose).replace(/\s+$/, '');
  const afterClose = text.slice(rulesClose);

  const devJson = JSON.stringify(devRules, null, 2).replace(/\n/g, '\n    ');
  const block =
    ',\n\n' +
    `    // ===== Nhánh DEV (SINH TỰ ĐỘNG từ phần trên — đừng sửa tay) =====\n` +
    `    // Bản sao rules ở trên, mọi root.child('X') đã đổi thành root.child('${NS}/X').\n` +
    `    "${NS}": ${devJson}\n  `;

  // Header nằm TRONG ngoặc ngoài cùng, giống chỗ file base đã đặt chú thích.
  const header =
    '\n  // FILE SINH TỰ ĐỘNG bởi build-rules.mjs từ database.rules.base.json.\n' +
    '  // SỬA RULES Ở database.rules.base.json rồi chạy: npm run rules:build';

  const joined = beforeClose + block + afterClose;
  const firstBrace = joined.indexOf('{');
  const out = joined.slice(0, firstBrace + 1) + header + joined.slice(firstBrace + 1);

  // Kiểm chứng kết quả: phần prod phải y hệt base, phần dev phải đúng bản suy ra.
  const reparsed = parse(out);
  const { [NS]: gotDev, ...gotProd } = reparsed.rules;
  assert.deepEqual(gotProd, base.rules, 'phần prod bị lệch so với base');
  assert.deepEqual(gotDev, devRules, 'phần dev bị lệch');
  assert.ok(!JSON.stringify(gotDev).match(/root\.child\('(?!dev\/)/), 'còn root.child không có tiền tố trong nhánh dev');
  return out;
}

const out = build();
if (process.argv.includes('--check')) {
  const cur = fs.existsSync(OUT) ? fs.readFileSync(OUT, 'utf8') : '';
  if (cur !== out) {
    console.error('database.rules.json LỆCH so với database.rules.base.json — chạy: npm run rules:build');
    process.exit(1);
  }
  console.log('database.rules.json đã đồng bộ.');
} else {
  fs.writeFileSync(OUT, out);
  console.log(`Đã ghi ${path.relative(ROOT, OUT)} (${out.length} byte).`);
}
