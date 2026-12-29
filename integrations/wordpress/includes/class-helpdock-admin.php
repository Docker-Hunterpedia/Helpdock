<?php
/**
 * The settings page, in WordPress's own look (artboard `WordPress/Settings`).
 *
 * @package Helpdock
 */

defined( 'ABSPATH' ) || exit;

final class Helpdock_Admin {

	private const PAGE       = 'helpdock';
	private const ACTION     = 'helpdock_save';
	private const CAPABILITY = 'manage_options';

	public static function register(): void {
		add_action( 'admin_menu', array( self::class, 'menu' ) );
		add_action( 'admin_post_' . self::ACTION, array( self::class, 'handle_save' ) );
	}

	public static function menu(): void {
		add_menu_page( 'Helpdock', 'Helpdock', self::CAPABILITY, self::PAGE, array( self::class, 'render' ), 'dashicons-format-chat' );
	}

	public static function handle_save(): void {
		if ( ! current_user_can( self::CAPABILITY ) ) {
			wp_die( esc_html__( 'You are not allowed to change these settings.', 'helpdock' ), '', array( 'response' => 403 ) );
		}
		check_admin_referer( self::ACTION );

		// phpcs:ignore WordPress.Security.ValidatedSanitizedInput -- each field is validated in save().
		self::save( isset( $_POST['helpdock'] ) ? (array) wp_unslash( $_POST['helpdock'] ) : array() );

		wp_safe_redirect( admin_url( 'admin.php?page=' . self::PAGE ) );
		exit;
	}

	/**
	 * Saves, then asks Helpdock once what to say about it.
	 *
	 * @param array<string,mixed> $input Unslashed form fields.
	 */
	public static function save( #[\SensitiveParameter] array $input ): void {
		$input = array_filter( $input, 'is_scalar' );
		$error = Helpdock_Settings::save( $input );
		if ( null !== $error ) {
			set_transient(
				self::error_key(),
				array(
					'code'       => $error,
					'address'    => sanitize_text_field( (string) ( $input['address'] ?? '' ) ),
					'widget_key' => sanitize_text_field( (string) ( $input['widget_key'] ?? '' ) ),
				),
				MINUTE_IN_SECONDS
			);
			return;
		}

		if ( ! Helpdock_Settings::is_configured() ) {
			delete_option( Helpdock_Settings::STATUS_OPTION );
			return;
		}
		$settings = Helpdock_Settings::get();
		update_option(
			Helpdock_Settings::STATUS_OPTION,
			Helpdock_Connection::check( $settings['address'], $settings['widget_key'], Helpdock_Settings::secret() ),
			false
		);
	}

