import * as THREE from "three";

export function buildExtrude(preset: string): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  let depth = 0.4;
  switch (preset) {
    case "house":
      shape.moveTo(-0.7, 0);
      shape.lineTo(0.7, 0);
      shape.lineTo(0.7, 0.72);
      shape.lineTo(0, 1.22);
      shape.lineTo(-0.7, 0.72);
      shape.closePath();
      depth = 1.15;
      break;
    case "wall":
      shape.moveTo(-1.1, 0);
      shape.lineTo(1.1, 0);
      shape.lineTo(1.1, 1.15);
      shape.lineTo(-1.1, 1.15);
      shape.closePath();
      depth = 0.18;
      break;
    case "gem":
      shape.moveTo(0, 0);
      shape.lineTo(0.28, 0.22);
      shape.lineTo(0.16, 0.7);
      shape.lineTo(0, 0.96);
      shape.lineTo(-0.16, 0.7);
      shape.lineTo(-0.28, 0.22);
      shape.closePath();
      depth = 0.36;
      break;
    case "plaque":
      shape.moveTo(-0.55, 0.08);
      shape.lineTo(-0.47, 0);
      shape.lineTo(0.47, 0);
      shape.lineTo(0.55, 0.08);
      shape.lineTo(0.55, 0.62);
      shape.lineTo(0.47, 0.7);
      shape.lineTo(-0.47, 0.7);
      shape.lineTo(-0.55, 0.62);
      shape.closePath();
      depth = 0.08;
      break;
    case "wedge":
      shape.moveTo(-0.7, 0);
      shape.lineTo(0.7, 0);
      shape.lineTo(-0.7, 0.7);
      shape.closePath();
      depth = 0.8;
      break;
    default: {
      const spikes = 5;
      const outer = 0.62;
      const inner = 0.26;
      for (let i = 0; i < spikes * 2; i += 1) {
        const radius = i % 2 === 0 ? outer : inner;
        const angle = (i / (spikes * 2)) * Math.PI * 2 - Math.PI / 2;
        const x = Math.cos(angle) * radius;
        const y = Math.sin(angle) * radius;
        if (i === 0) shape.moveTo(x, y);
        else shape.lineTo(x, y);
      }
      shape.closePath();
      depth = 0.16;
    }
  }
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.025,
    bevelSize: 0.02,
    bevelSegments: 1,
    curveSegments: 6,
  });
  geo.computeBoundingBox();
  const box = geo.boundingBox;
  if (box) geo.translate(-(box.min.x + box.max.x) / 2, -box.min.y, -(box.min.z + box.max.z) / 2);
  return geo;
}
