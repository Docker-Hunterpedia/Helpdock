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

	/** The characters JavaScript's `String.prototype.trim` removes. */
	private const JS_SPACE = '[\x{0009}-\x{000D}\x{0020}\x{00A0}\x{1680}\x{2000}-\x{200A}\x{2028}\x{2029}\x{202F}\x{205F}\x{3000}\x{FEFF}]';

	/**
	 * @return array{user_id:string,email?:string,name:string,ts:int}
	 */
	public static function payload( string $user_id, string $email, string $name, int $ts ): array {
		$payload = array( 'user_id' => self::clean( $user_id ) );

		$email = self::clean( $email );
		// A cut address is somebody else's address, so a long one is left out.
		if ( '' !== $email && self::units( $email ) <= self::MAX_EMAIL_UNITS ) {
			$payload['email'] = $email;
		}

		$payload['name'] = self::clean( self::truncate( self::clean( $name ), self::MAX_NAME_UNITS ) );
		$payload['ts']   = $ts;

		return $payload;
	}

	/**
	 * Keys in the order user_id, email, name, ts; absent keys left out; the
	 * escaping of `JSON.stringify`, which leaves slashes, non-Latin letters and
	 * U+2028 as they are.
	 *
	 * @param array<string,mixed> $payload From `payload()`.
	 */
	public static function canonical_json( array $payload ): string {
		$ordered = array();
		foreach ( array( 'user_id', 'email', 'name', 'ts' ) as $key ) {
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
	public static function sign( array $payload, string $secret ): string {
		return hash_hmac( 'sha256', self::canonical_json( $payload ), $secret );
	}

	/** @return array{user_id:string,email?:string,name:string,ts:int} */
	public static function for_user( WP_User $user, int $ts ): array {
		// WordPress stores `&` in a display name as `&amp;`.
		return self::payload(
			(string) $user->ID,
			(string) $user->user_email,
			wp_specialchars_decode( (string) $user->display_name, ENT_QUOTES ),
			$ts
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
