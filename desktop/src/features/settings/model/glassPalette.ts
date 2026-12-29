export function glassPalette(pixels: Uint8ClampedArray, width: number) {
  let light = 0, weight = 0, red = 0, green = 0, blue = 0;
  const height = pixels.length / 4 / width;
  for (let i = 0; i < pixels.length; i += 4) {
    const [r, g, b, a] = pixels.subarray(i, i + 4);
    const x = ((i / 4) % width + .5) / width - .5;
    const y = (Math.floor(i / 4 / width) + .5) / height - .5;
    const w = (a / 255) / (1 + 12 * (x * x + y * y));
    light += w * (.2126 * r + .7152 * g + .0722 * b);
    weight += w;
    const chroma = Math.max(r, g, b) - Math.min(r, g, b);
    const saturation = w * (1 + chroma * chroma);
    red += saturation * r;
    green += saturation * g;
    blue += saturation * b;
  }
  const bright = light > weight * 146;
  const max = Math.max(red, green, blue);
  const range = max - Math.min(red, green, blue);
  let hue = 212;
  if (range > .055 * max) {
    const sector = max === red ? (green - blue) / range
      : max === green ? 2 + (blue - red) / range : 4 + (red - green) / range;
    hue = (Math.round(sector * 60) + 360) % 360;
  }
  return { bright, hue };
}

export function sampleGlassImage(image: HTMLImageElement) {
  const canvas = document.createElement("canvas");
  canvas.width = 40;
  canvas.height = 24;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.drawImage(image, 0, 0, 40, 24);
  return glassPalette(ctx.getImageData(0, 0, 40, 24).data, 40);
}
