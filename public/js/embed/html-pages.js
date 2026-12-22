/**
 * Links between pages of an HTML snippet in local sandbox mode.
 *
 * Local mode shows a page by putting it in the output iframe's srcdoc, so the
 * snippet's other files have no URL. A relative link such as href="quiz.html"
 * resolves against the IDE's own address and shows its "Page Not Found" page.
 *
 * injectNavigation() adds a script to the page that catches those clicks and
 * asks the IDE (with postMessage) to show the page instead. html.js handles
 * the request with resolveNavigation(). Same-page links (#section) scroll
 * within the page.
 *
 * Exported for unit testing; loaded as a browser global by the HTML embed.
 */
;(function(root, factory) {
  var HtmlPages = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = HtmlPages;         // Node (tests)
  } else {
    root.HtmlPages = HtmlPages;         // browser global
  }
})(this, function() {

  var MESSAGE_TYPE = 'html-snippet-navigate';

  /**
   * Works out where a link's href (as written, not resolved) points.
   * Returns { page, hash } for a link within the snippet (page is '' for a
   * same-page fragment), or null for a link the browser should follow itself.
   *
   * Runs inside the iframe too (see injectNavigation), so it must not use
   * anything outside its own body.
   */
  function parseLink(href) {
    if (typeof href !== 'string') return null;

    href = href.replace(/^\s+|\s+$/g, '');

    // Empty, has a scheme (https:, mailto:, javascript:), or starts with "/"
    if (!href || /^([a-z][a-z0-9+.\-]*:|\/)/i.test(href)) return null;

    var hashAt = href.indexOf('#');
    var hash   = hashAt === -1 ? '' : href.slice(hashAt + 1);
    var page   = hashAt === -1 ? href : href.slice(0, hashAt);

    page = page.split('?')[0].replace(/^(\.\/)+/, '');

    return { page: page, hash: hash };
  }

  /**
   * The script that runs inside the iframe. It is turned into source text by
   * injectNavigation, so it must not use anything outside its own body.
   */
  function frameScript(parseLink, messageType, initialHash) {
    // Kept now, before the page's own scripts run: they may declare their own
    // "parent", which would hide or replace window.parent.
    var parentWindow = window.parent;

    function scrollToHash(hash) {
      var id = hash;
      try { id = decodeURIComponent(hash); } catch (e) {}

      var element = document.getElementById(id) || document.getElementsByName(id)[0];
      if (element) {
        element.scrollIntoView();
      }
      else if (id === '' || id.toLowerCase() === 'top') {
        window.scrollTo(0, 0);
      }
    }

    // On window rather than document, so the page's own click handlers run
    // first even though this script is registered before them
    window.addEventListener('click', function(event) {
      if (event.defaultPrevented || event.button !== 0) return;

      var link = event.target && event.target.closest && event.target.closest('a[href], area[href]');
      if (!link) return;

      var target = link.getAttribute('target');
      if ((target && target !== '_self') || link.hasAttribute('download')) return;

      var parsed = parseLink(link.getAttribute('href'));
      if (!parsed) return;

      event.preventDefault();

      if (!parsed.page) {
        scrollToHash(parsed.hash);
        return;
      }

      parentWindow.postMessage({ type: messageType, page: parsed.page, hash: parsed.hash }, '*');
    });

    if (initialHash) {
      if (document.readyState === 'complete') {
        scrollToHash(initialHash);
      }
      else {
        window.addEventListener('load', function() { scrollToHash(initialHash); });
      }
    }
  }

  // JSON that is safe to put inside a <script> element
  function scriptLiteral(value) {
    return JSON.stringify(value).replace(/</g, '\\u003c');
  }

  /**
   * Adds the link-handling script to a page, before the page's own scripts:
   * just inside <head>, or <html>, or after the doctype. Nothing may go before
   * <!DOCTYPE html>, as that would put the page in quirks mode.
   * options.hash: a fragment to scroll to once the page has loaded.
   */
  function injectNavigation(html, options) {
    var hash = (options && options.hash) || '';

    var script = '<script>(' + frameScript.toString() + ')('
      + parseLink.toString() + ', '
      + scriptLiteral(MESSAGE_TYPE) + ', '
      + scriptLiteral(hash) + ');</script>';

    var opening = /<head\b[^>]*>/i.exec(html)
               || /<html\b[^>]*>/i.exec(html)
               || /^\s*<!doctype[^>]*>/i.exec(html);
    var at = opening ? opening.index + opening[0].length : 0;

    return html.slice(0, at) + script + html.slice(at);
  }

  /**
   * Checks a message from the iframe. Returns { page, hash } for a page in the
   * snippet, { missing: page } for one that isn't there, or null if the
   * message isn't a navigation request.
   */
  function resolveNavigation(message, files) {
    if (!message || typeof message !== 'object' || message.type !== MESSAGE_TYPE) return null;
    if (typeof message.page !== 'string') return null;

    if (!Object.prototype.hasOwnProperty.call(files, message.page)) {
      return { missing: message.page };
    }

    return { page: message.page, hash: typeof message.hash === 'string' ? message.hash : '' };
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * The page shown when a link points to a file that isn't in the snippet.
   */
  function missingPageDocument(page) {
    return '<!DOCTYPE html>\n<html lang="en">\n<head><meta charset="utf-8">'
      + '<style>body{font-family:sans-serif;margin:2em;line-height:1.5;color:#333}'
      + 'code{background:#f2f2f2;padding:0 .25em}</style></head>\n<body>'
      + '<h1>Page not found</h1>'
      + '<p>There is no file called <code>' + escapeHtml(page) + '</code> in this snippet.</p>'
      + '<p>Check that the link\'s file name matches one of the files in the snippet, '
      + 'including capital letters.</p>'
      + '</body>\n</html>\n';
  }

  return {
    MESSAGE_TYPE: MESSAGE_TYPE,
    parseLink: parseLink,
    injectNavigation: injectNavigation,
    resolveNavigation: resolveNavigation,
    missingPageDocument: missingPageDocument
  };
});
