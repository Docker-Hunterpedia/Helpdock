<?php
/**
 * The signed identity, byte for byte what Helpdock verifies.
 *
 * Helpdock parses the payload (trimming each string as JavaScript does and
 * counting length in UTF-16 units), serialises it again as
 * `canonicalIdentityJson` and compares the HMAC. So the plugin must trim and
 * truncate the same way before signing. `tests/vectors/identity.json` is tested
 * on both sides.
 *
 * @package Helpdock
 */

defined( 'ABSPATH' ) || exit;

final class Helpdock_Identity {

	private const MAX_EMAIL_UNITS = 320;
	private const MAX_NAME_UNITS  = 200;
	private const MAX_SITE_UNITS  = 255;

	/** The characters JavaScript's `String.prototype.trim` removes. */
	private const JS_SPACE = '[\x{0009}-\x{000D}\x{0020}\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]';

	/**
	 * @param string $site From `site()`; left out when empty.
	 * @return array{user_id:string,email?:string,name:string,ts:int,site?:string}
	 */
	public static function payload( string $user_id, string $email, string $name, int $ts, string $site = '' ): array {
		$payload = array( 'user_id' => self::clean( $user_id ) );

		$email = self::clean( $email );
		// A cut address is somebody else's address, so a long one is left out.
		if ( '' !== $email && self::units( $email ) <= self::MAX_EMAIL_UNITS ) {
			$payload['email'] = $email;
		}

		$payload['name'] = self::clean( self::truncate( self::clean( $name ), self::MAX_NAME_UNITS ) );
		$payload['ts']   = $ts;
		if ( '' !== $site ) {
			$payload['site'] = $site;
		}

		return $payload;
	}

	/**
	 * Keys in the order user_id, email, name, ts, site; absent keys left out; the
	 * escaping of `JSON.stringify`, which leaves slashes, non-Latin letters and
	 * U+2028 as they are.
	 *
	 * @param array<string,mixed> $payload From `payload()`.
	 */
	public static function canonical_json( array $payload ): string {
		$ordered = array();
		foreach ( array( 'user_id', 'email', 'name', 'ts', 'site' ) as $key ) {
			if ( array_key_exists( $key, $payload ) ) {
				$ordered[ $key ] = $payload[ $key ];
			}
		}

		return (string) json_encode( // phpcs:ignore -- wp_json_encode cannot be trusted to keep the bytes.
			$ordered,
			JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_LINE_TERMINATORS
		);
	}

	/** @param array<string,mixed> $payload From `payload()`. */
	public static function sign( array $payload, #[\SensitiveParameter] string $secret ): string {
		return hash_hmac( 'sha256', self::canonical_json( $payload ), $secret );
	}

	/**
	 * Which website signs, so that another one numbering its users alike is not
	 * believed for the same brand. A multisite network is one website, because
	 * its sites share their users. Read past the `home_url` and `option_home`
	 * filters: a language plugin changes those from page to page.
	 */
	public static function site(): string {
		global $wpdb;
		if ( is_multisite() ) {
			$network = get_network( get_main_network_id() );
			$home    = $network->domain . $network->path;
		} elseif ( defined( 'WP_HOME' ) && WP_HOME ) {
			$home = (string) WP_HOME;
		} else {
			// phpcs:ignore WordPress.DB.DirectDatabaseQuery -- get_option is what plugins filter.
			$home = (string) $wpdb->get_var( "SELECT option_value FROM {$wpdb->options} WHERE option_name = 'home'" );
		}

		return self::normalise_site( $home );
	}

	/** A home address as `signedSiteSchema` accepts it: `host[:port][/path]`. */
	public static function normalise_site( string $home ): string {
		$home  = preg_replace( array( '#^\s*(?:[a-z][a-z0-9+.\-]*:)?//#i', '/[?#].*$/s' ), '', trim( $home ) );
		$parts = explode( '/', (string) $home, 2 );
		$host  = preg_replace( '/:(?:80|443)$/', '', $parts[0] );
		$host  = function_exists( 'mb_strtolower' ) ? mb_strtolower( $host, 'UTF-8' ) : strtolower( $host );
		$path  = implode( '/', array_filter( explode( '/', $parts[1] ?? '' ), 'strlen' ) );
		$path  = preg_replace_callback(
			'/[\s\x00-\x1F\x7F\\\\]/u',
			static fn ( array $found ): string => rawurlencode( $found[0] ),
			$path
		);
		$site  = '' === $path ? $host : $host . '/' . $path;

		return rtrim( self::truncate( $site, self::MAX_SITE_UNITS ), '/' );
	}

	/**
	 * @param string $site From `Helpdock_Settings::signing_site()`.
	 * @return array{user_id:string,email?:string,name:string,ts:int,site?:string}
	 */
	public static function for_user( WP_User $user, int $ts, string $site ): array {
		// WordPress stores `&` in a display name as `&amp;`.
		return self::payload(
			(string) $user->ID,
			(string) $user->user_email,
			wp_specialchars_decode( (string) $user->display_name, ENT_QUOTES ),
			$ts,
			$site
		);
	}

	private static function clean( string $value ): string {
		$value = wp_check_invalid_utf8( $value, true );

		return (string) preg_replace( '/^' . self::JS_SPACE . '+|' . self::JS_SPACE . '+$/u', '', $value );
	}

	/** Length as JavaScript counts it: two for a character outside the BMP. */
	private static function units( string $value ): int {
		return (int) preg_match_all( '/./su', $value ) + (int) preg_match_all( '/[\x{10000}-\x{10FFFF}]/u', $value );
	}

	private static function truncate( string $value, int $max ): string {
		if ( self::units( $value ) <= $max ) {
			return $value;
		}
		$kept  = '';
		$units = 0;
		foreach ( (array) preg_split( '//u', $value, -1, PREG_SPLIT_NO_EMPTY ) as $character ) {
			$units += self::units( $character );
			if ( $units > $max ) {
				break;
			}
			$kept .= $character;
		}

		return $kept;
	}
}
