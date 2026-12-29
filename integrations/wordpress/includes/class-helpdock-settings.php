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
	);

	/** @return array{address:string,widget_key:string,everywhere:bool,hide_at_checkout:bool} */
	public static function get(): array {
		$stored = get_option( self::OPTION, array() );

		return array_merge( self::DEFAULTS, is_array( $stored ) ? $stored : array() );
	}

	public static function secret(): string {
		return (string) get_option( self::SECRET_OPTION, '' );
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
		$parts = wp_parse_url( trim( $address ) );
		if ( ! is_array( $parts ) || 'https' !== strtolower( $parts['scheme'] ?? '' ) || empty( $parts['host'] ) ) {
			return null;
		}
		if ( isset( $parts['user'] ) || isset( $parts['pass'] ) || ! preg_match( '/^[A-Za-z0-9.\-\[\]:]+$/', $parts['host'] ) ) {
			return null;
		}
		$port = isset( $parts['port'] ) && 443 !== $parts['port'] ? ':' . $parts['port'] : '';

		return 'https://' . strtolower( $parts['host'] ) . $port;
	}

	/** The widget key is the brand id in the `data-brand` of the embed code. */
	public static function clean_widget_key( string $key ): ?string {
		$key = strtolower( trim( $key ) );

		return wp_is_uuid( $key ) ? $key : null;
	}

	/**
	 * Saves a submitted form. A blank secret keeps the saved one, which is never
	 * printed back. An empty address and key switch the plugin off.
	 *
	 * @param array<string,mixed> $input Unslashed form fields.
	 * @return string|null `invalid_address`, `invalid_key` or `invalid_secret`; nothing is saved then.
	 */
	public static function save( array $input ): ?string {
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

		update_option(
			self::OPTION,
			array(
				'address'          => $address,
				'widget_key'       => $key,
				'everywhere'       => ! empty( $input['everywhere'] ),
				'hide_at_checkout' => ! empty( $input['hide_at_checkout'] ),
			)
		);
		if ( '' !== $secret ) {
			// Not autoloaded: only the settings page and the identity route read it.
			update_option( self::SECRET_OPTION, $secret, false );
		}

		return null;
	}
}
