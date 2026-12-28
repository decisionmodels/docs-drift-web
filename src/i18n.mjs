export const EXAMPLE = {
  en: { change: `## 4.2.0
- Settings > Billing is now called Settings > Plan & invoices
- Invoices can be downloaded as PDF or CSV
- The free trial is now 7 days (was 14 days)
- Fixed a crash in the audit log on Safari`, docs: `# Billing and invoices

Your free trial lasts 14 days and does not need a credit card.

To see past payments, open Settings > Billing. Only workspace owners can see payments.

## Download an invoice

Click an invoice to open it. Invoices are available as PDF only.

We send a reminder three days before each renewal. You can cancel at any time and keep access until the end of the paid period.` },
  de: { change: `## 4.2.0
- Einstellungen > Abrechnung heißt jetzt Einstellungen > Tarif & Rechnungen
- Rechnungen gibt es als PDF oder CSV
- Die kostenlose Testphase dauert jetzt 7 Tage (vorher 14 Tage)
- Absturz im Audit-Log unter Safari behoben`, docs: `# Abrechnung und Rechnungen

Die kostenlose Testphase dauert 14 Tage und braucht keine Kreditkarte.

Frühere Zahlungen finden Sie unter Einstellungen > Abrechnung. Nur Inhaber des Arbeitsbereichs sehen die Zahlungen.

## Rechnung herunterladen

Klicken Sie auf eine Rechnung, um sie zu öffnen. Rechnungen gibt es nur als PDF.

Drei Tage vor jeder Verlängerung schicken wir eine Erinnerung. Sie können jederzeit kündigen und behalten den Zugang bis zum Ende des bezahlten Zeitraums.` },
};
export const UI = {
  en: {
    running: 'Checking related passages…', found1: '1 passage looks out of date', foundN: '{n} passages look out of date', none: 'No conflict found', unrelated: 'No related passage found', unrelatedText: 'No passage shares specific terms with this change, so none was compared. Check that the page describes the feature you changed.',
    noneText: 'The compared passages still fit the change you pasted.', meta: 'Passages compared: {c} of {a} · Product changes: {k} · {s} s', skipped: '{n} passages share no terms with the change and were left out.', cut: 'The change is very long. {n} parts of it were not compared.', dropped: '{n} loosely related passages were over the limit of this free check.',
    contradicted: 'contradicted', outdated: 'outdated', conflict: 'Conflicts with', removed: 'removed', prob: 'drift probability', fix: 'Rewrite this passage to match the change, then run the check again.', page: 'Page', copy: 'Copy', copied: 'Copied',
    err: { change_empty: 'Paste a changelog, a diff or a pull request link first.', docs_empty: 'Paste a docs page link or its text first.', too_long: 'This is too long for the free check. Paste up to 60,000 characters.', change_unreadable: 'We found no change in this text. Paste release notes, a diff or a GitHub pull request link.', diff_no_change: 'This diff only touches lock files, tests or whitespace, so there is nothing to compare.', docs_no_text: 'This page has no readable text in its HTML. It probably loads with JavaScript. Paste the text instead.', docs_unreadable: 'We found no sentences in the docs text. Paste a few full sentences.', github_busy: 'GitHub is limiting anonymous requests right now. Paste the diff or release notes instead.', github_unreadable: 'We could not read this from GitHub. Is the repository public? You can paste the diff instead.', rate: 'You have used the free checks for this hour. Try again in {m} minutes, or add the free GitHub Action to your repository.', model_busy: 'The model is busy right now. Please try again in a minute.', page: '{d}', network: 'The connection was interrupted. Please try again.', other: 'Something went wrong on our side. Please try again.' },
  },
  de: {
    running: 'Passende Textstellen werden geprüft…', found1: '1 Textstelle ist wahrscheinlich veraltet', foundN: '{n} Textstellen sind wahrscheinlich veraltet', none: 'Kein Widerspruch gefunden', unrelated: 'Keine passende Textstelle gefunden', unrelatedText: 'Keine Textstelle teilt bestimmte Begriffe mit dieser Änderung, deshalb wurde keine verglichen. Beschreibt die Seite die geänderte Funktion?',
    noneText: 'Die verglichenen Textstellen passen noch zur eingefügten Änderung.', meta: 'Verglichene Textstellen: {c} von {a} · Änderungen: {k} · {s} s', skipped: '{n} Textstellen haben keine gemeinsamen Begriffe mit der Änderung und wurden ausgelassen.', cut: 'Die Änderung ist sehr lang. {n} Teile davon wurden nicht verglichen.', dropped: '{n} nur lose verwandte Textstellen lagen über der Grenze dieser kostenlosen Prüfung.',
    contradicted: 'widersprochen', outdated: 'veraltet', conflict: 'Widerspruch zu', removed: 'entfernt', prob: 'Drift-Wahrscheinlichkeit', fix: 'Passen Sie die Stelle an die Änderung an und prüfen Sie danach erneut.', page: 'Seite', copy: 'Kopieren', copied: 'Kopiert',
    err: { change_empty: 'Fügen Sie zuerst ein Changelog, einen Diff oder einen Pull-Request-Link ein.', docs_empty: 'Fügen Sie zuerst den Link oder den Text einer Doku-Seite ein.', too_long: 'Das ist zu lang für die kostenlose Prüfung. Möglich sind bis zu 60.000 Zeichen.', change_unreadable: 'In diesem Text haben wir keine Änderung gefunden. Fügen Sie Release Notes, einen Diff oder einen GitHub-Pull-Request-Link ein.', diff_no_change: 'Dieser Diff betrifft nur Lock-Dateien, Tests oder Leerzeichen. Es gibt nichts zu vergleichen.', docs_no_text: 'Diese Seite enthält im HTML keinen lesbaren Text. Vermutlich lädt sie per JavaScript. Fügen Sie stattdessen den Text ein.', docs_unreadable: 'Im Doku-Text haben wir keine Sätze gefunden. Fügen Sie ein paar vollständige Sätze ein.', github_busy: 'GitHub begrenzt gerade anonyme Anfragen. Fügen Sie stattdessen den Diff oder die Release Notes ein.', github_unreadable: 'Das konnten wir bei GitHub nicht lesen. Ist das Repository öffentlich? Sie können auch den Diff einfügen.', rate: 'Die kostenlosen Prüfungen für diese Stunde sind verbraucht. Versuchen Sie es in {m} Minuten erneut oder nutzen Sie die kostenlose GitHub Action.', model_busy: 'Das Modell ist gerade ausgelastet. Bitte versuchen Sie es in einer Minute erneut.', page: 'Die Seite konnte nicht gelesen werden. Fügen Sie stattdessen den Text ein.', network: 'Die Verbindung wurde unterbrochen. Bitte versuchen Sie es erneut.', other: 'Bei uns ist etwas schiefgelaufen. Bitte versuchen Sie es erneut.' },
  },
};
