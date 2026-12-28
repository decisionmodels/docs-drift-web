import { readFileSync } from 'node:fs';
import crypto from 'node:crypto';
import { h } from './util.mjs';
import { UI, EXAMPLE } from './i18n.mjs';
export const BASE = process.env.BASE_URL || 'http://localhost:3000';
export const REPO = 'https://github.com/decisionmodels/docs-drift-guard';
const ver = (f) => crypto.createHash('sha256').update(readFileSync(new URL(`../public/${f}`, import.meta.url))).digest('hex').slice(0, 10);
const V = { css: ver('site.css'), js: ver('app.js') };
export const quality = (() => { try { return JSON.parse(readFileSync(new URL('../data/quality.json', import.meta.url))); } catch { return null; } })();

export const YAML = `name: Docs drift
on: pull_request
permissions:
  contents: read
  pull-requests: write
concurrency:
  group: docs-drift-\${{ github.event.pull_request.number }}
  cancel-in-progress: true
jobs:
  docs-drift:
    runs-on: ubuntu-latest
    steps:
      - uses: decisionmodels/docs-drift-guard@v1
        with:
          api-key: \${{ secrets.DECISIONMODELS_API_KEY }}
`;
export const ROUTES = [ // [en, de]
  ['/', '/de'], ['/pricing', '/de/pricing'], ['/docs-drift-detector', '/de/veraltete-doku-erkennen'], ['/ferndesk-alternative', '/de/ferndesk-alternative'],
  ['/github-action-docs-check', '/de/github-action-doku-pruefung'], ['/help-center-freshness-audit', '/de/hilfe-center-check'],
  ['/terms', '/de/terms'], ['/privacy', '/de/privacy'], ['/dpa', '/de/dpa'], ['/imprint', '/de/imprint'],
];
const T = {
  en: { skip: 'Skip to content', check: 'Free check', price: 'Pricing', action: 'GitHub Action', other: 'Deutsch', detector: 'Docs drift detector', audit: 'Help center audit', fern: 'Ferndesk alternative', terms: 'Terms', privacy: 'Privacy', dpa: 'DPA', imprint: 'Imprint', manage: 'Manage subscription', by: 'Docs Drift Guard is a product of <a href="https://decisionmodels.io">Decision Models</a>, a brand of productivity-boost.com Betriebs UG (haftungsbeschränkt) & Co. KG, Passau, Germany.', help: 'Results are probabilities that support your review. You decide what to change.' },
  de: { skip: 'Zum Inhalt', check: 'Gratis-Check', price: 'Preise', action: 'GitHub Action', other: 'English', detector: 'Veraltete Doku erkennen', audit: 'Hilfe-Center-Check', fern: 'Ferndesk-Alternative', terms: 'Bedingungen', privacy: 'Datenschutz', dpa: 'AV-Vertrag', imprint: 'Impressum', manage: 'Abo verwalten', by: 'Docs Drift Guard ist ein Produkt von <a href="https://decisionmodels.io">Decision Models</a>, einer Marke der productivity-boost.com Betriebs UG (haftungsbeschränkt) & Co. KG, Passau.', help: 'Die Ergebnisse sind Wahrscheinlichkeiten und unterstützen Ihre Prüfung. Sie entscheiden, was geändert wird.' },
};
const mark = '<svg width="26" height="26" viewBox="0 0 26 26" aria-hidden="true"><rect width="26" height="26" rx="6" fill="#0B0C0E"/><path d="M6 8h14M6 18h9" stroke="#F5F6F3" stroke-width="2.2" stroke-linecap="round"/><path d="M6 13c1.6-1.8 3-1.8 4.6 0s3 1.8 4.7 0 3-1.8 4.7 0" stroke="#FF8A5C" stroke-width="2.2" fill="none" stroke-linecap="round"/></svg>';

