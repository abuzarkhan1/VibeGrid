# End to end flows

Run them with `maestro test e2e/flows` against the fixture build. Every flow starts a fresh app with one demo case and checks how often the demo desktop was asked to change something.

Two journeys need a real computer and are done by hand. Their steps are in [the release checklist](../../docs/mobile/release-checklist.md):

- Pairing by QR code and by hand. The fixture starts paired, so it can not show this.
- Updating a signed app in place and keeping the pairing.
