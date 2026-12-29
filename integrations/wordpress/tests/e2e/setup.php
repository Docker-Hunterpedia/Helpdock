<?php
/**
 * Installs the throwaway site `bin/e2e.sh` started.
 *
 * @package Helpdock
 */

define( 'WP_INSTALLING', true );
$_SERVER['HTTP_HOST'] = 'localhost';
require '/var/www/html/wp-load.php';
require_once ABSPATH . 'wp-admin/includes/upgrade.php';
require_once ABSPATH . 'wp-admin/includes/plugin.php';

wp_install( 'Shop', 'owner', 'owner@example.com', false, '', 'owner-password' );
update_option( 'siteurl', 'http://localhost' );
update_option( 'home', 'http://localhost' );

foreach ( array( 'woocommerce/woocommerce.php', 'helpdock/helpdock.php' ) as $plugin ) {
	$result = activate_plugin( $plugin );
	if ( is_wp_error( $result ) ) {
		fwrite( STDERR, $result->get_error_message() . "\n" );
		exit( 1 );
	}
}

update_option(
	'helpdock_settings',
	array(
		'address'          => 'https://support.example.com',
		'widget_key'       => '0192c3f0-7a2b-7c11-9d0e-0123456789ab',
		'everywhere'       => true,
		'hide_at_checkout' => false,
		'site'             => 'localhost',
	)
);
update_option( 'helpdock_signing_secret', 'hdws_end-to-end-secret', false );

foreach ( array( 'sara', 'omar' ) as $login ) {
	$id = wp_insert_user(
		array(
			'user_login'   => $login,
			'user_pass'    => $login . '-password',
			'user_email'   => $login . '@example.com',
			'display_name' => 'sara' === $login ? 'سارة عبد الله' : 'Omar',
			'role'         => 'customer',
		)
	);
	if ( is_wp_error( $id ) ) {
		fwrite( STDERR, $id->get_error_message() . "\n" );
		exit( 1 );
	}
}
