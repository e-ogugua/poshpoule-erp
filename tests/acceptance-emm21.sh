#!/bin/bash
# EMM-21 acceptance battery for PR #39 repaired worktree.
# Runs against `next start` on PORT (default 3100) with disposable DB.
# All records are fictional fixtures. No real email/payment is possible
# (SMTP points at a dead localhost port).
#
# Quote POSTs send a unique X-Forwarded-For per case so the per-IP rate
# limiter does not mask functional results; the rate-limit case itself
# uses one fixed IP. (XFF spoofability is documented as a limitation —
# in production the platform must overwrite this header.)
set -u
BASE="${BASE:-http://localhost:3100}"
PRODUCT_ID="${PRODUCT_ID:-cmxz345x70000iznl64thn60n}"
PASS=0; FAIL=0

check() { # name expected actual
  if [ "$2" = "$3" ]; then echo "PASS  $1 ($3)"; PASS=$((PASS+1));
  else echo "FAIL  $1 (expected $2, got $3)"; FAIL=$((FAIL+1)); fi
}

code() { curl -s -o /tmp/emm21-body.json -w "%{http_code}" "$@"; }
qpost() { # unique random client IP per call (command substitution runs in a subshell)
  code -X POST "$BASE/api/orders" -H 'Content-Type: application/json' \
       -H "X-Forwarded-For: 10.$((RANDOM%250)).$((RANDOM%250)).$((RANDOM%250))" "$@"
}

echo "=== EMM-21 acceptance @ $(date -u +%FT%TZ) base=$BASE ==="

# --- Guest quote happy path (form-aligned payload) ---
B=$(mktemp)
cat > "$B" <<EOF
{"customerName":"Fictional Guest","customerEmail":"guest1@example.invalid","customerPhone":"+2348000000000","orderType":"pickup","scheduledDate":"2026-12-25","scheduledTime":"10:00","notes":"quote please","products":[{"productId":"$PRODUCT_ID","quantity":2}]}
EOF
check "T1 guest quote accepted" 201 "$(qpost --data-binary @"$B")"
QUOTE_ID=$(python3 -c "import json;print(json.load(open('/tmp/emm21-body.json'))['id'])" 2>/dev/null)
echo "     quote id: $QUOTE_ID"
check "T1b status forced pending" "pending" "$(psql -d poshpoule_pr39_accept -tAc "select status from orders where id='$QUOTE_ID'")"
check "T1c server-computed total" "5000" "$(psql -d poshpoule_pr39_accept -tAc "select total_amount from orders where id='$QUOTE_ID'")"
check "T1d server identity guest" "guest" "$(psql -d poshpoule_pr39_accept -tAc "select user_id from orders where id='$QUOTE_ID'")"
check "T1e no stock movement" "50" "$(psql -d poshpoule_pr39_accept -tAc "select stock from products where id='$PRODUCT_ID'")"

# --- Unauthenticated access checks ---
echo "" ; echo "--- unauthenticated checks ---"
check "T2 orders list unauth -> 401" 401 "$(code "$BASE/api/orders")"
check "T3 products public -> 200" 200 "$(code "$BASE/api/products")"
check "T7 order detail unauth -> 401" 401 "$(code "$BASE/api/orders/$QUOTE_ID")"
check "T8b order PUT unauth -> 401" 401 "$(code -X PUT "$BASE/api/orders/$QUOTE_ID" -H 'Content-Type: application/json' -d '{"status":"completed"}')"
check "T8c order DELETE unauth -> 401" 401 "$(code -X DELETE "$BASE/api/orders/$QUOTE_ID")"
check "T10 product create unauth -> 401" 401 "$(code -X POST "$BASE/api/products" -H 'Content-Type: application/json' -d '{"name":"x","slug":"x2","description":"x","priceNaira":1,"stock":1,"category":"x"}')"
check "T10b product PUT unauth -> 401" 401 "$(code -X PUT "$BASE/api/products/fictional-eggs-tray" -H 'Content-Type: application/json' -d '{"priceNaira":1}')"
check "T10c product DELETE unauth -> 401" 401 "$(code -X DELETE "$BASE/api/products/fictional-eggs-tray")"
check "admin stats unauth -> 401" 401 "$(code "$BASE/api/admin/stats")"
check "subscribers unauth -> 401" 401 "$(code "$BASE/api/blog/subscribers")"