export function page({ lang = 'en', path, title, desc, body, ld = [], noindex = false, tool = false }) {
  const t = T[lang], pair = ROUTES.find((r) => r.includes(path)), p = (i) => ROUTES[i][lang === 'de' ? 1 : 0];
  const url = BASE + (path === '/' ? '/' : path);
  return `<!doctype html>
<html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${h(title)}</title><meta name="description" content="${h(desc)}">
${noindex ? '<meta name="robots" content="noindex">' : `<link rel="canonical" href="${url}">${pair ? `<link rel="alternate" hreflang="en" href="${BASE}${pair[0]}"><link rel="alternate" hreflang="de" href="${BASE}${pair[1]}"><link rel="alternate" hreflang="x-default" href="${BASE}${pair[0]}">` : ''}`}
<meta property="og:type" content="website"><meta property="og:site_name" content="Docs Drift Guard"><meta property="og:title" content="${h(title)}"><meta property="og:description" content="${h(desc)}"><meta property="og:url" content="${url}"><meta property="og:image" content="${BASE}/og.png"><meta property="og:image:width" content="1200"><meta property="og:image:height" content="630"><meta property="og:image:alt" content="Docs Drift Guard: a help page with one outdated sentence marked"><meta property="og:locale" content="${lang === 'de' ? 'de_DE' : 'en_US'}">
<meta name="twitter:card" content="summary_large_image"><meta name="twitter:title" content="${h(title)}"><meta name="twitter:description" content="${h(desc)}"><meta name="twitter:image" content="${BASE}/og.png">
<link rel="icon" href="/favicon.svg" type="image/svg+xml"><link rel="preload" href="/fonts/inter-latin.woff2" as="font" type="font/woff2" crossorigin><link rel="stylesheet" href="/site.css?v=${V.css}"><script defer src="/app.js?v=${V.js}"></script>
${ld.map((x) => `<script type="application/ld+json">${JSON.stringify({ '@context': 'https://schema.org', ...x }).replace(/</g, '\\u003c')}</script>`).join('')}</head>
<body data-umami="${h(noindex ? '' : process.env.UMAMI_ID || '')}"><a class="skip" href="#main">${t.skip}</a>
<header class="wrap top"><a class="brand" href="${p(0)}">${mark}Docs Drift Guard</a><a href="${p(0)}#check">${t.check}</a><a href="${p(4)}">${t.action}</a><a href="${p(1)}">${t.price}</a>${pair ? `<a href="${pair[lang === 'de' ? 0 : 1]}" hreflang="${lang === 'de' ? 'en' : 'de'}" lang="${lang === 'de' ? 'en' : 'de'}">${t.other}</a>` : ''}</header>
<main id="main">${body}</main>
<footer class="wrap"><div class="foot"><nav aria-label="Footer"><a href="${p(2)}">${t.detector}</a><a href="${p(5)}">${t.audit}</a><a href="${p(3)}">${t.fern}</a><a href="${REPO}">GitHub</a><a href="${p(6)}">${t.terms}</a><a href="${p(7)}">${t.privacy}</a><a href="${p(8)}">${t.dpa}</a><a href="${p(9)}">${t.imprint}</a>${process.env.STRIPE_PORTAL_URL ? `<a href="${h(process.env.STRIPE_PORTAL_URL)}">${t.manage}</a>` : ''}</nav><p>${t.by}</p><p>${t.help} <a href="mailto:info@decisionmodels.io">info@decisionmodels.io</a></p></div></footer>
${tool ? `<script type="application/json" id="ui">${JSON.stringify(UI[lang]).replace(/</g, '\\u003c')}</script><script type="application/json" id="example">${JSON.stringify(EXAMPLE[lang]).replace(/</g, '\\u003c')}</script>` : ''}</body></html>`;
}

