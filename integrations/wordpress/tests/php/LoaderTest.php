<?php
/**
 * What a public page carries, with WooCommerce active.
 *
 * @package Helpdock
 */

class LoaderTest extends Helpdock_Test_Case {

	public function set_up(): void {
		parent::set_up();
		// A registry of its own, so that nothing is already marked as printed.
		$GLOBALS['wp_scripts'] = new WP_Scripts();
	}

	private function printed(): string {
		do_action( 'wp_enqueue_scripts' );

		$head = get_echo( 'wp_print_head_scripts' );

		return $head . get_echo( 'wp_print_footer_scripts' );
	}

	public function test_loads_nothing_before_the_address_is_saved(): void {
		$this->go_to( home_url( '/' ) );

		$this->assertStringNotContainsString( 'helpdock', strtolower( $this->printed() ) );
	}

	public function test_prints_the_same_page_for_a_customer_as_for_anybody(): void {
		$this->configure();
		$user = self::factory()->user->create_and_get(
			array(
				'role'         => 'customer',
				'user_email'   => 'private@example.com',
				'display_name' => 'Private Person',
			)
		);
		wp_set_current_user( 0 );
		$anonymous = Helpdock_Frontend::loader_config();
		wp_set_current_user( $user->ID );
		$this->go_to( home_url( '/' ) );

		$this->assertSame( $anonymous, Helpdock_Frontend::loader_config() );
		$html = $this->printed();
		$this->assertStringContainsString( 'helpdockConfig', $html );
		$this->assertStringNotContainsString( 'private@example.com', $html );
		$this->assertStringNotContainsString( 'Private Person', $html );
		$this->assertStringNotContainsString( self::SECRET, $html );
		$this->assertStringNotContainsString( Helpdock_Frontend::marker( $user->ID ), $html );
		$this->assertStringNotContainsString( wp_create_nonce( 'wp_rest' ), $html );
	}

	public function test_names_the_widget_of_the_saved_address(): void {
		$this->configure();
		$this->go_to( home_url( '/' ) );

		$config = Helpdock_Frontend::loader_config();

		$this->assertSame( self::ADDRESS . '/widget.js', $config['widgetUrl'] );
		$this->assertSame( self::BRAND, $config['brand'] );
		$this->assertTrue( $config['identity'] );
		$this->assertStringStartsWith( '/', $config['identityUrl'] );
	}

	public function test_hides_the_chat_at_checkout_only(): void {
		$this->configure( self::SECRET, array( 'hide_at_checkout' => true ) );
		$page = self::factory()->post->create( array( 'post_type' => 'page' ) );
		update_option( 'woocommerce_checkout_page_id', $page );

		// The home page first: on a checkout WooCommerce defines a constant that
		// makes `is_checkout()` true for the rest of the process.
		$this->go_to( home_url( '/' ) );
		$this->assertNotNull( Helpdock_Frontend::loader_config()['widgetUrl'] );

		$this->go_to( get_permalink( $page ) );
		$this->assertNull( Helpdock_Frontend::loader_config()['widgetUrl'] );
		$this->assertFalse( Helpdock_Frontend::loader_config()['identity'] );
		// The loader still runs there, to forget a signed-out customer's chat.
		$this->assertTrue( str_contains( $this->printed(), 'assets/loader.js' ) );
	}

	public function test_shows_no_chat_when_every_page_is_off(): void {
		$this->configure( self::SECRET, array( 'everywhere' => false ) );
		$this->go_to( home_url( '/' ) );

		$this->assertNull( Helpdock_Frontend::loader_config()['widgetUrl'] );
	}
}
