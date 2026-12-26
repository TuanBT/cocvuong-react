#!/bin/bash
# Build + deploy Coc Vuong.
#
# Dev va prod dung CHUNG project (cocvuong-se60824) va CHUNG Realtime Database.
# Du lieu tach bang tien to duong dan: prod o goc DB, dev o nhanh `dev/`
# (xem src/firebaseDb.ts + .env.development). Rules sinh tu database.rules.base.json.
#
#   ./deploy.command            -> hien menu
#   ./deploy.command prod       -> build .env.production -> deploy len site THAT
#   ./deploy.command dev        -> build .env.development -> preview channel "dev"
#                                  (URL tam, KHONG dung toi site that; doc/ghi dev/…)
#   ./deploy.command rules      -> chi deploy database rules (sinh lai truoc khi deploy)
#
# LUU Y: "dev" KHONG BAO GIO dung `firebase deploy` — lenh do day len site that.
set -euo pipefail
cd "$(dirname "$0")"

PROJECT="prod"   # alias trong .firebaserc -> cocvuong-se60824

build_rules() {
  echo "==> Sinh database.rules.json tu database.rules.base.json"
  node build-rules.mjs
}

deploy_prod() {
  echo "==> PRODUCTION: build (.env.production) + deploy len cocvuong-se60824"
  build_rules
  npm run build && firebase deploy -P "$PROJECT"
}

deploy_dev() {
  echo "==> DEV: build (.env.development) + deploy preview channel 'dev' (khong anh huong site that)"
  npm run build:dev && firebase hosting:channel:deploy dev -P "$PROJECT" --expires 30d
  echo "Neu dang nhap Google tren URL preview bao loi: them domain preview vao"
  echo "Firebase Console > Authentication > Settings > Authorized domains."
}

deploy_rules() {
  echo "==> RULES: deploy database rules len cocvuong-se60824 (anh huong CA prod lan dev/)"
  read -r -p "Rules nay ap dung cho DB THAT. Tiep tuc? [y/N]: " ok
  case "$ok" in
    y|Y) ;;
    *) echo "Da huy."; exit 0 ;;
  esac
  build_rules
  firebase deploy -P "$PROJECT" --only database
}

target="${1:-}"

if [ -z "$target" ]; then
  echo "Chon moi truong deploy:"
  echo "  1) Production - site that, DB goc (.env.production)"
  echo "  2) Dev        - preview channel, DB nhanh dev/ (.env.development)"
  echo "  3) Chi database rules (prod + dev/)"
  echo "  q) Thoat"
  read -r -p "Lua chon [1/2/3/q]: " choice
  case "$choice" in
    1) target="prod" ;;
    2) target="dev" ;;
    3) target="rules" ;;
    q|Q|"") echo "Da huy."; exit 0 ;;
    *) echo "Lua chon khong hop le: $choice" >&2; exit 1 ;;
  esac
fi

case "$target" in
  prod) deploy_prod ;;
  dev) deploy_dev ;;
  rules|dev-rules) deploy_rules ;;
  *) echo "Tham so khong hop le: $target (dung: prod | dev | rules)" >&2; exit 1 ;;
esac