export function tool(lang, hosted) {
  const de = lang === 'de', ex = EXAMPLE[lang];
  return `<form id="check" novalidate>
<div class="pane"><label for="change">${de ? 'Was sich im Produkt geändert hat' : 'What changed in the product'}</label><p class="hint" id="h1">${de ? 'Changelog, Diff oder Link zu einem öffentlichen GitHub-Pull-Request' : 'Changelog, diff or a public GitHub pull request link'}</p><textarea id="change" aria-describedby="h1" spellcheck="false" maxlength="60000">${h(ex.change)}</textarea></div>
<div class="pane"><label for="docs">${de ? 'Ihre Hilfeseite' : 'Your docs page'}</label><p class="hint" id="h2">${de ? 'Link zu einer öffentlichen Seite oder der Text selbst. Geprüft werden bis zu 150 Textstellen.' : 'Link to a public page, or the text itself. Up to 150 passages are checked.'}</p><textarea id="docs" aria-describedby="h2" spellcheck="false" maxlength="60000">${h(ex.docs)}</textarea></div>
<div class="bar"><button class="btn" id="run">${de ? 'Veraltete Stellen finden' : 'Find outdated passages'}</button><button type="button" class="link" id="clear">${de ? 'Eigene Texte einfügen' : 'Use my own text'}</button><button type="button" class="link" id="reset" hidden>${de ? 'Beispiel laden' : 'Load the example'}</button><small>${de ? 'Ohne Anmeldung. Verarbeitung in der EU, wir speichern Ihre Texte nicht.' : 'No login. Processed in the EU, your text is not stored.'}</small></div>
</form><noscript><p class="error">${de ? 'Die Prüfung braucht JavaScript.' : 'The check needs JavaScript.'}</p></noscript><div id="result" aria-live="polite"></div>
<template id="after"><div class="next">${hostedCard(lang, hosted)}<div class="card"><h3>${de ? 'Selbst einrichten, kostenlos' : 'Set it up yourself, free'}</h3><p>${de ? 'Legen Sie diese Datei als <code>.github/workflows/docs-drift.yml</code> ab und speichern Sie einen <a href="https://decisionmodels.io/login">API-Schlüssel</a> als Secret.' : 'Save this file as <code>.github/workflows/docs-drift.yml</code> and add an <a href="https://decisionmodels.io/login">API key</a> as a secret.'}</p><pre tabindex="0"><code id="yml">${h(YAML)}</code></pre><button type="button" class="btn alt" data-copy="#yml" data-done="${UI[lang].copied}" data-ev="copy_yaml">${de ? 'YAML kopieren' : 'Copy the YAML'}</button></div></div></template>`;
}
export function hostedCard(lang, hosted, heading = 3) {
  const de = lang === 'de';
  return `<div class="card main"><h${heading}>${de ? 'Bei jedem Pull Request, ohne Einrichtung' : 'On every pull request, no setup'}</h${heading}><p class="price">${de ? '39 €' : '€39'} <span>${de ? 'pro Monat, zzgl. USt.' : 'per month, plus VAT'}</span></p><ul>${(de ? ['GitHub App für alle Repositories einer Organisation', 'Unbegrenzt viele Pull-Request-Prüfungen', 'Bis zu 500 Doku-Seiten je Repository, auch Ihr öffentliches Hilfe-Center', 'Wöchentlicher Drift-Report als GitHub-Issue', 'Kein API-Schlüssel, keine Workflow-Datei'] : ['GitHub App for all repositories of one organisation', 'Unlimited pull request checks', 'Up to 500 docs pages per repository, including your public help center', 'Weekly drift report as a GitHub issue', 'No API key and no workflow file']).map((x) => `<li>${x}</li>`).join('')}</ul>${hosted
    ? `<form method="post" action="/checkout" data-ev-submit="checkout_click"><input type="hidden" name="lang" value="${lang}"><button class="btn">${de ? 'Für 39 € im Monat starten' : 'Start for €39 a month'}</button></form><p class="fine">${de ? 'Für Unternehmen. Monatlich kündbar. Zahlung über Stripe.' : 'For businesses. Cancel any month. Payment by Stripe.'}</p>`
    : `<p class="fine">${de ? 'Die GitHub App wird gerade freigeschaltet. Bis dahin prüft die kostenlose GitHub Action Ihre Pull Requests.' : 'The GitHub App is being switched on. Until then the free GitHub Action checks your pull requests.'}</p>`}</div>`;
}
export const actionCard = (lang, heading = 3) => { const de = lang === 'de'; return `<div class="card"><h${heading}>GitHub Action</h${heading}><p class="price">${de ? '0 €' : '€0'} <span>${de ? 'plus Modellnutzung' : 'plus model usage'}</span></p><ul>${(de ? ['Open Source, läuft in Ihrem eigenen Workflow', 'Kommentar mit Datei und Zeile im Pull Request', 'Bis zu 100 Doku-Seiten, per Einstellung mehr', 'Ihr eigener Decision-Models-Schlüssel: 200 Anfragen gratis, danach 0,036 € je 1 Mio. Eingabe-Token'] : ['Open source, runs in your own workflow', 'Comment with file and line in the pull request', '100 docs pages by default, more with one setting', 'Your own Decision Models key: 200 requests free, then €0.036 per 1M input tokens']).map((x) => `<li>${x}</li>`).join('')}</ul><p style="margin-top:auto"><a class="btn alt" href="${de ? '/de/github-action-doku-pruefung' : '/github-action-docs-check'}" data-ev="action_click">${de ? 'Action einrichten' : 'Set up the Action'}</a></p></div>`; };
export const faqLd = (qa) => ({ '@type': 'FAQPage', mainEntity: qa.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a.replace(/<[^>]+>/g, '') } })) });
export const appLd = (lang) => ({ '@type': 'SoftwareApplication', name: 'Docs Drift Guard', url: BASE, applicationCategory: 'DeveloperApplication', operatingSystem: 'Web, GitHub', inLanguage: lang, description: lang === 'de' ? 'Findet Doku- und Hilfeseiten, die durch einen Pull Request veraltet sind.' : 'Finds documentation and help center passages that a pull request makes outdated.', offers: [{ '@type': 'Offer', name: 'GitHub Action', price: '0', priceCurrency: 'EUR' }, { '@type': 'Offer', name: 'Hosted GitHub App', price: '39', priceCurrency: 'EUR', priceSpecification: { '@type': 'UnitPriceSpecification', price: '39', priceCurrency: 'EUR', unitText: 'MONTH', valueAddedTaxIncluded: false } }], publisher: { '@type': 'Organization', name: 'Decision Models', url: 'https://decisionmodels.io' } });
export const faqHtml = (qa) => qa.map(([q, a]) => `<details><summary>${q}</summary><p>${a}</p></details>`).join('');
