<?php
/**
 * The signed bytes.
 *
 * @package Helpdock
 */

class IdentityTest extends Helpdock_Test_Case {

	/** @return array<string,array{array<string,mixed>,string,string,string}> */
	public function vectors(): array {
		$file  = json_decode( file_get_contents( dirname( __DIR__ ) . '/vectors/identity.json' ), true );
		$cases = array();
		foreach ( $file['cases'] as $vector ) {
			$cases[ $vector['title'] ] = array( $vector['input'], $file['secret'], $vector['canonical'], $vector['signature'] );
		}

		return $cases;
	}

	/** @dataProvider vectors */
	public function test_signs_the_shared_vectors( array $input, string $secret, string $canonical, string $signature ): void {
		$payload = Helpdock_Identity::payload( $input['user_id'], $input['email'] ?? '', $input['name'], $input['ts'] );

		$this->assertSame( $canonical, Helpdock_Identity::canonical_json( $payload ) );
		$this->assertSame( $signature, Helpdock_Identity::sign( $payload, $secret ) );
	}

	public function test_cuts_a_long_name_at_200_utf16_units_without_splitting_a_character(): void {
		// 199 units, then an emoji that needs two.
		$payload = Helpdock_Identity::payload( '1', '', str_repeat( 'a', 199 ) . '🌸tail', 1 );

		$this->assertSame( str_repeat( 'a', 199 ), $payload['name'] );
	}

	public function test_leaves_out_an_email_too_long_for_helpdock(): void {
		$payload = Helpdock_Identity::payload( '1', str_repeat( 'a', 320 ) . '@x.io', 'A', 1 );

		$this->assertArrayNotHasKey( 'email', $payload );
	}

	public function test_signs_the_display_name_as_the_person_typed_it(): void {
		$user = self::factory()->user->create_and_get( array( 'display_name' => 'Omar & Sons' ) );
		// WordPress stores it escaped, which must not reach the agent.
		$this->assertSame( 'Omar &amp; Sons', $user->display_name );

		$this->assertSame( 'Omar & Sons', Helpdock_Identity::for_user( $user, 1 )['name'] );
	}
}
