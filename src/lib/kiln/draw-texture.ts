function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fill(ctx: CanvasRenderingContext2D, color: string, w: number, h: number) {
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, w, h);
}

export function drawTexture(kind: string, ctx: CanvasRenderingContext2D, w = 256, h = 256) {
  const rand = mulberry32(kind.split("").reduce((sum, ch) => sum + ch.charCodeAt(0) * 17, 11));
  const n = (x: number, y: number) => {
    const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453;
    return v - Math.floor(v);
  };
  if (kind === "none" || kind === "solid") {
    fill(ctx, "#d2c1ab", w, h);
    return;
  }
  if (kind === "wood" || kind === "planks") {
    fill(ctx, kind === "planks" ? "#8a5a34" : "#7a4e2c", w, h);
    const boards = kind === "planks" ? 4 : 1;
    for (let b = 0; b < boards; b += 1) {
      const y0 = (h / boards) * b;
      ctx.fillStyle = b % 2 ? "#6e4428" : "#96633c";
      ctx.fillRect(0, y0, w, h / boards - 3);
      for (let x = 0; x < w; x += 2) {
        const shade = 90 + n(x, b + 3) * 50;
        ctx.fillStyle = `rgba(${shade}, ${shade * 0.62}, ${shade * 0.35}, 0.18)`;
        ctx.fillRect(x, y0, 1, h / boards);
      }
    }
    return;
  }
  if (kind === "stone" || kind === "brick") {
    fill(ctx, kind === "brick" ? "#7a4038" : "#8a857c", w, h);
    if (kind === "brick") {
      const bh = 32;
      const bw = 64;
      for (let row = 0; row < h / bh; row += 1) {
        for (let col = -1; col < w / bw + 1; col += 1) {
          const x = col * bw + (row % 2 ? bw / 2 : 0);
          ctx.fillStyle = `rgb(${120 + rand() * 40}, ${58 + rand() * 24}, ${48 + rand() * 16})`;
          ctx.fillRect(x + 2, row * bh + 2, bw - 4, bh - 4);
        }
      }
      return;
    }
    for (let i = 0; i < 40; i += 1) {
      ctx.fillStyle = `rgba(${60 + rand() * 80}, ${58 + rand() * 70}, ${52 + rand() * 60}, 0.45)`;
      ctx.beginPath();
      ctx.ellipse(rand() * w, rand() * h, 18 + rand() * 36, 12 + rand() * 22, rand() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  if (kind === "metal" || kind === "rust") {
    fill(ctx, kind === "rust" ? "#8a4a2c" : "#8d9298", w, h);
    for (let y = 0; y < h; y += 2) {
      ctx.fillStyle = `rgba(255,255,255,${0.03 + n(0, y) * 0.08})`;
      ctx.fillRect(0, y, w, 1);
    }
    for (let i = 0; i < (kind === "rust" ? 80 : 30); i += 1) {
      ctx.fillStyle = kind === "rust" ? `rgba(${120 + rand() * 80}, ${40 + rand() * 30}, 20, 0.55)` : `rgba(20,20,24,${rand() * 0.35})`;
      ctx.fillRect(rand() * w, rand() * h, 2 + rand() * 6, 2 + rand() * 4);
    }
    return;
  }
  if (kind === "cloth") {
    fill(ctx, "#b56548", w, h);
    for (let y = 0; y < h; y += 6) {
      for (let x = 0; x < w; x += 6) {
        ctx.fillStyle = (x + y) % 12 === 0 ? "rgba(255,255,255,0.12)" : "rgba(0,0,0,0.1)";
        ctx.fillRect(x, y, 3, 3);
      }
    }
    return;
  }
  if (kind === "clay") {
    fill(ctx, "#b46545", w, h);
    for (let i = 0; i < 70; i += 1) {
      ctx.fillStyle = `rgba(${80 + rand() * 80}, ${40 + rand() * 30}, ${30}, 0.25)`;
      ctx.beginPath();
      ctx.arc(rand() * w, rand() * h, 8 + rand() * 20, 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  if (kind === "hex") {
    fill(ctx, "#2c3330", w, h);
    const r = 18;
    ctx.strokeStyle = "#d7cbb6";
    ctx.lineWidth = 2;
    for (let row = 0; row < 12; row += 1) {
      for (let col = 0; col < 12; col += 1) {
        const x = col * r * 1.75 + (row % 2 ? r * 0.85 : 0);
        const y = row * r * 1.5;
        ctx.beginPath();
        for (let i = 0; i < 6; i += 1) {
          const a = (Math.PI / 3) * i;
          const px = x + Math.cos(a) * r * 0.8;
          const py = y + Math.sin(a) * r * 0.8;
          if (i === 0) ctx.moveTo(px, py);
          else ctx.lineTo(px, py);
        }
        ctx.closePath();
        ctx.stroke();
      }
    }
    return;
  }
  if (kind === "sand") {
    fill(ctx, "#e0c48a", w, h);
    for (let i = 0; i < 400; i += 1) {
      ctx.fillStyle = `rgba(${80 + rand() * 80}, ${60 + rand() * 40}, 30, ${0.25 + rand() * 0.4})`;
      ctx.fillRect(rand() * w, rand() * h, 2, 2);
    }
    return;
  }
  if (kind === "moss") {
    fill(ctx, "#5d6b42", w, h);
    for (let i = 0; i < 50; i += 1) {
      ctx.fillStyle = rand() > 0.5 ? "#3f5230" : "#7d8f55";
      ctx.beginPath();
      ctx.ellipse(rand() * w, rand() * h, 16 + rand() * 30, 10 + rand() * 16, rand(), 0, Math.PI * 2);
      ctx.fill();
    }
    return;
  }
  if (kind === "lava") {
    fill(ctx, "#1a100e", w, h);
    ctx.strokeStyle = "#ff6a1a";
    ctx.lineWidth = 3;
    for (let i = 0; i < 7; i += 1) {
      ctx.beginPath();
      ctx.moveTo(rand() * w, rand() * h);
      for (let s = 0; s < 5; s += 1) ctx.lineTo(rand() * w, rand() * h);
      ctx.stroke();
    }
    return;
  }
  fill(ctx, "#1c1915", w, h);
  ctx.fillStyle = "#e07a3d";
  for (let i = -h; i < w + h; i += 28) {
    ctx.beginPath();
    ctx.moveTo(i, 0);
    ctx.lineTo(i + 14, 0);
    ctx.lineTo(i + 14 + h, h);
    ctx.lineTo(i + h, h);
    ctx.fill();
  }
}