	public static function render(): void {
		if ( ! current_user_can( self::CAPABILITY ) ) {
			return;
		}
		$settings = Helpdock_Settings::get();
		$failed   = get_transient( self::error_key() );
		if ( is_array( $failed ) ) {
			delete_transient( self::error_key() );
			$settings['address']    = $failed['address'];
			$settings['widget_key'] = $failed['widget_key'];
		}
		$status = is_array( $failed ) ? $failed['code'] : (string) get_option( Helpdock_Settings::STATUS_OPTION, '' );
		$notice = self::notice( $status, $settings['everywhere'] );
		$saved  = '' !== Helpdock_Settings::secret();
		// Instead of what the last save found, which no longer holds.
		if ( ! is_array( $failed ) && $saved && Helpdock_Settings::is_configured() && null === Helpdock_Settings::signing_site() ) {
			$notice = self::address_notice( $settings['site'] );
		}
		$locked = ! Helpdock_Settings::may_change_connection();
		?>
		<div class="wrap">
			<h1>Helpdock</h1>
			<?php if ( null !== $notice ) : ?>
				<div class="notice notice-<?php echo esc_attr( $notice[0] ); ?> inline" role="<?php echo 'error' === $notice[0] ? 'alert' : 'status'; ?>">
					<p><?php echo esc_html( $notice[1] ); ?></p>
				</div>
			<?php endif; ?>
			<form method="post" action="<?php echo esc_url( admin_url( 'admin-post.php' ) ); ?>">
				<input type="hidden" name="action" value="<?php echo esc_attr( self::ACTION ); ?>">
				<?php wp_nonce_field( self::ACTION ); ?>
				<table class="form-table" role="presentation">
					<tr>
						<th scope="row"><label for="helpdock-address"><?php esc_html_e( 'Helpdock address', 'helpdock' ); ?></label></th>
						<td>
							<input type="url" id="helpdock-address" name="helpdock[address]" class="regular-text" dir="ltr" value="<?php echo esc_attr( $settings['address'] ); ?>" aria-describedby="helpdock-address-help" <?php wp_readonly( $locked ); ?>>
							<p class="description" id="helpdock-address-help">
								<?php
								if ( $locked ) {
									esc_html_e( 'Only a network administrator can change the address and the widget key.', 'helpdock' );
								} else {
									esc_html_e( 'Nothing is sent or loaded until you save this.', 'helpdock' );
								}
								?>
							</p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="helpdock-key"><?php esc_html_e( 'Widget key', 'helpdock' ); ?></label></th>
						<td>
							<input type="text" id="helpdock-key" name="helpdock[widget_key]" class="regular-text" dir="ltr" autocomplete="off" spellcheck="false" value="<?php echo esc_attr( $settings['widget_key'] ); ?>" aria-describedby="helpdock-key-help" <?php wp_readonly( $locked ); ?>>
							<p class="description" id="helpdock-key-help"><?php esc_html_e( 'In Helpdock: Settings › Channels › Chat widget. It is the data-brand value in the embed code.', 'helpdock' ); ?></p>
						</td>
					</tr>
					<tr>
						<th scope="row"><label for="helpdock-secret"><?php esc_html_e( 'Signing secret', 'helpdock' ); ?></label></th>
						<td>
							<input type="password" id="helpdock-secret" name="helpdock[secret]" class="regular-text" dir="ltr" autocomplete="new-password" value="" placeholder="<?php echo $saved ? '••••••••••••' : ''; ?>" aria-describedby="helpdock-secret-help">
							<p class="description" id="helpdock-secret-help"><?php esc_html_e( 'Tells Helpdock which user is signed in. Never shown again after saving.', 'helpdock' ); ?></p>
							<?php if ( $saved ) : ?>
								<label><input type="checkbox" name="helpdock[remove_secret]" value="1"> <?php esc_html_e( 'Remove the saved secret', 'helpdock' ); ?></label>
							<?php endif; ?>
						</td>
					</tr>
					<tr>
						<th scope="row"><?php esc_html_e( 'Show the chat', 'helpdock' ); ?></th>
						<td>
							<fieldset>
								<legend class="screen-reader-text"><?php esc_html_e( 'Show the chat', 'helpdock' ); ?></legend>
								<label><input type="checkbox" name="helpdock[everywhere]" value="1" <?php checked( $settings['everywhere'] ); ?>> <?php esc_html_e( 'On every page', 'helpdock' ); ?></label><br>
								<label><input type="checkbox" name="helpdock[hide_at_checkout]" value="1" <?php checked( $settings['hide_at_checkout'] ); ?>> <?php esc_html_e( 'Hide it at checkout', 'helpdock' ); ?></label>
							</fieldset>
						</td>
					</tr>
				</table>
				<?php submit_button( __( 'Save changes', 'helpdock' ) ); ?>
			</form>
			<p class="description"><?php esc_html_e( 'For signed-in users, Helpdock receives their WordPress user ID, name and email, and this site’s address, when a page with the chat loads.', 'helpdock' ); ?></p>
			<?php if ( class_exists( 'WooCommerce' ) && Helpdock_Settings::is_configured() ) : ?>
				<p class="description">
					<a href="<?php echo esc_url( $settings['address'] . '/settings/brand/connections' ); ?>" rel="noopener"><?php esc_html_e( 'Orders are connected in Helpdock, under Settings › Connected systems, not here.', 'helpdock' ); ?></a>
				</p>
			<?php endif; ?>
		</div>
		<?php
	}

