// How well the colors of an outfit go together, from 0 to 1. Used only to order looks that score the same.
const NAMED = { white: '#F4F4F2', black: '#1C1C1E', gray: '#8A8D90', grey: '#8A8D90', beige: '#DCCBB0', cream: '#EFE3CB', ivory: '#EFE9DC', brown: '#5F4130', tan: '#B58A5A', navy: '#24344F', blue: '#3F6FB5', green: '#4E7F57', olive: '#6F6F4C', red: '#B93A38', maroon: '#6B2433', pink: '#D98CA8', purple: '#6C4A96', orange: '#D9772F', yellow: '#DDBB3F' };

function itemHex(item) {
  if (/^#[0-9a-f]{6}$/i.test(item.colorHex || '')) return item.colorHex;
  const word = String(item.color || '').toLowerCase().split(/[^a-z]+/).find((part) => NAMED[part]);
  return word ? NAMED[word] : '';
}
function tone(hex) {
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const max = Math.max(r, g, b), min = Math.min(r, g, b), range = max - min;
  const hue = range === 0 ? 0 : max === r ? ((g - b) / range + 6) % 6 * 60 : max === g ? ((b - r) / range + 2) * 60 : ((r - g) / range + 4) * 60;
  const light = (max + min) / 2, strength = range === 0 ? 0 : range / (1 - Math.abs(2 * light - 1));
  // Black, white, gray, cream, brown, navy and denim go with almost anything.
  const neutral = range < 0.14 || light < 0.17 || light > 0.9 || (hue < 50 && light < 0.36) || (hue > 20 && hue < 60 && strength < 0.5) || (hue > 195 && hue < 250 && light < 0.42);
  return { hue, light, neutral };
}
function coordination(items) {
  const tones = items.map((item) => ({ category: item.category, hex: itemHex(item) })).filter(({ hex }) => hex).map((item) => ({ ...item, ...tone(item.hex) }));
  if (tones.length < 2) return 0.5;
  const colors = tones.filter((item) => !item.neutral);
  let score = 1;
  for (let i = 0; i < colors.length; i += 1) for (let j = i + 1; j < colors.length; j += 1) {
    const gap = Math.abs(colors[i].hue - colors[j].hue); const apart = Math.min(gap, 360 - gap);
    score -= apart < 25 ? 0.05 : apart < 50 ? 0.2 : apart > 150 ? 0.25 : 0.45;
  }
  const of = (category) => tones.find((item) => item.category === category);
  const top = of('top') || of('onepiece'), bottom = of('bottom'), layer = of('layer');
  if (top && bottom && Math.abs(top.light - bottom.light) < 0.1 && !(colors.includes(top) && colors.includes(bottom))) score -= 0.12;
  if (top && layer && Math.abs(top.light - layer.light) < 0.08) score -= 0.1;
  if (bottom && layer && Math.abs(bottom.light - layer.light) < 0.06) score -= 0.1;
  if (colors.length === 1) score += 0.04;
  return Math.round(Math.max(0, Math.min(1, score)) * 20) / 20;
}
module.exports = { coordination, itemHex };
