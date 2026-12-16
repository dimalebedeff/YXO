// Преломление стекла: backdrop-filter со своей картой смещений для каждого элемента с data-lens.
// Карта: красный и зелёный каналы говорят, откуда взять пиксель по x и y. У кромки луч уходит внутрь.
const DEFAULTS = {
  shift: 52, // сила преломления у кромки, px
  rim: 32, // ширина кромки, px
  zoom: 0.07, // лёгкое увеличение в середине
  blur: 1.3,
  tone: 'saturate(2.5)',
  curve: '0 .24 .44 .52 .54', // гасит только яркое, чтобы текст читался над любой волной
};
const SVG = 'http://www.w3.org/2000/svg';

let count = 0;

function displacementMap(width, height, radius, { shift, rim, zoom }) {
  const canvas = new OffscreenCanvas(width, height);
  const g = canvas.getContext('2d');
  const image = g.createImageData(width, height);
  const scale = shift * 2 + zoom * Math.max(width, height);
  const cx = width / 2;
  const cy = height / 2;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const px = x + 0.5 - cx;
      const py = y + 0.5 - cy;
      const ax = Math.abs(px) - cx + radius;
      const ay = Math.abs(py) - cy + radius;
      const ox = Math.max(ax, 0);
      const oy = Math.max(ay, 0);
      const corner = Math.hypot(ox, oy);
      const depth = radius - corner - Math.min(Math.max(ax, ay), 0); // расстояние до края
      let nx = corner ? ox / corner : Number(ax > ay);
      let ny = corner ? oy / corner : Number(ax <= ay);
      nx *= Math.sign(px);
      ny *= Math.sign(py);
      const t = Math.min(1, Math.max(0, depth) / rim);
      const bend = shift * (1 - Math.sqrt(1 - (1 - t) ** 2));
      const i = (y * width + x) * 4;
      image.data[i] = 127.5 + ((-nx * bend - px * zoom) / scale) * 255;
      image.data[i + 1] = 127.5 + ((-ny * bend - py * zoom) / scale) * 255;
      image.data[i + 2] = 128;
      image.data[i + 3] = 255;
    }
  }
  g.putImageData(image, 0, 0);
  return { canvas, scale };
}

const element = (name, attributes) => {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, value);
  return node;
};

const toDataUrl = async (canvas) => {
  const reader = new FileReader();
  reader.readAsDataURL(await canvas.convertToBlob());
  await new Promise((resolve) => { reader.onload = resolve; });
  return reader.result;
};

export function refract(node) {
  const options = { ...DEFAULTS, ...JSON.parse(node.dataset.lens) };
  const id = `lens-${++count}`;
  const svg = element('svg', { width: 0, height: 0, style: 'position:absolute' });
  const filter = element('filter', {
    id, x: 0, y: 0, filterUnits: 'userSpaceOnUse', primitiveUnits: 'userSpaceOnUse', 'color-interpolation-filters': 'sRGB',
  });
  const map = element('feImage', { x: 0, y: 0, preserveAspectRatio: 'none', result: 'map' });
  const bend = element('feDisplacementMap', { in: 'SourceGraphic', in2: 'map', xChannelSelector: 'R', yChannelSelector: 'G' });
  const curve = element('feComponentTransfer', {});
  for (const channel of 'RGB') curve.append(element(`feFunc${channel}`, { type: 'table', tableValues: options.curve }));
  filter.append(map, bend, curve);
  svg.append(filter);
  document.body.append(svg);

  let size = '';
  const update = async () => {
    const width = node.offsetWidth;
    const height = node.offsetHeight;
    const next = `${width}x${height}`;
    if (!width || !height || next === size) return;
    size = next;
    const radius = Math.min(parseFloat(getComputedStyle(node).borderTopLeftRadius), width / 2, height / 2);
    const { canvas, scale } = displacementMap(width, height, radius, options);
    const url = await toDataUrl(canvas);
    if (size !== next) return; // пока считали, размер снова изменился
    for (const part of [filter, map]) {
      part.setAttribute('width', width);
      part.setAttribute('height', height);
    }
    map.setAttribute('href', url);
    bend.setAttribute('scale', scale);
    node.style.backdropFilter = `url(#${id}) blur(${options.blur}px) ${options.tone}`;
  };
  let timer;
  new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(update, size ? 90 : 0);
  }).observe(node);
}
