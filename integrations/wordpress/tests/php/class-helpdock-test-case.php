<?php
/**
 * Shared set-up: saved settings and a stand-in Helpdock behind `pre_http_request`.
 *
 * @package Helpdock
 */

abstract class Helpdock_Test_Case extends WP_UnitTestCase {

	protected const ADDRESS = 'https://support.example.com';
	protected const BRAND   = '0192c3f0-7a2b-7c11-9d0e-0123456789ab';
	protected const SECRET  = 'hdws_a-test-secret';

	/** @var array<int,array{url:string,args:array<string,mixed>}> */
	protected array $requests = array();

	/** Saves the options directly, so that no request is made. */
	protected function configure( string $secret = self::SECRET, array $overrides = array() ): void {
		update_option(
			Helpdock_Settings::OPTION,
			$overrides + array(
				'address'          => self::ADDRESS,
				'widget_key'       => self::BRAND,
				'everywhere'       => true,
				'hide_at_checkout' => false,
				'site'             => 'example.org',
			)
		);
		update_option( Helpdock_Settings::SECRET_OPTION, $secret, false );
	}

	/**
	 * Answers every outgoing request.
	 *
	 * @param array<string,mixed>|WP_Error $response Helpdock's answer.
	 */
	protected function stand_in( $response ): void {
		add_filter(
			'pre_http_request',
			function ( $pre, $args, $url ) use ( $response ) {
				$this->requests[] = array(
					'url'  => $url,
					'args' => $args,
				);

				return $response;
			},
			10,
			3
		);
	}

	/** @return array<string,mixed> */
	protected static function answer( int $status, array $body ): array {
		return array(
			'response' => array( 'code' => $status ),
			'headers'  => array(),
			'body'     => wp_json_encode( $body ),
			'cookies'  => array(),
		);
	}

	/** @return array<string,mixed> */
	protected static function refused( int $status, string $reason ): array {
		return self::answer( $status, array( 'error' => array( 'widget' => array( 'reason' => $reason ) ) ) );
	}
}
