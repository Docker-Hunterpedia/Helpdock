<?php
/**
 * The public side: the loader script, the identity route and the cookie that
 * tells the loader who the browser is signed in as.
 *
 * Nothing a page prints here depends on the visitor, so a cached page carries
 * no identity and no nonce. The loader asks for both at run time.
 *
 * @package Helpdock
 */

defined( 'ABSPATH' ) || exit;

final class Helpdock_Frontend {

	public const COOKIE = 'helpdock_session';

	public static function register(): void {
		add_action( 'wp_enqueue_scripts', array( self::class, 'enqueue' ) );
		add_action( 'rest_api_init', array( self::class, 'register_route' ) );
		add_action( 'set_logged_in_cookie', array( self::class, 'on_login' ), 10, 4 );
		add_action( 'clear_auth_cookie', array( self::class, 'on_logout' ) );
		// Catches people who were already signed in, and sessions that ran out.
		add_action( 'template_redirect', array( self::class, 'sync_cookie' ) );
		add_action( 'admin_init', array( self::class, 'sync_cookie' ) );
	}

	public static function enqueue(): void {
		if ( ! Helpdock_Settings::is_configured() ) {
			return;
		}
		// Enqueued where the chat is hidden too: it still has to drop the chat of
		// somebody who signed out.
		wp_enqueue_script( 'helpdock-loader', plugins_url( 'assets/loader.js', HELPDOCK_FILE ), array(), HELPDOCK_VERSION, true );
		wp_add_inline_script(
			'helpdock-loader',
			'window.helpdockConfig=' . wp_json_encode( self::loader_config(), JSON_HEX_TAG | JSON_HEX_AMP ) . ';',
			'before'
		);
	}

	/** @return array<string,mixed> The same for every visitor of the same page. */
	public static function loader_config(): array {
		$settings = Helpdock_Settings::get();
		$shown    = self::is_shown();

		return array(
			'brand'       => $settings['widget_key'],
			'cookie'      => self::COOKIE,
			'widgetUrl'   => $shown ? $settings['address'] . '/widget.js' : null,
			'identity'    => $shown && '' !== Helpdock_Settings::secret(),
			// Relative, so both requests stay on the origin the cookie belongs to.
			'nonceUrl'    => admin_url( 'admin-ajax.php?action=rest-nonce', 'relative' ),
			'identityUrl' => wp_make_link_relative( rest_url( 'helpdock/v1/identity' ) ),
		);
	}

	private static function is_shown(): bool {
		$settings = Helpdock_Settings::get();
		if ( ! $settings['everywhere'] ) {
			return false;
		}

		return ! ( $settings['hide_at_checkout'] && function_exists( 'is_checkout' ) && is_checkout() );
	}

	public static function register_route(): void {
		register_rest_route(
			'helpdock/v1',
			'/identity',
			array(
				'methods'             => 'POST',
				'callback'            => array( self::class, 'identity' ),
				// Core signs a cookie request without a valid REST nonce out first.
				'permission_callback' => 'is_user_logged_in',
			)
		);
	}

	/** The signed identity of the current user, and of nobody else: it takes no input. */
	public static function identity(): WP_REST_Response|WP_Error {
		$secret = Helpdock_Settings::secret();
		if ( ! Helpdock_Settings::is_configured() || '' === $secret ) {
			return new WP_Error( 'helpdock_not_configured', 'Not configured.', array( 'status' => 404 ) );
		}
		if ( ! defined( 'DONOTCACHEPAGE' ) ) {
			define( 'DONOTCACHEPAGE', true );
		}
		// No identity at all, rather than one that does not say where it is from.
		$site = Helpdock_Settings::signing_site();
		if ( null === $site ) {
			return new WP_Error( 'helpdock_address_changed', 'Save the settings again.', array( 'status' => 409 ) );
		}

		$user     = wp_get_current_user();
		$payload  = Helpdock_Identity::for_user( $user, time(), $site );
		$response = new WP_REST_Response(
			array(
				'marker'    => self::marker( $user->ID ),
				'payload'   => $payload,
				'signature' => Helpdock_Identity::sign( $payload, $secret ),
			)
		);
		$response->header( 'Cache-Control', 'no-store, private, max-age=0' );

		return $response;
	}

	/** An opaque name for a user. It proves nothing and grants nothing. */
	public static function marker( int $user_id ): string {
		return substr( hash_hmac( 'sha256', 'helpdock|' . $user_id, wp_salt( 'auth' ) ), 0, 32 );
	}

	/**
	 * @param string $cookie     Unused.
	 * @param int    $expire     When the browser drops the login cookie, 0 for the session.
	 * @param int    $expiration Unused.
	 * @param int    $user_id    Who signed in.
	 */
	public static function on_login( $cookie, $expire, $expiration, $user_id ): void {
		if ( Helpdock_Settings::is_configured() ) {
			self::send_cookie( self::marker( (int) $user_id ), (int) $expire );
		}
	}

	public static function on_logout(): void {
		if ( isset( $_COOKIE[ self::COOKIE ] ) ) {
			self::send_cookie( '', time() - YEAR_IN_SECONDS );
		}
	}

	public static function sync_cookie(): void {
		if ( ! Helpdock_Settings::is_configured() || wp_doing_ajax() ) {
			return;
		}
		$current = isset( $_COOKIE[ self::COOKIE ] ) ? sanitize_key( wp_unslash( $_COOKIE[ self::COOKIE ] ) ) : '';
		$user_id = get_current_user_id();
		$wanted  = $user_id ? self::marker( $user_id ) : '';
		if ( $current === $wanted ) {
			return;
		}
		$login  = $user_id ? wp_parse_auth_cookie( '', 'logged_in' ) : false;
		$expire = $user_id ? (int) ( $login['expiration'] ?? 0 ) : time() - YEAR_IN_SECONDS;
		self::send_cookie( $wanted, $expire );
	}

	private static function send_cookie( string $value, int $expire ): void {
		if ( headers_sent() ) {
			return;
		}
		setcookie(
			self::COOKIE,
			$value,
			array(
				'expires'  => $expire,
				'path'     => COOKIEPATH ? COOKIEPATH : '/',
				'domain'   => (string) COOKIE_DOMAIN,
				'secure'   => is_ssl(),
				// Readable by the loader on a cached page; that is its purpose.
				'httponly' => false,
				'samesite' => 'Lax',
			)
		);
	}
}
