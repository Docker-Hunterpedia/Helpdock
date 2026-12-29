<?php
/**
 * The settings page: who may save, what is stored and what is printed.
 *
 * @package Helpdock
 */

class AdminTest extends Helpdock_Test_Case {

	private const INPUT = array(
		'address'    => ' https://Support.Example.com/some/path ',
		'widget_key' => self::BRAND,
		'secret'     => self::SECRET,
		'everywhere' => '1',
	);

	public function tear_down(): void {
		unload_textdomain( 'helpdock' );
		unset( $_REQUEST['_wpnonce'], $_POST['helpdock'] );
		parent::tear_down();
	}

	private function page(): string {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		return get_echo( array( Helpdock_Admin::class, 'render' ) );
	}

	public function test_saves_the_origin_and_keeps_the_secret_out_of_autoload(): void {
		global $wpdb;
		$this->stand_in( self::answer( 200, array( 'signedIdentity' => true ) ), self::answer( 201, array( 'verified' => true ) ) );

		Helpdock_Admin::save( self::INPUT );

		$this->assertSame( self::ADDRESS, Helpdock_Settings::get()['address'] );
		$this->assertSame( self::SECRET, Helpdock_Settings::secret() );
		$this->assertSame( 'connected', get_option( Helpdock_Settings::STATUS_OPTION ) );
		$autoload = $wpdb->get_var( $wpdb->prepare( "SELECT autoload FROM {$wpdb->options} WHERE option_name = %s", Helpdock_Settings::SECRET_OPTION ) );
		$this->assertContains( $autoload, array( 'no', 'off' ) );
	}

	public function test_keeps_the_saved_secret_when_the_field_is_left_blank_and_never_prints_it(): void {
		$this->stand_in( self::answer( 200, array( 'signedIdentity' => true ) ), self::answer( 201, array( 'verified' => true ) ) );
		Helpdock_Admin::save( self::INPUT );

		Helpdock_Admin::save( array( 'secret' => '' ) + self::INPUT );

		$this->assertSame( self::SECRET, Helpdock_Settings::secret() );
		$html = $this->page();
		$this->assertStringNotContainsString( self::SECRET, $html );
		$this->assertStringContainsString( 'placeholder="••••••••••••"', $html );
		$this->assertStringContainsString( 'Connected to Helpdock. The chat is on your site.', $html );
	}

	/** @return array<string,array{array<string,string>,string}> */
	public function invalid_input(): array {
		return array(
			'http address'     => array( array( 'address' => 'http://support.example.com' ), 'invalid_address' ),
			'script address'   => array( array( 'address' => 'javascript:alert(1)' ), 'invalid_address' ),
			'credentials'      => array( array( 'address' => 'https://a:b@support.example.com' ), 'invalid_address' ),
			'not a brand id'   => array( array( 'widget_key' => '"><script>' ), 'invalid_key' ),
			'secret with space' => array( array( 'secret' => 'two words' ), 'invalid_secret' ),
		);
	}

	/** @dataProvider invalid_input */
	public function test_saves_and_sends_nothing_when_a_field_is_invalid( array $change, string $code ): void {
		$this->stand_in( new WP_Error( 'unexpected', 'no request should be made' ) );

		$this->assertSame( $code, Helpdock_Settings::save( $change + self::INPUT ) );

		$this->assertFalse( get_option( Helpdock_Settings::OPTION ) );
		$this->assertSame( '', Helpdock_Settings::secret() );
		$this->assertSame( array(), $this->requests );
	}

	public function test_says_what_was_wrong_and_keeps_what_was_typed(): void {
		$this->stand_in( new WP_Error( 'unexpected', 'no request should be made' ) );
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		Helpdock_Admin::save( array( 'address' => 'http://typed.example.com' ) + self::INPUT );
		$html = get_echo( array( Helpdock_Admin::class, 'render' ) );

		$this->assertStringContainsString( 'Nothing was saved.', $html );
		$this->assertStringContainsString( 'value="http://typed.example.com"', $html );
		$this->assertStringNotContainsString( self::SECRET, $html );
	}

	public function test_sends_nothing_when_the_address_is_cleared(): void {
		$this->configure();
		$this->stand_in( new WP_Error( 'unexpected', 'no request should be made' ) );

		Helpdock_Admin::save( array( 'address' => '', 'widget_key' => '' ) );

		$this->assertFalse( Helpdock_Settings::is_configured() );
		$this->assertSame( array(), $this->requests );
	}

	public function test_refuses_a_save_from_somebody_who_may_not_manage_the_site(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'editor' ) ) );
		$_REQUEST['_wpnonce'] = wp_create_nonce( 'helpdock_save' );
		$_POST['helpdock']    = self::INPUT;

		$this->expectException( WPDieException::class );
		$this->expectExceptionMessage( 'not allowed' );
		Helpdock_Admin::handle_save();
	}

	public function test_refuses_a_save_without_a_valid_nonce(): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );
		$_REQUEST['_wpnonce'] = 'forged';
		$_POST['helpdock']    = self::INPUT;

		$this->expectException( WPDieException::class );
		Helpdock_Admin::handle_save();
	}

	public function test_shows_the_wrong_secret_notice(): void {
		$this->configure();
		update_option( Helpdock_Settings::STATUS_OPTION, 'wrong_secret' );

		$html = $this->page();

		$this->assertStringContainsString( 'notice-error', $html );
		$this->assertStringContainsString( 'The signing secret is not right.', $html );
	}

	public function test_shows_no_notice_the_first_time(): void {
		$this->assertStringNotContainsString( 'class="notice', $this->page() );
	}

	public function test_has_an_arabic_translation_for_every_string(): void {
		$this->assertTrue( load_textdomain( 'helpdock', dirname( __DIR__, 2 ) . '/languages/helpdock-ar.mo', 'ar' ) );
		$mo      = new MO();
		$mo->import_from_file( dirname( __DIR__, 2 ) . '/languages/helpdock-ar.mo' );
		$strings = array();
		foreach ( glob( dirname( __DIR__, 2 ) . '/includes/*.php' ) as $file ) {
			preg_match_all( "/(?:__|esc_html__|esc_html_e)\(\s*'((?:[^'\\\\]|\\\\.)*)',\s*'helpdock'/", file_get_contents( $file ), $found );
			$strings = array_merge( $strings, $found[1] );
		}

		$this->assertGreaterThan( 20, count( $strings ) );
		$missing = array_filter( array_unique( $strings ), static fn ( $text ) => ! isset( $mo->entries[ $text ] ) );
		$this->assertSame( array(), array_values( $missing ) );
	}

	public function test_uninstall_removes_every_option_including_the_secret(): void {
		$this->configure();
		update_option( Helpdock_Settings::STATUS_OPTION, 'connected' );
		defined( 'WP_UNINSTALL_PLUGIN' ) || define( 'WP_UNINSTALL_PLUGIN', 'helpdock/helpdock.php' );

		require dirname( __DIR__, 2 ) . '/uninstall.php';

		$this->assertFalse( get_option( Helpdock_Settings::OPTION ) );
		$this->assertFalse( get_option( Helpdock_Settings::SECRET_OPTION ) );
		$this->assertFalse( get_option( Helpdock_Settings::STATUS_OPTION ) );
	}
}
