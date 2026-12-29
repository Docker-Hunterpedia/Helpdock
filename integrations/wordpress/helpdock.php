<?php
/**
 * Plugin Name:       Helpdock
 * Plugin URI:        https://github.com/Docker-Hunterpedia/Helpdock
 * Description:       Adds your Helpdock chat to your site and tells it, securely, which customer is signed in.
 * Version:           0.1.0
 * Requires at least: 7.1
 * Requires PHP:      8.2
 * Author:            Helpdock
 * License:           GPL-2.0-or-later
 * License URI:       https://www.gnu.org/licenses/old-licenses/gpl-2.0.html
 * Text Domain:       helpdock
 * Domain Path:       /languages
 *
 * @package Helpdock
 */

defined( 'ABSPATH' ) || exit;

define( 'HELPDOCK_VERSION', '0.1.0' );
define( 'HELPDOCK_FILE', __FILE__ );

require_once __DIR__ . '/includes/class-helpdock-settings.php';
require_once __DIR__ . '/includes/class-helpdock-identity.php';
require_once __DIR__ . '/includes/class-helpdock-connection.php';
require_once __DIR__ . '/includes/class-helpdock-frontend.php';
require_once __DIR__ . '/includes/class-helpdock-admin.php';

add_action(
	'init',
	static function () {
		load_plugin_textdomain( 'helpdock', false, dirname( plugin_basename( HELPDOCK_FILE ) ) . '/languages' );
	}
);

Helpdock_Frontend::register();
Helpdock_Admin::register();
