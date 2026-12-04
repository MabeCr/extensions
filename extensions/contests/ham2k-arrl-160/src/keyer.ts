// SPDX-License-Identifier: MIT

import type { KeyerSet, KeyerSetsHook } from "@ham2k/extension-sdk"

import { TYPE } from "./type.ts"

// F2 sends the exchange alone. Enter Sends Messages prepends F5 in Run and
// sends F2 on its own in S&P. F6 serves the same exchange on a manual press.
const cwMessages: KeyerSet = {
  kind: 'cw',
  id: 'arrl-160-cw',
  name: 'ARRL 160 CW',
  messages: [
    "{% assign call = keyer.msg4 %}{% if call != blank %}CQ TEST {{ call }}{% endif %}",
    `{% assign contest = op.refs | where: 'type', '${TYPE}' | first -%}
     {% assign section = contest.section | strip | upcase -%}
     {% assign report = qso.rst | strip | default: '599' | cut: '09' -%}
     {% if contest.stationType == 'dx' -%}
       {{ report }}
     {%- elsif contest.stationType == 'wve' and section != blank -%}
       {{ report }} {{ section }}
     {%- endif %}`,
    "{% assign call = keyer.msg4 %}TU{% if keyer.opStyle == 'run' and call != blank %} {{ call }} TEST{% endif %}",
    "{% assign station = op.stations | first %}{{ qso.our.call | default: station | strip | upcase }}",
    "{{ qso.call }}{% if qso.partial != blank %}{% unless qso.call contains '?' %}?{% endunless %}{% endif %}",
    `{% assign exchange = keyer.msg2 -%}
     {% if keyer.opStyle == 'run' -%}
       {% if qso.partial != blank %}{{ keyer.msg5 }}
       {%- elsif qso.fullCall != blank and exchange != blank %}{{ keyer.msg5 }} {{ exchange }}
       {%- endif -%}
     {% else %}{{ exchange }}{% endif %}`,
    'SEC?',
    'AGN?',
  ],
  labels: [
    'CQ TEST',
    "{{ keyer.msg2 | default: 'Set exchange' }}",
    "{% if keyer.opStyle == 'run' %}{{ 'TU / next' }}{% else %}{{ 'TU' }}{% endif %}",
    'My call',
    'Their call',
    "{% if keyer.opStyle == 'run' %}{{ 'Answer' }}{% else %}{{ 'Repeat exch' }}{% endif %}",
    'Section?',
    'Again?',
  ],
}

export const keyerSets: KeyerSetsHook = {
  async getSets() {
    return [cwMessages]
  },
}
