var expect    = require('chai').expect;
var vm        = require('vm');
var HtmlPages = require('../../../public/js/embed/html-pages.js');

describe('HtmlPages.parseLink', function() {
  it('treats a bare file name as a page in the snippet', function() {
    expect(HtmlPages.parseLink('quiz.html')).to.deep.equal({ page: 'quiz.html', hash: '' });
  });

  it('strips a leading ./', function() {
    expect(HtmlPages.parseLink('./quiz.html')).to.deep.equal({ page: 'quiz.html', hash: '' });
  });

  it('keeps the fragment', function() {
    expect(HtmlPages.parseLink('quiz.html#q3')).to.deep.equal({ page: 'quiz.html', hash: 'q3' });
  });

  it('drops a query string', function() {
    expect(HtmlPages.parseLink('quiz.html?answer=1#q3')).to.deep.equal({ page: 'quiz.html', hash: 'q3' });
  });

  it('ignores surrounding whitespace, as browsers do', function() {
    expect(HtmlPages.parseLink('  quiz.html \n')).to.deep.equal({ page: 'quiz.html', hash: '' });
  });

  it('treats a bare fragment as a link within the current page', function() {
    expect(HtmlPages.parseLink('#top')).to.deep.equal({ page: '', hash: 'top' });
  });

  it('leaves links with a scheme to the browser', function() {
    expect(HtmlPages.parseLink('https://example.com/quiz.html')).to.equal(null);
    expect(HtmlPages.parseLink('HTTP://example.com')).to.equal(null);
    expect(HtmlPages.parseLink('mailto:someone@example.com')).to.equal(null);
    expect(HtmlPages.parseLink('javascript:void(0)')).to.equal(null);
  });

  it('leaves protocol-relative and root-relative links to the browser', function() {
    expect(HtmlPages.parseLink('//cdn.example.com/lib.js')).to.equal(null);
    expect(HtmlPages.parseLink('/quiz.html')).to.equal(null);
  });

  it('leaves empty links to the browser', function() {
    expect(HtmlPages.parseLink('')).to.equal(null);
    expect(HtmlPages.parseLink(null)).to.equal(null);
  });
});

describe('HtmlPages.resolveNavigation', function() {
  var files = { 'index.html': '<p>home</p>', 'quiz.html': '<p>quiz</p>' };

  it('returns the page and fragment for a file in the snippet', function() {
    var message = { type: HtmlPages.MESSAGE_TYPE, page: 'quiz.html', hash: 'q3' };
    expect(HtmlPages.resolveNavigation(message, files)).to.deep.equal({ page: 'quiz.html', hash: 'q3' });
  });

  it('reports a page that is not in the snippet as missing', function() {
    var message = { type: HtmlPages.MESSAGE_TYPE, page: 'quizz.html', hash: '' };
    expect(HtmlPages.resolveNavigation(message, files)).to.deep.equal({ missing: 'quizz.html' });
  });

  it('ignores messages that are not navigation requests', function() {
    expect(HtmlPages.resolveNavigation({ type: 'something-else', page: 'quiz.html' }, files)).to.equal(null);
    expect(HtmlPages.resolveNavigation('quiz.html', files)).to.equal(null);
    expect(HtmlPages.resolveNavigation(null, files)).to.equal(null);
  });

  it('ignores a page name that is not a string', function() {
    var message = { type: HtmlPages.MESSAGE_TYPE, page: { toString: function() { return 'quiz.html'; } } };
    expect(HtmlPages.resolveNavigation(message, files)).to.equal(null);
  });

  it('does not treat inherited object properties as files', function() {
    var message = { type: HtmlPages.MESSAGE_TYPE, page: 'constructor', hash: '' };
    expect(HtmlPages.resolveNavigation(message, files)).to.deep.equal({ missing: 'constructor' });
  });
});

describe('HtmlPages.missingPageDocument', function() {
  it('names the missing page', function() {
    expect(HtmlPages.missingPageDocument('quizz.html')).to.contain('quizz.html');
  });

  it('escapes the page name', function() {
    var html = HtmlPages.missingPageDocument('<img src=x onerror=alert(1)>.html');
    expect(html).to.not.contain('<img');
    expect(html).to.contain('&lt;img src=x onerror=alert(1)&gt;.html');
  });
});

