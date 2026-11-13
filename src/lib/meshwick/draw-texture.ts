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
  if (kind === "carbon_fiber") {
    fill(ctx, "#191a1e", w, h);
    const cell = 16;
    for (let y = 0; y < h; y += cell) {
      for (let x = 0; x < w; x += cell) {
        const even = (x / cell + y / cell) % 2 === 0;
        ctx.fillStyle = even ? "#26282d" : "#131418";
        ctx.fillRect(x, y, cell, cell);
        ctx.strokeStyle = even ? "rgba(210, 220, 235, 0.07)" : "rgba(0, 0, 0, 0.35)";
        ctx.lineWidth = 1;
        for (let i = -cell; i < cell; i += 4) {
          ctx.beginPath();
          ctx.moveTo(x + i, y);
          ctx.lineTo(x + i + cell, y + cell);
          ctx.stroke();
        }
      }
    }
    return;
  }
  if (kind === "brushed_metal") {
    fill(ctx, "#9ba1a7", w, h);
    for (let y = 0; y < h; y += 1) {
      ctx.fillStyle = `rgba(${190 + rand() * 60}, ${198 + rand() * 55}, ${208 + rand() * 45}, ${0.12 + rand() * 0.22})`;
      ctx.fillRect(0, y, w, 1);
    }
    for (let i = 0; i < 26; i += 1) {
      const y = rand() * h;
      ctx.strokeStyle = `rgba(255, 255, 255, ${0.08 + rand() * 0.16})`;
      ctx.lineWidth = 0.5 + rand();
      ctx.beginPath();
      ctx.moveTo(rand() * w * 0.4, y);
      ctx.lineTo(rand() * w * 0.7 + w * 0.3, y + (rand() - 0.5) * 2);
      ctx.stroke();
    }
    return;
  }
  if (kind === "scifi_plating") {
    fill(ctx, "#2f353c", w, h);
    const cell = 64;
    for (let row = 0; row < h / cell; row += 1) {
      for (let col = 0; col < w / cell; col += 1) {
        const x = col * cell;
        const y = row * cell;
        const tone = 44 + Math.floor(rand() * 26);
        ctx.fillStyle = `rgb(${tone}, ${tone + 6}, ${tone + 12})`;
        ctx.fillRect(x + 2, y + 2, cell - 4, cell - 4);
        ctx.strokeStyle = "rgba(8, 10, 12, 0.6)";
        ctx.lineWidth = 3;
        ctx.strokeRect(x + 2, y + 2, cell - 4, cell - 4);
        ctx.strokeStyle = "rgba(160, 200, 220, 0.12)";
        ctx.lineWidth = 1;
        ctx.strokeRect(x + 5, y + 5, cell - 10, cell - 10);
        ctx.fillStyle = "rgba(190, 200, 210, 0.55)";
        for (const [rx, ry] of [[12, 12], [cell - 12, 12], [12, cell - 12], [cell - 12, cell - 12]]) {
          ctx.beginPath();
          ctx.arc(x + rx, y + ry, 1.6, 0, Math.PI * 2);
          ctx.fill();
        }
        if ((row + col) % 5 === 2) {
          ctx.fillStyle = "#c9973a";
          ctx.fillRect(x + 8, y + cell / 2 - 3, cell - 16, 6);
          ctx.fillStyle = "rgba(20, 18, 14, 0.85)";
          for (let i = 0; i < cell - 20; i += 12) ctx.fillRect(x + 12 + i, y + cell / 2 - 3, 6, 6);
        }
      }
    }
    return;
  }
  if (kind === "weathered_metal") {
    fill(ctx, "#70767c", w, h);
    for (let y = 0; y < h; y += 3) {
      ctx.fillStyle = `rgba(255, 255, 255, ${n(1, y) * 0.08})`;
      ctx.fillRect(0, y, w, 1);
    }
    for (let i = 0; i < 26; i += 1) {
      const x = rand() * w;
      const y = rand() * h;
      const r = 6 + rand() * 22;
      const patch = ctx.createRadialGradient(x, y, 0, x, y, r);
      patch.addColorStop(0, `rgba(${120 + rand() * 50}, ${56 + rand() * 26}, 26, 0.75)`);
      patch.addColorStop(1, "rgba(120, 56, 26, 0)");
      ctx.fillStyle = patch;
      ctx.beginPath();
      ctx.arc(x, y, r, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 18; i += 1) {
      const x = rand() * w;
      const y = rand() * h;
      ctx.strokeStyle = `rgba(40, 28, 20, ${0.15 + rand() * 0.25})`;
      ctx.lineWidth = 1 + rand() * 1.5;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + (rand() - 0.5) * 6, y + 20 + rand() * 60);
      ctx.stroke();
    }
    return;
  }
  if (kind === "circuit") {
    fill(ctx, "#0f1f19", w, h);
    const step = 16;
    ctx.strokeStyle = "rgba(90, 160, 120, 0.10)";
    ctx.lineWidth = 1;
    for (let x = 0; x <= w; x += step) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, h);
      ctx.stroke();
    }
    for (let y = 0; y <= h; y += step) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }
    const pads: Array<[number, number]> = [];
    for (let i = 0; i < 24; i += 1) {
      let x = Math.round(rand() * (w / step - 1)) * step + step / 2;
      let y = Math.round(rand() * (h / step - 1)) * step + step / 2;
      const gold = i % 3 === 0;
      ctx.strokeStyle = gold ? "#d8a24a" : "#3f8f6a";
      ctx.lineWidth = gold ? 3 : 2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      const segments = 3 + Math.floor(rand() * 4);
      for (let s = 0; s < segments; s += 1) {
        const delta = step * (1 + Math.floor(rand() * 3)) * (rand() < 0.5 ? -1 : 1);
        if ((s + i) % 2 === 0) x = Math.max(step / 2, Math.min(w - step / 2, x + delta));
        else y = Math.max(step / 2, Math.min(h - step / 2, y + delta));
        ctx.lineTo(x, y);
      }
      ctx.stroke();
      pads.push([x, y]);
    }
    for (const [x, y] of pads) {
      ctx.fillStyle = "#d8a24a";
      ctx.beginPath();
      ctx.arc(x, y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = "#0b1512";
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
    for (let i = 0; i < 5; i += 1) {
      const cw = 30 + Math.floor(rand() * 30);
      const ch = 18 + Math.floor(rand() * 20);
      const x = Math.round((rand() * (w - cw)) / step) * step + 4;
      const y = Math.round((rand() * (h - ch)) / step) * step + 4;
      ctx.fillStyle = "#161b1d";
      ctx.fillRect(x, y, cw, ch);
      ctx.strokeStyle = "rgba(120, 200, 160, 0.35)";
      ctx.lineWidth = 1;
      ctx.strokeRect(x + 2, y + 2, cw - 4, ch - 4);
      ctx.fillStyle = "#c9973a";
      for (let p = 6; p < cw - 4; p += 8) {
        ctx.fillRect(x + p, y - 2, 3, 3);
        ctx.fillRect(x + p, y + ch - 1, 3, 3);
      }
      ctx.fillStyle = "rgba(215, 225, 220, 0.5)";
      ctx.fillRect(x + 6, y + ch / 2 - 1, cw * 0.45, 2);
    }
    ctx.strokeStyle = "rgba(215, 230, 220, 0.35)";
    ctx.lineWidth = 2;
    ctx.strokeRect(8, 8, 20, 20);
    ctx.beginPath();
    ctx.arc(18, 18, 4, 0, Math.PI * 2);
    ctx.stroke();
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
