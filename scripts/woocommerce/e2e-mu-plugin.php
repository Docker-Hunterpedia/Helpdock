<?php
// e2e.sh only. A visitor whose browser carries the cookie gets the site as an
// Arabic one: the pages say `lang="ar"` and read right to left, which is what
// the widget goes by. No language pack is downloaded, so WordPress's and
// WooCommerce's own words stay English.
if (($_COOKIE['helpdock_e2e_lang'] ?? '') === 'ar') {
	add_filter('locale', function () {
		return 'ar';
	});
	add_action('wp_loaded', function () {
		$GLOBALS['wp_locale']->text_direction = 'rtl';
	});
}
// An order status of the shop's own, named in Arabic.
add_action('init', function () {
	register_post_status('wc-ready-ar', ['label' => 'جاهز للاستلام', 'public' => true]);
});
add_filter('wc_order_statuses', function ($statuses) {
	$statuses['wc-ready-ar'] = 'جاهز للاستلام';
	return $statuses;
});
