<?php
/**
 * A network: who may change the connection, and which site signs. Run by
 * `bin/test.sh` in a second pass with `WP_MULTISITE=1`.
 *
 * @package Helpdock
 */

class MultisiteTest extends Helpdock_Test_Case {

	private const SAVED = array(
		'address'    => self::ADDRESS,
		'widget_key' => self::BRAND,
		'secret'     => '',
		'everywhere' => '1',
	);

	public function set_up(): void {
		parent::set_up();
		if ( ! is_multisite() ) {
			$this->markTestSkipped( 'Needs a network.' );
		}
		$this->configure();
		$this->stand_in( self::answer( 200, array( 'result' => 'valid' ) ) );
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
	}

	/** @return array<string,array{array<string,string>}> */
	public function changes(): array {
		return array(
			'address'     => array( array( 'address' => 'https://evil.example.net' ) ),
			'widget key'  => array( array( 'widget_key' => '0192c3f0-7a2b-7c11-9d0e-0123456789ac' ) ),
			'switch off'  => array( array( 'address' => '', 'widget_key' => '' ) ),
		);
	}

	/** @dataProvider changes */
	public function test_refuses_a_site_administrator_another_connection( array $change ): void {
		$this->assertFalse( current_user_can( 'unfiltered_html' ) );
		$before = Helpdock_Settings::get();

		Helpdock_Admin::save( $change + self::SAVED );

		$this->assertSame( $before, Helpdock_Settings::get() );
		$this->assertSame( self::SECRET, Helpdock_Settings::secret() );
		$this->assertSame( array(), $this->requests );
		$this->assertStringContainsString( 'Only a network administrator can change', get_echo( array( Helpdock_Admin::class, 'render' ) ) );
	}

	public function test_lets_a_site_administrator_change_everything_else_with_the_fields_read_only(): void {
		Helpdock_Admin::save( array( 'everywhere' => '' ) + self::SAVED );

		$this->assertFalse( Helpdock_Settings::get()['everywhere'] );
		$html = get_echo( array( Helpdock_Admin::class, 'render' ) );
		$this->assertMatchesRegularExpression( '/id="helpdock-address"[^>]*readonly/', $html );
		$this->assertMatchesRegularExpression( '/id="helpdock-key"[^>]*readonly/', $html );
	}

	public function test_lets_a_super_administrator_change_the_connection(): void {
		grant_super_admin( get_current_user_id() );

		Helpdock_Admin::save( array( 'address' => 'https://other.example.com' ) + self::SAVED );

		$this->assertSame( 'https://other.example.com', Helpdock_Settings::get()['address'] );
		$this->assertDoesNotMatchRegularExpression( '/id="helpdock-address"[^>]*readonly/', get_echo( array( Helpdock_Admin::class, 'render' ) ) );
		revoke_super_admin( get_current_user_id() );
	}

	public function test_stores_and_signs_the_network_name_when_a_site_administrator_saves(): void {
		$other = self::factory()->blog->create( array( 'domain' => 'example.org', 'path' => '/third/' ) );
		switch_to_blog( $other );
		$this->configure();

		Helpdock_Admin::save( self::SAVED );

		$this->assertSame( 'example.org', Helpdock_Settings::get()['site'] );
		$this->assertSame( 'example.org', Helpdock_Settings::signing_site() );
		restore_current_blog();
	}

	public function test_signs_nothing_once_the_network_has_another_name(): void {
		$this->configure( self::SECRET, array( 'site' => 'old.example.org' ) );

		$this->assertNull( Helpdock_Settings::signing_site() );
		$this->assertSame( 'helpdock_address_changed', Helpdock_Frontend::identity()->get_error_code() );
	}

	public function test_signs_the_network_address_on_every_site_of_it(): void {
		$other = self::factory()->blog->create( array( 'domain' => 'example.org', 'path' => '/second/' ) );
		$main  = Helpdock_Identity::site();

		switch_to_blog( $other );
		$there = Helpdock_Identity::site();
		restore_current_blog();

		$this->assertSame( 'example.org', $main );
		$this->assertSame( $main, $there );
	}
}
