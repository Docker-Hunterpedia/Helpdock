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
		$this->stand_in( self::answer( 200, array( 'result' => 'valid' ) ) );

		Helpdock_Admin::save( self::INPUT );

		$this->assertSame( self::ADDRESS, Helpdock_Settings::get()['address'] );
		$this->assertSame( self::SECRET, Helpdock_Settings::secret() );
		$this->assertSame( 'connected', get_option( Helpdock_Settings::STATUS_OPTION ) );
		$autoload = $wpdb->get_var( $wpdb->prepare( "SELECT autoload FROM {$wpdb->options} WHERE option_name = %s", Helpdock_Settings::SECRET_OPTION ) );
		$this->assertContains( $autoload, array( 'no', 'off' ) );
	}

	public function test_keeps_the_saved_secret_when_the_field_is_left_blank_and_never_prints_it(): void {
		$this->stand_in( self::answer( 200, array( 'result' => 'valid' ) ) );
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

	/** @return array<string,array{array<string,string>}> */
	public function other_connections(): array {
		return array(
			'another address' => array( array( 'address' => 'https://other.example.com' ) ),
			'another key'     => array( array( 'widget_key' => '0192c3f0-7a2b-7c11-9d0e-0123456789ac' ) ),
		);
	}

	/** @dataProvider other_connections */
	public function test_drops_the_secret_when_the_connection_changes( array $change ): void {
		$this->configure();
		$this->stand_in( self::answer( 200, array( 'result' => 'bad_signature' ) ) );

		Helpdock_Admin::save( $change + array( 'secret' => '' ) + self::INPUT );

		$this->assertSame( '', Helpdock_Settings::secret() );
		$this->assertSame( 'no_secret', get_option( Helpdock_Settings::STATUS_OPTION ) );
		// Nothing signed with the old secret went to the new place.
		$identity = json_decode( $this->requests[0]['args']['body'], true )['identity'];
		$this->assertNotSame( Helpdock_Identity::sign( $identity['payload'], self::SECRET ), $identity['signature'] );
	}

	public function test_keeps_a_secret_submitted_with_the_new_connection(): void {
		$this->configure();

		Helpdock_Settings::save( array( 'address' => 'https://other.example.com', 'secret' => 'hdws_the-new-one' ) + self::INPUT );

		$this->assertSame( 'hdws_the-new-one', Helpdock_Settings::secret() );
	}

	public function test_removes_the_secret_when_asked(): void {
		$this->configure();
		$this->assertStringContainsString( 'name="helpdock[remove_secret]"', $this->page() );

		Helpdock_Settings::save( array( 'secret' => '', 'remove_secret' => '1' ) + self::INPUT );

		$this->assertSame( '', Helpdock_Settings::secret() );
		$this->assertStringNotContainsString( 'helpdock[remove_secret]', $this->page() );
	}

	/** @return array<string,array{string,string}> */
	public function typed_fields(): array {
		return array(
			'address' => array( 'address', 'helpdock-address' ),
			'key'     => array( 'widget_key', 'helpdock-key' ),
		);
	}

	/** @dataProvider typed_fields */
	public function test_escapes_a_typed_value_it_shows_again( string $field, string $id ): void {
		wp_set_current_user( self::factory()->user->create( array( 'role' => 'administrator' ) ) );

		Helpdock_Admin::save( array( $field => '"><script>alert(1)</script>' ) + self::INPUT );
		$html = get_echo( array( Helpdock_Admin::class, 'render' ) );

		$this->assertStringNotContainsString( '"><script', $html );
		// sanitize_text_field takes the tag; the quote and bracket must not end the attribute.
		$this->assertMatchesRegularExpression( '/id="' . $id . '"[^>]*value="&quot;&gt;"/', $html );
	}

	public function test_escapes_a_stored_value(): void {
		$this->configure( self::SECRET, array( 'address' => '"><script>alert(1)</script>', 'widget_key' => '"><script>alert(2)</script>' ) );

		$html = $this->page();

		$this->assertStringNotContainsString( '<script>', $html );
		$this->assertStringContainsString( '&quot;&gt;&lt;script&gt;alert(1)', $html );
		$this->assertStringContainsString( '&quot;&gt;&lt;script&gt;alert(2)', $html );
	}

	public function test_takes_an_internationalised_address_in_the_form_a_browser_sends(): void {
		$this->assertSame( 'https://xn--bcher-kva.example:8443', Helpdock_Settings::clean_address( 'https://Bücher.example:8443/path' ) );
		$this->assertSame( 'https://xn--mgbh0fb.xn--kgbechtv', Helpdock_Settings::clean_address( 'https://مثال.إختبار' ) );
		$this->assertNull( Helpdock_Settings::clean_address( 'http://bücher.example' ) );
	}

	public function test_links_orders_to_the_connected_systems_screen(): void {
		$this->configure();

		$this->assertStringContainsString( 'href="' . self::ADDRESS . '/settings/brand/connections"', $this->page() );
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
