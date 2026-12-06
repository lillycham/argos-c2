// ARGOS // OS — HiDPI Tactical Vector, Airframe, Optical Relay & Cyber Worm Renderer

import { WORLD, THEMES, RELAY_RETROFITS, FLIGHT_ROES } from './config.js';
import { cyberStats, dewSweepStats, ewStats, salvoStats } from './rules.js';
import { TerrainLayer } from './terrain.js';

export class TacticalRenderer {
  constructor(canvas, staticCanvas = null) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    // Static layer under the main canvas: background, terrain chart and fixed sensor domes.
    // Redrawn only when its signature changes, not every frame.
    this.staticCanvas = staticCanvas;
    this.staticCtx = staticCanvas ? staticCanvas.getContext('2d') : null;
    this.staticKey = null;
    this.staticShake = '';
    this.terrain = new TerrainLayer();
    this.theme = 'day';
    this.scale = 1;
    this.offsetX = 0;
    this.offsetY = 0;
    this.viewW = 1;
    this.viewH = 1;
    this.dpr = 1;
    this.sweepGradients = new Map();
    this.fx = null;
  }

  setTheme(theme) {
    this.theme = theme;
  }

  resize(width, height) {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.viewW = Math.max(1, width);
    this.viewH = Math.max(1, height);
    const pxW = Math.round(this.viewW * this.dpr);
    const pxH = Math.round(this.viewH * this.dpr);
    this.canvas.width = pxW;
    this.canvas.height = pxH;
    if (this.staticCanvas) {
      this.staticCanvas.width = pxW;
      this.staticCanvas.height = pxH;
    }

    const sx = this.viewW / WORLD.width;
    const sy = this.viewH / WORLD.height;
    this.scale = Math.min(sx, sy);
    // Snap the world origin to whole device pixels so the terrain blits without resampling.
    this.offsetX = Math.round((this.viewW - WORLD.width * this.scale) * 0.5 * this.dpr) / this.dpr;
    this.offsetY = Math.round((this.viewH - WORLD.height * this.scale) * 0.5 * this.dpr) / this.dpr;
    this.staticKey = null;
  }

  screenToWorld(sx, sy) {
    return {
      x: (sx - this.offsetX) / this.scale,
      y: (sy - this.offsetY) / this.scale,
    };
  }

  worldToScreen(wx, wy) {
    return {
      x: wx * this.scale + this.offsetX,
      y: wy * this.scale + this.offsetY,
    };
  }

  // Hub and relay sensor domes (fill + dashed ring). The radar sweep is drawn per frame.
  sensorSources(sim) {
    const out = [{ x: sim.hub.x, y: sim.hub.y, r: sim.hub.sensorRadius, ang: sim.hub.radarAngle, eccm: false, settled: true }];
    for (const r of sim.relays) {
      out.push({
        x: r.x,
        y: r.y,
        r: r.sensorRadius * r.deployAnim,
        ang: r.radarAngle,
        eccm: r.retrofits.eccm,
        settled: r.deployAnim >= 1,
      });
    }
    return out;
  }

  renderStatic(sim, sources) {
    const ctx = this.staticCtx;
    const topo = sim.scenario.topology || 'open';
    let key = `${this.theme}|${sim.scenario.seed}|${topo}|${this.canvas.width}x${this.canvas.height}`;
    for (const s of sources) key += `|${s.x},${s.y},${s.r.toFixed(1)},${s.eccm ? 1 : 0}`;
    if (key === this.staticKey) return;
    this.staticKey = key;

    const P = THEMES[this.theme];
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.fillStyle = P.bg;
    ctx.fillRect(0, 0, this.viewW, this.viewH);
    ctx.translate(this.offsetX, this.offsetY);
    ctx.scale(this.scale, this.scale);

    const mapCanvas = this.terrain.getCanvas(sim.scenario.seed, this.theme, this.scale * this.dpr, topo);
    ctx.drawImage(mapCanvas, 0, 0, mapCanvas.width / (this.scale * this.dpr), mapCanvas.height / (this.scale * this.dpr));

    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, WORLD.width, WORLD.height);
    ctx.clip();

    ctx.strokeStyle = P.gridMajor;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, WORLD.width - 1, WORLD.height - 1);

    if (sim.terrain.isCanyon) {
      // Trace LOS-clipped visibility polygons so players see exact mesa radar shadows at 0ms/frame!
      for (const s of sources) {
        const rays = 72;
        const pts = [];
        for (let i = 0; i < rays; i++) {
          const ang = (i / rays) * Math.PI * 2;
          let visR = s.r;
          for (let step = 1; step <= 14; step++) {
            const tr = (step / 14) * s.r;
            const px = s.x + Math.cos(ang) * tr;
            const py = s.y + Math.sin(ang) * tr;
            if (!sim.terrain.hasLineOfSight(s.x, s.y, 0.14, px, py, 0.08)) {
              visR = ((step - 1) / 14) * s.r;
              break;
            }
          }
          pts.push([s.x + Math.cos(ang) * visR, s.y + Math.sin(ang) * visR]);
        }

        // Subtle radar shadow fill inside sensor circle outside visible polygon
        ctx.save();
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = pts.length - 1; i >= 0; i--) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fillStyle = P.shadowFill;
        ctx.fill('evenodd');

        // Active LOS-visible sensor fill
        ctx.beginPath();
        ctx.moveTo(pts[0][0], pts[0][1]);
        for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
        ctx.closePath();
        ctx.fillStyle = P.sensorFill;
        ctx.fill();
        ctx.restore();
      }
    } else {
      ctx.fillStyle = P.sensorFill;
      for (const s of sources) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    for (const s of sources) {
      ctx.beginPath();
      ctx.setLineDash(s.eccm ? [6, 3] : [4, 5]);
      ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
      ctx.strokeStyle = s.eccm ? P.mirrorStroke : P.sensorStroke;
      ctx.lineWidth = s.eccm ? 1.25 : 1;
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  }

  // fx: the EffectsLayer (floaters, impulses, beams, debris, worm arcs, screen shake).
  render(sim, fx, uiState) {
    this.fx = fx;
    const ctx = this.ctx;
    const P = THEMES[this.theme];
    const sources = this.sensorSources(sim);

    let shakeX = 0;
    let shakeY = 0;
    if (fx.screenShake > 0.1) {
      shakeX = (Math.random() - 0.5) * fx.screenShake;
      shakeY = (Math.random() - 0.5) * fx.screenShake;
    }

    ctx.save();
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    if (this.staticCtx) {
      this.renderStatic(sim, sources);
      const shake = shakeX || shakeY ? `translate(${shakeX.toFixed(2)}px, ${shakeY.toFixed(2)}px)` : '';
      if (shake !== this.staticShake) {
        this.staticShake = shake;
        this.staticCanvas.style.transform = shake;
      }
      ctx.clearRect(0, 0, this.viewW, this.viewH);
    } else {
      ctx.fillStyle = P.bg;
      ctx.fillRect(0, 0, this.viewW, this.viewH);
    }

    ctx.translate(this.offsetX + shakeX, this.offsetY + shakeY);
    ctx.scale(this.scale, this.scale);

    // Clip strictly inside the surveyed tactical sector bounds
    ctx.beginPath();
    ctx.rect(0, 0, WORLD.width, WORLD.height);
    ctx.clip();

    if (!this.staticCtx) {
      const mapCanvas = this.terrain.getCanvas(sim.scenario.seed, this.theme);
      ctx.drawImage(mapCanvas, 0, 0);
      ctx.strokeStyle = P.gridMajor;
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, WORLD.width - 1, WORLD.height - 1);
    }

    // 2. Radar sweeps (domes live on the static layer) & Mobile V-03 Spectre ISR Domes
    this.drawSensorFields(ctx, sim, P, sources, !this.staticCtx);

    // 3. Persistent Flight CAP Anchors & Sector Rings
    this.drawFlightAnchors(ctx, sim, uiState, P);

    // 4. Hostile EW Jamming Bubbles
    this.drawHostileJamZones(ctx, sim, P);

    // 5. Friendly Pulsar EW Denial Fields
    this.drawFriendlyEWFields(ctx, sim, P);

    // 6. Live Datalink & Optical Backbone Mesh
    this.drawDatalinkMesh(ctx, sim, P);

    // 7. Debris / Kill Burn Marks
    this.drawDebris(ctx, sim, P);

    // 8. Contrails & Guidance / Impact Vectors
    this.drawTrailsAndVectors(ctx, sim, P);

    // 9. Infrastructure (Hub & Upgraded Relays)
    this.drawRelays(ctx, sim, P);
    this.drawHub(ctx, sim, P);

    // 10. Hostile Tracks & Uncertainty Ghosts
    this.drawEnemies(ctx, sim, P);

    // 11. Autonomous Friendly Airframes (ANVIL / HORNET / SPECTRE / VANGUARD)
    this.drawDrones(ctx, sim, P);

    // 12. V-04 Vanguard Standoff Micro-Missiles
    this.drawProjectiles(ctx, sim, P);

    // 13. Cyber Hijack Handshakes & Worm Contagion Arcs
    this.drawCyberOps(ctx, sim, P);
    this.drawWormArcs(ctx, sim, P);

    // 14. Aegis DEW Multi-Hop Beams, Shock/Flak Impulses & Floaters
    this.drawBeams(ctx, sim, P);
    this.drawImpulses(ctx, sim, P);
    this.drawFloaters(ctx, sim, P);

    // 15. Palantir-style 45° Elbow Callout on Hovered / Selected Entity
    const focusId = sim.hoveredId || sim.selectedId;
    if (focusId) {
      const entity = sim.getEntityById(focusId);
      if (entity) this.drawElbowCallout(ctx, sim, entity, P);
    }

    // 16. Active Tool Cursor Reticle & Flight Anchor Drag Preview
    if (sim.mode === 'playing' && uiState.cursorInCanvas) {
      this.drawCursorReticle(ctx, sim, uiState, P);
    }

    // 17. OPFOR Exfiltration / Time-Dilation Subtle Tactical Frame
    if (sim.exfilTimer > 0) {
      ctx.save();
      ctx.strokeStyle = P.cyber;
      ctx.lineWidth = 2;
      ctx.setLineDash([8, 6]);
      ctx.strokeRect(6, 6, WORLD.width - 12, WORLD.height - 12);
      ctx.setLineDash([]);
      ctx.font = '600 10px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.cyber;
      ctx.textAlign = 'center';
      ctx.fillText(
        `OPFOR MESH COMPROMISED // FULL TELEMETRY EXFILTRATION ${sim.exfilTimer.toFixed(1)}S`,
        WORLD.width * 0.5,
        24
      );
      ctx.restore();
    }

    if (sim.slowMo && sim.mode === 'playing') {
      ctx.save();
      ctx.strokeStyle = P.friendly;
      ctx.lineWidth = 2;
      ctx.strokeRect(3, 3, WORLD.width - 6, WORLD.height - 6);
      ctx.fillStyle = P.calloutBg;
      ctx.fillRect(WORLD.width * 0.5 - 126, WORLD.height - 34, 252, 22);
      ctx.strokeStyle = P.friendly;
      ctx.lineWidth = 1;
      ctx.strokeRect(WORLD.width * 0.5 - 126, WORLD.height - 34, 252, 22);
      ctx.font = '600 10px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.friendly;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('TACTICAL DILATION ACTIVE // 0.22×', WORLD.width * 0.5, WORLD.height - 23);
      ctx.restore();
    }

    ctx.restore();
  }

  sweepGradient(ctx, P, r, cacheable) {
    const key = `${this.theme}:${r}`;
    let grad = cacheable ? this.sweepGradients.get(key) : null;
    if (!grad) {
      grad = ctx.createRadialGradient(0, 0, 4, 0, 0, r);
      grad.addColorStop(0, P.radarSweep);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      if (cacheable) {
        if (this.sweepGradients.size > 32) this.sweepGradients.clear();
        this.sweepGradients.set(key, grad);
      }
    }
    return grad;
  }

  drawSensorFields(ctx, sim, P, sources, withDomes) {
    const sweepSpan = 0.52;
    for (const s of sources) {
      if (withDomes) {
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fillStyle = P.sensorFill;
        ctx.fill();
        ctx.beginPath();
        ctx.setLineDash(s.eccm ? [6, 3] : [4, 5]);
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.strokeStyle = s.eccm ? P.mirrorStroke : P.sensorStroke;
        ctx.lineWidth = s.eccm ? 1.25 : 1;
        ctx.stroke();
        ctx.setLineDash([]);
      }
      if (s.r < 5) continue;

      // Gradient is built around the origin so one cached object serves every frame.
      ctx.save();
      ctx.translate(s.x, s.y);
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.arc(0, 0, s.r, s.ang - sweepSpan, s.ang);
      ctx.closePath();
      ctx.fillStyle = this.sweepGradient(ctx, P, s.r, s.settled);
      ctx.fill();

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(s.ang) * s.r, Math.sin(s.ang) * s.r);
      ctx.strokeStyle = s.eccm ? P.mirrorStroke : P.sensorStroke;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.restore();
    }

    // Mobile V-03 SPECTRE ISR Sensor Domes
    let any = false;
    ctx.beginPath();
    for (const d of sim.drones) {
      if (d.airframe !== 'spectre') continue;
      ctx.moveTo(d.x + d.sensorRadius, d.y);
      ctx.arc(d.x, d.y, d.sensorRadius, 0, Math.PI * 2);
      any = true;
    }
    if (any) {
      ctx.fillStyle = P.isrFill;
      ctx.fill();
      ctx.setLineDash([3, 4]);
      ctx.strokeStyle = P.isrStroke;
      ctx.lineWidth = 1.05;
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }

  drawFlightAnchors(ctx, sim, uiState, P) {
    for (const fl of sim.flights) {
      const isActive = sim.activeFlightId === fl.id;
      const isDragged = uiState.dragFlightId === fl.id;
      const memberCount = sim.drones.filter((d) => d.flightId === fl.id).length;
      const roeObj = FLIGHT_ROES.find((r) => r.id === fl.roe) || FLIGHT_ROES[0];

      ctx.save();
      // Subtle sector perimeter circle (stronger for active / dragged flight)
      ctx.beginPath();
      ctx.arc(fl.x, fl.y, fl.radius, 0, Math.PI * 2);
      ctx.setLineDash([3, 7]);
      ctx.strokeStyle = isActive || isDragged ? P.friendly : P.inkFaint;
      ctx.globalAlpha = isDragged ? 0.65 : isActive ? 0.34 : 0.16;
      ctx.lineWidth = isActive || isDragged ? 1.2 : 0.85;
      ctx.stroke();
      ctx.setLineDash([]);

      // Faint tether lines to drones on CAP in this flight when active or dragged
      if (isActive || isDragged) {
        ctx.globalAlpha = 0.22;
        ctx.strokeStyle = P.friendly;
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        for (const d of sim.drones) {
          if (d.flightId === fl.id && d.state !== 'REARM') {
            ctx.moveTo(fl.x, fl.y);
            ctx.lineTo(d.x, d.y);
          }
        }
        ctx.stroke();
      }

      // Crisp Swiss Anchor Pin (draggable handle)
      ctx.globalAlpha = 1;
      ctx.translate(fl.x, fl.y);

      const s = isActive || isDragged ? 10 : 8.5;
      ctx.beginPath();
      ctx.moveTo(0, -s);
      ctx.lineTo(s, 0);
      ctx.lineTo(0, s);
      ctx.lineTo(-s, 0);
      ctx.closePath();
      ctx.fillStyle = isActive || isDragged ? P.friendly : P.bgPanel;
      ctx.fill();
      ctx.strokeStyle = isActive || isDragged ? P.ink : P.friendly;
      ctx.lineWidth = 1.3;
      ctx.stroke();

      ctx.font = '700 9px "SF Mono", Menlo, monospace';
      ctx.fillStyle = isActive || isDragged ? P.bgPanel : P.friendly;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(fl.badge, 0, 0.5);

      // Compact micro label beside pin
      ctx.font = '600 8px "SF Mono", Menlo, monospace';
      ctx.fillStyle = isActive || isDragged ? P.friendly : P.inkMuted;
      ctx.textAlign = 'left';
      ctx.fillText(`${fl.id} · ${roeObj.short} (${memberCount})`, s + 5, 0.5);
      ctx.restore();
    }
  }

  drawHostileJamZones(ctx, sim, P) {
    for (const e of sim.enemies) {
      if (e.hijacked || e.type !== 'jammer' || e.jamDisabled > 0) continue;
      const r = e.jamRadius;
      ctx.save();
      ctx.beginPath();
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.fillStyle = P.hostileJamFill;
      ctx.fill();

      ctx.clip();
      ctx.strokeStyle = P.hostileJamStroke;
      ctx.globalAlpha = 0.22;
      ctx.lineWidth = 1;
      const step = 16;
      const drift = (sim.simTime * 18) % step;
      ctx.beginPath();
      for (let d = -r * 2; d <= r * 2; d += step) {
        ctx.moveTo(e.x + d + drift, e.y - r);
        ctx.lineTo(e.x + d + drift - r, e.y + r);
      }
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.beginPath();
      ctx.setLineDash([3, 4]);
      ctx.arc(e.x, e.y, r, 0, Math.PI * 2);
      ctx.strokeStyle = P.hostileJamStroke;
      ctx.lineWidth = 1.15;
      ctx.stroke();
      ctx.setLineDash([]);

      const waveR = (sim.simTime * 42) % r;
      ctx.beginPath();
      ctx.arc(e.x, e.y, waveR, 0, Math.PI * 2);
      ctx.strokeStyle = P.hostileJamStroke;
      ctx.globalAlpha = (1 - waveR / r) * 0.45;
      ctx.stroke();
      ctx.restore();
    }
  }

  drawFriendlyEWFields(ctx, sim, P) {
    for (const f of sim.ewFields) {
      const fade = Math.min(1, f.timer / 1.2);
      ctx.save();
      ctx.globalAlpha = fade;
      ctx.beginPath();
      ctx.arc(f.x, f.y, f.r, 0, Math.PI * 2);
      ctx.fillStyle = P.ewFill;
      ctx.fill();
      ctx.strokeStyle = P.ew;
      ctx.lineWidth = 1.4;
      ctx.stroke();

      const pr = f.r * f.pulse;
      ctx.beginPath();
      ctx.arc(f.x, f.y, pr, 0, Math.PI * 2);
      ctx.strokeStyle = P.ew;
      ctx.globalAlpha = fade * (1 - f.pulse) * 0.85;
      ctx.lineWidth = 1.5;
      ctx.stroke();

      ctx.globalAlpha = fade * 0.75;
      for (let k = 0; k < 12; k++) {
        const a = (k / 12) * Math.PI * 2 + sim.simTime * 0.5;
        ctx.beginPath();
        ctx.moveTo(f.x + Math.cos(a) * (f.r - 7), f.y + Math.sin(a) * (f.r - 7));
        ctx.lineTo(f.x + Math.cos(a) * f.r, f.y + Math.sin(a) * f.r);
        ctx.stroke();
      }

      ctx.font = '600 9px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.ew;
      ctx.textAlign = 'center';
      ctx.fillText(`PULSAR EW // ${f.timer.toFixed(1)}S`, f.x, f.y - f.r - 6);
      ctx.restore();
    }
  }

  drawDatalinkMesh(ctx, sim, P) {
    const edges = sim.meshEdges;
    if (edges.length === 0) return;
    const styles = {
      optical: { stroke: P.mirrorStroke, width: 1.5, dash: [], packet: P.mirrorStroke, speed: 0.85 },
      backbone: { stroke: P.friendlyLink, width: 1.15, dash: [], packet: P.friendlyPacket, speed: 0.55 },
      tactical: { stroke: P.friendlyLink, width: 0.75, dash: [3, 4], packet: P.friendlyPacket, speed: 0.95 },
    };

    ctx.save();
    // One path per link kind
    for (const kind of ['tactical', 'backbone', 'optical']) {
      const st = styles[kind];
      let any = false;
      ctx.beginPath();
      for (const edge of edges) {
        if (edge.kind !== kind) continue;
        ctx.moveTo(edge.ax, edge.ay);
        ctx.lineTo(edge.bx, edge.by);
        any = true;
      }
      if (!any) continue;
      ctx.strokeStyle = st.stroke;
      ctx.lineWidth = st.width;
      ctx.setLineDash(st.dash);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // Travelling packets, grouped by colour
    for (const color of [P.friendlyPacket, P.mirrorStroke]) {
      ctx.fillStyle = color;
      for (let i = 0; i < edges.length; i++) {
        const edge = edges[i];
        const st = styles[edge.kind] || styles.tactical;
        if (st.packet !== color) continue;
        const t = (sim.simTime * st.speed + i * 0.27) % 1;
        const px = edge.ax + (edge.bx - edge.ax) * t;
        const py = edge.ay + (edge.by - edge.ay) * t;
        ctx.fillRect(px - 1.3, py - 1.3, 2.6, 2.6);
      }
      if (P.friendlyPacket === P.mirrorStroke) break;
    }
    ctx.restore();
  }

  drawDebris(ctx, sim, P) {
    if (this.fx.debris.length === 0) return;
    const cross = (db) => {
      const s = Math.min(6, db.size * 0.55);
      ctx.moveTo(db.x - s, db.y - s);
      ctx.lineTo(db.x + s, db.y + s);
      ctx.moveTo(db.x + s, db.y - s);
      ctx.lineTo(db.x - s, db.y + s);
    };
    ctx.save();
    ctx.strokeStyle = P.debris;
    ctx.lineWidth = 1;
    // Settled debris share one alpha and one path; only the fading tail is drawn singly.
    ctx.globalAlpha = 0.65;
    ctx.beginPath();
    for (const db of this.fx.debris) if (db.life >= 4) cross(db);
    ctx.stroke();
    for (const db of this.fx.debris) {
      if (db.life >= 4) continue;
      ctx.globalAlpha = (db.life / 4) * 0.65;
      ctx.beginPath();
      cross(db);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Strokes every trail in `list` that `pick` maps to `key` as a single path.
  strokeTrails(ctx, list, key, pick, style, width) {
    let any = false;
    ctx.beginPath();
    for (const ent of list) {
      if (ent.trail.length < 2 || pick(ent) !== key) continue;
      const tr = ent.trail;
      ctx.moveTo(tr[0].x, tr[0].y);
      for (let i = 1; i < tr.length; i++) ctx.lineTo(tr[i].x, tr[i].y);
      ctx.lineTo(ent.x, ent.y);
      any = true;
    }
    if (!any) return;
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.stroke();
  }

  drawTrailsAndVectors(ctx, sim, P) {
    ctx.save();

    // Hostile contrails (confirmed or hijacked tracks only)
    const tracks = sim.enemies.filter((e) => e.hijacked || e.confidence >= 0.52);
    const enemyKind = (e) => (e.hijacked ? 'hijacked' : e.type === 'missile' ? 'missile' : 'hostile');
    this.strokeTrails(ctx, tracks, 'hostile', enemyKind, P.trailHostile, 1.05);
    this.strokeTrails(ctx, tracks, 'hijacked', enemyKind, P.trailHijacked, 1.05);
    this.strokeTrails(ctx, tracks, 'missile', enemyKind, P.trailMissile, 1.8);

    // Missile terminal vectors to the hub
    let anyMissile = false;
    ctx.beginPath();
    for (const e of tracks) {
      if (e.hijacked || e.type !== 'missile') continue;
      ctx.moveTo(e.x, e.y);
      ctx.lineTo(sim.hub.x, sim.hub.y);
      anyMissile = true;
    }
    if (anyMissile) {
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = P.hostile;
      ctx.globalAlpha = 0.5;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    // Friendly contrails
    const flying = sim.drones.filter((d) => d.state !== 'REARM');
    const droneKind = (d) => (d.airframe === 'spectre' ? 'isr' : d.airframe === 'vanguard' ? 'heavy' : 'std');
    this.strokeTrails(ctx, flying, 'std', droneKind, P.trailFriendly, 1.1);
    this.strokeTrails(ctx, flying, 'heavy', droneKind, P.trailFriendly, 1.45);
    this.strokeTrails(ctx, flying, 'isr', droneKind, P.isrStroke, 1.1);

    // Predicted-intercept guidance lines + PIP diamonds, grouped by colour and priority
    const engaged = flying.filter((d) => d.state === 'ENG' && d.pipX !== null && d.pipY !== null);
    if (engaged.length > 0) {
      ctx.setLineDash([2, 3]);
      for (const color of [P.friendly, P.flak]) {
        for (const prio of [false, true]) {
          let any = false;
          ctx.beginPath();
          for (const d of engaged) {
            const c = d.airframe === 'hornet' ? P.flak : P.friendly;
            if (c !== color || Boolean(d.priorityTargetId) !== prio) continue;
            ctx.moveTo(d.x, d.y);
            ctx.lineTo(d.pipX, d.pipY);
            any = true;
          }
          if (!any) continue;
          ctx.strokeStyle = color;
          ctx.globalAlpha = prio ? 0.65 : 0.34;
          ctx.lineWidth = prio ? 1.2 : 0.9;
          ctx.stroke();

          ctx.setLineDash([]);
          ctx.beginPath();
          for (const d of engaged) {
            const c = d.airframe === 'hornet' ? P.flak : P.friendly;
            if (c !== color || Boolean(d.priorityTargetId) !== prio) continue;
            ctx.moveTo(d.pipX, d.pipY - 3);
            ctx.lineTo(d.pipX + 3, d.pipY);
            ctx.lineTo(d.pipX, d.pipY + 3);
            ctx.lineTo(d.pipX - 3, d.pipY);
            ctx.closePath();
          }
          ctx.stroke();
          ctx.setLineDash([2, 3]);
        }
        if (P.friendly === P.flak) break;
      }
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;
    }

    ctx.restore();
  }

  drawHub(ctx, sim, P) {
    const h = sim.hub;
    const hpRatio = h.hp / h.maxHp;
    ctx.save();
    ctx.translate(h.x, h.y);

    ctx.beginPath();
    ctx.arc(0, 0, h.dewRange, 0, Math.PI * 2);
    ctx.strokeStyle = P.inkFaint;
    ctx.lineWidth = 0.7;
    ctx.setLineDash([2, 8]);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2 + Math.PI / 8;
      const px = Math.cos(a) * 23;
      const py = Math.sin(a) * 23;
      i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.fillStyle = P.bgPanel;
    ctx.fill();
    ctx.strokeStyle = sim.selectedId === h.id ? P.friendly : P.ink;
    ctx.lineWidth = sim.selectedId === h.id ? 2 : 1.5;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(0, 0, 29, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio);
    ctx.strokeStyle = hpRatio > 0.4 ? P.friendly : P.hostile;
    ctx.lineWidth = 2.4;
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(-10, 0);
    ctx.lineTo(10, 0);
    ctx.moveTo(0, -10);
    ctx.lineTo(0, 10);
    ctx.strokeStyle = P.ink;
    ctx.lineWidth = 1.25;
    ctx.stroke();

    ctx.fillStyle = P.friendly;
    ctx.fillRect(-3.5, -3.5, 7, 7);

    ctx.font = '700 9.5px "Helvetica Neue", Helvetica, sans-serif';
    ctx.fillStyle = P.ink;
    ctx.textAlign = 'center';
    ctx.fillText('ARGOS HUB-01', 0, 42);
    ctx.restore();
  }

  drawRelays(ctx, sim, P) {
    for (const r of sim.relays) {
      const hpRatio = r.hp / r.maxHp;
      ctx.save();
      ctx.translate(r.x, r.y);

      // ECCM double hardened collar
      if (r.retrofits.eccm) {
        ctx.beginPath();
        ctx.arc(0, 0, 16.5, 0, Math.PI * 2);
        ctx.strokeStyle = P.mirrorStroke;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 2]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // FARP landing pad corner brackets
      if (r.retrofits.farp) {
        ctx.strokeStyle = P.friendly;
        ctx.lineWidth = 1.3;
        this.drawCornerBrackets(ctx, 15);
      }

      // Hexagon sensor pylon
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 - Math.PI / 6;
        const px = Math.cos(a) * 11;
        const py = Math.sin(a) * 11;
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fillStyle = P.bgPanel;
      ctx.fill();
      ctx.strokeStyle = sim.selectedId === r.id ? P.ink : r.retrofits.mirror ? P.mirrorStroke : P.friendly;
      ctx.lineWidth = sim.selectedId === r.id ? 2 : 1.4;
      ctx.stroke();

      // Optical Mirror diamond prism at core
      if (r.retrofits.mirror) {
        ctx.beginPath();
        ctx.moveTo(0, -6);
        ctx.lineTo(6, 0);
        ctx.lineTo(0, 6);
        ctx.lineTo(-6, 0);
        ctx.closePath();
        ctx.fillStyle = P.mirrorStroke;
        ctx.fill();
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, 3, 0, Math.PI * 2);
        ctx.fillStyle = P.friendly;
        ctx.fill();
      }

      if (hpRatio < 0.99) {
        ctx.beginPath();
        ctx.arc(0, 0, 19, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * hpRatio);
        ctx.strokeStyle = hpRatio > 0.4 ? P.friendly : P.hostile;
        ctx.lineWidth = 1.8;
        ctx.stroke();
      }

      ctx.font = '600 8.5px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.inkMuted;
      ctx.textAlign = 'center';
      ctx.fillText(r.id, 0, 24);

      const tags = [];
      if (r.onRidge) tags.push('RIDGE');
      if (r.retrofits.mirror) tags.push('OPT');
      if (r.retrofits.farp) tags.push('FARP');
      if (r.retrofits.eccm) tags.push('ECCM');
      if (tags.length > 0) {
        ctx.font = '700 7.5px "SF Mono", Menlo, monospace';
        ctx.fillStyle = P.mirrorStroke;
        ctx.fillText(tags.join('·'), 0, 33);
      }
      ctx.restore();
    }
  }

  drawEnemies(ctx, sim, P) {
    for (const e of sim.enemies) {
      const isSelected = sim.selectedId === e.id || sim.hoveredId === e.id;

      if (!e.hijacked && e.confidence < 0.55) {
        const gx = e.lastKnownX;
        const gy = e.lastKnownY;
        const uncR = 14 + (1 - e.confidence) * 18;
        ctx.save();
        ctx.translate(gx, gy);
        ctx.beginPath();
        ctx.setLineDash([3, 3]);
        ctx.ellipse(0, 0, uncR, uncR * 0.72, e.heading, 0, Math.PI * 2);
        ctx.strokeStyle = P.hostileGhost;
        ctx.lineWidth = 1.1;
        ctx.stroke();
        ctx.setLineDash([]);

        ctx.beginPath();
        ctx.moveTo(0, -5);
        ctx.lineTo(5, 0);
        ctx.lineTo(0, 5);
        ctx.lineTo(-5, 0);
        ctx.closePath();
        ctx.strokeStyle = P.hostileGhost;
        ctx.stroke();

        ctx.font = '500 8px "SF Mono", Menlo, monospace';
        ctx.fillStyle = P.hostileGhost;
        ctx.textAlign = 'left';
        ctx.fillText(`? ${e.id} [${e.confidence.toFixed(2)}]`, 10, -6);
        ctx.restore();
        continue;
      }

      const mainColor = e.hijacked ? P.hijacked : P.hostile;
      const fillColor = e.hijacked ? P.hijackedFill : P.hostileFill;

      ctx.save();
      ctx.translate(e.x, e.y);

      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(e.heading) * (e.radius + 13), Math.sin(e.heading) * (e.radius + 13));
      ctx.strokeStyle = mainColor;
      ctx.globalAlpha = 0.65;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;

      if (isSelected) {
        const b = e.radius + 7;
        ctx.strokeStyle = P.ink;
        ctx.lineWidth = 1.25;
        this.drawCornerBrackets(ctx, b);
      }

      ctx.save();
      ctx.rotate(e.heading);
      ctx.fillStyle = fillColor;
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = 1.45;

      if (e.type === 'swarm') {
        ctx.beginPath();
        ctx.moveTo(6, 0);
        ctx.lineTo(-4, -4.5);
        ctx.lineTo(-2, 0);
        ctx.lineTo(-4, 4.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (e.type === 'lm') {
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-6, -7);
        ctx.lineTo(-3.5, 0);
        ctx.lineTo(-6, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (e.type === 'jammer') {
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(1, -11);
        ctx.lineTo(-4, -11);
        ctx.lineTo(-2, -3);
        ctx.lineTo(-8, 0);
        ctx.lineTo(-2, 3);
        ctx.lineTo(-4, 11);
        ctx.lineTo(1, 11);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (e.type === 'missile') {
        ctx.beginPath();
        ctx.moveTo(12, 0);
        ctx.lineTo(-7, -4);
        ctx.lineTo(-4.5, 0);
        ctx.lineTo(-7, 4);
        ctx.closePath();
        ctx.fillStyle = mainColor;
        ctx.fill();
      } else if (e.type === 'sead') {
        // SEAD-R — Angular twin-fin anti-radiation hunter dart
        ctx.beginPath();
        ctx.moveTo(11, 0);
        ctx.lineTo(1, -5.5);
        ctx.lineTo(-7, -8);
        ctx.lineTo(-4, -2);
        ctx.lineTo(-8, 0);
        ctx.lineTo(-4, 2);
        ctx.lineTo(-7, 8);
        ctx.lineTo(1, 5.5);
        ctx.closePath();
        ctx.fillStyle = e.hijacked ? fillColor : P.ewFill;
        ctx.fill();
        ctx.strokeStyle = e.hijacked ? mainColor : P.ew;
        ctx.stroke();
      } else if (e.type === 'carrier') {
        ctx.beginPath();
        ctx.moveTo(13, 0);
        ctx.lineTo(-4, -16);
        ctx.lineTo(-10, -13);
        ctx.lineTo(-5, 0);
        ctx.lineTo(-10, 13);
        ctx.lineTo(-4, 16);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      if (e.ewSuppressed > 0 && !e.hijacked) {
        ctx.beginPath();
        ctx.setLineDash([2, 2]);
        ctx.arc(0, 0, e.radius + 5, 0, Math.PI * 2);
        ctx.strokeStyle = P.ew;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (e.spoofTimer > 0 && !e.hijacked) {
        ctx.beginPath();
        ctx.setLineDash([2, 2]);
        ctx.arc(0, 0, e.radius + 7, 0, Math.PI * 2);
        ctx.strokeStyle = P.cyber;
        ctx.lineWidth = 1.2;
        ctx.stroke();
        ctx.setLineDash([]);
      }

      if (e.hp < e.maxHp && e.type !== 'swarm') {
        const bw = e.type === 'carrier' ? 30 : 18;
        ctx.fillStyle = P.bgPanel;
        ctx.fillRect(-bw / 2, e.radius + 6, bw, 3);
        ctx.fillStyle = mainColor;
        ctx.fillRect(-bw / 2, e.radius + 6, bw * Math.max(0, e.hp / e.maxHp), 3);
      }

      ctx.font = '600 8.5px "SF Mono", Menlo, monospace';
      ctx.textAlign = 'left';
      if (e.hijacked) {
        ctx.fillStyle = P.hijacked;
        ctx.fillText(`COMP ${Math.ceil(e.hijackTimer)}S`, e.radius + 5, -5);
      } else if (e.spoofTimer > 0) {
        ctx.fillStyle = P.cyber;
        ctx.fillText('SPOOFED', e.radius + 5, -5);
      } else if (e.type === 'missile') {
        const dHub = Math.hypot(sim.hub.x - e.x, sim.hub.y - e.y);
        const tti = (dHub / Math.max(1, Math.hypot(e.vx, e.vy))).toFixed(1);
        ctx.fillStyle = P.hostile;
        ctx.fillText(`STRIKE // TTI ${tti}S`, e.radius + 6, -5);
      } else if (e.type === 'carrier') {
        ctx.fillStyle = e.podDisabledTimer > 0 ? P.cyber : P.hostile;
        ctx.fillText(e.podDisabledTimer > 0 ? 'ROOTED HALE' : `${e.id} HALE`, e.radius + 6, -6);
      } else if (e.type === 'jammer') {
        ctx.fillStyle = e.jamDisabled > 0 ? P.ew : P.hostile;
        ctx.fillText(e.jamDisabled > 0 ? 'EW SUPP' : 'EW JAM', e.radius + 5, -5);
      } else if (e.type === 'sead') {
        ctx.fillStyle = P.ew;
        ctx.fillText('SEAD-R', e.radius + 5, -5);
      }

      ctx.restore();
    }
  }

  drawDrones(ctx, sim, P) {
    for (const d of sim.drones) {
      if (d.state === 'REARM') continue;
      const isSelected = sim.selectedId === d.id || sim.hoveredId === d.id;
      const accent =
        d.airframe === 'spectre' ? P.isr : d.airframe === 'hornet' ? P.flak : P.friendly;

      ctx.save();
      ctx.translate(d.x, d.y);

      if (isSelected) {
        ctx.strokeStyle = accent;
        ctx.lineWidth = 1.25;
        this.drawCornerBrackets(ctx, 14);
      }

      // Subtle velocity lead needle
      ctx.beginPath();
      ctx.moveTo(0, 0);
      ctx.lineTo(Math.cos(d.heading) * 16, Math.sin(d.heading) * 16);
      ctx.strokeStyle = accent;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;

      // Airframe-distinct NATO / Aerospace silhouette
      ctx.save();
      ctx.rotate(d.heading);
      ctx.strokeStyle = accent;
      ctx.lineWidth = 1.35;
      ctx.fillStyle = d.state === 'RTB' ? P.bgPanel : accent;

      if (d.airframe === 'hornet') {
        // V-02 HORNET — Wide stubby twin-boom airburst sweeper
        ctx.beginPath();
        ctx.moveTo(8, 0);
        ctx.lineTo(1, -7.5);
        ctx.lineTo(-5, -7.5);
        ctx.lineTo(-3, -2.5);
        ctx.lineTo(-6, 0);
        ctx.lineTo(-3, 2.5);
        ctx.lineTo(-5, 7.5);
        ctx.lineTo(1, 7.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else if (d.airframe === 'spectre') {
        // V-03 SPECTRE — High-aspect HALE ISR glider wing
        ctx.beginPath();
        ctx.moveTo(7, 0);
        ctx.lineTo(-1, -13);
        ctx.lineTo(-4.5, -12);
        ctx.lineTo(-2.5, 0);
        ctx.lineTo(-4.5, 12);
        ctx.lineTo(-1, 13);
        ctx.closePath();
        ctx.fillStyle = P.bgPanel;
        ctx.fill();
        ctx.stroke();
        ctx.fillStyle = P.isr;
        ctx.fillRect(-1.5, -1.5, 3, 3);
      } else if (d.airframe === 'vanguard') {
        // V-04 VANGUARD — Heavy twin-tail standoff arsenal platform
        ctx.beginPath();
        ctx.moveTo(10.5, 0);
        ctx.lineTo(3, -7);
        ctx.lineTo(-7.5, -8.5);
        ctx.lineTo(-5.5, -3);
        ctx.lineTo(-8, 0);
        ctx.lineTo(-5.5, 3);
        ctx.lineTo(-7.5, 8.5);
        ctx.lineTo(3, 7);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      } else {
        // V-01 ANVIL — Slept delta kinetic interceptor
        ctx.beginPath();
        ctx.moveTo(9, 0);
        ctx.lineTo(-5.5, -6);
        ctx.lineTo(-2.5, 0);
        ctx.lineTo(-5.5, 6);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();
      }
      ctx.restore();

      // Ordnance dots (max 4 shown directly, or numeric magazine for Vanguard)
      if (d.airframe === 'vanguard') {
        ctx.font = '700 7.5px "SF Mono", Menlo, monospace';
        ctx.fillStyle = P.friendly;
        ctx.textAlign = 'center';
        ctx.fillText(`M:${d.ammo}`, 0, 15);
      } else if (d.maxAmmo > 0) {
        const span = (d.maxAmmo - 1) * 4;
        for (let a = 0; a < d.maxAmmo; a++) {
          ctx.fillStyle = a < d.ammo ? accent : P.inkFaint;
          ctx.fillRect(-span / 2 + a * 4 - 1.2, 9.5, 2.4, 2.4);
        }
      }

      if (d.state === 'RTB') {
        ctx.font = '600 8px "SF Mono", Menlo, monospace';
        ctx.fillStyle = P.inkMuted;
        ctx.textAlign = 'left';
        ctx.fillText('RTB', 9, -4);
      }

      ctx.restore();
    }
  }

  drawProjectiles(ctx, sim, P) {
    if (sim.projectiles.length === 0) return;
    ctx.save();
    for (const p of sim.projectiles) {
      if (p.trail.length > 1) {
        ctx.beginPath();
        ctx.moveTo(p.trail[0].x, p.trail[0].y);
        for (let i = 1; i < p.trail.length; i++) ctx.lineTo(p.trail[i].x, p.trail[i].y);
        ctx.strokeStyle = P.friendly;
        ctx.lineWidth = 1.4;
        ctx.stroke();
      }
      ctx.fillStyle = P.ink;
      ctx.fillRect(p.x - 1.8, p.y - 1.8, 3.6, 3.6);
    }
    ctx.restore();
  }

  drawCyberOps(ctx, sim, P) {
    for (const op of sim.cyberOps) {
      const p = Math.min(1, op.progress);
      ctx.save();

      ctx.beginPath();
      ctx.setLineDash([4, 4]);
      ctx.moveTo(sim.hub.x, sim.hub.y);
      ctx.lineTo(op.x, op.y);
      ctx.strokeStyle = P.cyber;
      ctx.globalAlpha = 0.45;
      ctx.lineWidth = 1.1;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.globalAlpha = 1;

      ctx.beginPath();
      ctx.arc(op.x, op.y, op.r, 0, Math.PI * 2);
      ctx.fillStyle = P.cyberFill;
      ctx.fill();
      ctx.strokeStyle = P.cyber;
      ctx.globalAlpha = 0.35;
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.globalAlpha = 1;

      ctx.beginPath();
      ctx.arc(op.x, op.y, op.r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * p);
      ctx.strokeStyle = P.cyber;
      ctx.lineWidth = 2.6;
      ctx.stroke();

      ctx.save();
      ctx.translate(op.x, op.y);
      ctx.rotate(sim.simTime * 2.4);
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2;
        const px = Math.cos(a) * 18;
        const py = Math.sin(a) * 18;
        i === 0 ? ctx.moveTo(px, py) : ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.strokeStyle = P.cyber;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();

      ctx.font = '700 9.5px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.cyber;
      ctx.textAlign = 'center';
      ctx.fillText(`PHANTOM WORM ${Math.round(p * 100)}%`, op.x, op.y - op.r - 8);
      ctx.restore();
    }
  }

  drawWormArcs(ctx, sim, P) {
    if (this.fx.wormArcs.length === 0) return;
    ctx.save();
    for (const arc of this.fx.wormArcs) {
      const a = arc.life / arc.maxLife;
      const mx = (arc.x1 + arc.x2) * 0.5 + (arc.y2 - arc.y1) * 0.14;
      const my = (arc.y1 + arc.y2) * 0.5 - (arc.x2 - arc.x1) * 0.14;
      ctx.globalAlpha = a;
      ctx.beginPath();
      ctx.moveTo(arc.x1, arc.y1);
      ctx.lineTo(mx, my);
      ctx.lineTo(arc.x2, arc.y2);
      ctx.strokeStyle = P.cyber;
      ctx.lineWidth = 2.2;
      ctx.stroke();

      ctx.fillStyle = P.cyber;
      ctx.beginPath();
      ctx.arc(arc.x2, arc.y2, 3.5, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  drawBeams(ctx, sim, P) {
    for (const b of this.fx.beams) {
      const pts = b.points;
      if (!pts || pts.length < 2) continue;
      const a = b.life / b.maxLife;
      ctx.save();
      ctx.globalAlpha = a;

      // Outer thermal bloom
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.strokeStyle = pts.length > 2 ? P.mirrorStroke : P.laserGlow;
      ctx.lineWidth = b.heavy ? 8 : 5;
      ctx.stroke();

      // Razor laser core
      ctx.beginPath();
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.strokeStyle = P.laser;
      ctx.lineWidth = b.heavy ? 2.2 : 1.4;
      ctx.stroke();

      // Specular flash at optical bounce relay node
      if (pts.length > 2) {
        ctx.beginPath();
        ctx.arc(pts[1].x, pts[1].y, 7 + (1 - a) * 10, 0, Math.PI * 2);
        ctx.strokeStyle = P.mirrorStroke;
        ctx.lineWidth = 1.6;
        ctx.stroke();
      }

      // Impact flash ring at final target
      const last = pts[pts.length - 1];
      ctx.beginPath();
      ctx.arc(last.x, last.y, (1 - a) * 14 + 3, 0, Math.PI * 2);
      ctx.strokeStyle = P.friendly;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.restore();
    }
  }

  drawImpulses(ctx, sim, P) {
    for (const imp of this.fx.impulses) {
      const t = 1 - imp.life / imp.maxLife;
      const r = imp.r + (imp.maxR - imp.r) * (1 - Math.pow(1 - t, 3));
      const color =
        imp.kind === 'ew'
          ? P.ew
          : imp.kind === 'flak'
            ? P.flak
            : imp.kind === 'mirror'
              ? P.mirrorStroke
              : imp.kind === 'cyber'
                ? P.cyber
                : imp.kind === 'breach'
                  ? P.hostile
                  : imp.kind === 'kill'
                    ? P.ink
                    : P.friendly;
      ctx.save();
      ctx.globalAlpha = (1 - t) * 0.85;
      ctx.beginPath();
      ctx.arc(imp.x, imp.y, Math.max(1, r), 0, Math.PI * 2);
      ctx.strokeStyle = color;
      ctx.lineWidth = imp.kind === 'breach' || imp.kind === 'flak' ? 2.2 : 1.4;
      ctx.stroke();

      // Radial airburst shrapnel ticks for V-02 HORNET flak bursts
      if (imp.kind === 'flak') {
        ctx.beginPath();
        for (let k = 0; k < 8; k++) {
          const ang = (k / 8) * Math.PI * 2 + 0.2;
          ctx.moveTo(imp.x + Math.cos(ang) * (r * 0.55), imp.y + Math.sin(ang) * (r * 0.55));
          ctx.lineTo(imp.x + Math.cos(ang) * r, imp.y + Math.sin(ang) * r);
        }
        ctx.lineWidth = 1.2;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  drawFloaters(ctx, sim, P) {
    ctx.save();
    ctx.font = '700 9.5px "SF Mono", Menlo, monospace';
    ctx.textAlign = 'center';
    for (const f of this.fx.floaters) {
      const alpha = Math.min(1, (f.life / f.maxLife) * 1.4);
      ctx.globalAlpha = alpha;
      ctx.fillStyle =
        f.tone === 'hostile'
          ? P.hostile
          : f.tone === 'ew'
            ? P.ew
            : f.tone === 'hijacked'
              ? P.hijacked
              : f.tone === 'friendly'
                ? P.friendly
                : P.ink;
      ctx.fillText(f.text, f.x, f.y);
    }
    ctx.restore();
  }

  drawElbowCallout(ctx, sim, entity, P) {
    const ex = entity.kind === 'enemy' && entity.confidence < 0.55 && !entity.hijacked ? entity.lastKnownX : entity.x;
    const ey = entity.kind === 'enemy' && entity.confidence < 0.55 && !entity.hijacked ? entity.lastKnownY : entity.y;

    const flipX = ex > WORLD.width - 230 ? -1 : 1;
    const flipY = ey < 90 ? 1 : -1;
    const elbowX = ex + flipX * 24;
    const elbowY = ey + flipY * 22;
    const endX = elbowX + flipX * 162;

    let line1 = '';
    let line2 = '';
    if (entity.kind === 'enemy') {
      const kts = Math.round(Math.hypot(entity.vx, entity.vy) * 2.6);
      line1 = `${entity.id} // ${entity.hijacked ? 'COMPROMISED' : entity.code}`;
      line2 =
        entity.confidence < 0.55 && !entity.hijacked
          ? `UNCONFIRMED // PROB ${entity.confidence.toFixed(2)}`
          : `${kts} KTS // HP ${Math.max(0, Math.round(entity.hp))}/${entity.maxHp}`;
    } else if (entity.kind === 'drone') {
      const kts = Math.round(Math.hypot(entity.vx, entity.vy) * 2.6);
      line1 = `${entity.id} [${entity.flightId}] // ${entity.state}`;
      line2 =
        entity.airframe === 'spectre'
          ? `HALE ISR // RADAR ${entity.sensorRadius}M`
          : `${kts} KTS // ORD ${entity.ammo}/${entity.maxAmmo} // FUEL ${Math.round(entity.fuel)}%`;
    } else if (entity.kind === 'relay') {
      const mods = Object.entries(entity.retrofits)
        .filter(([, v]) => v)
        .map(([k]) => RELAY_RETROFITS[k].tag);
      line1 = `${entity.id} // ${mods.length ? mods.join('·') : 'SENTRY RELAY'}`;
      line2 = `HP ${Math.round(entity.hp)}/${entity.maxHp} // CLICK TO RETROFIT`;
    } else {
      line1 = `ARGOS HUB-01`;
      line2 = `INTEGRITY ${Math.round(entity.hp)}% // DEW ${Math.round(entity.dewRange)}M`;
    }

    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ex, ey);
    ctx.lineTo(elbowX, elbowY);
    ctx.lineTo(endX, elbowY);
    ctx.strokeStyle = P.calloutBorder;
    ctx.lineWidth = 1;
    ctx.stroke();

    const boxX = flipX > 0 ? elbowX + 2 : endX;
    const boxY = elbowY - 26;
    const boxW = 160;
    const boxH = 26;

    ctx.fillStyle = P.calloutBg;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeStyle = P.calloutBorder;
    ctx.lineWidth = 1;
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    ctx.textAlign = 'left';
    ctx.font = '700 8.5px "Helvetica Neue", Helvetica, sans-serif';
    ctx.fillStyle = P.ink;
    ctx.fillText(line1, boxX + 6, boxY + 10.5);

    ctx.font = '500 8px "SF Mono", Menlo, monospace';
    ctx.fillStyle = P.inkMuted;
    ctx.fillText(line2, boxX + 6, boxY + 21);
    ctx.restore();
  }

  drawCursorReticle(ctx, sim, uiState, P) {
    const { wx, wy, activeTool, dragFlightId } = uiState;

    if (dragFlightId) {
      const fl = sim.getFlight(dragFlightId);
      ctx.save();
      ctx.font = '700 9px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.friendly;
      ctx.textAlign = 'center';
      ctx.fillText(`REPOSITIONING FLIGHT ${fl.id}`, fl.x, fl.y - 16);
      ctx.restore();
      return;
    }

    ctx.save();
    if (activeTool === 'ew') {
      const r = ewStats(sim.upgrades.cyber).radius;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fillStyle = P.ewFill;
      ctx.fill();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = P.ew;
      ctx.lineWidth = 1.25;
      ctx.stroke();
    } else if (activeTool === 'cyber') {
      const r = cyberStats(sim.upgrades.cyber).radius;
      const valid = sim.isInCyberRange(wx, wy);
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fillStyle = valid ? P.cyberFill : P.hostileFill;
      ctx.fill();
      ctx.setLineDash([4, 4]);
      ctx.strokeStyle = valid ? P.cyber : P.hostile;
      ctx.lineWidth = 1.3;
      ctx.stroke();
      if (!valid) {
        ctx.font = '700 9px "SF Mono", Menlo, monospace';
        ctx.fillStyle = P.hostile;
        ctx.textAlign = 'center';
        ctx.fillText('OUTSIDE MESH / SPECTRE UPLINK', wx, wy - r - 8);
      }
    } else if (activeTool === 'relay') {
      const r = WORLD.baseRelayRadius;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fillStyle = P.sensorFill;
      ctx.fill();
      ctx.setLineDash([4, 5]);
      ctx.strokeStyle = P.friendly;
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.moveTo(wx, wy);
      ctx.lineTo(sim.hub.x, sim.hub.y);
      for (const rl of sim.relays) {
        if (Math.hypot(wx - rl.x, wy - rl.y) <= 460) {
          ctx.moveTo(wx, wy);
          ctx.lineTo(rl.x, rl.y);
        }
      }
      ctx.strokeStyle = P.friendlyLink;
      ctx.lineWidth = 1.2;
      ctx.stroke();

      if (sim.terrain.isCanyon) {
        const ridge = sim.terrain.isRidge(wx, wy);
        ctx.font = '700 8.5px "SF Mono", Menlo, monospace';
        ctx.fillStyle = ridge ? P.mirrorStroke : P.inkMuted;
        ctx.textAlign = 'center';
        ctx.fillText(ridge ? 'RIDGE CREST // CLEAR LOS' : 'CANYON FLOOR // GORGE WATCH', wx, wy - r - 8);
      }
    } else if (activeTool === 'salvo') {
      const r = salvoStats().radius;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fillStyle = P.hostileFill;
      ctx.fill();
      ctx.setLineDash([5, 3]);
      ctx.strokeStyle = P.hostile;
      ctx.lineWidth = 1.4;
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.font = '700 9px "SF Mono", Menlo, monospace';
      ctx.fillStyle = P.hostile;
      ctx.textAlign = 'center';
      ctx.fillText('ORBITAL KINETIC SALVO // 140 REQ', wx, wy - r - 8);
    } else if (activeTool === 'dew') {
      const { hubRange: maxHubRange, mirrorRange: maxMirrorRange } = dewSweepStats(sim.upgrades.dew);

      // Hub direct DEW arc
      ctx.beginPath();
      ctx.arc(sim.hub.x, sim.hub.y, maxHubRange, 0, Math.PI * 2);
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = P.friendly;
      ctx.lineWidth = 1.25;
      ctx.stroke();

      // Optical-Mirror Relay extended DEW firing arcs!
      for (const r of sim.relays) {
        if (!r.retrofits.mirror) continue;
        ctx.beginPath();
        ctx.arc(r.x, r.y, maxMirrorRange, 0, Math.PI * 2);
        ctx.strokeStyle = P.mirrorStroke;
        ctx.lineWidth = 1.3;
        ctx.stroke();
      }
      ctx.setLineDash([]);

      ctx.beginPath();
      ctx.moveTo(sim.hub.x, sim.hub.y);
      ctx.lineTo(wx, wy);
      ctx.strokeStyle = P.laserGlow;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    }

    ctx.setLineDash([]);
    ctx.strokeStyle = P.ink;
    ctx.globalAlpha = 0.65;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(wx - 11, wy);
    ctx.lineTo(wx - 4, wy);
    ctx.moveTo(wx + 4, wy);
    ctx.lineTo(wx + 11, wy);
    ctx.moveTo(wx, wy - 11);
    ctx.lineTo(wx, wy - 4);
    ctx.moveTo(wx, wy + 4);
    ctx.lineTo(wx, wy + 11);
    ctx.stroke();
    ctx.restore();
  }

  drawCornerBrackets(ctx, s) {
    const l = 5;
    ctx.beginPath();
    ctx.moveTo(-s, -s + l);
    ctx.lineTo(-s, -s);
    ctx.lineTo(-s + l, -s);
    ctx.moveTo(s - l, -s);
    ctx.lineTo(s, -s);
    ctx.lineTo(s, -s + l);
    ctx.moveTo(s, s - l);
    ctx.lineTo(s, s);
    ctx.lineTo(s - l, s);
    ctx.moveTo(-s + l, s);
    ctx.lineTo(-s, s);
    ctx.lineTo(-s, s - l);
    ctx.stroke();
  }
}
