// ARGOS // OS — Datalink mesh graph

import { dist } from './util.js';

export function updateMeshGraph(sim) {
  const nodes = [
    { id: sim.hub.id, x: sim.hub.x, y: sim.hub.y, kind: 'hub' },
    ...sim.relays.map((r) => ({ id: r.id, x: r.x, y: r.y, kind: 'relay' })),
    ...sim.drones
      .filter((d) => d.state !== 'REARM')
      .map((d) => ({ id: d.id, x: d.x, y: d.y, kind: 'drone', airframe: d.airframe })),
  ];

  const edges = [];
  for (const r of sim.relays) {
    edges.push({
      ax: sim.hub.x,
      ay: sim.hub.y,
      bx: r.x,
      by: r.y,
      kind: r.retrofits.mirror ? 'optical' : 'backbone',
    });
  }
  for (let i = 0; i < sim.relays.length; i++) {
    for (let j = i + 1; j < sim.relays.length; j++) {
      if (dist(sim.relays[i].x, sim.relays[i].y, sim.relays[j].x, sim.relays[j].y) <= 460) {
        edges.push({
          ax: sim.relays[i].x,
          ay: sim.relays[i].y,
          bx: sim.relays[j].x,
          by: sim.relays[j].y,
          kind: 'backbone',
        });
      }
    }
  }
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    if (a.kind !== 'drone') continue;
    let links = 0;
    for (let j = 0; j < nodes.length && links < 2; j++) {
      if (i === j) continue;
      const b = nodes[j];
      const maxD = b.kind === 'drone' ? (a.airframe === 'spectre' ? 210 : 165) : 260;
      if (dist(a.x, a.y, b.x, b.y) <= maxD) {
        edges.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, kind: 'tactical' });
        links++;
      }
    }
  }
  sim.meshEdges = edges;
}
