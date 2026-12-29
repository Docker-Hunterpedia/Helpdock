<?php
/**
 * The stored options and how submitted values are cleaned.
 *
 * @package Helpdock
 */

defined( 'ABSPATH' ) || exit;

final class Helpdock_Settings {

	public const OPTION        = 'helpdock_settings';
	public const SECRET_OPTION = 'helpdock_signing_secret';
	public const STATUS_OPTION = 'helpdock_status';

	private const DEFAULTS = array(
		'address'          => '',
		'widget_key'       => '',
		'everywhere'       => true,
		'hide_at_checkout' => false,
		// What the site was called when somebody last saved; see `signing_site()`.
		'site'             => '',
	);

	/** @return array{address:string,widget_key:string,everywhere:bool,hide_at_checkout:bool,site:string} */
	public static function get(): array {
		$stored = get_option( self::OPTION, array() );

		return array_merge( self::DEFAULTS, is_array( $stored ) ? $stored : array() );
	}

	/**
	 * Whether this person may say where the chat's script comes from. On a
	 * network a site administrator may not add scripts, so may not do it by
	 * naming another Helpdock either.
	 */
	public static function may_change_connection(): bool {
		return ! is_multisite() || is_super_admin() || current_user_can( 'unfiltered_html' );
	}

	public static function secret(): string {
		return (string) get_option( self::SECRET_OPTION, '' );
	}

	/**
	 * The site name to sign, or null when nothing may be signed. A `WP_HOME`
	 * built from the request follows whatever `Host` a visitor sends, and a
	 * copied database runs at another address with the same secret. So the name
	 * is taken when somebody saves, and signed only while it still holds.
	 */
	public static function signing_site(): ?string {
		$saved = self::get()['site'];

		return '' !== $saved && Helpdock_Identity::site() === $saved ? $saved : null;
	}

	/** Nothing is loaded or sent until both the address and the key are saved. */
	public static function is_configured(): bool {
		$settings = self::get();

		return '' !== $settings['address'] && '' !== $settings['widget_key'];
	}

	/**
	 * The origin of an https address, or null. A path is dropped: the widget and
	 * its API are served from the root of the Helpdock origin.
	 */
	public static function clean_address( string $address ): ?string {
		$address = trim( $address );
		// Converted before parsing, which can damage letters outside ASCII.
		if ( preg_match( '#^(https://)([^/?\#@:\[\]]*[^\x00-\x7F][^/?\#@:\[\]]*)(.*)$#is', $address, $found ) ) {
			$host = self::ascii_host( $found[2] );
			if ( null === $host ) {
				return null;
			}
			$address = $found[1] . $host . $found[3];
		}
		$parts = wp_parse_url( $address );
		if ( ! is_array( $parts ) || 'https' !== strtolower( $parts['scheme'] ?? '' ) || empty( $parts['host'] ) ) {
			return null;
		}
		if ( isset( $parts['user'] ) || isset( $parts['pass'] ) || ! preg_match( '/^[A-Za-z0-9.\-\[\]:]+$/', $parts['host'] ) ) {
			return null;
		}
		$port = isset( $parts['port'] ) && 443 !== $parts['port'] ? ':' . $parts['port'] : '';

		return 'https://' . strtolower( $parts['host'] ) . $port;
	}

	/** An internationalised host in the ASCII form a browser sends, or null. */
	public static function ascii_host( string $host ): ?string {
		$host = function_exists( 'mb_strtolower' ) ? mb_strtolower( $host, 'UTF-8' ) : strtolower( $host );
		try {
			return \WpOrg\Requests\IdnaEncoder::encode( $host );
		} catch ( \WpOrg\Requests\Exception $error ) {
			return null;
		}
	}

	/** The widget key is the brand id in the `data-brand` of the embed code. */
	public static function clean_widget_key( string $key ): ?string {
		$key = strtolower( trim( $key ) );

		return wp_is_uuid( $key ) ? $key : null;
	}

	/**
	 * Saves a submitted form. A blank secret keeps the saved one, which is never
	 * printed back, unless the address or key changed: it belongs to the old
	 * ones. An empty address and key switch the plugin off.
	 *
	 * @param array<string,mixed> $input Unslashed form fields.
	 * @return string|null `invalid_address`, `invalid_key`, `invalid_secret` or `not_allowed`; nothing is saved then.
	 */
	public static function save( #[\SensitiveParameter] array $input ): ?string {
		$address = trim( (string) ( $input['address'] ?? '' ) );
		$key     = trim( (string) ( $input['widget_key'] ?? '' ) );
		$secret  = trim( (string) ( $input['secret'] ?? '' ) );

		if ( '' !== $address || '' !== $key ) {
			$address = self::clean_address( $address );
			if ( null === $address ) {
				return 'invalid_address';
			}
			$key = self::clean_widget_key( $key );
			if ( null === $key ) {
				return 'invalid_key';
			}
		}
		// Printable ASCII without spaces, which every secret Helpdock issues is.
		if ( '' !== $secret && ! preg_match( '/^[\x21-\x7E]{1,200}$/', $secret ) ) {
			return 'invalid_secret';
		}
		$stored  = self::get();
		$changed = $address !== $stored['address'] || $key !== $stored['widget_key'];
		if ( $changed && ! self::may_change_connection() ) {
			return 'not_allowed';
		}

		// Dropped first, so that no moment pairs the old secret with a new address.
		if ( '' === $secret && ( $changed || ! empty( $input['remove_secret'] ) ) ) {
			delete_option( self::SECRET_OPTION );
		}
		update_option(
			self::OPTION,
			array(
				'address'          => $address,
				'widget_key'       => $key,
				'everywhere'       => ! empty( $input['everywhere'] ),
				'hide_at_checkout' => ! empty( $input['hide_at_checkout'] ),
				'site'             => Helpdock_Identity::site(),
			)
		);
		if ( '' !== $secret ) {
			// Not autoloaded: only the settings page and the identity route read it.
			update_option( self::SECRET_OPTION, $secret, false );
		}

		return null;
	}
}
