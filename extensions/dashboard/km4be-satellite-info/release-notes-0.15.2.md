# Satellite Info 0.15.2

- **The sky plot and Doppler tracking now agree.** The frequencies in the sky plot's top corners were always worked out for the middle of the transponder, while Doppler tracking follows wherever you have tuned, so once you turned the dial they parted ways. The uplink could differ too, since the plot took the middle of the uplink band while tracking takes the matching point through the transponder. Now both come from one calculation. While tracking is on for the pass, the corners show exactly what tracking last tuned the radio to, the same figures as its status line, and scrubbing along the pass uses the frequency you are tuned to.
- Frequencies in the corners now go to 10 Hz (five decimals), like the tracking line, so the two read digit for digit.
- The Radio page's "Doppler-corrected: now · peak · set" list still shows each link's middle, as a guide to where to start.
- **FM satellites stay on the channel.** Tracking follows a turn of the dial only on a linear transponder. On an FM satellite (or any other kind) it always tracks the repeater's channel, puts the dial back if it is turned, and the sky plot shows that channel.
