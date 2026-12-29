<?php
/**
 * The test suite's WordPress. `bin/test.sh` starts the database it names.
 *
 * @package Helpdock
 */

define( 'ABSPATH', '/usr/src/wordpress/' );
define( 'DB_NAME', 'wordpress' );
define( 'DB_USER', 'root' );
define( 'DB_PASSWORD', 'test' );
define( 'DB_HOST', 'db' );
define( 'DB_CHARSET', 'utf8mb4' );
define( 'DB_COLLATE', '' );
$table_prefix = 'wptests_';
define( 'WP_TESTS_DOMAIN', 'example.org' );
define( 'WP_TESTS_EMAIL', 'admin@example.org' );
define( 'WP_TESTS_TITLE', 'Shop' );
define( 'WP_PHP_BINARY', 'php' );
define( 'WP_DEBUG', true );
