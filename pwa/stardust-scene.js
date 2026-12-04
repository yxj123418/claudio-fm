// The single, locally painted dusk scene supplied with the reference effect.
// No network image, upload workflow, secondary scene or demo audio is included.
import {seededRandom} from './visualizer-core.js';
export const TEXTURE_SIZE = 512;
export function drawStardustScene(ctx, size = TEXTURE_SIZE) {
  const s = size;
  const random = seededRandom(20261127);
  ctx.clearRect(0, 0, s, s);

        const sky = ctx.createLinearGradient(0, 0, 0, s * 0.72);
        sky.addColorStop(0, '#505663');
        sky.addColorStop(0.45, '#b6ac97');
        sky.addColorStop(0.75, '#efd7a5');
        sky.addColorStop(1, '#5d4a35');
        ctx.fillStyle = sky;
        ctx.fillRect(0, 0, s, s);

        ctx.fillStyle = '#1b1612';
        ctx.beginPath();
        ctx.moveTo(0, s * 0.64);
        ctx.quadraticCurveTo(s * 0.28, s * 0.58, s * 0.5, s * 0.62);
        ctx.quadraticCurveTo(s * 0.78, s * 0.54, s, s * 0.64);
        ctx.lineTo(s, s); ctx.lineTo(0, s); ctx.closePath();
        ctx.fill();

        for (let i = 0; i < 200; i++) {
          ctx.fillStyle = `rgba(205,155,95,${0.12 + random() * 0.24})`;
          ctx.fillRect(s * 0.14 + random() * s * 0.72, s * 0.65 + random() * s * 0.26, 2, 4);
        }

        const cx = s * 0.5, baseY = s * 0.62;
        ctx.fillStyle = '#161413';
        ctx.fillRect(cx - 52, baseY - 3, 104, 8);
        for (const dx of [-36, -18, 0, 18, 36]) {
          ctx.fillStyle = dx === 0 ? '#24201c' : '#ded3bf';
          ctx.fillRect(cx + dx - 2, baseY - 48, 4, 46);
        }
        ctx.fillStyle = '#2d2a28';
        ctx.beginPath();
        ctx.moveTo(cx - 64, baseY - 44);
        ctx.lineTo(cx, baseY - 84);
        ctx.lineTo(cx + 64, baseY - 44);
        ctx.closePath();
        ctx.fill();
        ctx.fillRect(cx - 3, baseY - 114, 6, 32);
        ctx.fillStyle = '#fff0cc';
        for (let dx = -52; dx <= 52; dx += 13) ctx.fillRect(cx + dx, baseY - 46, 3, 3);
}
