import test from 'node:test';
import assert from 'node:assert/strict';
import { EpisodeCounter, expressionScore, FacialExpression } from '../lib/detector.mjs';
const categories = values => Object.entries(values).map(([categoryName, score]) => ({ categoryName, score }));
const advance = (counter, score, from, to, visible = true) => {
  for (let time = from; time <= to + .001; time += .1) counter.update(score, time, visible);
};
test('sorriso de boca fechada conta; boca aberta e piscada isoladas não contam', () => {
  assert.equal(expressionScore(categories({ jawOpen: 1, eyeBlinkLeft: 1, eyeSquintLeft: 1 })), 0);
  assert.ok(expressionScore(categories({ mouthSmileLeft: .4, mouthSmileRight: .4 })) >= .4);
  assert.equal(expressionScore(), 0);
});
test('exige expressão sustentada, não duplica riso curto e rearma com rosto neutro', () => {
  const counter = new EpisodeCounter();
  counter.update(.8, 0); counter.update(0, .1); assert.equal(counter.count, 0);
  advance(counter, .7, .2, 2); assert.equal(counter.count, 1);
  advance(counter, .01, 2.1, 2.4); advance(counter, .7, 2.5, 3); assert.equal(counter.count, 1);
  advance(counter, .01, 3.1, 4.2); advance(counter, .7, 4.3, 4.7); assert.equal(counter.count, 2);
});

test('risada longa soma o primeiro ponto e mais um a cada quatro segundos contínuos', () => {
  const counter = new EpisodeCounter();
  advance(counter, .8, 0, .4); assert.equal(counter.count, 1);
  advance(counter, .8, .5, 4.3); assert.equal(counter.count, 1);
  const bonus = counter.update(.8, 4.4);
  assert.equal(bonus.counted, true); assert.equal(bonus.repeated, true); assert.equal(counter.count, 2);
  assert.equal(counter.update(.8, 4.4).counted, false, 'Frame duplicado não pode somar.');
  advance(counter, .8, 4.5, 8.3); assert.equal(counter.count, 2);
  counter.update(.8, 8.4); assert.equal(counter.count, 3);
  advance(counter, .8, 8.5, 12.4); assert.equal(counter.count, 4);
});
test('pausa curta interrompe os quatro segundos, sem criar um episódio novo', () => {
  const counter = new EpisodeCounter();
  advance(counter, .8, 0, 3.9); assert.equal(counter.count, 1);
  counter.update(0, 4); counter.update(.8, 4.1);
  advance(counter, .8, 4.2, 8); assert.equal(counter.count, 1);
  counter.update(.8, 8.1); assert.equal(counter.count, 2);
});
test('sem rosto, múltiplos rostos, frames inválidos e lacunas não rendem pontos por tempo', () => {
  for (const interruption of ['missing', 'gap', 'invalid']) {
    const counter = new EpisodeCounter();
    advance(counter, .8, 0, 3.9);
    if (interruption === 'missing') advance(counter, .8, 4, 8, false);
    if (interruption === 'invalid') advance(counter, NaN, 4, 8);
    counter.update(.8, 8.1); assert.equal(counter.count, 1);
    advance(counter, .8, 8.2, 12); assert.equal(counter.count, 1);
    counter.update(.8, 12.1); assert.equal(counter.count, 2);
  }
});
test('sensibilidade alta inclui sorriso leve', () => {
  const sensitive = new EpisodeCounter({ threshold: .15 });
  const strict = new EpisodeCounter({ threshold: .5 });
  advance(sensitive, .2, 0, 1); advance(strict, .2, 0, 1);
  assert.equal(sensitive.count, 1); assert.equal(strict.count, 0);
});
test('perder rosto ou encontrar múltiplos rostos não encerra episódio nem conta novamente', () => {
  const counter = new EpisodeCounter();
  advance(counter, .8, 0, 1);
  advance(counter, 0, 1.1, 3, false);
  advance(counter, .8, 3.1, 4);
  assert.equal(counter.count, 1);
  advance(counter, .01, 4.1, 5.2); advance(counter, .8, 5.3, 5.7);
  assert.equal(counter.count, 2);
});
test('lacunas e resultados inválidos não comprovam início nem fim de sorriso', () => {
  const counter = new EpisodeCounter();
  counter.update(.8, 0); counter.update(.8, 4); assert.equal(counter.count, 0);
  advance(counter, .8, 4.1, 4.5); assert.equal(counter.count, 1);
  counter.update(NaN, 4.6); counter.update(.8, 4.4);
  counter.update(0, 5); counter.update(0, 9); assert.equal(counter.active, true);
  counter.reset(); assert.equal(counter.count, 0);
});

function face({ smile = .02, eyes = .02, cheeks = 0, jaw = 0, blink = 0, pucker = 0, left = smile, right = smile } = {}) {
  return categories({ mouthSmileLeft: left, mouthSmileRight: right, eyeSquintLeft: eyes, eyeSquintRight: eyes, cheekSquintLeft: cheeks, cheekSquintRight: cheeks, jawOpen: jaw, eyeBlinkLeft: blink, eyeBlinkRight: blink, mouthPucker: pucker });
}
function calibrated() {
  return new FacialExpression();
}
test('começa pronto sem exigir fala, calibração ou movimentar a boca', () => {
  const expression = new FacialExpression();
  assert.equal(expression.observe(face(), 0).ready, true);
  assert.equal(expression.observe(face(), .1).ready, true);
  assert.ok(expression.observe(face({ smile: .8 }), .2).score > .7);
});
test('ajuste neutro é opcional e termina com rosto parado, sem falar', () => {
  const expression = new FacialExpression({ calibrate: true });
  for (let i = 0; i <= 10; i++) assert.equal(expression.observe(face(), i / 10).score, 0);
  assert.equal(expression.phase, 'ready');
  assert.equal(expression.observe(face(), 1.1).ready, true);
});
test('fala normal com boca aberta e cantos esticados não soma; piscada não é apoio de sorriso', () => {
  const expression = calibrated(), counter = new EpisodeCounter({ threshold: .15 });
  for (let i = 55; i < 155; i++) {
    const evidence = expression.observe(face({ smile: .25 + .23 * Math.abs(Math.sin(i)), jaw: i % 2 ? .8 : .05, eyes: i % 5 ? .02 : .8, blink: i % 5 ? 0 : .9 }), i / 10);
    counter.update(evidence.score, i / 10);
  }
  assert.equal(counter.count, 0);
});
test('falar rindo continua contando mesmo com mandíbula articulando; mantém um episódio', () => {
  const expression = calibrated(), counter = new EpisodeCounter();
  for (let i = 55; i < 85; i++) counter.update(expression.observe(face({ smile: .72, eyes: .2, jaw: i % 2 ? .8 : .05 }), i / 10).score, i / 10);
  assert.equal(counter.count, 1);
});
test('risadinha de boca fechada com apoio dos olhos conta em sensibilidade alta', () => {
  const expression = calibrated(), counter = new EpisodeCounter({ threshold: .2 });
  for (let i = 55; i < 65; i++) counter.update(expression.observe(face({ smile: .26, eyes: .2 }), i / 10).score, i / 10);
  assert.equal(counter.count, 1);
});
test('articulação dominante e sorriso só de um canto não bastam', () => {
  const expression = calibrated();
  assert.equal(expression.observe(face({ smile: .35, eyes: .25, pucker: .9 }), 5.5).score, 0);
  assert.equal(expression.observe(face({ left: .8, right: .12, eyes: .25 }), 5.6).score, 0);
});
