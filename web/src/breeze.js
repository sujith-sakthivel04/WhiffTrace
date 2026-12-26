// The sound of the wind on screen, made on the spot. It follows the arrow in the header: stronger wind is louder and
// higher, and it comes from the side the wind blows from. Off unless turned on in Settings, silent with reduced motion.
import {prefs} from './i18n.js';

export function createBreeze() {
  const tag = document.querySelector('#windtag'), arrow = tag.querySelector('svg'); let ctx = null, air = null, gain = null, high = null, pan = null, timer = 0;
  const wanted = () => prefs.breeze && !prefs.still && !document.hidden && !tag.hidden && !matchMedia('(prefers-reduced-motion:reduce)').matches;
  function build() {
    ctx = new AudioContext(); const n = ctx.sampleRate * 5, b = ctx.createBuffer(1, n, ctx.sampleRate), d = b.getChannelData(0); let last = 0;
    for (let i = 0; i < n; i++) { last = (last + .025 * (Math.random() * 2 - 1)) / 1.025; d[i] = last * 3.4; }
    // The end runs into the start, so the loop has no click.
    const mix = ctx.sampleRate / 2; for (let i = 0; i < mix; i++) d[i] = d[i] * i / mix + d[n - mix + i] * (1 - i / mix);
    const s = ctx.createBufferSource(); s.buffer = b; s.loop = true; s.loopEnd = 4.5; air = ctx.createBiquadFilter(); air.type = 'lowpass'; high = ctx.createGain(); const whistle = ctx.createBiquadFilter(); whistle.type = 'bandpass'; whistle.frequency.value = 620; whistle.Q.value = 5;
    gain = ctx.createGain(); gain.gain.value = 0; pan = ctx.createStereoPanner(); s.connect(air).connect(gain); s.connect(whistle).connect(high).connect(gain); gain.connect(pan).connect(ctx.destination); s.start(); }
  function gust() {
    clearTimeout(timer); const go = wanted(); if (!go) { if (ctx) { gain.gain.setTargetAtTime(0, ctx.currentTime, .15); timer = setTimeout(() => !wanted() && ctx.suspend(), 900); } return; }
    if (!ctx) build(); if (ctx.state === 'suspended') ctx.resume();
    const v = Math.max(.5, Math.min(8, parseFloat(tag.textContent.replace(',', '.')) || 2)), to = parseFloat(arrow.style.getPropertyValue('--to')) || 0, now = ctx.currentTime, swell = .55 + Math.random() * .8;
    gain.gain.setTargetAtTime((.1 + v * .035) * swell, now, .8); air.frequency.setTargetAtTime(240 + v * 95 * swell, now, .7); high.gain.setTargetAtTime(.05 + v * .03 * swell, now, .9); pan.pan.setTargetAtTime(-Math.sin(to * Math.PI / 180) * .6, now, .5);
    timer = setTimeout(gust, 900 + Math.random() * 1700); }
  document.addEventListener('visibilitychange', gust); new MutationObserver(gust).observe(tag, {attributes: true, attributeFilter: ['hidden']});
  return {sync: gust};
}
