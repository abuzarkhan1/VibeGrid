import { useEffect, useRef } from "react";

export const CLIMB_SEQUENCE_MS = 8_600;

type PoseState = {
  x: number;
  y: number;
  scaleX: number;
  scaleY: number;
  bellyJiggle: number;
  bodyTilt: number;
  // Limb angles relative to straight down (+Y):
  // x' = -L * sin(angle), y' = L * cos(angle)
  // Left arm outward = positive angle (+0.35 rest -> +2.35 wave -> +2.95 grab)
  // Right arm outward = negative angle (-0.35 rest -> -2.95 grab)
  leftArmAngle: number;
  rightArmAngle: number;
  leftLegAngle: number;
  rightLegAngle: number;
  leftLegLift: number;
  rightLegLift: number;
  eyeLookY: number;
  eyeSquint: number;
  blink: number;
  cheekPuff: number;
  mouthMode: "calm" | "gasp" | "effort" | "sigh" | "smile";
  smileAmount: number;
  waveArcs: number;
  pawsOverLedge: boolean;
  onTopOfLedge: boolean;
  clipExtraBelow: number;
};

function clamp01(v: number) {
  return Math.min(1, Math.max(0, v));
}

function lerp(a: number, b: number, t: number) {
  return a + (b - a) * t;
}

function easeInOut(t: number) {
  const x = clamp01(t);
  return x * x * (3 - 2 * x);
}

function easeOutBack(t: number) {
  const x = clamp01(t);
  const c1 = 1.70158;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2);
}

function segment(ms: number, start: number, end: number) {
  return clamp01((ms - start) / (end - start));
}

/**
 * Evaluates the 5-act climbing & waving sequence:
 *  0.0-1.0s  Approach: walks up behind edge, looks up at snow ridge, anticipation crouch
 *  1.0-2.0s  First attempt: small hop, grabs edge, weight pulls down -> bouncy squash
 *  2.0-4.0s  Struggle: hangs gripping edge with kicking legs, slight slip, puffed cheeks, hard push
 *  4.0-5.0s  Success: swings right leg over, rolls round body onto top, stands & relieved breath
 *  5.0-7.6s  Greeting: steady body, cheerful smile, ONLY left arm waves hello
 *  7.6-8.6s  Playful hop and slide back down behind composer
 */
