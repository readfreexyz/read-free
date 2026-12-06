// Corriere della Sera (docs/outlet-coverage.md, batch 3).
// - Sends the whole article to everyone, subscriber-only ("premium") articles included: the text
//   is in div.content blocks (ids like m72800-72799-72801) in #content-to-read, and the JSON-LD's
//   articleBody and wordCount match it (650 of 650, 498 of 496, 812 of 793 words in three
//   premium samples, fetched with no cookies). It marks them paywalled ("False").
// - The local editions (milano.corriere.it, roma.…) are the same platform, under
//   /notizie/<section>/.
// - Some sections lay the page out differently (fetched 2026-12-04, structure only). Opinioni and
//   the columns (Caffè Gramellini, Rampini's) have no #content-to-read: the same m-blocks sit
//   straight in a narrower column of section.body-article (section.body-hp on the letters, Lo dico
//   al Corriere), all the text again (835 of 835, 222 of 222, 1,677 of 1,677 words, and 425 of 425
//   on a letter), and none of Corriere's stylesheets clips or hides them (checked rule by rule);
//   they have no <footer> either, the footer's bar (.bck-footer) sits in <body>. Piano is set up
//   there as on any article, so a wall there comes off, with nothing fetched (before, live.body
//   matched nothing, and Piano's modal sent the reader to archive.today). AbcTestPaywall's inline
//   cut reads #content-to-read, so it can't run on these pages; the letters don't load it. Some
//   Salute pages, and Economia's, have header#header in place of #l-header, with the same bars
//   inside. Economia's footer is another thing altogether (a list of links, no .container): not
//   kept.
// - Il Punto, the newsletters as pages (/il-punto/<series>/…: Prima Ora, La Rassegna,
//   America-Cina, Extra per voi; 30 issues fetched 2026-12-04, structure only), is laid out like
//   an email: the text is in .content blocks (no ids) in table cells, in a table of its own next
//   to an empty <main>. All the text is sent: the blocks hold 100–102% of the JSON-LD's
//   wordCount in every issue. But Prima Ora puts whole sections in bulleted lists, and the wall
//   checks count words in <p> only: 36–88% of the wordCount there (3 of 11 issues under the 3/4
//   the checks want), 99–101% in the other series. So the general signs (walledArticle) keep to
//   the other layouts: on Il Punto, as before, only Piano's modal or its held event is a wall,
//   and then the paragraphs decide (textOnPage): the wall comes off, with nothing fetched, where
//   they make 3/4 (before, archive.today every time). The list-heavy issues still go to
//   archive.today. With no snapshot, the wall stays off over the page's own whole text (before,
//   it went back up); a snapshot with more paragraph text than the page takes the blocks' place
//   (before, it went in above them), and it may lack the lists, which archive.today's text
//   doesn't count either. None of the page's styles (Il Punto's stylesheet, the inline ones)
//   clips or hides the blocks, their paragraphs and lists, or anything around them (all 30
//   issues, checked rule by rule; its newsletter stylesheet 404s). It loads Piano,
//   AbcTestPaywall and the ad-blocker loader like an article; what a wall removes there hasn't
//   been seen, so live.keep keeps the table with the article part (inferred, like the other
//   layouts). It has no right-hand column.
// - The wall: Piano decides, then fires 'pno_abc_test:init', and Corriere's AbcTestPaywall either
//   deletes every block after the first (an inline wall, #pno_wall_inline) or locks scrolling
//   under Piano's modal (tp-scroll-prevented); other readers get Piano's full-page modal. Seen by
//   the user on milano.corriere.it, shortly after load. page/corriere.js holds that event back
//   (and the ad-blocker popup's), so the text stays; the content script then hides Piano's modal
//   and inline wall and unlocks scrolling. The wall check also takes the general signs (text cut
//   short of the JSON-LD's length, clipped or hidden). If the text was deleted anyway,
//   archive.today fills in.
// - Private windows get another wall (Corriere tells Piano privateBrowser: true; seen in the
//   user's incognito window, reproduced by setting that flag): once the cookie wall is answered,
//   Piano's full-page .tp-modal.wall-modal goes up over a near-opaque backdrop, and a few
//   seconds in the page is emptied, all at once: the header's top bar and section menu
//   (#l-header > div > .container), the article (#content-to-read, section.body-article, the
//   main div.container), the right-hand column (.aside-right) and the footer's content
//   (#l-footer > div > .container). Lifting the modal left a white page. live.keep names those
//   parts, and anything removed that is or holds one is put back as it goes. Corriere's own
//   widgets (comments, tags) redraw themselves and are left alone. That was seen on a standard
//   page; on the other layouts (above) live.keep names the same parts in their own places
//   (:is(…) inside each part), though what the wall removes there hasn't been seen.
// - The cookie-consent wall (pay or accept) is a separate choice and is left alone, as is the
//   "reading on another device" notice (.modal-access). The consent wall pins <body>
//   (position: fixed), so locked scrolling isn't taken as a sign of the paywall here.
(function (root) {
  'use strict';

  const adapter = root.NYTFix?.adapter || require('../src/adapter.js');
  // The article's blocks: in #content-to-read, or straight in the opinion pages' and letters'
  // column.
  const COLUMN = ':is(.body-article, .body-hp) > .columns > .column.is-7';
  const ARTICLE = `:is(#content-to-read, ${COLUMN}) > .content[id^="m"]`;
  // Il Punto's: in the cells of the newsletter's table (it has no other table at <body>'s level;
  // nor do the other layouts).
  const NEWSLETTER = 'body > table td > .content';
  const BODY = `:is(${ARTICLE}, ${NEWSLETTER})`;

  const site = adapter.defineSite({
    id: 'corriere',
    name: 'Corriere della Sera',
    shortName: 'Corriere',
    hosts: ['www.corriere.it', '*.corriere.it'],
    // Keep the edition: milano.corriere.it's articles are archived under that host.
    normalizeUrl: href => {
      const url = new URL(href);
      return `https://${url.hostname}${url.pathname}`;
    },
    // Articles: /esteri/26_novembre_14/slug-8e63fa3b-6c0d-49ae-827c-f09199dc9xlk.shtml (the id's
    // last part ends in letters); /notizie/cronaca/26_novembre_15/slug-….shtml on the editions.
    isArticle: path => /\/\d{2}_[a-z]+_\d{1,2}\/[a-z0-9-]+-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-z]{12}\.shtml$/.test(path),
    live: {
      body: BODY,
      // One selector per part, each layout's place for it inside (site health checks that every
      // part is on a sample page).
      keep: [
        ':is(#l-header, #header) > div > .container', // the top bar (logo, sign-in) and the section menu
        '#l-main > .wrapper > .container', // headline and article
        `:is(#content-to-read, ${COLUMN}, body > table)`, // the article (Il Punto: its table)
        '.aside-right', // the right-hand column
        ':is(#l-footer > div, body > .bck-footer) > .container', // the footer's content
      ].join(', '),
      wall: {
        services: ['piano'],
        // Not Il Punto's blocks: its lists aren't counted, so a list-heavy issue would look cut.
        detect: adapter.anyOf(adapter.wallHeld, adapter.anyShown('.tp-modal'), adapter.walledArticle({ body: ARTICLE, locked: false })),
        hide: ['#pno_wall_inline', '.manona-wrapper'],
        type: adapter.textOnPage(BODY),
      },
    },
  });

  if (typeof module === 'object' && module.exports) module.exports = site;
})(globalThis);
