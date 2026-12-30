<?php
// Three shop customers with an order each, for e2e.sh. Prints their order numbers.
$customers = [
	'sara' => ['Canvas backpack', 'processing'],
	'omar' => ['Steel water bottle', 'processing'],
	// The Arabic walk's: an Arabic name, item and status of the shop's own.
	'layla' => ['حقيبة ظهر قماشية', 'ready-ar'],
];
$seeded = [];
foreach ($customers as $login => [$item, $status]) {
	$id = wc_create_new_customer("$login@example.com", $login, 'helpdock-test-only');
	if ($login === 'layla') {
		// The plugin signs the display name too.
		wp_update_user(['ID' => $id, 'display_name' => 'ليلى']);
	}
	$product = new WC_Product_Simple();
	$product->set_name($item);
	$product->set_regular_price('49');
	$product->save();
	$order = wc_create_order(['customer_id' => $id]);
	$order->add_product($product, 1);
	$order->set_billing_email("$login@example.com");
	$order->calculate_totals();
	$order->set_status($status);
	$order->save();
	// What a checkout does: the numbering plugin numbers the order here.
	do_action('woocommerce_checkout_update_order_meta', $order->get_id(), []);
	$seeded[$login] = [
		'number' => (string) wc_get_order($order->get_id())->get_order_number(),
		'item' => $item,
	];
}
echo 'SEEDED ' . wp_json_encode($seeded) . "\n";
