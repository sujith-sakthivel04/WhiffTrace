// Stamp and paper sounds, made on the spot. Off unless the person turns Sound on, and silent with reduced motion.
import {prefs} from './i18n.js';
let ctx = null, noise = null;
const quiet = () => !prefs.sound || document.documentElement.dataset.still === '1';
function start() { ctx ||= new AudioContext(); if (ctx.state === 'suspended') ctx.resume(); if (!noise) { noise = ctx.createBuffer(1, ctx.sampleRate / 2, ctx.sampleRate); const d = noise.getChannelData(0); for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1; } }
function hiss(freq, q, level, ms, type = 'bandpass', at = 0) { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(), t = ctx.currentTime + at; s.buffer = noise; f.type = type; f.frequency.value = freq; f.Q.value = q; g.gain.setValueAtTime(level, t); g.gain.exponentialRampToValueAtTime(.0001, t + ms / 1000); s.connect(f).connect(g).connect(ctx.destination); s.start(t, Math.random() * .2, ms / 1000 + .02); }
export function stamp() { if (quiet()) return; start(); const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime; o.frequency.setValueAtTime(150, t); o.frequency.exponentialRampToValueAtTime(48, t + .09); g.gain.setValueAtTime(.55, t); g.gain.exponentialRampToValueAtTime(.0001, t + .16); o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + .18); hiss(900, .7, .35, 45, 'lowpass'); hiss(2600, 1, .05, 90, 'bandpass', .1); }
export function paper() { if (quiet()) return; start(); hiss(3800, .6, .09, 210); hiss(5200, .8, .05, 130, 'bandpass', .09); }
export function tick() { if (quiet()) return; start(); hiss(3000, 4, .12, 22); }
export const buzz = p => { if (prefs.vibrate) navigator.vibrate?.(p); };
