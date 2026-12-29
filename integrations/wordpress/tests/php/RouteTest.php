<?php
/**
 * `POST /helpdock/v1/identity`. The cookie and nonce rules around it are core's
 * and are tested over real HTTP in `tests/e2e`.
 *
 * @package Helpdock
 */

class RouteTest extends Helpdock_Test_Case {

	private function request(): WP_REST_Response {
		$request = new WP_REST_Request( 'POST', '/helpdock/v1/identity' );
		// Nothing a caller sends chooses the person.
		$request->set_body_params( array( 'user_id' => '1' ) );

		return rest_get_server()->dispatch( $request );
	}

	public function test_refuses_a_visitor_who_is_not_signed_in(): void {
		$this->configure();
		wp_set_current_user( 0 );

		$response = $this->request();

		$this->assertSame( 401, $response->get_status() );
		$this->assertArrayNotHasKey( 'signature', (array) $response->get_data() );
	}

	public function test_signs_the_current_user_and_forbids_caching(): void {
		$this->configure();
		$user = self::factory()->user->create_and_get(
			array(
				'role'         => 'customer',
				'user_email'   => 'sara@example.com',
				'display_name' => 'سارة',
			)
		);
		wp_set_current_user( $user->ID );

		$response = $this->request();
		$data     = $response->get_data();

		$this->assertSame( 200, $response->get_status() );
		$this->assertSame( (string) $user->ID, $data['payload']['user_id'] );
		$this->assertSame( 'sara@example.com', $data['payload']['email'] );
		$this->assertEqualsWithDelta( time(), $data['payload']['ts'], 5 );
		$this->assertSame( Helpdock_Identity::sign( $data['payload'], self::SECRET ), $data['signature'] );
		$this->assertSame( Helpdock_Frontend::marker( $user->ID ), $data['marker'] );
		$this->assertStringContainsString( 'no-store', $response->get_headers()['Cache-Control'] );
		$this->assertStringNotContainsString( self::SECRET, wp_json_encode( $data ) );
	}

	public function test_answers_nothing_without_a_saved_secret(): void {
		$this->configure( '' );
		wp_set_current_user( self::factory()->user->create() );

		$this->assertSame( 404, $this->request()->get_status() );
	}
}