export function evaluateClimbPose(elapsedMs: number): PoseState {
  const t = Math.max(0, Math.min(CLIMB_SEQUENCE_MS, elapsedMs));

  const base: PoseState = {
    x: 0,
    y: 74,
    scaleX: 1,
    scaleY: 1,
    bellyJiggle: 0,
    bodyTilt: 0,
    leftArmAngle: 0.35,
    rightArmAngle: -0.35,
    leftLegAngle: 0,
    rightLegAngle: 0,
    leftLegLift: 0,
    rightLegLift: 0,
    eyeLookY: 0,
    eyeSquint: 0,
    blink: 0,
    cheekPuff: 0,
    mouthMode: "calm",
    smileAmount: 0,
    waveArcs: 0,
    pawsOverLedge: false,
    onTopOfLedge: false,
    clipExtraBelow: 0,
  };

  // 1. APPROACH (0 - 1000ms): walk up, glance up at edge, anticipation crouch
  if (t < 1000) {
    if (t < 620) {
      const p = easeInOut(segment(t, 0, 620));
      const walkCycle = Math.sin(p * Math.PI * 4);
      base.x = lerp(12, 0, p);
      base.y = lerp(64, 26, p) - Math.abs(walkCycle) * 2.5;
      base.bodyTilt = walkCycle * 0.055;
      base.leftLegAngle = walkCycle * 0.32;
      base.rightLegAngle = -walkCycle * 0.32;
      base.leftArmAngle = 0.35 + walkCycle * 0.22;
      base.rightArmAngle = -0.35 + walkCycle * 0.22;
      base.eyeLookY = lerp(-0.2, -0.95, p);
      base.bellyJiggle = Math.sin(p * Math.PI * 4) * 0.04;
    } else {
      const p = easeInOut(segment(t, 620, 1000));
      base.y = lerp(26, 33, p);
      base.scaleX = lerp(1, 1.15, p);
      base.scaleY = lerp(1, 0.84, p);
      base.bellyJiggle = 0.07 * p;
      base.eyeLookY = -1;
      base.leftArmAngle = lerp(0.35, 0.72, p);
      base.rightArmAngle = lerp(-0.35, -0.72, p);
    }
    return base;
  }

  // 2. FIRST ATTEMPT (1000 - 2000ms): hop, grab edge, weight pulls down -> bouncy squash
  if (t < 2000) {
    if (t < 1320) {
      const p = easeOutBack(segment(t, 1000, 1320));
      base.y = lerp(33, 12, p);
      base.scaleX = lerp(1.13, 0.91, p);
      base.scaleY = lerp(0.85, 1.11, p);
      base.leftArmAngle = lerp(0.72, 2.85, p);
      base.rightArmAngle = lerp(-0.72, -2.85, p);
      base.eyeLookY = -0.75;
      base.pawsOverLedge = p > 0.42;
      base.mouthMode = "gasp";
    } else if (t < 1560) {
      const p = easeInOut(segment(t, 1320, 1560));
      base.y = lerp(12, 27, p);
      base.scaleX = lerp(0.92, 0.96, p);
      base.scaleY = lerp(1.1, 1.07, p);
      base.leftArmAngle = lerp(2.85, 2.98, p);
      base.rightArmAngle = lerp(-2.85, -2.98, p);
      base.pawsOverLedge = true;
      base.eyeSquint = p * 0.45;
      base.mouthMode = "gasp";
      base.bellyJiggle = Math.sin(p * Math.PI) * 0.08;
    } else {
      const p = segment(t, 1560, 2000);
      const drop = easeInOut(clamp01(p * 1.35));
      const bounce = Math.sin(p * Math.PI * 2.5) * Math.exp(-p * 3.1);
      base.y = lerp(27, 32, drop) - Math.abs(bounce) * 4;
      base.scaleX = 1 + Math.max(-0.08, bounce * 0.2);
      base.scaleY = 1 - Math.max(-0.08, bounce * 0.18);
      base.bellyJiggle = bounce * 0.15;
      base.leftArmAngle = lerp(2.6, 0.42, drop);
      base.rightArmAngle = lerp(-2.6, -0.42, drop);
      base.mouthMode = "effort";
      base.eyeLookY = -0.6;
    }
    return base;
  }

  // 3. STRUGGLE (2000 - 4000ms): hang from edge, kicking legs visible at rim, slip, puff cheeks & push
  if (t < 4000) {
    base.clipExtraBelow = 6;
    if (t < 2320) {
      const p = easeInOut(segment(t, 2000, 2320));
      base.y = lerp(32, 13, p);
      base.scaleX = lerp(1.1, 0.94, p);
      base.scaleY = lerp(0.88, 1.08, p);
      base.leftArmAngle = lerp(0.42, 2.92, p);
      base.rightArmAngle = lerp(-0.42, -2.92, p);
      base.pawsOverLedge = p > 0.28;
      base.mouthMode = "effort";
    } else if (t < 3140) {
      const p = segment(t, 2320, 3140);
      const kick = Math.sin(p * Math.PI * 9);
      const slip = p > 0.46 ? Math.sin(clamp01((p - 0.46) / 0.54) * Math.PI) * 6.5 : 0;
      base.y = 12 + slip;
      base.bodyTilt = kick * 0.06;
      base.scaleX = 1 + Math.abs(kick) * 0.035;
      base.scaleY = 1 - Math.abs(kick) * 0.03;
      base.bellyJiggle = kick * 0.08;
      base.leftArmAngle = 2.92 + kick * 0.08;
      base.rightArmAngle = -2.92 + kick * 0.08;
      base.leftLegAngle = kick * 0.72;
      base.rightLegAngle = -kick * 0.72;
      base.pawsOverLedge = true;
      base.eyeSquint = 0.65;
      base.cheekPuff = clamp01((p - 0.48) * 2) * 0.55;
      base.mouthMode = "effort";
    } else {
      const p = easeInOut(segment(t, 3140, 4000));
      const strain = Math.sin(p * Math.PI * 5);
      base.y = lerp(14, 8, p);
      base.scaleX = lerp(1.06, 0.96, p) + strain * 0.025;
      base.scaleY = lerp(0.94, 1.05, p) - strain * 0.02;
      base.bellyJiggle = strain * 0.065;
      base.bodyTilt = lerp(0.04, -0.09, p);
      base.leftArmAngle = lerp(2.9, 2.35, p);
      base.rightArmAngle = lerp(-2.9, -2.35, p);
      base.leftLegAngle = strain * 0.48;
      base.rightLegAngle = -strain * 0.48;
      base.pawsOverLedge = true;
      base.eyeSquint = 0.95;
      base.cheekPuff = Math.sin(Math.min(1, p * 1.4) * Math.PI * 0.5);
      base.mouthMode = "effort";
    }
    return base;
  }

  // 4. SUCCESS (4000 - 5000ms): swing right leg over, roll body onto top, stand up & relieved breath
  if (t < 5000) {
    base.onTopOfLedge = true;
    if (t < 4380) {
      const p = easeInOut(segment(t, 4000, 4380));
      base.y = lerp(8, 2, p);
      base.x = lerp(0, -4, p);
      base.bodyTilt = lerp(-0.09, -0.34, p);
      base.rightLegLift = Math.sin(p * Math.PI * 0.85);
      base.rightLegAngle = lerp(-0.2, 1.05, p);
      base.leftLegAngle = lerp(0.2, -0.35, p);
      base.leftArmAngle = lerp(2.35, 1.45, p);
      base.rightArmAngle = lerp(-2.35, -1.25, p);
      base.pawsOverLedge = true;
      base.cheekPuff = 1 - p;
      base.eyeSquint = lerp(0.9, 0.25, p);
      base.mouthMode = "effort";
    } else if (t < 4740) {
      const p = easeInOut(segment(t, 4380, 4740));
      base.x = lerp(-4, 0, p);
      base.y = lerp(2, 0, p) + Math.sin(p * Math.PI) * 3;
      base.bodyTilt = lerp(-0.34, 0.08, p) * (1 - p);
      base.scaleX = 1 + Math.sin(p * Math.PI) * 0.14;
      base.scaleY = 1 - Math.sin(p * Math.PI) * 0.13;
      base.bellyJiggle = Math.sin(p * Math.PI * 2) * 0.11;
      base.rightLegLift = lerp(0.4, 0, p);
      base.leftArmAngle = lerp(1.45, 0.35, p);
      base.rightArmAngle = lerp(-1.25, -0.35, p);
      base.mouthMode = "sigh";
    } else {
      const p = segment(t, 4740, 5000);
      const breath = Math.sin(p * Math.PI);
      base.y = 0;
      base.scaleX = 1 + breath * 0.055;
      base.scaleY = 1 + breath * 0.045;
      base.bellyJiggle = breath * 0.05;
      base.leftArmAngle = 0.35;
      base.rightArmAngle = -0.35;
      base.mouthMode = p < 0.62 ? "sigh" : "smile";
      base.smileAmount = clamp01((p - 0.48) * 2);
    }
    return base;
  }

  // 5. GREETING (5000 - 7600ms): steady body, faces viewer, cute smile, ONLY left arm waves hello
  if (t < 7600) {
    base.onTopOfLedge = true;
    base.y = 0;
    const raise = easeInOut(segment(t, 5000, 5260));
    const lower = easeInOut(segment(t, 7300, 7600));
    const waveMix = raise * (1 - lower);
    const waveOsc = Math.sin(segment(t, 5260, 7300) * Math.PI * 6);

    base.leftArmAngle = lerp(0.35, 2.38 + waveOsc * 0.34, waveMix);
    base.rightArmAngle = -0.35;
    base.mouthMode = "smile";
    base.smileAmount = clamp01(raise * 1.4) * (1 - lower * 0.5);
    base.waveArcs = waveMix * (0.55 + Math.abs(waveOsc) * 0.45);
    if ((t > 5450 && t < 5620) || (t > 6550 && t < 6710)) {
      base.blink = 1;
    }
    return base;
  }

  // 6. CLEAN EXIT (7600 - 8600ms): cheerful hop & slide cleanly back down behind composer
  const p = segment(t, 7600, 8600);
  base.onTopOfLedge = p < 0.25;
  if (p < 0.22) {
    const hop = Math.sin((p / 0.22) * Math.PI);
    base.y = -hop * 5;
    base.scaleX = 1 - hop * 0.06;
    base.scaleY = 1 + hop * 0.07;
  } else {
    const drop = easeInOut((p - 0.22) / 0.78);
    base.y = lerp(0, 74, drop);
    base.scaleX = lerp(0.95, 1, drop);
    base.scaleY = lerp(1.06, 1, drop);
  }
  base.leftArmAngle = lerp(0.35, 0.7, p);
  base.rightArmAngle = lerp(-0.35, -0.7, p);
  base.mouthMode = "smile";
  base.smileAmount = 1 - p;
  return base;
}

