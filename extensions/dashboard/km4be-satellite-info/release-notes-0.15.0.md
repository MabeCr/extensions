# Satellite Info 0.15.0

- **One radio, both sides, through split.** The app now works split, and a radio that can split across bands can carry a satellite's uplink and downlink at once. Set split on the radio itself, listening on the downlink's band with its other VFO on the uplink's band. "Uplink on" then offers the logging radio as "(split)", and Doppler tracking keeps the dial on the downlink and the transmitter on the uplink of that one radio. The Radio page says how to set it up when the logging radio is your only radio. The app logs the uplink as the contact's frequency and the downlink as the one received, which exports as FREQ and FREQ_RX.
- Split can't be used on an inverting linear transponder (LSB up, USB down) except in CW, because the app keeps one mode on both sides of a split. It also can't be used on a satellite with both links on one band. The Radio page says so when it applies.
- **Now Logging leaves split alone.** While the logging radio is working split, Now Logging tags the satellite but leaves the frequency and mode to the radio, which already has both sides right.
- Needs an app that speaks extension API 34.