# --- Tamper / validation regression cases ---
echo "" ; echo "--- tamper / validation cases ---"
V='"customerName":"F","customerEmail":"f@x.co","orderType":"pickup","products":[{"productId":"'$PRODUCT_ID'","quantity":1}]'
check "R1 client status rejected" 400 "$(qpost -H 'Content-Type: application/json' -d "{$V,\"status\":\"completed\"}")"
check "R2 client totalAmount rejected" 400 "$(qpost -H 'Content-Type: application/json' -d "{$V,\"totalAmount\":0.01}")"
check "R3 client user_id rejected" 400 "$(qpost -H 'Content-Type: application/json' -d "{$V,\"user_id\":\"admin\"}")"
check "R4 item priceNaira rejected" 400 "$(qpost -H 'Content-Type: application/json' -d '{"customerName":"F","customerEmail":"f@x.co","orderType":"pickup","products":[{"productId":"'$PRODUCT_ID'","quantity":1,"priceNaira":1}]}')"
check "R5 unknown productId -> 400" 400 "$(qpost -H 'Content-Type: application/json' -d '{"customerName":"F","customerEmail":"f@x.co","orderType":"pickup","products":[{"productId":"nonexistent","quantity":1}]}')"
check "R6 zero quantity -> 400" 400 "$(qpost -H 'Content-Type: application/json' -d '{"customerName":"F","customerEmail":"f@x.co","orderType":"pickup","products":[{"productId":"'$PRODUCT_ID'","quantity":0}]}')"
check "R7 huge quantity -> 400" 400 "$(qpost -H 'Content-Type: application/json' -d '{"customerName":"F","customerEmail":"f@x.co","orderType":"pickup","products":[{"productId":"'$PRODUCT_ID'","quantity":10000}]}')"
check "R8 missing email -> 400" 400 "$(qpost -H 'Content-Type: application/json' -d '{"customerName":"F","orderType":"pickup","products":[{"productId":"'$PRODUCT_ID'","quantity":1}]}')"
check "R9 bad orderType -> 400" 400 "$(qpost -H 'Content-Type: application/json' -d '{"customerName":"F","customerEmail":"f@x.co","orderType":"wire","products":[{"productId":"'$PRODUCT_ID'","quantity":1}]}')"
check "R10 delivery w/o address -> 400" 400 "$(qpost -H 'Content-Type: application/json' -d '{"customerName":"F","customerEmail":"f@x.co","orderType":"delivery","products":[{"productId":"'$PRODUCT_ID'","quantity":1}]}')"
check "R11 non-object body -> 400" 400 "$(qpost -H 'Content-Type: application/json' -d '[1,2,3]')"
check "R12 duplicate quote -> 409" 409 "$(qpost --data-binary @"$B")"

# --- Admin and regular-user sessions ---
echo "" ; echo "--- session checks ---"
CSRF=$(curl -s -c /tmp/na-admin.txt "$BASE/api/auth/csrf" | python3 -c "import sys,json;print(json.load(sys.stdin)['csrfToken'])")
curl -s -b /tmp/na-admin.txt -c /tmp/na-admin.txt -X POST "$BASE/api/auth/callback/credentials" -H 'Content-Type: application/x-www-form-urlencoded' --data-urlencode "csrfToken=$CSRF" --data-urlencode "email=admin-acceptance@example.invalid" --data-urlencode "password=Acceptance!Admin2026" -o /dev/null
CSRF2=$(curl -s -c /tmp/na-user.txt "$BASE/api/auth/csrf" | python3 -c "import sys,json;print(json.load(sys.stdin)['csrfToken'])")
curl -s -b /tmp/na-user.txt -c /tmp/na-user.txt -X POST "$BASE/api/auth/callback/credentials" -H 'Content-Type: application/x-www-form-urlencoded' --data-urlencode "csrfToken=$CSRF2" --data-urlencode "email=customer-acceptance@example.invalid" --data-urlencode "password=Acceptance!Admin2026" -o /dev/null

