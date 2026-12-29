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
		$payload = Helpdock_Identity::payload( $input['user_id'], $input['email'] ?? '', $input['name'], $input['ts'], $input['site'] ?? '' );

		$this->assertSame( $canonical, Helpdock_Identity::canonical_json( $payload ) );
		$this->assertSame( $signature, Helpdock_Identity::sign( $payload, $secret ) );
	}

	/** @return array<string,array{string,string}> */
	public function home_addresses(): array {
		return array(
			'scheme and slash'  => array( 'https://Shop.Example.com/', 'shop.example.com' ),
			'default port'      => array( 'http://shop.example.com:80', 'shop.example.com' ),
			'port and path'     => array( 'https://example.com:8443/Blog//shop/', 'example.com:8443/Blog/shop' ),
			'non-latin path'    => array( 'https://example.com/متجر', 'example.com/متجر' ),
			'non-latin host'    => array( 'https://MÜNCHEN.example', 'münchen.example' ),
			'space in the path' => array( 'https://example.com/my shop', 'example.com/my%20shop' ),
			'query and anchor'  => array( 'https://example.com/?lang=ar#top', 'example.com' ),
			'too long'          => array( 'https://example.com/' . str_repeat( 'a', 300 ), 'example.com/' . str_repeat( 'a', 243 ) ),
		);
	}

	/** @dataProvider home_addresses */
	public function test_writes_a_home_address_as_helpdock_accepts_it( string $home, string $site ): void {
		$this->assertSame( $site, Helpdock_Identity::normalise_site( $home ) );
	}

	public function test_names_the_same_site_whatever_a_language_plugin_does_to_home_url(): void {
		if ( is_multisite() ) {
			$this->markTestSkipped( 'A network is named by its own address.' );
		}
		$user = self::factory()->user->create_and_get();
		foreach ( array( 'home_url', 'option_home', 'pre_option_home' ) as $filter ) {
			add_filter( $filter, static fn () => 'https://ar.example.org/ar' );
		}

		$this->assertSame( 'example.org', Helpdock_Identity::for_user( $user, 1 )['site'] );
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
