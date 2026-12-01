#!/bin/sh
# 공공데이터포털 파일데이터(15101610, 올림픽수영장 강좌정보) CSV를 인증키 없이 받는다.
# 사용법: sh tools/fetch_data.sh [저장경로]
set -eu
OUT="${1:-data/raw/올림픽수영장_강좌정보_latest.csv}"
UA="Mozilla/5.0"
JAR="$(mktemp)"
trap 'rm -f "$JAR"' EXIT
META=$(curl -fsSL -A "$UA" -c "$JAR" -b "$JAR" -X POST \
  "https://www.data.go.kr/tcs/dss/selectFileDataDownload.do" \
  --data-urlencode "publicDataPk=15101610" \
  --data-urlencode "publicDataDetailPk=uddi:5b905746-38c5-406a-8d8e-b0f218f7b421" \
  --data-urlencode "atchFileId=" \
  --data-urlencode "fileDetailSn=1" \
  --data-urlencode "publicDataTyCode=PR0051")
ID=$(printf '%s' "$META" | python3 -c "import json,sys; print(json.load(sys.stdin)['atchFileId'])")
curl -fsSL -A "$UA" -b "$JAR" \
  "https://www.data.go.kr/cmm/cmm/fileDownload.do?atchFileId=${ID}&fileDetailSn=1" -o "$OUT"
echo "saved: $OUT ($(wc -l < "$OUT") lines, atchFileId=$ID)"
