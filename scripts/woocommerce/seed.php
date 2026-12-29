<?php
// Orders for every case the suite reads. Prints their ids and shown numbers.
function helpdock_order($args) {
	$product = new WC_Product_Simple();
	$product->set_name($args['item'] ?? 'Canvas backpack');
	$product->set_regular_price($args['price'] ?? '49');
	$product->save();
	$order = wc_create_order(['customer_id' => $args['customer'] ?? 0]);
	$order->add_product($product, $args['quantity'] ?? 1);
	$order->set_billing_email($args['email']);
	$order->set_billing_phone('+966501234567');
	$order->set_billing_address_1('1 Secret Street');
	$order->set_customer_note('Leave it with the neighbour');
	if (isset($args['currency'])) {
		$order->set_currency($args['currency']);
	}
	if (isset($args['age'])) {
		$order->set_date_created(time() - $args['age']);
	}
	$order->calculate_totals();
	$order->set_status($args['status'] ?? 'processing');
	$order->save();
	// What a checkout does: the numbering plugin gives the order its number here,
	// not when code creates one.
	do_action('woocommerce_checkout_update_order_meta', $order->get_id(), []);
	return wc_get_order($order->get_id());
}
$sara = wc_create_new_customer('sara@example.com', 'sara', wp_generate_password());
$omar = wc_create_new_customer('omar@example.com', 'omar', wp_generate_password());
// More orders of another account billed to one address than a page of the
// shop's search holds, all newer than that address's one guest order. Seeded
// first, so they stay older than everything below.
$busyGuest = helpdock_order(['email' => 'busy@example.com', 'age' => 7200]);
for ($i = 0; $i < 101; $i++) {
	helpdock_order(['customer' => $omar, 'email' => 'busy@example.com', 'age' => 3600]);
}
$orders = [
	'account' => ['customer' => $sara, 'email' => 'sara@example.com', 'item' => 'حقيبة قماشية', 'quantity' => 2],
	'accountOtherBilling' => ['customer' => $sara, 'email' => 'gift@example.com'],
	'guest' => ['email' => 'sara@example.com', 'status' => 'completed'],
	'guestUpperCase' => ['email' => 'Sara@Example.com'],
	'guestSubstring' => ['email' => 'xsara@example.com'],
	'otherAccountBilledHer' => ['customer' => $omar, 'email' => 'sara@example.com'],
	'customStatus' => ['email' => 'sara@example.com', 'status' => 'awaiting-pickup'],
	'itemNamedHer' => ['email' => 'item@example.com', 'item' => 'sara@example.com gift card'],
	'yen' => ['email' => 'yen@example.com', 'currency' => 'JPY', 'price' => '4900'],
	'refunded' => ['email' => 'refund@example.com', 'status' => 'completed'],
	'tracked' => ['email' => 'track@example.com'],
	'trashed' => ['email' => 'trash@example.com'],
];
$seeded = ['customer' => $sara, 'orders' => []];
$seeded['orders']['busyGuest'] = ['id' => $busyGuest->get_id(), 'number' => (string) $busyGuest->get_order_number()];
foreach ($orders as $name => $args) {
	$order = helpdock_order($args);
	if ($name === 'refunded') {
		wc_create_refund(['order_id' => $order->get_id(), 'amount' => $order->get_total()]);
	}
	if ($name === 'tracked') {
		$order->update_meta_data('_wc_shipment_tracking_items', [[
			'tracking_provider' => 'Aramex',
			'tracking_number' => '3401772590',
			'date_shipped' => time(),
		]]);
		$order->save();
	}
	$seeded['orders'][$name] = ['id' => $order->get_id(), 'number' => (string) $order->get_order_number()];
	if ($name === 'trashed') {
		$order->delete(false);
	}
}
echo 'SEEDED ' . wp_json_encode($seeded) . "\n";
