<?php
/**
 * Plugin Name: MapsHQ Address Autocomplete for WooCommerce
 * Description: Adds fast, privacy-friendly MapsHQ address autocomplete to WooCommerce Classic and Block checkout and account address forms (#193).
 * Version: 0.1.0
 * Author: MapsHQ
 * License: MIT
 * Text Domain: mapshq-woocommerce
 * Requires Plugins: woocommerce
 */

defined('ABSPATH') || exit;

final class MapsHQ_WooCommerce_Autocomplete {
    private const OPTION_KEY = 'mapshq_wc_settings';

    public static function init(): void {
        add_action('admin_menu', [self::class, 'register_settings_page']);
        add_action('admin_init', [self::class, 'register_settings']);
        add_action('wp_enqueue_scripts', [self::class, 'enqueue_on_address_pages']);
    }

    public static function register_settings_page(): void {
        add_submenu_page(
            'woocommerce',
            __('MapsHQ Autocomplete', 'mapshq-woocommerce'),
            __('MapsHQ Autocomplete', 'mapshq-woocommerce'),
            'manage_woocommerce',
            'mapshq-autocomplete',
            [self::class, 'render_settings_page']
        );
    }

    public static function register_settings(): void {
        register_setting('mapshq_wc_group', self::OPTION_KEY);
    }

    public static function render_settings_page(): void {
        $opts = get_option(self::OPTION_KEY, []);
        $key = esc_attr($opts['publishable_key'] ?? '');
        $countries = esc_attr($opts['countries'] ?? '');
        $verify = !empty($opts['verify_on_submit']);
        echo '<div class="wrap"><h1>' . esc_html__('MapsHQ Address Autocomplete', 'mapshq-woocommerce') . '</h1>';
        echo '<form method="post" action="options.php">';
        settings_fields('mapshq_wc_group');
        echo '<table class="form-table">';
        echo '<tr><th><label for="mapshq_pk">' . esc_html__('Publishable API Key', 'mapshq-woocommerce') . '</label></th>';
        echo '<td><input id="mapshq_pk" type="text" class="regular-text" name="mapshq_wc_settings[publishable_key]" value="' . $key . '" placeholder="mapshq_pk_..." /></td></tr>';
        echo '<tr><th><label for="mapshq_countries">' . esc_html__('Allowed Countries (ISO-2, comma-separated)', 'mapshq-woocommerce') . '</label></th>';
        echo '<td><input id="mapshq_countries" type="text" class="regular-text" name="mapshq_wc_settings[countries]" value="' . $countries . '" placeholder="US,GB,DE" /></td></tr>';
        echo '<tr><th>' . esc_html__('Verify on Submit', 'mapshq-woocommerce') . '</th>';
        echo '<td><label><input type="checkbox" name="mapshq_wc_settings[verify_on_submit]" value="1" ' . checked($verify, true, false) . ' /> ' . esc_html__('Check address deliverability before order placement', 'mapshq-woocommerce') . '</label></td></tr>';
        echo '</table>';
        submit_button();
        echo '</form></div>';
    }

    /** Load script ONLY on WooCommerce checkout or account edit-address pages (#193). */
    public static function enqueue_on_address_pages(): void {
        if (!function_exists('is_checkout') || (!is_checkout() && !is_wc_endpoint_url('edit-address'))) {
            return;
        }
        $opts = get_option(self::OPTION_KEY, []);
        $key = trim((string) ($opts['publishable_key'] ?? ''));
        if ($key === '') {
            return;
        }
        wp_enqueue_script(
            'mapshq-autocomplete-dropin',
            'https://api.mapshq.org/v1/autocomplete.js',
            [],
            '0.1.0',
            true
        );
        wp_enqueue_script(
            'mapshq-wc-checkout',
            plugins_url('assets/woocommerce-checkout.js', __FILE__),
            ['mapshq-autocomplete-dropin'],
            '0.1.0',
            true
        );
        wp_localize_script('mapshq-wc-checkout', 'MapsHQWC', [
            'key' => $key,
            'countries' => array_values(array_filter(array_map('trim', explode(',', (string) ($opts['countries'] ?? ''))))),
            'verifyOnSubmit' => !empty($opts['verify_on_submit']),
        ]);
    }
}

add_action('plugins_loaded', [MapsHQ_WooCommerce_Autocomplete::class, 'init']);
