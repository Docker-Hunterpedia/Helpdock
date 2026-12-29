<?php
// Test install only: a custom order status, and leave for WordPress to post to
// the suite's receiver, which is on a private address.
add_action('init', function () {
	register_post_status('wc-awaiting-pickup', ['label' => 'Ready at the counter', 'public' => true]);
});
add_filter('wc_order_statuses', function ($statuses) {
	$statuses['wc-awaiting-pickup'] = 'Ready at the counter';
	return $statuses;
});
add_filter('http_request_host_is_external', function ($external, $host) {
	return $host === 'helpdock.test' ? true : $external;
}, 10, 2);
