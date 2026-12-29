<?php
/**
 * Who gets an identity, over real HTTP. Run inside the web container.
 *
 * @package Helpdock
 */

/** One browser: its cookies, kept between requests. */
final class Browser {

	/** @var array<string,string> */
	public array $cookies = array();

	/** @return array{status:int,headers:string,body:string} */
	public function request( string $path, ?string $post = null, array $headers = array() ): array {
		$curl = curl_init( 'http://localhost' . $path );
		curl_setopt_array(
			$curl,
			array(
				CURLOPT_RETURNTRANSFER => true,
				CURLOPT_HEADER         => true,
				CURLOPT_HTTPHEADER     => $headers,
				CURLOPT_COOKIE         => http_build_query( $this->cookies, '', '; ', PHP_QUERY_RFC3986 ),
			)
		);
		if ( null !== $post ) {
			curl_setopt( $curl, CURLOPT_POSTFIELDS, $post );
		}
		$raw  = (string) curl_exec( $curl );
		$size = curl_getinfo( $curl, CURLINFO_HEADER_SIZE );
		$head = substr( $raw, 0, $size );
		preg_match_all( '/^Set-Cookie:\s*([^=;\s]+)=([^;\r\n]*)/mi', $head, $found, PREG_SET_ORDER );
		foreach ( $found as $cookie ) {
			// WordPress clears a cookie with a space, and PHP sends `deleted` for an empty one.
			$value = rawurldecode( $cookie[2] );
			if ( in_array( trim( $value ), array( '', 'deleted' ), true ) ) {
				unset( $this->cookies[ $cookie[1] ] );
			} else {
				$this->cookies[ $cookie[1] ] = $value;
			}
		}

		return array(
			'status'  => curl_getinfo( $curl, CURLINFO_RESPONSE_CODE ),
			'headers' => $head,
			'body'    => substr( $raw, $size ),
		);
	}

	public function sign_in( string $login ): void {
		$this->cookies['wordpress_test_cookie'] = 'WP Cookie check';
		$this->request( '/wp-login.php', http_build_query( array( 'log' => $login, 'pwd' => $login . '-password' ) ) );
	}

	public function nonce(): array {
		return $this->request( '/wp-admin/admin-ajax.php?action=rest-nonce' );
	}

	public function identity( ?string $nonce ): array {
		return $this->request( '/?rest_route=/helpdock/v1/identity', '', null === $nonce ? array() : array( 'X-WP-Nonce: ' . $nonce ) );
	}
}

$failures = 0;
function check( bool $ok, string $what ): void {
	global $failures;
	echo ( $ok ? 'ok   ' : 'FAIL ' ) . $what . "\n";
	$failures += $ok ? 0 : 1;
}

$anonymous = new Browser();
$page      = $anonymous->request( '/' );
check( 200 === $page['status'] && str_contains( $page['body'], 'helpdockConfig' ), 'a public page carries the loader' );
$nonce = $anonymous->nonce();
check( '0' === trim( $nonce['body'] ) && 400 === $nonce['status'], 'a signed-out visitor gets no nonce' );
$refused = $anonymous->identity( null );
check( 401 === $refused['status'] && ! str_contains( $refused['body'], 'signature' ), 'a signed-out visitor gets no identity' );

$sara = new Browser();
$sara->sign_in( 'sara' );
$sara_marker = $sara->cookies['helpdock_session'] ?? '';
check( 32 === strlen( $sara_marker ), 'signing in sets the marker cookie' );
$page = $sara->request( '/' );
check( 200 === $page['status'] && str_contains( $page['body'], 'helpdockConfig' ), 'a signed-in page carries the loader' );
check( ! preg_match( '/helpdockConfig=[^<]*(sara|سارة|nonce=)/u', $page['body'] ), 'the loader configuration names nobody' );

$without = $sara->identity( null );
check( 401 === $without['status'] && ! str_contains( $without['body'], 'signature' ), 'a cookie without a nonce gets no identity' );
$stale = $sara->identity( '0123456789' );
check( 403 === $stale['status'] && ! str_contains( $stale['body'], 'signature' ), 'a stale nonce gets no identity' );

$sara_nonce = trim( $sara->nonce()['body'] );
$answer     = $sara->identity( $sara_nonce );
$data       = json_decode( $answer['body'], true );
check( 200 === $answer['status'] && 'sara@example.com' === ( $data['payload']['email'] ?? '' ), 'the current customer gets her own identity' );
check( 'سارة عبد الله' === ( $data['payload']['name'] ?? '' ), 'with the Arabic name intact' );
check( 'localhost' === ( $data['payload']['site'] ?? '' ), 'and names this site' );
check( ( $data['marker'] ?? '' ) === $sara_marker, 'the answer names the same marker as the cookie' );
check(
	hash_hmac( 'sha256', json_encode( $data['payload'], JSON_UNESCAPED_SLASHES | JSON_UNESCAPED_UNICODE ), 'hdws_end-to-end-secret' ) === $data['signature'],
	'signed with the saved secret'
);
check( (bool) preg_match( '/^Cache-Control:.*no-store/mi', $answer['headers'] ), 'and may not be cached' );

// `bin/e2e.sh` builds WP_HOME from the request, as some sites do.
$spoofed = $sara->request( '/?rest_route=/helpdock/v1/identity', '', array( 'X-WP-Nonce: ' . $sara_nonce, 'Host: another-shop.example' ) );
check( 409 === $spoofed['status'] && ! str_contains( $spoofed['body'], 'signature' ), 'a Host header that renames the site gets no identity' );

$omar = new Browser();
$omar->sign_in( 'omar' );
$crossed = $omar->identity( $sara_nonce );
check( 403 === $crossed['status'] && ! str_contains( $crossed['body'], 'signature' ), 'another session’s nonce gets nothing' );
$omar_data = json_decode( $omar->identity( trim( $omar->nonce()['body'] ) )['body'], true );
check( 'omar@example.com' === ( $omar_data['payload']['email'] ?? '' ), 'another customer gets only their own' );

// The same browser: sign out, then somebody else signs in.
$logout = $sara->request( '/wp-login.php?action=logout' );
preg_match( '/_wpnonce=([a-f0-9]+)/', $logout['body'], $found );
$sara->request( '/wp-login.php?action=logout&_wpnonce=' . ( $found[1] ?? '' ) );
check( ! isset( $sara->cookies['helpdock_session'] ), 'signing out removes the marker cookie' );
$after = $sara->identity( $sara_nonce );
check( 200 !== $after['status'] && ! str_contains( $after['body'], 'signature' ), 'and the old nonce is dead' );
$sara->sign_in( 'omar' );
check( ( $sara->cookies['helpdock_session'] ?? '' ) === $omar_data['marker'] && $omar_data['marker'] !== $sara_marker, 'the next person has a marker of their own' );

exit( $failures > 0 ? 1 : 0 );
