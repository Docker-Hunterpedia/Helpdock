<?php
/**
 * What the settings page can truthfully say about the saved values.
 *
 * One request, to the widget's `identity/verify` route, which answers whether
 * Helpdock would believe this site's signature and writes nothing: no contact
 * and no visitor.
 *
 * @package Helpdock
 */

defined( 'ABSPATH' ) || exit;

final class Helpdock_Connection {

	/** A placeholder: never the person who pressed Save. */
	public const CHECK_USER_ID = 'wordpress-connection-check';

	/** Signs the check when no secret is saved, so that the address, key and origin are still tried. */
	private const NO_SECRET = 'no-secret-saved';

	private const MAX_RESPONSE_BYTES = 16384;

	/**
	 * @return string One of `connected`, `no_secret`, `disabled`, `wrong_secret`, `expired`,
	 *                `other_site`, `origin`, `unknown_key`, `rate_limited`, `unreachable`.
	 */
	public static function check( string $address, string $widget_key, #[\SensitiveParameter] string $secret ): string {
		$payload  = Helpdock_Identity::payload( self::CHECK_USER_ID, '', '', time(), Helpdock_Identity::site() );
		$response = wp_safe_remote_post(
			$address . '/api/widget/' . rawurlencode( $widget_key ) . '/identity/verify',
			array(
				'headers'             => array(
					'Origin'       => self::site_origin(),
					'Content-Type' => 'application/json',
				),
				'body'                => wp_json_encode(
					array(
						'identity' => array(
							'payload'   => $payload,
							'signature' => Helpdock_Identity::sign( $payload, '' === $secret ? self::NO_SECRET : $secret ),
						),
					)
				),
				'timeout'             => 5,
				'redirection'         => 0,
				'limit_response_size' => self::MAX_RESPONSE_BYTES,
			)
		);
		$status   = (int) wp_remote_retrieve_response_code( $response );
		$body     = json_decode( wp_remote_retrieve_body( $response ), true );
		if ( $status < 200 || $status > 299 ) {
			return self::refusal( $body );
		}

		$results = array(
			'valid'         => 'connected',
			'bad_signature' => 'wrong_secret',
			'expired'       => 'expired',
			'other_site'    => 'other_site',
			'disabled'      => 'disabled',
		);
		$result  = $results[ (string) ( $body['result'] ?? '' ) ] ?? 'unreachable';

		return '' === $secret && 'unreachable' !== $result ? 'no_secret' : $result;
	}

	/** The origin a browser sends from this site, which Helpdock must allow. */
	public static function site_origin(): string {
		$parts = wp_parse_url( home_url() );
		$port  = isset( $parts['port'] ) ? ':' . $parts['port'] : '';
		$host  = Helpdock_Settings::ascii_host( $parts['host'] ) ?? strtolower( $parts['host'] );

		return strtolower( $parts['scheme'] ) . '://' . $host . $port;
	}

	/** @param mixed $body The decoded JSON of an answer that was not 2xx. */
	private static function refusal( $body ): string {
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
