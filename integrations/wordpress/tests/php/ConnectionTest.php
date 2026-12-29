<?php
/**
 * What saving the settings asks Helpdock, and what it concludes.
 *
 * @package Helpdock
 */

class ConnectionTest extends Helpdock_Test_Case {

	private function check( string $secret = self::SECRET ): string {
		return Helpdock_Connection::check( self::ADDRESS, self::BRAND, $secret );
	}

	public function test_asks_the_verify_route_once_and_nothing_else(): void {
		$this->stand_in( self::answer( 200, array( 'result' => 'valid' ) ) );

		$this->assertSame( 'connected', $this->check() );

		$this->assertCount( 1, $this->requests );
		$this->assertSame( self::ADDRESS . '/api/widget/' . self::BRAND . '/identity/verify', $this->requests[0]['url'] );
		$args = $this->requests[0]['args'];
		$this->assertSame( 'POST', $args['method'] );
		$this->assertSame( 'http://example.org', $args['headers']['Origin'] );
		$identity = json_decode( $args['body'], true )['identity'];
		// A placeholder, never the administrator who pressed Save.
		$this->assertSame( 'wordpress-connection-check', $identity['payload']['user_id'] );
		$this->assertArrayNotHasKey( 'email', $identity['payload'] );
		$this->assertSame( 'example.org', $identity['payload']['site'] );
		$this->assertSame( Helpdock_Identity::sign( $identity['payload'], self::SECRET ), $identity['signature'] );
	}

	public function test_refuses_private_addresses_redirects_and_long_answers(): void {
		$this->stand_in( self::answer( 200, array( 'result' => 'valid' ) ) );

		$this->check();

		$args = $this->requests[0]['args'];
		// Set by `wp_safe_remote_*` and by nothing else here.
		$this->assertTrue( $args['reject_unsafe_urls'] );
		$this->assertSame( 0, $args['redirection'] );
		$this->assertSame( 16384, $args['limit_response_size'] );
	}

	/** @return array<string,array{array<string,mixed>|WP_Error,string,string}> */
	public function answers(): array {
		$result = static fn ( string $result ): array => self::answer( 200, array( 'result' => $result ) );

		return array(
			'wrong secret'            => array( $result( 'bad_signature' ), self::SECRET, 'wrong_secret' ),
			'clock'                   => array( $result( 'expired' ), self::SECRET, 'expired' ),
			'another site signs'      => array( $result( 'other_site' ), self::SECRET, 'other_site' ),
			'identity off'            => array( $result( 'disabled' ), self::SECRET, 'disabled' ),
			'no secret saved'         => array( $result( 'bad_signature' ), '', 'no_secret' ),
			'no secret, identity off' => array( $result( 'disabled' ), '', 'no_secret' ),
			'origin refused'          => array( self::refused( 403, 'origin_not_allowed' ), self::SECRET, 'origin' ),
			'unknown brand'           => array( self::refused( 404, 'unavailable' ), self::SECRET, 'unknown_key' ),
			'throttled'               => array( self::refused( 429, 'rate_limited' ), self::SECRET, 'rate_limited' ),
			'no answer'               => array( new WP_Error( 'http_request_failed', 'timeout' ), self::SECRET, 'unreachable' ),
			'some other server'       => array( self::answer( 200, array( 'hello' => 'world' ) ), '', 'unreachable' ),
		);
	}

	/** @dataProvider answers */
	public function test_names_what_helpdock_answered( $answer, string $secret, string $expected ): void {
		$this->stand_in( $answer );

		$this->assertSame( $expected, $this->check( $secret ) );
		$this->assertNotNull( Helpdock_Admin::notice( $expected ) );
	}

	public function test_sends_the_origin_of_an_internationalised_site_as_a_browser_would(): void {
		update_option( 'home', 'https://Bücher.example/shop' );

		$this->assertSame( 'https://xn--bcher-kva.example', Helpdock_Connection::site_origin() );
	}
}
