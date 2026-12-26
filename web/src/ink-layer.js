// Wind drawn as tapered ink strokes. Every stroke's place follows from how far the wind has travelled, so the
// graphics card does all the movement, and running time backwards runs the wind backwards.
import {Layer} from '@deck.gl/core';
import {Model, Geometry} from '@luma.gl/engine';

const block = `\
layout(std140) uniform inkUniforms {
  vec4 color;
  vec2 size;
  vec2 pan;
  vec2 dir;
  vec2 pointer;
  vec2 org;
  vec2 tile;
  vec2 travel;
  vec4 m0;
  vec4 m1;
  vec4 m2;
  vec4 hole;
  float time;
  float speed;
  float len;
  float width;
  float bend;
  float arrows;
  float gap;
  float fine;
} ink;
`;
const inkUniforms = {name: 'ink', vs: block, fs: block, uniformTypes: {color: 'vec4<f32>', size: 'vec2<f32>', pan: 'vec2<f32>', dir: 'vec2<f32>', pointer: 'vec2<f32>', org: 'vec2<f32>', tile: 'vec2<f32>', travel: 'vec2<f32>', m0: 'vec4<f32>', m1: 'vec4<f32>', m2: 'vec4<f32>', hole: 'vec4<f32>', time: 'f32', speed: 'f32', len: 'f32', width: 'f32', bend: 'f32', arrows: 'f32', gap: 'f32', fine: 'f32'}};

const vs = `#version 300 es
in vec2 positions;
out float vAlpha;
float hash(float n) { return fract(sin(n * 127.1 + 11.7) * 43758.5453); }
void main() {
  float id = float(gl_InstanceID), a = hash(id), b = hash(id + 7.3), c = hash(id + 19.1);
  float pace = .6 + .8 * c, u = positions.x, side = positions.y;
  vec2 tile = ink.tile, p;
  float life = 1., w, along = u, tail = 1.;
  if (ink.arrows > .5) {
    float cols = ceil(ink.size.x / ink.gap) + 1.; p = vec2(mod(id, cols), floor(id / cols)) * ink.gap + vec2(20.);
    w = u < .7005 ? 1.3 : 8. * (1. - u) / .299; life = p.y > ink.size.y + ink.gap ? 0. : 1.;
  } else {
    p = mod(vec2(a, b) * tile + ink.pan - ink.org + ink.travel * pace, tile) + ink.org;
    // Each stroke lives for its own length of time, so they never fade in and out together.
    life = sin(3.14159 * fract(c * 7. + ink.time * (.09 + .09 * a)));
    // Faint and thin at the tail, full and sharp at the head.
    w = ink.width * (.8 + .6 * a) * pow(u, mix(.7, 1.1, ink.fine)) * (1. - smoothstep(.9, 1., u));
    tail = mix(mix(.06, 0., ink.fine), 1., u * u);
  }
  vec2 q = p + ink.dir * ink.len * (ink.arrows > .5 ? 1. : pace) * (along - 1.);
  // Round the cursor the air parts, and runs half as fast again through the middle of the wake.
  vec2 off = q - ink.pointer; float d = max(length(off), 1.), near = ink.bend * exp(-d * d / 12100.);
  q += off / d * near * 56. * smoothstep(0., 40., d) + ink.dir * dot(off, ink.dir) * near * .5;
  q += vec2(-ink.dir.y, ink.dir.x) * side * w * .5;
  // Lays the flat drawing on the ground when the map is tilted, behind everything that stands on it.
  vec3 g = vec3(q, 1.), s = vec3(dot(ink.m0.xyz, g), dot(ink.m1.xyz, g), dot(ink.m2.xyz, g));
  gl_Position = vec4(s.x / ink.size.x * 2. - s.z, s.z - s.y / ink.size.y * 2., s.z * .99999, s.z);
  vAlpha = life * tail * (ink.arrows > .5 ? 1.3 : .6 + .5 * b) * (1. + .6 * near) * (ink.arrows > .5 ? 1. : 1. + .45 * ink.fine);
  // Over the likely area the strokes step back, so that it reads first.
  if (ink.hole.z > 0.) vAlpha *= 1. - .55 * (1. - smoothstep(.7, 1.3, length(q - ink.hole.xy) / ink.hole.z));
}`;
const fs = `#version 300 es
precision highp float;
in float vAlpha;
out vec4 fragColor;
void main() { float a = min(1., ink.color.a * vAlpha); fragColor = vec4(ink.color.rgb * a, a); }`;

const strip = arrows => new Float32Array((arrows ? [0, .35, .7, .701, .85, 1] : [0, .1, .2, .3, .4, .5, .6, .7, .8, .9, .96, 1]).flatMap(u => [u, -1, u, 1]));

export class InkLayer extends Layer {
  static layerName = 'InkLayer';
  static defaultProps = {ink: {type: 'object', value: null, compare: false}, count: 2000, still: false};
  // The strokes need none of deck.gl's map or picking inputs.
  setShaderModuleProps() {}
  initializeState() { this.build(); }
  updateState({props, oldProps}) { if (oldProps.still !== undefined && props.still !== oldProps.still) this.build(); }
  build() {
    this.state?.model?.destroy(); const value = strip(this.props.still);
    this.setState({model: new Model(this.context.device, {id: this.props.id, vs, fs, modules: [inkUniforms], isInstanced: true,
      geometry: new Geometry({topology: 'triangle-strip', attributes: {positions: {size: 2, value}}}),
      parameters: {depthWriteEnabled: false, depthCompare: 'always', blend: true, blendColorSrcFactor: 'one', blendColorDstFactor: 'one-minus-src-alpha', blendAlphaSrcFactor: 'one', blendAlphaDstFactor: 'one-minus-src-alpha', cullMode: 'none'}})});
  }
  draw() { const {model} = this.state; if (!this.props.ink) return; model.setInstanceCount(this.props.count); model.shaderInputs.setProps({ink: this.props.ink}); model.draw(this.context.renderPass); }
  finalizeState(c) { super.finalizeState(c); this.state.model?.destroy(); }
}
