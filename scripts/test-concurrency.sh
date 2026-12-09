#!/usr/bin/env bash
# Pruebas de concurrencia (corren después de test-db.sh, sobre sazona_test):
#  1) dos mozos cobran la misma mesa al mismo tiempo → un solo pago
#  2) 20 pedidos en paralelo desde un teléfono → el límite (6 cada 2 min) se respeta
set -uo pipefail
Q() { psql -d sazona_test -qAt -v ON_ERROR_STOP=1 "$@"; }
MOZO="set role authenticated; set request.jwt.claim.sub = '00000000-0000-0000-0000-0000000000a2';"
T10=$(Q -c "select id from tables where number = 2 and venue_id = (select id from venues where slug = 'demo')")
T11=$(Q -c "select id from tables where number = 3 and venue_id = (select id from venues where slug = 'demo')")
MILA=$(Q -c "select id from menu_items where name = 'Milanesa napolitana'")
ITEMS="jsonb_build_array(jsonb_build_object('menu_item_id', '$MILA'::uuid, 'qty', 1))"

# 1) cobro doble
Q -c "$MOZO select count(*) from staff_place_order('$T10', $ITEMS, '', gen_random_uuid());" >/dev/null
for i in 1 2 3 4; do Q -c "$MOZO select close_table('$T10', 'efectivo', true, null, null);" >/dev/null 2>&1 & done; wait
N=$(Q -c "select count(*) from payments where table_id = '$T10' and voided_at is null")
[ "$N" = "1" ] || { echo "FALLA: cobro doble ($N pagos por la misma mesa)"; exit 1; }

# 2) límite de pedidos en paralelo
TOK=$(Q -c "set role anon; select token from open_session('$T11');" | tail -1)
Q -c "set role anon; select save_contact('$TOK', 'Paralelo', '', '', false, null);" >/dev/null
Q -c "$MOZO select confirm_table('$T11');" >/dev/null
for i in $(seq 1 20); do Q -c "set role anon; select count(*) from place_order('$TOK', $ITEMS, '', gen_random_uuid());" >/dev/null 2>&1 & done; wait
B=$(Q -c "select count(distinct client_request_id) from orders where table_id = '$T11'")
[ "$B" -le 6 ] || { echo "FALLA: el límite se salteó en paralelo ($B pedidos)"; exit 1; }
echo "OK: concurrencia (1 pago con 4 cobros simultáneos; $B/20 pedidos paralelos aceptados)"