check "A1 admin reads order -> 200" 200 "$(code -b /tmp/na-admin.txt "$BASE/api/orders/$QUOTE_ID")"
check "A2 admin lists orders -> 200" 200 "$(code -b /tmp/na-admin.txt "$BASE/api/orders")"
check "A3 admin PUT status -> 200" 200 "$(code -b /tmp/na-admin.txt -X PUT "$BASE/api/orders/$QUOTE_ID" -H 'Content-Type: application/json' -d '{"status":"confirmed"}')"
check "A3b status persisted" "confirmed" "$(psql -d poshpoule_pr39_accept -tAc "select status from orders where id='$QUOTE_ID'")"
check "A4 admin PUT bad status -> 400" 400 "$(code -b /tmp/na-admin.txt -X PUT "$BASE/api/orders/$QUOTE_ID" -H 'Content-Type: application/json' -d '{"status":"hacked"}')"
check "A5 admin PUT extra field -> 400" 400 "$(code -b /tmp/na-admin.txt -X PUT "$BASE/api/orders/$QUOTE_ID" -H 'Content-Type: application/json' -d '{"status":"pending","totalAmount":0}')"
check "A6 regular user read order -> 401" 401 "$(code -b /tmp/na-user.txt "$BASE/api/orders/$QUOTE_ID")"
check "A7 regular user PUT -> 401" 401 "$(code -b /tmp/na-user.txt -X PUT "$BASE/api/orders/$QUOTE_ID" -H 'Content-Type: application/json' -d '{"status":"completed"}')"
check "A8 regular user DELETE -> 401" 401 "$(code -b /tmp/na-user.txt -X DELETE "$BASE/api/orders/$QUOTE_ID")"
check "A9 regular user list -> 401" 401 "$(code -b /tmp/na-user.txt "$BASE/api/orders")"
check "A10 regular user product POST -> 401" 401 "$(code -b /tmp/na-user.txt -X POST "$BASE/api/products" -H 'Content-Type: application/json' -d '{"name":"x","slug":"x3","description":"x","priceNaira":1,"stock":1,"category":"x"}')"
check "A11 admin product POST -> 201" 201 "$(code -b /tmp/na-admin.txt -X POST "$BASE/api/products" -H 'Content-Type: application/json' -d '{"name":"Fictional Admin Product","slug":"fictional-admin-product-'$(date +%s)'","description":"fixture","priceNaira":100,"stock":5,"category":"test"}')"
check "A12 admin stats -> 200" 200 "$(code -b /tmp/na-admin.txt "$BASE/api/admin/stats")"
check "A13 admin subscribers -> 200" 200 "$(code -b /tmp/na-admin.txt "$BASE/api/blog/subscribers")"
check "A14 admin DELETE order -> 200" 200 "$(code -b /tmp/na-admin.txt -X DELETE "$BASE/api/orders/$QUOTE_ID")"
check "A15 deleted order gone" "" "$(psql -d poshpoule_pr39_accept -tAc "select id from orders where id='$QUOTE_ID'")"

# --- Rate limit on one fixed IP ---
echo "" ; echo "--- rate limit ---"
RLPASS=0
for i in 1 2 3 4 5 6; do
  C=$(code -X POST "$BASE/api/orders" -H 'Content-Type: application/json' -H "X-Forwarded-For: 10.66.0.1" -d "{\"customerName\":\"RL$i\",\"customerEmail\":\"rl$i@example.invalid\",\"orderType\":\"pickup\",\"products\":[{\"productId\":\"$PRODUCT_ID\",\"quantity\":1}]}")
  if [ "$C" = "429" ]; then RLPASS=1; echo "     rate limit tripped on attempt $i (429)"; fi
done
check "R13 rate limit -> 429" 1 "$RLPASS"

echo "" ; echo "=== RESULT: $PASS passed, $FAIL failed ==="
exit $FAIL