function drawLimb(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  angle: number,
  length: number,
  radius: number,
  withThumb: boolean,
  thumbSide: number,
) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);

  const grad = ctx.createLinearGradient(0, -radius, 0, length + radius);
  grad.addColorStop(0, "#d2dff2");
  grad.addColorStop(0.55, "#adc1e2");
  grad.addColorStop(1, "#829bc9");

  ctx.fillStyle = grad;
  ctx.beginPath();
  if (typeof ctx.roundRect === "function") {
    ctx.roundRect(-radius, -radius * 0.5, radius * 2, length + radius * 1.1, radius);
  } else {
    ctx.ellipse(0, length * 0.5, radius, (length + radius) * 0.5, 0, 0, Math.PI * 2);
  }
  ctx.fill();

  if (withThumb) {
    ctx.beginPath();
    ctx.ellipse(
      thumbSide * radius * 0.75,
      length * 0.72,
      radius * 0.45,
      radius * 0.58,
      thumbSide * 0.35,
      0,
      Math.PI * 2,
    );
    ctx.fill();
  }

  ctx.strokeStyle = "rgba(255, 255, 255, 0.26)";
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.arc(0, length * 0.75, radius * 0.65, 0.2, Math.PI - 0.2);
  ctx.stroke();

  ctx.restore();
}

