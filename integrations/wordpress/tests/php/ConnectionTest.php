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

	public function test_reports_connected_when_helpdock_verifies_the_signature(): void {
		$this->stand_in( self::answer( 200, array( 'signedIdentity' => true ) ), self::answer( 201, array( 'verified' => true ) ) );

		$this->assertSame( 'connected', $this->check() );

		$this->assertSame( self::ADDRESS . '/api/widget/' . self::BRAND . '/session', $this->requests[1]['url'] );
		$this->assertSame( 'http://example.org', $this->requests[1]['args']['headers']['Origin'] );
		$identity = json_decode( $this->requests[1]['args']['body'], true )['identity'];
		// A fixed placeholder, never the administrator who pressed Save.
		$this->assertSame( 'wordpress-connection-check', $identity['payload']['user_id'] );
		$this->assertArrayNotHasKey( 'email', $identity['payload'] );
		$this->assertSame( Helpdock_Identity::sign( $identity['payload'], self::SECRET ), $identity['signature'] );
	}

	public function test_reports_a_wrong_secret_when_the_signature_is_not_verified(): void {
		$this->stand_in( self::answer( 200, array( 'signedIdentity' => true ) ), self::answer( 201, array( 'verified' => false ) ) );

		$this->assertSame( 'wrong_secret', $this->check() );
	}

	public function test_blames_the_clock_rather_than_the_secret_when_the_two_disagree(): void {
		$this->stand_in(
			self::answer( 200, array( 'signedIdentity' => true ) ),
			self::answer( 201, array( 'verified' => false ), time() - 3600 )
		);

		$this->assertSame( 'clock_skew', $this->check() );
	}

	/** @return array<string,array{array<string,mixed>|WP_Error,string,string}> */
	public function answers_that_stop_at_config(): array {
		return array(
			'no secret saved'   => array( self::answer( 200, array( 'signedIdentity' => true ) ), '', 'no_secret' ),
			'identity off'      => array( self::answer( 200, array( 'signedIdentity' => false ) ), self::SECRET, 'identity_off' ),
			'origin refused'    => array( self::refused( 403, 'origin_not_allowed' ), self::SECRET, 'origin' ),
			'unknown brand'     => array( self::refused( 404, 'unavailable' ), self::SECRET, 'unknown_key' ),
			'throttled'         => array( self::refused( 429, 'rate_limited' ), self::SECRET, 'rate_limited' ),
			'no answer'         => array( new WP_Error( 'http_request_failed', 'timeout' ), self::SECRET, 'unreachable' ),
			'some other server' => array( self::answer( 200, array( 'hello' => 'world' ) ), self::SECRET, 'unreachable' ),
		);
	}

	/** @dataProvider answers_that_stop_at_config */
	public function test_sends_no_signature_when_config_settles_it( $config, string $secret, string $expected ): void {
		$this->stand_in( $config );

		$this->assertSame( $expected, $this->check( $secret ) );
		$this->assertCount( 1, $this->requests );
	}
}
