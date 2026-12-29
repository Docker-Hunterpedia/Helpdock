<?php
/**
 * What the settings page can truthfully say about the saved values.
 *
 * Helpdock has no "test my secret" route. The public widget routes do answer
 * it: `config` says whether the brand accepts signed identities, and `session`
 * answers `verified` for a signed one. A right secret leaves one contact named
 * "WordPress connection check" in the brand, reused by later checks.
 *
 * @package Helpdock
 */

defined( 'ABSPATH' ) || exit;

final class Helpdock_Connection {

	public const CHECK_USER_ID = 'wordpress-connection-check';
	public const CHECK_NAME    = 'WordPress connection check';

	/** How far Helpdock lets a signature's time be from its own. */
	private const WINDOW_SECONDS = 300;

	/**
	 * @return string One of `connected`, `no_secret`, `identity_off`, `wrong_secret`,
	 *                `clock_skew`, `origin`, `unknown_key`, `rate_limited`, `unreachable`.
	 */
	public static function check( string $address, string $widget_key, string $secret ): string {
		$base    = $address . '/api/widget/' . rawurlencode( $widget_key );
		$headers = array( 'Origin' => self::site_origin() );

		$config = wp_safe_remote_get(
			$base . '/config?locale=en',
			array(
				'headers'     => $headers,
				'timeout'     => 5,
				'redirection' => 0,
			)
		);
		$body   = self::body( $config );
		if ( null === $body || ! isset( $body['signedIdentity'] ) ) {
			return self::refusal( $config );
		}
		if ( '' === $secret ) {
			return 'no_secret';
		}
		if ( true !== $body['signedIdentity'] ) {
			return 'identity_off';
		}

		return self::check_secret( $base, $headers, $secret );
	}

	/**
	 * Signs the placeholder identity and asks whether Helpdock believes it.
	 *
	 * @param array<string,string> $headers Sent with the request.
	 */
	private static function check_secret( string $base, array $headers, string $secret ): string {
		$payload = Helpdock_Identity::payload( self::CHECK_USER_ID, '', self::CHECK_NAME, time() );
		$session = wp_safe_remote_post(
			$base . '/session',
			array(
				'headers'     => $headers + array( 'Content-Type' => 'application/json' ),
				'body'        => wp_json_encode(
					array(
						'identity' => array(
							'payload'   => $payload,
							'signature' => Helpdock_Identity::sign( $payload, $secret ),
						),
					)
				),
				'timeout'     => 5,
				'redirection' => 0,
			)
		);
		$body    = self::body( $session );
		if ( null === $body || ! isset( $body['verified'] ) ) {
			return self::refusal( $session );
		}
		if ( true === $body['verified'] ) {
			return 'connected';
		}

		// A refused signature and a stale one look the same, so rule the clock out.
		$server_time = strtotime( (string) wp_remote_retrieve_header( $session, 'date' ) );

		return false !== $server_time && abs( time() - $server_time ) > self::WINDOW_SECONDS
			? 'clock_skew'
			: 'wrong_secret';
	}

	/** The origin a browser sends from this site, which Helpdock must allow. */
	public static function site_origin(): string {
		$parts = wp_parse_url( home_url() );
		$port  = isset( $parts['port'] ) ? ':' . $parts['port'] : '';

		return strtolower( $parts['scheme'] . '://' . $parts['host'] ) . $port;
	}

	/**
	 * @param array<string,mixed>|WP_Error $response From the HTTP API.
	 * @return array<string,mixed>|null The JSON of a 2xx answer.
	 */
	private static function body( $response ): ?array {
		$status = (int) wp_remote_retrieve_response_code( $response );
		if ( $status < 200 || $status > 299 ) {
			return null;
		}
		$body = json_decode( wp_remote_retrieve_body( $response ), true );

		return is_array( $body ) ? $body : null;
	}

	/** @param array<string,mixed>|WP_Error $response From the HTTP API. */
	private static function refusal( $response ): string {
		$body = json_decode( wp_remote_retrieve_body( $response ), true );

		switch ( $body['error']['widget']['reason'] ?? '' ) {
			case 'origin_not_allowed':
				return 'origin';
			case 'unavailable':
				return 'unknown_key';
			case 'rate_limited':
				return 'rate_limited';
			default:
				return 'unreachable';
		}
	}
}
