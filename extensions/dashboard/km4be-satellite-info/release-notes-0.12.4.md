# KM4BE Satellite Info 0.12.4

Now Logging: every contact during a pass is tagged with the satellite, without typing SAT.

## Changed in 0.12.4

- **Now Logging runs until you stop it.** It no longer stops on its own five minutes after set: it stays on until you tap Stop or go back to the pass list. The pass's page stays open after the satellite sets while it is being logged, so Stop is always there, and the panel opens on that pass if the app restarts while it is on.

## Fixed in 0.12.3

- **Now Logging could carry over to the wrong satellite.** Logging a pass, going back to the list and opening another pass left the first satellite being logged. Going back to the pass list now stops Now Logging, and so does opening a different pass.

## Fixed in 0.12.2

- **Log this pass did nothing to the contact being typed.** The panel was not given the contact, so it skipped it, and a pass not yet within ten minutes of rise was not tagged at all. Log this pass now tags the contact being typed straight away, whenever the pass is, and every new one after it until a few minutes after set.
- **It says what happened.** The Sky page's Now Logging line ends with "tagged 05:12:03Z", "waiting for a contact" or why it could not, and "assistant not running" while the Now Logging assistant has not run. The Radio page gives the reason in full.

## Fixed in 0.12.1

- **The Radio and Report pages would not open** in the app, with "A grid gives its child its slots". The rows at the top of those pages named their own height inside the scrolling page, which the app refuses. They now take the room the page gives them.

## New

- **Log this pass.** A pass's Sky page has a **Log this pass** button (and the Radio page's switch is now called **Now Logging**). While it is on, every new contact you start gets the satellite as the Satellites activity records it (like `SO-50/145.85/fm`), its uplink frequency and its mode (FM for an FM satellite, USB for a linear one unless you are already in sideband or CW), the same fields `SAT SO-50` sets.
- **An indicator.** "Now Logging: SO-50 · 145.850 MHz FM" shows on the FYI line under the call info, at the top of the pass list, and on the pass's Sky page with a **Stop** button.
- **Your changes stay.** Each contact is tagged once, when it is new. Change the frequency, mode or satellite on one contact and it is left as you set it.
- **You end it.** Logging starts when you tap Log this pass and ends when you tap Stop or go back to the pass list. It carries on through an app restart.
- **Works with the panel closed.** A new "Now Logging" assistant (Settings › Application Preferences › Assistants) does the tagging whatever the app is showing. Because it adds an assistant, the app asks you to confirm the update.
- **Only the operation you started it in** is tagged, so a park or contest operation open beside it is left alone.

## Tracking and Logging are separate

Track Doppler and Now Logging are two switches. Switching on tracking suggests Now Logging on the Radio page but does not start it. While Doppler tracking has the logging radio, Now Logging tags the satellite but leaves the frequency and mode to tracking, since writing the uplink to the contact would retune the radio off the downlink.

## Also in this build

- The 0.11.10 fix: a long pass that was already up (such as IO-117) shows its real rise.

Feedback and corrections are welcome. Please reach out to KM4BE with suggestions!
