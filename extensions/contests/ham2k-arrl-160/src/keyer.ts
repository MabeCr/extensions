// SPDX-License-Identifier: MIT

import type { HookContext, KeyerSet, KeyerSetsHook } from "@ham2k/extension-sdk"

import { tFor } from "./i18n.ts"
import { TYPE } from "./type.ts"

/// [text] as a Liquid string literal, in whichever quotes it does not hold.
function literal(text: string): string {
  return text.includes("'") ? `"${text}"` : `'${text}'`
}

// F2 sends the exchange alone. Enter Sends Messages prepends F5 in Run and
// sends F2 on its own in S&P. F6 serves the same exchange on a manual press.
//
// Our section is sent as the log writes it, letters and digits only. A setup
// saved before the station type was asked is taken as W/VE once it has a
// section: only a W/VE station is asked for one.
const messages = [
  "{% assign call = keyer.msg4 %}{% if call != blank %}CQ TEST {{ call }}{% endif %}",
  `{% assign contest = op.refs | where: 'type', '${TYPE}' | first -%}
   {% assign section = contest.section | alnum | upcase -%}
   {% assign report = qso.rst | strip | default: '599' | cut: '09' -%}
   {% if contest.stationType == 'dx' -%}
     {{ report }}
   {%- elsif section != blank -%}
     {{ report }} {{ section }}
   {%- endif %}`,
  // Running, the thanks hands over to a stacked caller, or asks a partial
  // back, before it invites new callers.
  `{% assign call = keyer.msg4 %}TU
   {%- if keyer.opStyle == 'run' -%}
     {%- if next.fullCall != blank %} {{ next.call }} {{ keyer.msg2 }}
     {%- elsif next.partial != blank %} {{ next.partial }}?
     {%- elsif call != blank %} {{ call }} TEST
     {%- endif -%}
   {%- endif %}`,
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
]

/// The set, its labels in the operator's language. A label is rendered as a
/// template only when it holds an output expression, so the ones that change
/// with the style or the exchange are written as one.
function cwMessages(ctx: HookContext): KeyerSet {
  const t = tFor(ctx)
  const byStyle = (run: string, normal: string) =>
    `{% if keyer.opStyle == 'run' %}{{ ${literal(t(run))} }}{% else %}{{ ${literal(t(normal))} }}{% endif %}`
  return {
    kind: 'cw',
    id: 'arrl-160-cw',
    name: 'ARRL 160 CW',
    messages,
    labels: [
      'CQ TEST',
      `{{ keyer.msg2 | default: ${literal(t('keyerSetExchange'))} }}`,
      byStyle('keyerTuNext', 'keyerTu'),
      t('keyerMyCall'),
      t('keyerTheirCall'),
      byStyle('keyerAnswer', 'keyerRepeatExchange'),
      t('keyerSection'),
      t('keyerAgain'),
    ],
  }
}

export const keyerSets: KeyerSetsHook = {
  async getSets(_args, ctx) {
    return [cwMessages(ctx)]
  },
}
