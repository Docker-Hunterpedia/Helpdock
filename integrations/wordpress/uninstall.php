<?php
/**
 * Removes everything the plugin stored, the signing secret included.
 *
 * @package Helpdock
 */

defined( 'WP_UNINSTALL_PLUGIN' ) || exit;

$helpdock_options = array( 'helpdock_settings', 'helpdock_signing_secret', 'helpdock_status' );

if ( is_multisite() ) {
	foreach ( get_sites( array( 'fields' => 'ids', 'number' => 0 ) ) as $helpdock_site ) {
		switch_to_blog( $helpdock_site );
		array_map( 'delete_option', $helpdock_options );
		restore_current_blog();
	}
} else {
	array_map( 'delete_option', $helpdock_options );
}
