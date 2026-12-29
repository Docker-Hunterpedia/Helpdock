<?php
/**
 * The site name that is signed: taken at save time, and never guessed. A spoofed
 * `Host` under a `WP_HOME` built from it needs real HTTP: `tests/e2e/identity.php`.
 *
 * @package Helpdock
 */

class SigningSiteTest extends Helpdock_Test_Case {

	private const INPUT = array(
		'address'    => self::ADDRESS,
		'widget_key' => self::BRAND,
		'secret'     => self::SECRET,
		'everywhere' => '1',
	);

	public function set_up(): void {
		parent::set_up();
		if ( is_multisite() ) {
			$this->markTestSkipped( 'A network is named by its own address: MultisiteTest.' );
		}
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
	}

	private function page(): string {
		return get_echo( array( Helpdock_Admin::class, 'render' ) );
	}

	/** @return array<string,mixed>|string The signed payload, or the error code. */
	private function identity() {
		$answer = Helpdock_Frontend::identity();

		return is_wp_error( $answer ) ? $answer->get_error_code() : $answer->get_data()['payload'];
	}

	public function test_signs_the_name_stored_when_the_settings_were_saved(): void {
		$this->stand_in( self::answer( 200, array( 'result' => 'valid' ) ) );

		Helpdock_Admin::save( self::INPUT );

		$this->assertSame( 'example.org', Helpdock_Settings::get()['site'] );
		$this->assertSame( 'example.org', $this->identity()['site'] );
	}

	/** @return array<string,array{string}> */
	public function other_addresses(): array {
		return array(
			'the site moved'              => array( 'https://www.example.org' ),
			'a copy of the database runs' => array( 'https://staging.example.org' ),
		);
	}

	/** @dataProvider other_addresses */
	public function test_signs_nothing_at_another_address_until_somebody_saves( string $home ): void {
		$this->configure();
		$this->stand_in( self::answer( 200, array( 'result' => 'valid' ) ) );
		update_option( 'home', $home );
		$name = Helpdock_Identity::normalise_site( $home );

		$this->assertSame( 'helpdock_address_changed', $this->identity() );
		$this->assertStringContainsString( 'The address of this site changed', $this->page() );
		$this->assertStringContainsString( $name, $this->page() );

		Helpdock_Admin::save( array( 'secret' => '' ) + self::INPUT );

		$this->assertSame( $name, $this->identity()['site'] );
		$this->assertStringNotContainsString( 'The address of this site changed', $this->page() );
	}

	public function test_signs_nothing_for_settings_saved_without_a_name(): void {
		$this->configure();
		$settings = get_option( Helpdock_Settings::OPTION );
		unset( $settings['site'] );
		update_option( Helpdock_Settings::OPTION, $settings );

		$this->assertSame( 'helpdock_address_changed', $this->identity() );
		$this->assertStringContainsString( 'Save the settings to confirm', $this->page() );
	}
}