	/** @return array{0:string,1:string}|null The notice class and text for a status code. */
	public static function notice( string $status, bool $shown = true ): ?array {
		switch ( $status ) {
			case 'connected':
				return array(
					'success',
					$shown
						? __( 'Connected to Helpdock. The chat is on your site.', 'helpdock' )
						: __( 'Connected to Helpdock. The chat is switched off.', 'helpdock' ),
				);
			case 'no_secret':
				return array( 'warning', __( 'Helpdock answered. Add the signing secret so that it knows which user is signed in.', 'helpdock' ) );
			case 'disabled':
				return array( 'warning', __( 'Helpdock accepts no signed identity for this brand. In Helpdock › Settings › Channels › Chat widget, turn on Signed identity, press Replace and paste the new secret here.', 'helpdock' ) );
			case 'wrong_secret':
				return array( 'error', __( 'The signing secret is not right. If no other website uses this brand, press Replace in Helpdock › Settings › Channels › Chat widget and paste the new secret here. The old one then stops working everywhere it is used.', 'helpdock' ) );
			case 'expired':
				return array( 'error', __( 'The clock of this server is more than five minutes away from Helpdock’s, so signed-in users cannot be recognised.', 'helpdock' ) );
			case 'other_site':
				return array( 'error', __( 'Another website already signs for this brand, so signed-in users are not recognised here. Use a separate brand for this website. Press Replace in Helpdock only if this is the same installation, with the same users, at a new address, and paste the new secret here. Replacing for a different installation gives its users the other site’s conversations.', 'helpdock' ) );
			case 'origin':
				return array(
					'error',
					sprintf(
						/* translators: %s: the address of this site, such as https://shop.example.com */
						__( 'Helpdock refused this site. Add %s to the allowed origins in Helpdock › Settings › Channels › Chat widget.', 'helpdock' ),
						"\u{2066}" . Helpdock_Connection::site_origin() . "\u{2069}"
					),
				);
			case 'unknown_key':
				return array( 'error', __( 'Helpdock does not know this widget key. Copy the data-brand value from the embed code again.', 'helpdock' ) );
			case 'rate_limited':
				return array( 'error', __( 'Helpdock is limiting requests from this server. Save again in a minute.', 'helpdock' ) );
			case 'unreachable':
				return array( 'error', __( 'Helpdock could not be reached at this address. Check the address and save again.', 'helpdock' ) );
			case 'invalid_address':
				return array( 'error', __( 'Nothing was saved. The Helpdock address must start with https://.', 'helpdock' ) );
			case 'invalid_key':
				return array( 'error', __( 'Nothing was saved. The widget key is the data-brand value in the embed code.', 'helpdock' ) );
			case 'invalid_secret':
				return array( 'error', __( 'Nothing was saved. The signing secret cannot contain spaces.', 'helpdock' ) );
			case 'not_allowed':
				return array( 'error', __( 'Nothing was saved. Only a network administrator can change the Helpdock address or the widget key.', 'helpdock' ) );
			default:
				return null;
		}
	}

	/**
	 * @param string $saved The site name stored with the settings, empty for none.
	 * @return array{0:string,1:string}
	 */
	private static function address_notice( string $saved ): array {
		$current = "\u{2066}" . Helpdock_Identity::site() . "\u{2069}";

		return array(
			'warning',
			'' === $saved
				/* translators: %s: the name of this site, such as shop.example.com */
				? sprintf( __( 'Signed-in users are not recognised yet. Save the settings to confirm that this site is %s.', 'helpdock' ), $current )
				/* translators: %s: the name of this site, such as shop.example.com */
				: sprintf( __( 'The address of this site changed since these settings were saved, so signed-in users are not recognised. Save the settings again to accept %s.', 'helpdock' ), $current ),
		);
	}

	private static function error_key(): string {
		return 'helpdock_form_error_' . get_current_user_id();
	}
}
