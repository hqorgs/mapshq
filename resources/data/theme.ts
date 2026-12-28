/**
 * Minimal plain-JS boot hook for the Rex-style homepage (`body[data-home-bento="true"]`).
 *
 * Injected once into `<head>` so STX adds zero reactive client runtime to the
 * homepage chrome. Handles four tiny progressive enhancements:
 *
 * 1. `?theme=dark` / `?theme=light` URL override synced to `html.dark` and
 *    `mapshq-color-mode` (matching config/ui.ts `app.colorMode`).
 * 2. Guarded `IntersectionObserver` on `.home-hero` that sets
 *    `data-home-nav="ready"` and toggles `data-home-nav-visible` so the sticky
 *    header stays parked cleanly above the hero fold and floats in frosted once
 *    the visitor scrolls past the hero.
 * 3. Delegated click-to-copy for `[data-copy]` command chips with an
 *    `aria-live="polite"` status announcement.
 * 4. `?subscribed=1` status banner reveal (for newsletter confirmation returns).
 */
export const homeBootScript = `<script>(function(){
  try {
    var root = document.documentElement;
    var params = new URLSearchParams(location.search);
    var forced = params.get('theme');
    if (forced === 'dark' || forced === 'light') {
      root.classList.toggle('dark', forced === 'dark');
      try { localStorage.setItem('mapshq-color-mode', forced); } catch (_) {}
    }

    var onReady = function () {
      var body = document.body;
      if (!body || body.getAttribute('data-home-bento') !== 'true') return;

      if (params.get('subscribed') === '1') {
        var sub = document.querySelector('[data-subscribed]');
        if (sub) sub.removeAttribute('hidden');
      }

      var hero = document.querySelector('.home-hero');
      if (hero && typeof IntersectionObserver !== 'undefined') {
        root.setAttribute('data-home-nav', 'ready');
        root.setAttribute('data-home-nav-visible', 'false');
        var io = new IntersectionObserver(function (entries) {
          var entry = entries[0];
          if (!entry) return;
          root.setAttribute('data-home-nav-visible', entry.isIntersecting ? 'false' : 'true');
        }, { threshold: 0.08 });
        io.observe(hero);
      }

      var live = document.getElementById('home-copy-live');
      document.addEventListener('click', function (ev) {
        var target = ev.target && ev.target.closest ? ev.target.closest('[data-copy]') : null;
        if (!target) return;
        var text = target.getAttribute('data-copy');
        if (!text) return;
        var finish = function () {
          target.setAttribute('data-copied', 'true');
          if (live) live.textContent = target.getAttribute('data-copied-label') || 'Copied to clipboard';
          setTimeout(function () { target.removeAttribute('data-copied'); }, 1800);
        };
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(finish, finish);
        }
        else {
          finish();
        }
      });
    };

    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', onReady, { once: true });
    }
    else {
      onReady();
    }
  }
  catch (_) {}
})();</script>`