function drawMascot(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  ledgeY: number,
  pose: PoseState,
) {
  ctx.clearRect(0, 0, width, height);
  if (pose.y >= 70) return;

  const cx = width * 0.5 + pose.x;
  const bodyH = 44;
  const bodyW = 42;
  const feetY = ledgeY + pose.y;
  const bodyCenterY = feetY - 25;

  if (pose.onTopOfLedge && pose.y < 6) {
    const shadowAlpha = clamp01(1 - Math.abs(pose.y) / 8) * 0.34;
    ctx.fillStyle = `rgba(5, 8, 16, ${shadowAlpha.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, ledgeY + 1, 18 * pose.scaleX, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  ctx.save();
  if (!pose.onTopOfLedge) {
    ctx.beginPath();
    ctx.rect(0, 0, width, ledgeY + 1.5 + pose.clipExtraBelow);
    ctx.clip();
  }

  ctx.save();
  ctx.translate(cx, bodyCenterY);
  ctx.rotate(pose.bodyTilt);
  ctx.scale(pose.scaleX, pose.scaleY);

  // Legs
  const legSpread = 9.5;
  const legTopY = bodyH * 0.34;
  drawLimb(
    ctx,
    -legSpread,
    legTopY - pose.leftLegLift * 7,
    pose.leftLegAngle,
    8.5,
    4.6,
    false,
    -1,
  );
  drawLimb(
    ctx,
    legSpread,
    legTopY - pose.rightLegLift * 7,
    pose.rightLegAngle,
    8.5,
    4.6,
    false,
    1,
  );

  // Arms behind body when resting/waving
  if (!pose.pawsOverLedge) {
    drawLimb(ctx, -bodyW * 0.44, 0, pose.leftArmAngle, 13.5, 4.8, true, 1);
    drawLimb(ctx, bodyW * 0.44, 0, pose.rightArmAngle, 13.5, 4.8, true, -1);
  }

  // Round pear-dome body with belly jiggle
  const jiggle = pose.bellyJiggle * 8;
  const topW = bodyW * 0.38;
  const botW = bodyW * 0.52 + jiggle;
  const topY = -bodyH * 0.5;
  const botY = bodyH * 0.46;

  ctx.beginPath();
  ctx.moveTo(0, topY);
  ctx.bezierCurveTo(topW, topY, botW, -bodyH * 0.08, botW, bodyH * 0.16);
  ctx.bezierCurveTo(botW, botY, botW * 0.55, botY + 2, 0, botY + 2);
  ctx.bezierCurveTo(-botW * 0.55, botY + 2, -botW, botY, -botW, bodyH * 0.16);
  ctx.bezierCurveTo(-botW, -bodyH * 0.08, -topW, topY, 0, topY);
  ctx.closePath();

  const bodyGrad = ctx.createLinearGradient(-6, topY, 6, botY + 2);
  bodyGrad.addColorStop(0, "#eef4fc");
  bodyGrad.addColorStop(0.36, "#d7e3f4");
  bodyGrad.addColorStop(0.74, "#a3b9de");
  bodyGrad.addColorStop(1, "#728cbe");
  ctx.fillStyle = bodyGrad;
  ctx.fill();

  const spec = ctx.createRadialGradient(-6, topY + 10, 2, -6, topY + 10, 24);
  spec.addColorStop(0, "rgba(255, 255, 255, 0.38)");
  spec.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = spec;
  ctx.fill();

  // Rosy cheeks (puff out during struggle)
  const cheekX = 11.5 + pose.cheekPuff * 2.4;
  const cheekY = 1.5 + pose.eyeLookY * 2;
  const cheekRx = 5.2 + pose.cheekPuff * 3.0;
  const cheekRy = 3.2 + pose.cheekPuff * 2.2;
  const cheekAlpha = 0.34 + pose.cheekPuff * 0.36 + pose.smileAmount * 0.18;

  for (const side of [-1, 1]) {
    const cg = ctx.createRadialGradient(
      side * cheekX,
      cheekY,
      0.5,
      side * cheekX,
      cheekY,
      cheekRx,
    );
    cg.addColorStop(0, `rgba(244, 146, 158, ${cheekAlpha.toFixed(2)})`);
    cg.addColorStop(1, "rgba(244, 146, 158, 0)");
    ctx.fillStyle = cg;
    ctx.beginPath();
    ctx.ellipse(side * cheekX, cheekY, cheekRx, cheekRy, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Glossy 3D eyes
  const eyeX = 8.4;
  const eyeY = -5.5 + pose.eyeLookY * 3.2;
  for (const side of [-1, 1]) {
    const ex = side * eyeX;
    if (pose.blink > 0.5) {
      ctx.strokeStyle = "#161d2b";
      ctx.lineWidth = 2.1;
      ctx.lineCap = "round";
      ctx.beginPath();
      ctx.arc(ex, eyeY + 1.5, 3.2, Math.PI * 1.15, Math.PI * 1.85);
      ctx.stroke();
    } else if (pose.eyeSquint > 0.55) {
      ctx.strokeStyle = "#222c40";
      ctx.lineWidth = 2;
      ctx.lineCap = "round";
      ctx.lineJoin = "round";
      ctx.beginPath();
      if (side < 0) {
        ctx.moveTo(ex - 2.6, eyeY - 2.2);
        ctx.lineTo(ex + 2, eyeY);
        ctx.lineTo(ex - 2.6, eyeY + 2.2);
      } else {
        ctx.moveTo(ex + 2.6, eyeY - 2.2);
        ctx.lineTo(ex - 2, eyeY);
        ctx.lineTo(ex + 2.6, eyeY + 2.2);
      }
      ctx.stroke();
    } else {
      const eyeGrad = ctx.createLinearGradient(ex, eyeY - 4.4, ex, eyeY + 4.4);
      eyeGrad.addColorStop(0, "#10141d");
      eyeGrad.addColorStop(1, "#252f42");
      ctx.fillStyle = eyeGrad;
      ctx.beginPath();
      ctx.ellipse(ex, eyeY, 2.55, 4.35, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = "rgba(255, 255, 255, 0.92)";
      ctx.beginPath();
      ctx.arc(ex - 0.7, eyeY - 2.1, 0.95, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Expressive mouth
  const mouthY = -1.5 + pose.eyeLookY * 2.5;
  ctx.lineCap = "round";
  if (pose.mouthMode === "smile" && pose.smileAmount > 0.15) {
    const s = pose.smileAmount;
    ctx.fillStyle = "#2a3852";
    ctx.beginPath();
    ctx.moveTo(-4.2 * s, mouthY);
    ctx.quadraticCurveTo(0, mouthY + 1.4 * s, 4.2 * s, mouthY);
    ctx.quadraticCurveTo(3.8 * s, mouthY + 5.2 * s, 0, mouthY + 5.2 * s);
    ctx.quadraticCurveTo(-3.8 * s, mouthY + 5.2 * s, -4.2 * s, mouthY);
    ctx.fill();

    ctx.fillStyle = "#f28da2";
    ctx.beginPath();
    ctx.ellipse(0, mouthY + 3.7 * s, 2.3 * s, 1.3 * s, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (pose.mouthMode === "gasp" || pose.mouthMode === "sigh") {
    ctx.fillStyle = "#3c4b68";
    ctx.beginPath();
    ctx.ellipse(0, mouthY + 1.2, 2.0, 2.5, 0, 0, Math.PI * 2);
    ctx.fill();
  } else if (pose.mouthMode === "effort") {
    ctx.strokeStyle = "#485a7a";
    ctx.lineWidth = 1.65;
    ctx.beginPath();
    ctx.moveTo(-3.2, mouthY + 1);
    ctx.quadraticCurveTo(-1.2, mouthY - 0.5, 0, mouthY + 1);
    ctx.quadraticCurveTo(1.2, mouthY + 2.3, 3.2, mouthY + 0.8);
    ctx.stroke();
  } else {
    ctx.strokeStyle = "#415270";
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.arc(0, mouthY - 0.5, 3.2, 0.25, Math.PI - 0.25);
    ctx.stroke();
  }

  // Animated wave arcs next to waving left hand
  if (pose.waveArcs > 0.05) {
    ctx.strokeStyle = `rgba(226, 239, 255, ${(pose.waveArcs * 0.82).toFixed(2)})`;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.arc(-25, -13, 12, Math.PI * 0.9, Math.PI * 1.28);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(-23, -12, 9, Math.PI * 0.93, Math.PI * 1.25);
    ctx.stroke();
  }

  ctx.restore();
  ctx.restore();

  // Gripping paws hook over top edge during attempts & struggle
  if (pose.pawsOverLedge) {
    for (const side of [-1, 1]) {
      const px = cx + side * 14.5;
      const py = ledgeY - 1.5;
      const pawGrad = ctx.createLinearGradient(px, py - 5, px, py + 4);
      pawGrad.addColorStop(0, "#e2ecfa");
      pawGrad.addColorStop(1, "#95add6");
      ctx.fillStyle = pawGrad;
      ctx.beginPath();
      ctx.ellipse(px, py, 5.2, 4.0, side * 0.15, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = "rgba(35, 50, 80, 0.22)";
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
  }
}

export function ComposerClimbMascot({ active }: { active: boolean }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !active) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    const width = 128;
    const height = 112;
    const ledgeY = 82;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    let frameId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      const pose = evaluateClimbPose(elapsed);
      drawMascot(ctx, width, height, ledgeY, pose);
      if (elapsed < CLIMB_SEQUENCE_MS) {
        frameId = requestAnimationFrame(tick);
      }
    };

    drawMascot(ctx, width, height, ledgeY, evaluateClimbPose(0));
    frameId = requestAnimationFrame(tick);

    return () => {
      if (frameId) cancelAnimationFrame(frameId);
    };
  }, [active]);

  return (
    <canvas
      ref={canvasRef}
      width={128}
      height={112}
      aria-hidden="true"
      className="pointer-events-none block h-[112px] w-[128px]"
    />
  );
}
