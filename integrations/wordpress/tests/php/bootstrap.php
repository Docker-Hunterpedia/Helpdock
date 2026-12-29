<?php
/**
 * Loads WordPress, WooCommerce and the plugin for PHPUnit.
 *
 * @package Helpdock
 */

putenv( 'WP_PHPUNIT__TESTS_CONFIG=' . __DIR__ . '/wp-tests-config.php' );
require dirname( __DIR__, 2 ) . '/vendor/autoload.php';

$helpdock_tests = dirname( __DIR__, 2 ) . '/vendor/wp-phpunit/wp-phpunit';
require $helpdock_tests . '/includes/functions.php';

tests_add_filter(
	'muplugins_loaded',
	static function () {
		require getenv( 'WOOCOMMERCE_DIR' ) . '/woocommerce.php';
		require dirname( __DIR__, 2 ) . '/helpdock.php';
	}
);
tests_add_filter(
	'setup_theme',
	static function () {
		WC_Install::install();
	}
);

require $helpdock_tests . '/includes/bootstrap.php';
require __DIR__ . '/class-helpdock-test-case.php';