describe('HtmlPages.injectNavigation', function() {
  var page = '<!DOCTYPE html>\n<html>\n  <p><a href="quiz.html">go to quiz page</a></p>\n</html>\n';

  // Runs every script in the page, in order, against a stub document, as the
  // sandboxed iframe would. Clicks reach document listeners, then window ones.
  function runInFrame(html, elementsById) {
    var scripts = html.match(/<script>([\s\S]*?)<\/script>/g) || [];
    var listeners = { document: {}, window: {} }, posted = [], scrolled = [];
    elementsById = elementsById || {};

    Object.keys(elementsById).forEach(function(id) {
      elementsById[id].scrollIntoView = function() { scrolled.push(id); };
    });

    function addListener(on) {
      return function(type, fn) { (listeners[on][type] = listeners[on][type] || []).push(fn); };
    }
    function fire(on, type, event) {
      (listeners[on][type] || []).forEach(function(fn) { fn(event); });
    }

    var context = {
      document: {
        readyState: 'loading',
        addEventListener: addListener('document'),
        getElementById: function(id) { return elementsById[id] || null; },
        getElementsByName: function() { return []; }
      },
      parent: { postMessage: function(data, origin) { posted.push({ data: data, origin: origin }); } },
      addEventListener: addListener('window')
    };
    context.window = context;
    vm.createContext(context);
    scripts.forEach(function(s) { vm.runInContext(s.replace(/^<script>|<\/script>$/g, ''), context); });

    return {
      click: function(attrs, eventProps) {
        var link = {
          getAttribute: function(name) { return attrs[name] === undefined ? null : attrs[name]; },
          hasAttribute: function(name) { return attrs[name] !== undefined; }
        };
        var event = Object.assign({
          button: 0, defaultPrevented: false,
          target: { closest: function() { return link; } },
          preventDefault: function() { event.defaultPrevented = true; }
        }, eventProps || {});
        fire('document', 'click', event);
        fire('window', 'click', event);
        return event;
      },
      load: function() { fire('window', 'load', {}); },
      posted: posted,
      scrolled: scrolled
    };
  }

  function scriptAt(html) {
    return html.indexOf('<script>(function');
  }

  it('puts the script just inside <head>, before the page\'s own scripts', function() {
    var withHead = '<!DOCTYPE html>\n<html>\n<head lang="en">\n<script>var x = 1;</script>\n</head>\n</html>\n';
    var html = HtmlPages.injectNavigation(withHead);

    expect(html.indexOf('<!DOCTYPE html>\n<html>\n<head lang="en">')).to.equal(0);
    expect(scriptAt(html)).to.equal('<!DOCTYPE html>\n<html>\n<head lang="en">'.length);
    expect(scriptAt(html)).to.be.below(html.indexOf('var x = 1'));
  });

  it('puts the script just inside <html> when there is no <head>', function() {
    var html = HtmlPages.injectNavigation(page);
    expect(scriptAt(html)).to.equal('<!DOCTYPE html>\n<html>'.length);
  });

  it('does not mistake <header> for <head>', function() {
    var html = HtmlPages.injectNavigation('<!DOCTYPE html>\n<html>\n<header>hi</header>\n</html>');
    expect(scriptAt(html)).to.equal('<!DOCTYPE html>\n<html>'.length);
  });

  it('keeps the doctype first when there is no <html> or <head>', function() {
    var html = HtmlPages.injectNavigation('<!doctype html>\n<p><a href="quiz.html">quiz</a></p>');
    expect(scriptAt(html)).to.equal('<!doctype html>'.length);
  });

  it('puts the script first in a page with no doctype, <html> or <head>', function() {
    var html = HtmlPages.injectNavigation('<p><a href="quiz.html">quiz</a></p>');
    expect(scriptAt(html)).to.equal(0);
  });

  it('still works when the page declares its own "parent" with var', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(
      '<!DOCTYPE html>\n<html>\n<body><script>var parent = null;</script></body>\n</html>'));
    frame.click({ href: 'quiz.html' });

    expect(frame.posted.length).to.equal(1);
  });

  it('still works when the page declares its own "parent" with const', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(
      '<!DOCTYPE html>\n<html>\n<body><script>const parent = {};</script></body>\n</html>'));
    frame.click({ href: 'quiz.html' });

    expect(frame.posted.length).to.equal(1);
  });

  it('respects a click handler the page adds to the document later', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(
      '<!DOCTYPE html>\n<html>\n<body><script>' +
      'document.addEventListener("click", function(e) { e.preventDefault(); });' +
      '</script></body>\n</html>'));
    frame.click({ href: 'quiz.html' });

    expect(frame.posted).to.deep.equal([]);
  });

  it('sends a link to another page to the IDE instead of following it', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page));
    var event = frame.click({ href: 'quiz.html#q3' });

    expect(event.defaultPrevented).to.equal(true);
    expect(frame.posted).to.deep.equal([{
      data: { type: HtmlPages.MESSAGE_TYPE, page: 'quiz.html', hash: 'q3' },
      origin: '*'
    }]);
  });

  it('scrolls to a fragment within the page without asking the IDE', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page), { top: {} });
    var event = frame.click({ href: '#top' });

    expect(event.defaultPrevented).to.equal(true);
    expect(frame.scrolled).to.deep.equal(['top']);
    expect(frame.posted).to.deep.equal([]);
  });

  it('follows links to other sites as normal', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page));
    var event = frame.click({ href: 'https://example.com' });

    expect(event.defaultPrevented).to.equal(false);
    expect(frame.posted).to.deep.equal([]);
  });

  it('leaves links the pupil has already handled', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page));
    frame.click({ href: 'quiz.html' }, { defaultPrevented: true });

    expect(frame.posted).to.deep.equal([]);
  });

  it('leaves links that open in a new window', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page));
    var event = frame.click({ href: 'quiz.html', target: '_blank' });

    expect(event.defaultPrevented).to.equal(false);
    expect(frame.posted).to.deep.equal([]);
  });

  it('handles links with target="_self" like any other', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page));
    frame.click({ href: 'quiz.html', target: '_self' });

    expect(frame.posted.length).to.equal(1);
  });

  it('ignores clicks that are not on a link', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page));
    var event = frame.click({}, { target: { closest: function() { return null; } } });

    expect(event.defaultPrevented).to.equal(false);
    expect(frame.posted).to.deep.equal([]);
  });

  it('scrolls to the requested fragment once the page has loaded', function() {
    var frame = runInFrame(HtmlPages.injectNavigation(page, { hash: 'q3' }), { q3: {} });
    expect(frame.scrolled).to.deep.equal([]);

    frame.load();
    expect(frame.scrolled).to.deep.equal(['q3']);
  });

  it('cannot be broken out of by a fragment containing </script>', function() {
    var html = HtmlPages.injectNavigation('', { hash: '</script><script>alert(1)</script>' });
    expect(html.match(/<\/script>/g).length).to.equal(1);
  });
});
